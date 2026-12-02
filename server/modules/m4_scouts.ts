import crypto from 'crypto';
import type { IdeaCard } from '../../src/types/schemas.ts';
import { cardRepo } from './m2_store.ts';
import { m5Fetch, sanitizeExternalText } from './m5_tool_layer.ts';

export interface ScoutRunSummary {
  source: string;
  fetched: number;
  added: number;
  dropped_duplicates: number;
  injections_blocked: number;
  latency_ms: number;
  cards: IdeaCard[];
  error?: string;
}

function inferNiches(text: string): string[] {
  const lower = text.toLowerCase();
  const tags: string[] = [];
  if (/postgres|sql|docker|kubernetes|ci\/cd|github|cli|devops|compiler|debug|ide|sdk/.test(lower)) tags.push('devtools');
  if (/llm|agent|rag|eval|prompt|fine-tun|lora|embedding|ai|model/.test(lower)) tags.push('ai-evals');
  if (/student|lecture|study|flashcard|university|course|exam|learn/.test(lower)) tags.push('edtech');
  if (/security|cve|vuln|inject|auth|privacy|encrypt/.test(lower)) tags.push('security');
  if (/invoice|tax|budget|finance|payment|freelance/.test(lower)) tags.push('fintech');
  if (/carbon|climate|energy|solar|green/.test(lower)) tags.push('climate-tech');
  if (/health|clinic|medical|patient/.test(lower)) tags.push('healthtech');
  if (/note|todo|calendar|productivity|task/.test(lower)) tags.push('productivity');
  return tags.length > 0 ? tags.slice(0, 3) : ['devtools'];
}

/**
 * M4 Scout 1: Hacker News Official Algolia Search API (via M5 Tool Layer)
 */
export async function scoutHackerNews(query = 'Show HN', limit = 8): Promise<ScoutRunSummary> {
  const start = Date.now();
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}`;
  const res = await m5Fetch(url);

  if (!res.ok) {
    return {
      source: 'hackernews',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: res.injectionsBlocked,
      latency_ms: Date.now() - start,
      cards: [],
      error: res.error,
    };
  }

  let added = 0;
  let dropped = 0;
  let injections = res.injectionsBlocked;
  const newCards: IdeaCard[] = [];

  try {
    const parsed = JSON.parse(res.body) as {
      hits?: Array<{
        objectID: string;
        title?: string;
        story_text?: string;
        url?: string;
        created_at?: string;
        points?: number;
        num_comments?: number;
      }>;
    };

    const now = new Date().toISOString();
    for (const hit of parsed.hits ?? []) {
      if (!hit.title) continue;
      const cleanTitle = sanitizeExternalText(hit.title);
      const cleanBody = sanitizeExternalText(hit.story_text || hit.title);
      injections += cleanTitle.injectionsDetected.length + cleanBody.injectionsDetected.length;

      const card: IdeaCard = {
        id: `card_hn_live_${hit.objectID}`,
        name: cleanTitle.cleaned.slice(0, 120),
        summary: `Hacker News story (${hit.points ?? 0} pts, ${hit.num_comments ?? 0} comments): ${cleanTitle.cleaned.slice(0, 160)}`,
        problem: cleanBody.cleaned.slice(0, 260) || `Community discussion around ${cleanTitle.cleaned}`,
        customer: 'Developers and technical builders on Hacker News',
        niche_tags: inferNiches(`${cleanTitle.cleaned} ${cleanBody.cleaned}`),
        stage: 'launched',
        funding_usd: 0,
        source: 'hackernews',
        url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
        published_at: (hit.created_at || now).slice(0, 10),
        fetched_at: now.slice(0, 10),
        text: `${cleanTitle.cleaned}. ${cleanBody.cleaned} (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments on Hacker News).`,
        is_seed: false,
      };

      const saved = cardRepo.upsertCardWithChunks(card);
      if (saved.added) {
        added++;
        newCards.push(card);
      } else {
        dropped++;
      }
    }

    cardRepo.recordIngestionRun('hackernews_api', added, dropped, injections, 'completed');
    return {
      source: 'hackernews',
      fetched: (parsed.hits ?? []).length,
      added,
      dropped_duplicates: dropped,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: newCards,
    };
  } catch (err) {
    return {
      source: 'hackernews',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: [],
      error: String(err),
    };
  }
}

/**
 * M4 Scout 2: GitHub Official REST API (via M5 Tool Layer)
 */
export async function scoutGitHub(query = 'developer tools cli', limit = 6): Promise<ScoutRunSummary> {
  const start = Date.now();
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${limit}`;
  const headers: Record<string, string> = {};
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const res = await m5Fetch(url, { headers });
  if (!res.ok) {
    return {
      source: 'github',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: res.injectionsBlocked,
      latency_ms: Date.now() - start,
      cards: [],
      error: res.error,
    };
  }

  let added = 0;
  let dropped = 0;
  let injections = res.injectionsBlocked;
  const newCards: IdeaCard[] = [];

  try {
    const parsed = JSON.parse(res.body) as {
      items?: Array<{
        id: number;
        full_name: string;
        description?: string;
        html_url: string;
        stargazers_count: number;
        open_issues_count: number;
        topics?: string[];
        pushed_at?: string;
        language?: string;
      }>;
    };

    const now = new Date().toISOString();
    for (const repo of parsed.items ?? []) {
      const cleanDesc = sanitizeExternalText(repo.description || repo.full_name);
      injections += cleanDesc.injectionsDetected.length;

      const card: IdeaCard = {
        id: `card_gh_live_${repo.id}`,
        name: repo.full_name,
        summary: cleanDesc.cleaned.slice(0, 180),
        problem: `Open-source project (${repo.stargazers_count} stars, ${repo.open_issues_count} open issues) addressing: ${cleanDesc.cleaned.slice(0, 200)}`,
        customer: `${repo.language || 'Software'} developers and open-source teams`,
        niche_tags: inferNiches(`${repo.full_name} ${cleanDesc.cleaned} ${(repo.topics ?? []).join(' ')}`),
        stage: 'oss',
        funding_usd: 0,
        source: 'github',
        url: repo.html_url,
        published_at: (repo.pushed_at || now).slice(0, 10),
        fetched_at: now.slice(0, 10),
        text: `GitHub repository ${repo.full_name} (${repo.stargazers_count} stars, ${repo.open_issues_count} open issues, language: ${repo.language || 'N/A'}). ${cleanDesc.cleaned}`,
        is_seed: false,
      };

      const saved = cardRepo.upsertCardWithChunks(card);
      if (saved.added) {
        added++;
        newCards.push(card);
      } else {
        dropped++;
      }
    }

    cardRepo.recordIngestionRun('github_rest_api', added, dropped, injections, 'completed');
    return {
      source: 'github',
      fetched: (parsed.items ?? []).length,
      added,
      dropped_duplicates: dropped,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: newCards,
    };
  } catch (err) {
    return {
      source: 'github',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: [],
      error: String(err),
    };
  }
}

