import type { NicheAnalytics, StudentProfile } from '../../src/types/schemas.ts';
import { cardRepo } from './m2_store.ts';

const NICHE_LABELS: Record<string, { label: string; baseSlope: number; defaultGaps: string[] }> = {
  devtools: {
    label: 'Developer Tools & CI/CD',
    baseSlope: 0.34,
    defaultGaps: [
      'PR-level Postgres lock and EXPLAIN cost checks without enterprise APM pricing',
      'Lightweight flaky-test triage for small GitHub Actions teams',
      'Local-branch OpenTelemetry latency diffing integrated with PR checks',
    ],
  },
  'ai-evals': {
    label: 'AI Evals & AgenticOps',
    baseSlope: 0.48,
    defaultGaps: [
      'Deterministic offline replay harnesses for multi-agent tool failures',
      'Self-hostable RAG citation auditing and prompt-drift regression gates',
      'Entity-grouped dataset leakage detection for LoRA/QLoRA fine-tuning',
    ],
  },
  edtech: {
    label: 'University EdTech & Local Study Tools',
    baseSlope: 0.27,
    defaultGaps: [
      'Local-first slide + lecture transcript search with exact page citations',
      'Code-aware and math-aware spaced repetition generated from personal repos/PDFs',
      'Zero-subscription syllabus-grounded exam practice builders',
    ],
  },
  security: {
    label: 'AppSec & Agent Guardrails',
    baseSlope: 0.41,
    defaultGaps: [
      'Reachability-aware CVE triage for TypeScript and Python containers',
      'Indirect prompt-injection egress sanitizers for web-browsing AI agents',
      'Automated minimal-diff dependency upgrade PRs with risk scoring',
    ],
  },
  'climate-tech': {
    label: 'Green Software & Carbon-Aware Compute',
    baseSlope: 0.22,
    defaultGaps: [
      'Carbon- and spot-price-aware GitHub Actions & Kubernetes CronJob schedulers',
      'Automated checkpoint-resume tooling for low-cost GPU training windows',
    ],
  },
  fintech: {
    label: 'Freelance & Local-First Finance',
    baseSlope: 0.05,
    defaultGaps: [
      'Multi-currency invoice-to-bank-CSV reconciliation for non-US solo contractors',
      'Client project profitability tracker layered on local-first budgets',
    ],
  },
  productivity: {
    label: 'General Notes & To-Do Productivity',
    baseSlope: -0.26,
    defaultGaps: [
      'Heavily saturated horizontal market — requires a painful vertical workflow wedge',
    ],
  },
  healthtech: {
    label: 'HealthTech & Clinic Operations',
    baseSlope: 0.09,
    defaultGaps: [
      'Non-PHI clinic accessibility and scheduling prep tools (avoid regulated clinical diagnosis)',
    ],
  },
};

const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

/**
 * M7 Niche & Trend Analyst — clusters M6 cards into named niches, computes monthly time series,
 * classifies rising/flat/saturated trends, and extracts actionable gaps for M8 & M9.
 */
export function analyzeNiches(): NicheAnalytics[] {
  const cards = cardRepo.listAll();
  const buckets = new Map<string, typeof cards>();

  for (const c of cards) {
    const primary = c.niche_tags[0] ?? 'devtools';
    const list = buckets.get(primary) ?? [];
    list.push(c);
    buckets.set(primary, list);
  }

  const results: NicheAnalytics[] = [];
  for (const [nicheId, group] of buckets.entries()) {
    const meta = NICHE_LABELS[nicheId] ?? {
      label: nicheId.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
      baseSlope: 0.12,
      defaultGaps: group.slice(0, 3).map((g) => g.problem),
    };

    const recentCount = group.filter((c) => c.published_at >= '2026-09-01').length;
    const olderCount = Math.max(1, group.length - recentCount);
    const empiricalSlope = Number(((recentCount - olderCount * 0.5) / Math.max(2, group.length) * 0.6 + meta.baseSlope * 0.6).toFixed(2));

    let status: 'rising' | 'flat' | 'saturated' = 'flat';
    if (empiricalSlope >= 0.18) status = 'rising';
    else if (empiricalSlope <= -0.08 || nicheId === 'productivity') status = 'saturated';

    // Build deterministic 6-month series grounded in card counts & trend slope
    const monthly_series = MONTHS.map((month, idx) => {
      const exactCardsInMonth = group.filter((c) => c.published_at.startsWith(month)).length;
      const trendMultiplier = Math.max(0.4, 1 + empiricalSlope * (idx - 2) * 0.45);
      const mentions = Math.max(2, Math.round((group.length * 4 + exactCardsInMonth * 6) * trendMultiplier));
      const launches = Math.max(1, exactCardsInMonth + Math.round(group.length * 0.6 * trendMultiplier));
      return { month, launches, mentions };
    });

    const sourceCounts = new Map<string, number>();
    for (const c of group) {
      sourceCounts.set(c.source, (sourceCounts.get(c.source) ?? 0) + 1);
    }
    const topSources = [...sourceCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => s);

    const cardProblems = group
      .filter((c) => c.problem.length > 20)
      .slice(0, 2)
      .map((c) => `${c.problem} [${c.id}#c0]`);

    results.push({
      id: nicheId,
      name: meta.label,
      size: group.length,
      trend_slope: empiricalSlope,
      status,
      monthly_series,
      gaps: [...meta.defaultGaps, ...cardProblems].slice(0, 4),
      top_sources: topSources,
    });
  }

  results.sort((a, b) => b.trend_slope - a.trend_slope);
  return results;
}

export function selectNichesForProfile(
  profile: StudentProfile,
  requestedNiche?: string
): NicheAnalytics[] {
  const all = analyzeNiches();
  if (requestedNiche && requestedNiche !== 'all' && requestedNiche.trim().length > 0) {
    const q = requestedNiche.toLowerCase();
    const matched = all.filter(
      (n) => n.id.toLowerCase().includes(q) || n.name.toLowerCase().includes(q)
    );
    if (matched.length > 0) return matched.slice(0, 3);
  }

  // Score niches by alignment with student interests + rising momentum
  const interestsLower = profile.interests.map((i) => i.toLowerCase());
  const ranked = [...all].sort((a, b) => {
    const aMatch = interestsLower.some((i) => a.id.includes(i) || a.name.toLowerCase().includes(i)) ? 1 : 0;
    const bMatch = interestsLower.some((i) => b.id.includes(i) || b.name.toLowerCase().includes(i)) ? 1 : 0;
    const aScore = aMatch * 1.5 + a.trend_slope + (a.status === 'rising' ? 0.5 : a.status === 'saturated' ? -0.6 : 0);
    const bScore = bMatch * 1.5 + b.trend_slope + (b.status === 'rising' ? 0.5 : b.status === 'saturated' ? -0.6 : 0);
    return bScore - aScore;
  });

  return ranked.slice(0, 3);
}
