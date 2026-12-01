import type { EvidenceItem, IdeaCard } from '../../src/types/schemas.ts';
import { embedTexts } from '../lib/gemini.ts';
import { cardRepo, db, retrievalCache } from './m2_store.ts';

export interface SearchFilters {
  source?: string;
  niche?: string;
  since_date?: string;
  top_k?: number;
  use_embeddings?: boolean;
}

interface ChunkRow {
  chunk_id: string;
  card_id: string;
  quote: string;
  embedding_json: string | null;
  published_at: string;
  name: string;
  summary: string;
  problem: string;
  customer: string;
  niche_tags_json: string;
  source: string;
  url: string;
  text: string;
  funding_usd: number;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'not', 'but', 'you', 'your', 'our', 'can', 'will', 'into',
  'about', 'they', 'their', 'what', 'when', 'where', 'which', 'who', 'how',
  'app', 'tool', 'using', 'build', 'idea', 'project', 'students',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function lexicalOverlapScore(queryTokens: string[], docText: string, exactName: string, queryRaw: string): number {
  if (queryTokens.length === 0) return 0;
  const docLower = docText.toLowerCase();
  const docTokens = tokenize(docText);
  const docSet = new Set(docTokens);

  let matched = 0;
  let tfBoost = 0;
  for (const qt of queryTokens) {
    if (docSet.has(qt)) {
      matched++;
      const freq = docTokens.filter((t) => t === qt).length;
      tfBoost += Math.min(2.5, 1 + Math.log(1 + freq));
    } else if (docLower.includes(qt)) {
      matched += 0.6;
      tfBoost += 0.5;
    }
  }

  // Exact product/name phrase bonus (why ADR-001 chooses hybrid over pure vector)
  let exactBonus = 0;
  const qLower = queryRaw.toLowerCase();
  if (exactName.toLowerCase().length > 3 && qLower.includes(exactName.toLowerCase())) {
    exactBonus += 3.0;
  }

  return (matched / queryTokens.length) * 2.5 + tfBoost * 0.4 + exactBonus;
}

// Lightweight semantic hash vector fallback when embedding API isn't cached yet
function trigramVector(text: string): Map<string, number> {
  const clean = text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  const vec = new Map<string, number>();
  for (let i = 0; i <= clean.length - 3; i++) {
    const tri = clean.slice(i, i + 3);
    vec.set(tri, (vec.get(tri) ?? 0) + 1);
  }
  return vec;
}

function trigramCosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a) {
    normA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function ensureChunkEmbeddings(rows: ChunkRow[]): Promise<void> {
  const missing = rows.filter((r) => !r.embedding_json).slice(0, 16);
  if (missing.length === 0) return;

  const embeddings = await embedTexts(missing.map((m) => `${m.name}. ${m.quote}`));
  if (!embeddings) return;

  const stmt = db.prepare('UPDATE chunks SET embedding_json = ? WHERE chunk_id = ?');
  const tx = db.transaction(() => {
    for (let i = 0; i < missing.length; i++) {
      if (embeddings[i]?.length) {
        stmt.run(JSON.stringify(embeddings[i]), missing[i].chunk_id);
        missing[i].embedding_json = JSON.stringify(embeddings[i]);
      }
    }
  });
  tx();
}

/**
 * M6 Hybrid Search (BM25 Keyword + Semantic Vector + Reciprocal Rank Fusion + Reranking)
 */
export async function searchKnowledgeBase(
  query: string,
  filters: SearchFilters = {}
): Promise<{ items: EvidenceItem[]; cacheHit: boolean; totalCandidates: number; usedVectorEmbeddings: boolean }> {
  const topK = filters.top_k ?? 8;
  const cacheKey = retrievalCache.buildKey({
    q: query.toLowerCase().trim(),
    source: filters.source ?? 'all',
    niche: filters.niche ?? 'all',
    since: filters.since_date ?? 'all',
    k: topK,
    count: cardRepo.count(),
  });

  const cached = retrievalCache.get<{ items: EvidenceItem[]; totalCandidates: number; usedVectorEmbeddings: boolean }>(cacheKey);
  if (cached) {
    return { ...cached, cacheHit: true };
  }

  let sql = `
    SELECT c.chunk_id, c.card_id, c.quote, c.embedding_json, c.published_at,
           k.name, k.summary, k.problem, k.customer, k.niche_tags_json, k.source, k.url, k.text, k.funding_usd
    FROM chunks c
    JOIN cards k ON c.card_id = k.id
    WHERE 1=1
  `;
  const params: unknown[] = [];

  if (filters.source && filters.source !== 'all') {
    sql += ' AND k.source = ?';
    params.push(filters.source);
  }
  if (filters.since_date) {
    sql += ' AND k.published_at >= ?';
    params.push(filters.since_date);
  }

  let rows = db.prepare(sql).all(...params) as ChunkRow[];

  if (filters.niche && filters.niche !== 'all') {
    const targetNiche = filters.niche.toLowerCase();
    rows = rows.filter((r) => {
      const tags: string[] = JSON.parse(r.niche_tags_json);
      return tags.some((t) => t.toLowerCase().includes(targetNiche));
    });
  }

  if (rows.length === 0) {
    return { items: [], cacheHit: false, totalCandidates: 0, usedVectorEmbeddings: false };
  }

  // Optionally populate real Gemini embeddings for semantic retrieval
  let queryVec: number[] | null = null;
  let usedVectorEmbeddings = false;
  if (filters.use_embeddings !== false && process.env.GEMINI_API_KEY) {
    await ensureChunkEmbeddings(rows);
    const embedded = await embedTexts([query]);
    if (embedded && embedded[0]?.length) {
      queryVec = embedded[0];
      usedVectorEmbeddings = true;
    }
  }

  const queryTokens = tokenize(query);
  const queryTri = trigramVector(query);

  // Score keyword & semantic rankings separately, then fuse with Reciprocal Rank Fusion (RRF)
  const keywordScored = rows.map((r) => {
    const fullDoc = `${r.name} ${r.summary} ${r.problem} ${r.customer} ${r.quote} ${r.niche_tags_json}`;
    return {
      row: r,
      kwScore: lexicalOverlapScore(queryTokens, fullDoc, r.name, query),
    };
  });
  keywordScored.sort((a, b) => b.kwScore - a.kwScore);

  const semanticScored = rows.map((r) => {
    let semScore = 0;
    if (queryVec && r.embedding_json) {
      try {
        const docVec = JSON.parse(r.embedding_json) as number[];
        semScore = cosineSimilarity(queryVec, docVec);
      } catch {
        semScore = trigramCosine(queryTri, trigramVector(`${r.name} ${r.quote}`));
      }
    } else {
      semScore = trigramCosine(queryTri, trigramVector(`${r.name} ${r.summary} ${r.quote}`));
    }
    return { row: r, semScore };
  });
  semanticScored.sort((a, b) => b.semScore - a.semScore);

  const kwRank = new Map<string, number>();
  keywordScored.forEach((item, idx) => kwRank.set(item.row.chunk_id, idx + 1));

  const semRank = new Map<string, number>();
  semanticScored.forEach((item, idx) => semRank.set(item.row.chunk_id, idx + 1));

  const kwScoreMap = new Map(keywordScored.map((i) => [i.row.chunk_id, i.kwScore]));
  const semScoreMap = new Map(semanticScored.map((i) => [i.row.chunk_id, i.semScore]));

  // RRF fusion + cross-feature reranking (recency + exact hit bonus)
  const RRF_K = 25;
  const fused = rows.map((r) => {
    const rrf =
      1 / (RRF_K + (kwRank.get(r.chunk_id) ?? 999)) +
      1 / (RRF_K + (semRank.get(r.chunk_id) ?? 999));
    const kw = kwScoreMap.get(r.chunk_id) ?? 0;
    const sem = semScoreMap.get(r.chunk_id) ?? 0;
    const recencyBoost = r.published_at >= '2026-08-01' ? 0.008 : 0;
    const combined = rrf + kw * 0.015 + sem * 0.04 + recencyBoost;
    return { row: r, score: combined, kw, sem };
  });

  fused.sort((a, b) => b.score - a.score);

  // Deduplicate by card_id in top results to maximize source & platform diversity
  const seenCards = new Set<string>();
  const now = new Date().toISOString();
  const items: EvidenceItem[] = [];

  for (const entry of fused) {
    if (items.length >= topK) break;
    if (seenCards.has(entry.row.card_id)) continue;
    // Skip clearly irrelevant matches when keyword and semantic are both near zero
    if (entry.kw < 0.15 && entry.sem < 0.18 && items.length >= 2) continue;

    seenCards.add(entry.row.card_id);
    const tags: string[] = JSON.parse(entry.row.niche_tags_json);
    items.push({
      evidence_id: entry.row.chunk_id,
      card_id: entry.row.card_id,
      quote: entry.row.quote,
      source: entry.row.source,
      url: entry.row.url,
      retrieved_at: now,
      card_name: entry.row.name,
      niche: tags[0] ?? 'general',
      relevance_score: Number(Math.min(0.99, entry.score * 8).toFixed(3)),
    });
  }

  const resultPayload = { items, totalCandidates: rows.length, usedVectorEmbeddings };
  retrievalCache.set(cacheKey, resultPayload, 10 * 60 * 1000);
  return { ...resultPayload, cacheHit: false };
}

export function getEvidenceByIds(evidenceIds: string[]): EvidenceItem[] {
  if (!evidenceIds.length) return [];
  const placeholders = evidenceIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT c.chunk_id, c.card_id, c.quote, k.source, k.url, k.name, k.niche_tags_json
       FROM chunks c JOIN cards k ON c.card_id = k.id
       WHERE c.chunk_id IN (${placeholders})`
    )
    .all(...evidenceIds) as Array<{
    chunk_id: string;
    card_id: string;
    quote: string;
    source: string;
    url: string;
    name: string;
    niche_tags_json: string;
  }>;

  const now = new Date().toISOString();
  return rows.map((r) => ({
    evidence_id: r.chunk_id,
    card_id: r.card_id,
    quote: r.quote,
    source: r.source,
    url: r.url,
    retrieved_at: now,
    card_name: r.name,
    niche: (JSON.parse(r.niche_tags_json) as string[])[0] ?? 'general',
  }));
}

export function getKnowledgeBaseStats() {
  const cards = cardRepo.listAll();
  const bySource: Record<string, number> = {};
  let seedCount = 0;
  let liveCount = 0;
  let latestFetched = '';

  for (const c of cards) {
    bySource[c.source] = (bySource[c.source] ?? 0) + 1;
    if (c.is_seed) seedCount++;
    else liveCount++;
    if (c.fetched_at > latestFetched) latestFetched = c.fetched_at;
  }

  const chunkCount = (db.prepare('SELECT COUNT(*) as c FROM chunks').get() as { c: number }).c;
  const embeddedCount = (
    db.prepare('SELECT COUNT(*) as c FROM chunks WHERE embedding_json IS NOT NULL').get() as { c: number }
  ).c;

  return {
    total_cards: cards.length,
    total_chunks: chunkCount,
    embedded_chunks: embeddedCount,
    seed_cards: seedCount,
    live_cards: liveCount,
    by_source: bySource,
    latest_fetched_at: latestFetched || new Date().toISOString(),
    ingestion_runs: cardRepo.listIngestionRuns(),
    cache_stats: retrievalCache.stats(),
  };
}

// 20 Hand-written Retrieval Evaluation Queries (Project.pdf M6 requirement)
export const RETRIEVAL_EVAL_QUERIES: Array<{ query: string; expected_card_ids: string[] }> = [
  { query: 'Postgres migration lock detection in CI pull requests', expected_card_ids: ['card_hn_001', 'card_gh_002'] },
  { query: 'EXPLAIN ANALYZE query plan diff GitHub PR', expected_card_ids: ['card_gh_002', 'card_hn_001'] },
  { query: 'PGPulse database monitoring enterprise pricing', expected_card_ids: ['card_yc_003'] },
  { query: 'flaky CI tests wasting GitHub Actions minutes', expected_card_ids: ['card_rd_004'] },
  { query: 'TraceDiff OpenTelemetry branch latency comparison', expected_card_ids: ['card_ph_005'] },
  { query: 'LLM prompt drift regression suite JSON parser break', expected_card_ids: ['card_hn_006'] },
  { query: 'promptfoo multi-agent trace replay CI testing', expected_card_ids: ['card_gh_007'] },
  { query: 'EvalGrid LLM observability enterprise cost', expected_card_ids: ['card_yc_008'] },
  { query: 'QLoRA fine-tuning 3B models structured JSON free Colab', expected_card_ids: ['card_rd_009'] },
  { query: 'search university lecture PDF slides formulas local first', expected_card_ids: ['card_rd_010'] },
  { query: 'Anki spaced repetition flashcard creation from code labs', expected_card_ids: ['card_hn_011'] },
  { query: 'Whisper lecture transcript slide timestamp alignment', expected_card_ids: ['card_gh_012'] },
  { query: 'StudyDeck AI subscription paywall citation hallucination', expected_card_ids: ['card_ph_013'] },
  { query: 'self-hosted invoice tax tracker solo freelance developer', expected_card_ids: ['card_hn_014'] },
  { query: 'LedgerFlow bookkeeping US LLC international freelancer', expected_card_ids: ['card_yc_015'] },
  { query: 'local-first personal budgeting open source actualbudget', expected_card_ids: ['card_gh_016'] },
  { query: 'saturated markdown note taking AI to-do wrappers', expected_card_ids: ['card_yc_017', 'card_ph_018', 'card_hn_019'] },
  { query: 'FDA HIPAA medical diagnosis legal blocker student app', expected_card_ids: ['card_hn_020'] },
  { query: 'trivy container CVE false positives reachability triage', expected_card_ids: ['card_gh_022', 'card_yc_024'] },
  { query: 'indirect prompt injection defense agentic web scrapers', expected_card_ids: ['card_hn_023'] },
];

export async function evaluateRetrievalQuality() {
  let recallHits = 0;
  let mrrSum = 0;
  const details: Array<{
    query: string;
    expected: string[];
    retrieved: string[];
    hit_at_5: boolean;
    reciprocal_rank: number;
  }> = [];

  for (const tc of RETRIEVAL_EVAL_QUERIES) {
    const res = await searchKnowledgeBase(tc.query, { top_k: 5, use_embeddings: false });
    const retrievedIds = res.items.map((i) => i.card_id);
    const firstMatchIdx = retrievedIds.findIndex((id) => tc.expected_card_ids.includes(id));
    const hit = firstMatchIdx !== -1;
    const rr = hit ? 1 / (firstMatchIdx + 1) : 0;
    if (hit) recallHits++;
    mrrSum += rr;
    details.push({
      query: tc.query,
      expected: tc.expected_card_ids,
      retrieved: retrievedIds,
      hit_at_5: hit,
      reciprocal_rank: Number(rr.toFixed(3)),
    });
  }

  return {
    total_queries: RETRIEVAL_EVAL_QUERIES.length,
    recall_at_5: Number((recallHits / RETRIEVAL_EVAL_QUERIES.length).toFixed(3)),
    mrr: Number((mrrSum / RETRIEVAL_EVAL_QUERIES.length).toFixed(3)),
    baseline_threshold: 0.75,
    gate_passed: recallHits / RETRIEVAL_EVAL_QUERIES.length >= 0.75,
    details,
  };
}

export function getCardsAsMap(): Map<string, IdeaCard> {
  return new Map(cardRepo.listAll().map((c) => [c.id, c]));
}