/**
 * M4 Scout 3: YC Public OSS Directory API (via M5 Tool Layer)
 */
export async function scoutYCDirectory(query = 'developer', limit = 6): Promise<ScoutRunSummary> {
  const start = Date.now();
  const url = 'https://yc-oss.github.io/api/companies/top.json';
  const res = await m5Fetch(url, { timeoutMs: 7000 });
  if (!res.ok) {
    return {
      source: 'yc_directory',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: res.injectionsBlocked,
      latency_ms: Date.now() - start,
      cards: [],
      error: res.error,
    };
  }

  let added = 0;
  let dropped = 0;
  let injections = res.injectionsBlocked;
  const newCards: IdeaCard[] = [];

  try {
    const companies = JSON.parse(res.body) as Array<{
      id?: number;
      name?: string;
      one_liner?: string;
      long_description?: string;
      website?: string;
      batch?: string;
      tags?: string[];
    }>;

    const qLower = query.toLowerCase();
    const matched = companies
      .filter((c) => {
        const hay = `${c.name ?? ''} ${c.one_liner ?? ''} ${(c.tags ?? []).join(' ')}`.toLowerCase();
        return !qLower || qLower.split(/\s+/).some((tok) => tok.length > 2 && hay.includes(tok));
      })
      .slice(0, limit);

    const now = new Date().toISOString();
    for (const comp of matched) {
      if (!comp.name) continue;
      const cleanLine = sanitizeExternalText(comp.one_liner || comp.long_description || comp.name);
      injections += cleanLine.injectionsDetected.length;

      const card: IdeaCard = {
        id: `card_yc_live_${comp.id ?? crypto.createHash('md5').update(comp.name).digest('hex').slice(0, 8)}`,
        name: `${comp.name} (YC ${comp.batch ?? 'Dir'})`,
        summary: cleanLine.cleaned.slice(0, 180),
        problem: cleanLine.cleaned.slice(0, 240),
        customer: 'Startups and software customers',
        niche_tags: inferNiches(`${comp.name} ${cleanLine.cleaned} ${(comp.tags ?? []).join(' ')}`),
        stage: 'seed',
        funding_usd: 500000,
        source: 'yc_directory',
        url: comp.website || 'https://www.ycombinator.com/companies',
        published_at: now.slice(0, 10),
        fetched_at: now.slice(0, 10),
        text: `YC Directory company ${comp.name} (${comp.batch ?? ''}): ${cleanLine.cleaned}`,
        is_seed: false,
      };

      const saved = cardRepo.upsertCardWithChunks(card);
      if (saved.added) {
        added++;
        newCards.push(card);
      } else {
        dropped++;
      }
    }

    cardRepo.recordIngestionRun('yc_oss_directory', added, dropped, injections, 'completed');
    return {
      source: 'yc_directory',
      fetched: matched.length,
      added,
      dropped_duplicates: dropped,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: newCards,
    };
  } catch (err) {
    return {
      source: 'yc_directory',
      fetched: 0,
      added: 0,
      dropped_duplicates: 0,
      injections_blocked: injections,
      latency_ms: Date.now() - start,
      cards: [],
      error: String(err),
    };
  }
}

export async function runAllScouts(topicQuery = 'developer AI workflow'): Promise<ScoutRunSummary[]> {
  const [hn, gh, yc] = await Promise.all([
    scoutHackerNews(topicQuery, 6),
    scoutGitHub(topicQuery, 6),
    scoutYCDirectory(topicQuery, 5),
  ]);
  return [hn, gh, yc];
}
