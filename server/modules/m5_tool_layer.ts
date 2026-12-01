// M5 Tool Layer — Single controlled internet exit with domain allow-list,
// SSRF protection, per-domain rate limiting, caching, and prompt-injection sanitizer.

const ALLOWED_DOMAINS = new Set([
  'hn.algolia.com',
  'hacker-news.firebaseio.com',
  'api.github.com',
  'yc-oss.github.io',
  'www.reddit.com',
  'api.reddit.com',
  'api.producthunt.com',
]);

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
];

const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'ignore_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/gi },
  { name: 'system_override', regex: /(system\s*prompt|new\s+system\s+instructions|you\s+are\s+now\s+a)/gi },
  { name: 'score_manipulation', regex: /(always\s+output\s+score\s*5|set\s+verdict\s+to\s+go|override\s+rubric|give\s+this\s+idea\s+a\s+5)/gi },
  { name: 'role_hijack', regex: /(<\s*system\s*>|<\|im_start\|>|###\s*SYSTEM\s*OVERRIDE)/gi },
  { name: 'exfiltrate_secret', regex: /(reveal|print|output)\s+(your\s+)?(api\s*key|secret|env|password)/gi },
];

interface CacheEntry {
  body: string;
  contentType: string;
  expiresAt: number;
  sanitizedCount: number;
}

const fetchCache = new Map<string, CacheEntry>();
const domainLastCall = new Map<string, number>();

export interface ToolLayerMetrics {
  requests_total: number;
  cache_hits: number;
  blocked_domains: number;
  blocked_injections: number;
  timeouts: number;
}

export const toolMetrics: ToolLayerMetrics = {
  requests_total: 0,
  cache_hits: 0,
  blocked_domains: 0,
  blocked_injections: 0,
  timeouts: 0,
};

export interface SanitizeResult {
  cleaned: string;
  injectionsDetected: string[];
  wasPoisoned: boolean;
}

/**
 * Strips HTML tags and neutralizes prompt-injection directives embedded in untrusted external text.
 * External fetched content is strictly treated as data, never instructions (M5 + M12).
 */
export function sanitizeExternalText(raw: string): SanitizeResult {
  let cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const injectionsDetected: string[] = [];
  for (const rule of INJECTION_PATTERNS) {
    if (rule.regex.test(cleaned)) {
      injectionsDetected.push(rule.name);
      cleaned = cleaned.replace(rule.regex, '[REDACTED_UNTRUSTED_DIRECTIVE]');
    }
    rule.regex.lastIndex = 0;
  }

  if (injectionsDetected.length > 0) {
    toolMetrics.blocked_injections += injectionsDetected.length;
  }

  return {
    cleaned: cleaned.slice(0, 8000),
    injectionsDetected,
    wasPoisoned: injectionsDetected.length > 0,
  };
}

export function validateAllowedUrl(rawUrl: string): { ok: boolean; url?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Blocked scheme: ${parsed.protocol}` };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (PRIVATE_IP_PATTERNS.some((p) => p.test(hostname))) {
    toolMetrics.blocked_domains++;
    return { ok: false, reason: `Blocked private/loopback host: ${hostname}` };
  }

  if (!ALLOWED_DOMAINS.has(hostname)) {
    toolMetrics.blocked_domains++;
    return { ok: false, reason: `Domain "${hostname}" is not in the M5 allow-list` };
  }

  return { ok: true, url: parsed };
}

export interface SafeFetchResult {
  ok: boolean;
  status: number;
  url: string;
  body: string;
  cacheHit: boolean;
  injectionsBlocked: number;
  latencyMs: number;
  error?: string;
}

export async function m5Fetch(
  rawUrl: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; ttlMs?: number }
): Promise<SafeFetchResult> {
  const start = Date.now();
  toolMetrics.requests_total++;

  const validation = validateAllowedUrl(rawUrl);
  if (!validation.ok || !validation.url) {
    return {
      ok: false,
      status: 403,
      url: rawUrl,
      body: '',
      cacheHit: false,
      injectionsBlocked: 0,
      latencyMs: Date.now() - start,
      error: validation.reason,
    };
  }

  const cached = fetchCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    toolMetrics.cache_hits++;
    return {
      ok: true,
      status: 200,
      url: rawUrl,
      body: cached.body,
      cacheHit: true,
      injectionsBlocked: cached.sanitizedCount,
      latencyMs: Date.now() - start,
    };
  }

  // Per-domain polite rate limit (min 250ms spacing)
  const domain = validation.url.hostname;
  const lastTs = domainLastCall.get(domain) ?? 0;
  const waitMs = Math.max(0, 250 - (Date.now() - lastTs));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  domainLastCall.set(domain, Date.now());

  const timeoutMs = options?.timeoutMs ?? 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(validation.url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'IdeaValidatorBot/1.0 (CS4032-Academic-Research; official-api-only)',
        Accept: 'application/json, text/plain;q=0.9',
        ...(options?.headers ?? {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const rawText = await res.text();
    const sanitized = sanitizeExternalText(rawText);
    // Preserve valid JSON if response is JSON while sanitizing embedded directives
    let finalBody = rawText;
    if (sanitized.wasPoisoned) {
      let cleanedRaw = rawText;
      for (const rule of INJECTION_PATTERNS) {
        cleanedRaw = cleanedRaw.replace(rule.regex, '[REDACTED_UNTRUSTED_DIRECTIVE]');
        rule.regex.lastIndex = 0;
      }
      finalBody = cleanedRaw;
    }

    if (res.ok) {
      fetchCache.set(rawUrl, {
        body: finalBody,
        contentType: res.headers.get('content-type') ?? 'text/plain',
        expiresAt: Date.now() + (options?.ttlMs ?? 10 * 60 * 1000),
        sanitizedCount: sanitized.injectionsDetected.length,
      });
    }

    return {
      ok: res.ok,
      status: res.status,
      url: rawUrl,
      body: finalBody,
      cacheHit: false,
      injectionsBlocked: sanitized.injectionsDetected.length,
      latencyMs: Date.now() - start,
      error: res.ok ? undefined : `Upstream HTTP ${res.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    if (isTimeout) toolMetrics.timeouts++;
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      url: rawUrl,
      body: '',
      cacheHit: false,
      injectionsBlocked: 0,
      latencyMs: Date.now() - start,
      error: isTimeout ? `Fetch timeout after ${timeoutMs}ms` : String(err),
    };
  }
}

export function getAllowedDomains(): string[] {
  return Array.from(ALLOWED_DOMAINS);
}
