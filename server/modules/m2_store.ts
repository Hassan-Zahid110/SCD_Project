import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  IdeaCard,
  IdeaRecord,
  IdeaSubmission,
  IdeaVersionRecord,
  StudentProfile,
  TraceRecord,
  UserAccount,
  VerdictRecord,
} from '../../src/types/schemas.ts';
import { SEED_CARDS } from '../data/seed_cards.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'idea_validator.db');
const TRACES_DIR = path.join(DATA_DIR, 'traces');

// Ensure data & traces directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(TRACES_DIR)) fs.mkdirSync(TRACES_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// --- M2 Database Migrations (matching Project_Guide.pdf Figure 1 schema) ---
function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      skills_json TEXT NOT NULL,
      hours_per_week INTEGER NOT NULL,
      weeks_available INTEGER NOT NULL,
      team_size INTEGER NOT NULL,
      compute TEXT NOT NULL,
      goal TEXT NOT NULL,
      interests_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ideas (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      source TEXT NOT NULL,
      niche TEXT NOT NULL DEFAULT 'general',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idea_versions (
      id TEXT PRIMARY KEY,
      idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      text TEXT NOT NULL,
      submission_json TEXT NOT NULL,
      change_note TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(idea_id, version)
    );

    CREATE TABLE IF NOT EXISTS verdicts (
      id TEXT PRIMARY KEY,
      version_id TEXT NOT NULL REFERENCES idea_versions(id) ON DELETE CASCADE,
      idea_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      run_id TEXT NOT NULL,
      verdict TEXT NOT NULL,
      stability TEXT NOT NULL,
      score REAL NOT NULL,
      confidence REAL NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dimension_scores (
      id TEXT PRIMARY KEY,
      verdict_id TEXT NOT NULL REFERENCES verdicts(id) ON DELETE CASCADE,
      dimension TEXT NOT NULL,
      score REAL NOT NULL,
      confidence REAL NOT NULL,
      evidence_json TEXT NOT NULL,
      reason TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      decision TEXT NOT NULL,
      estimated_cost_usd REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS traces_index (
      run_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      workflow TEXT NOT NULL,
      cost_usd REAL NOT NULL,
      latency_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      steps INTEGER NOT NULL,
      fallback_count INTEGER NOT NULL DEFAULT 0,
      cache_hits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      idea_id TEXT NOT NULL,
      turns_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Knowledge Base Tables (M6 / M7)
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      summary TEXT NOT NULL,
      problem TEXT NOT NULL,
      customer TEXT NOT NULL,
      niche_tags_json TEXT NOT NULL,
      stage TEXT NOT NULL,
      funding_usd REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      url TEXT NOT NULL,
      published_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      text TEXT NOT NULL,
      is_seed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS card_sources (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      url TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      chunk_id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      quote TEXT NOT NULL,
      embedding_json TEXT,
      published_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS niches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      trend_slope REAL NOT NULL,
      status TEXT NOT NULL,
      gaps_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS niche_stats (
      id TEXT PRIMARY KEY,
      niche_id TEXT NOT NULL REFERENCES niches(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      launches INTEGER NOT NULL,
      mentions INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingestion_runs (
      run_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      added INTEGER NOT NULL,
      dropped INTEGER NOT NULL,
      injections_blocked INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ideas_user ON ideas(user_id);
    CREATE INDEX IF NOT EXISTS idx_verdicts_idea ON verdicts(idea_id);
    CREATE INDEX IF NOT EXISTS idx_cards_source ON cards(source);
    CREATE INDEX IF NOT EXISTS idx_chunks_card ON chunks(card_id);
  `);
}

runMigrations();

// --- Password Hashing (scrypt + timingSafeEqual) & Signed Bearer Tokens ---
const TOKEN_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function createSessionToken(user: UserAccount): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string
): { sub: string; email: string; name: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!parsed.sub || parsed.exp < Date.now()) return null;
    return { sub: parsed.sub, email: parsed.email, name: parsed.name };
  } catch {
    return null;
  }
}

// --- Versioned TTL Cache (Redis-compatible key structure including profile & rubric versions) ---
interface VersionedCacheItem<T> {
  value: T;
  expiresAt: number;
}

class VersionedTTLCache {
  private map = new Map<string, VersionedCacheItem<unknown>>();
  public hits = 0;
  public misses = 0;

  buildKey(parts: Record<string, string | number>): string {
    const stable = Object.keys(parts)
      .sort()
      .map((k) => `${k}=${parts[k]}`)
      .join('|');
    return crypto.createHash('sha256').update(stable).digest('hex').slice(0, 24);
  }

  get<T>(key: string): T | null {
    const item = this.map.get(key);
    if (!item || item.expiresAt < Date.now()) {
      if (item) this.map.delete(key);
      this.misses++;
      return null;
    }
    this.hits++;
    return item.value as T;
  }

  set<T>(key: string, value: T, ttlMs = 15 * 60 * 1000): void {
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      entries: this.map.size,
      hits: this.hits,
      misses: this.misses,
      hit_rate: total > 0 ? Number((this.hits / total).toFixed(3)) : 0,
    };
  }
}

export const verdictCache = new VersionedTTLCache();
export const retrievalCache = new VersionedTTLCache();

export function hashProfile(profile: StudentProfile): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        skills: [...profile.skills].sort(),
        hours_per_week: profile.hours_per_week,
        weeks_available: profile.weeks_available,
        team_size: profile.team_size,
        compute: profile.compute,
        goal: profile.goal,
        interests: [...profile.interests].sort(),
      })
    )
    .digest('hex')
    .slice(0, 12);
}

// --- Repositories (Layered M2 Access) ---
export const userRepo = {
  findByEmail(email: string): (UserAccount & { password_hash: string }) | null {
    const row = db
      .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?')
      .get(email.toLowerCase()) as (UserAccount & { password_hash: string }) | undefined;
    return row ?? null;
  },

  findById(id: string): UserAccount | null {
    const row = db
      .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
      .get(id) as UserAccount | undefined;
    return row ?? null;
  },

  create(email: string, name: string, password: string): UserAccount {
    const id = `u_${crypto.randomBytes(6).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const hash = hashPassword(password);
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, email.toLowerCase(), name.trim(), hash, createdAt);

    // Create default profile
    profileRepo.upsert({
      user_id: id,
      skills: ['python', 'typescript', 'react', 'sql'],
      hours_per_week: 12,
      weeks_available: 12,
      team_size: 2,
      compute: 'free_gpu',
      goal: 'portfolio',
      interests: ['devtools', 'ai-evals', 'edtech'],
    });

    return { id, email: email.toLowerCase(), name: name.trim(), created_at: createdAt };
  },
};

export const profileRepo = {
  get(userId: string): StudentProfile {
    const row = db
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(userId) as
      | {
          user_id: string;
          skills_json: string;
          hours_per_week: number;
          weeks_available: number;
          team_size: number;
          compute: StudentProfile['compute'];
          goal: StudentProfile['goal'];
          interests_json: string;
          updated_at: string;
        }
      | undefined;

    if (!row) {
      const def: StudentProfile = {
        user_id: userId,
        skills: ['python', 'react', 'typescript'],
        hours_per_week: 12,
        weeks_available: 12,
        team_size: 2,
        compute: 'free_gpu',
        goal: 'portfolio',
        interests: ['devtools', 'ai-evals'],
      };
      this.upsert(def);
      return def;
    }

    return {
      user_id: row.user_id,
      skills: JSON.parse(row.skills_json),
      hours_per_week: row.hours_per_week,
      weeks_available: row.weeks_available,
      team_size: row.team_size,
      compute: row.compute,
      goal: row.goal,
      interests: JSON.parse(row.interests_json),
      updated_at: row.updated_at,
    };
  },

  upsert(profile: StudentProfile): StudentProfile {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO profiles (user_id, skills_json, hours_per_week, weeks_available, team_size, compute, goal, interests_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         skills_json = excluded.skills_json,
         hours_per_week = excluded.hours_per_week,
         weeks_available = excluded.weeks_available,
         team_size = excluded.team_size,
         compute = excluded.compute,
         goal = excluded.goal,
         interests_json = excluded.interests_json,
         updated_at = excluded.updated_at`
    ).run(
      profile.user_id,
      JSON.stringify(profile.skills),
      profile.hours_per_week,
      profile.weeks_available,
      profile.team_size,
      profile.compute,
      profile.goal,
      JSON.stringify(profile.interests),
      now
    );
    return { ...profile, updated_at: now };
  },
};

export const ideaRepo = {
  createIdeaWithVersion(
    userId: string,
    submission: IdeaSubmission,
    source: 'own' | 'generated',
    verdict: VerdictRecord,
    changeNote?: string
  ): { idea: IdeaRecord; version: IdeaVersionRecord } {
    const ideaId = verdict.idea_id || `idea_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    const niche = submission.niche || 'devtools';

    db.prepare(
      'INSERT INTO ideas (id, user_id, title, source, niche, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(ideaId, userId, submission.title, source, niche, now);

    const versionRecord = this.addVersion(ideaId, 1, submission, { ...verdict, idea_id: ideaId, version: 1 }, changeNote);
    return {
      idea: {
        id: ideaId,
        user_id: userId,
        title: submission.title,
        source,
        niche,
        created_at: now,
        latest_version: 1,
        latest_verdict: versionRecord.verdict,
      },
      version: versionRecord,
    };
  },

  addVersion(
    ideaId: string,
    versionNumber: number,
    submission: IdeaSubmission,
    verdict: VerdictRecord,
    changeNote?: string
  ): IdeaVersionRecord {
    const versionId = `ver_${crypto.randomBytes(5).toString('hex')}`;
    const verdictId = `vrd_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();
    const textSummary = `${submission.title}: ${submission.summary}\nProblem: ${submission.problem}\nCustomer: ${submission.customer}`;

    const finalVerdict: VerdictRecord = {
      ...verdict,
      id: verdictId,
      idea_id: ideaId,
      version: versionNumber,
      created_at: now,
    };

    const insertTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO idea_versions (id, idea_id, version, text, submission_json, change_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        versionId,
        ideaId,
        versionNumber,
        textSummary,
        JSON.stringify(submission),
        changeNote ?? null,
        now
      );

      db.prepare(
        `INSERT INTO verdicts (id, version_id, idea_id, version, run_id, verdict, stability, score, confidence, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        verdictId,
        versionId,
        ideaId,
        versionNumber,
        finalVerdict.run_id,
        finalVerdict.verdict,
        finalVerdict.stability,
        finalVerdict.score,
        finalVerdict.confidence,
        JSON.stringify(finalVerdict),
        now
      );

      const scoreStmt = db.prepare(
        `INSERT INTO dimension_scores (id, verdict_id, dimension, score, confidence, evidence_json, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ds of finalVerdict.scores) {
        scoreStmt.run(
          `ds_${crypto.randomBytes(5).toString('hex')}`,
          verdictId,
          ds.dimension,
          ds.score,
          ds.confidence,
          JSON.stringify(ds.evidence_ids),
          ds.reason
        );
      }
    });

    insertTx();

    return {
      id: versionId,
      idea_id: ideaId,
      version: versionNumber,
      text: textSummary,
      submission,
      change_note: changeNote,
      created_at: now,
      verdict: finalVerdict,
    };
  },

  updateLatestVerdict(ideaId: string, version: number, verdict: VerdictRecord): void {
    const row = db
      .prepare('SELECT id FROM verdicts WHERE idea_id = ? AND version = ? ORDER BY created_at DESC LIMIT 1')
      .get(ideaId, version) as { id: string } | undefined;
    if (!row) return;
    db.prepare(
      'UPDATE verdicts SET verdict = ?, stability = ?, score = ?, confidence = ?, payload_json = ? WHERE id = ?'
    ).run(
      verdict.verdict,
      verdict.stability,
      verdict.score,
      verdict.confidence,
      JSON.stringify({ ...verdict, id: row.id }),
      row.id
    );
  },

  listForUser(userId: string): IdeaRecord[] {
    const rows = db
      .prepare('SELECT * FROM ideas WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<{
      id: string;
      user_id: string;
      title: string;
      source: 'own' | 'generated';
      niche: string;
      created_at: string;
    }>;

    return rows.map((r) => {
      const latestVer = db
        .prepare('SELECT version, payload_json FROM verdicts WHERE idea_id = ? ORDER BY version DESC, created_at DESC LIMIT 1')
        .get(r.id) as { version: number; payload_json: string } | undefined;

      return {
        ...r,
        latest_version: latestVer?.version ?? 1,
        latest_verdict: latestVer ? (JSON.parse(latestVer.payload_json) as VerdictRecord) : undefined,
      };
    });
  },

  getById(ideaId: string, userId: string): IdeaRecord | null {
    const row = db
      .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ?')
      .get(ideaId, userId) as
      | {
          id: string;
          user_id: string;
          title: string;
          source: 'own' | 'generated';
          niche: string;
          created_at: string;
        }
      | undefined;
    if (!row) return null;

    const versions = this.getVersions(ideaId);
    const latest = versions[versions.length - 1];
    return {
      ...row,
      latest_version: latest?.version ?? 1,
      latest_verdict: latest?.verdict,
      versions,
    };
  },

  getVersions(ideaId: string): IdeaVersionRecord[] {
    const rows = db
      .prepare('SELECT * FROM idea_versions WHERE idea_id = ? ORDER BY version ASC')
      .all(ideaId) as Array<{
      id: string;
      idea_id: string;
      version: number;
      text: string;
      submission_json: string;
      change_note: string | null;
      created_at: string;
    }>;

    return rows.map((v) => {
      const verdictRow = db
        .prepare('SELECT payload_json FROM verdicts WHERE version_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(v.id) as { payload_json: string } | undefined;

      return {
        id: v.id,
        idea_id: v.idea_id,
        version: v.version,
        text: v.text,
        submission: JSON.parse(v.submission_json) as IdeaSubmission,
        change_note: v.change_note ?? undefined,
        created_at: v.created_at,
        verdict: verdictRow ? (JSON.parse(verdictRow.payload_json) as VerdictRecord) : undefined,
      };
    });
  },
};

export const cardRepo = {
  count(): number {
    const row = db.prepare('SELECT COUNT(*) as c FROM cards').get() as { c: number };
    return row.c;
  },

  listAll(): IdeaCard[] {
    const rows = db.prepare('SELECT * FROM cards ORDER BY published_at DESC').all() as Array<{
      id: string;
      name: string;
      summary: string;
      problem: string;
      customer: string;
      niche_tags_json: string;
      stage: IdeaCard['stage'];
      funding_usd: number;
      source: IdeaCard['source'];
      url: string;
      published_at: string;
      fetched_at: string;
      text: string;
      is_seed: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      summary: r.summary,
      problem: r.problem,
      customer: r.customer,
      niche_tags: JSON.parse(r.niche_tags_json),
      stage: r.stage,
      funding_usd: r.funding_usd,
      source: r.source,
      url: r.url,
      published_at: r.published_at,
      fetched_at: r.fetched_at,
      text: r.text,
      is_seed: r.is_seed === 1,
    }));
  },

  upsertCardWithChunks(card: IdeaCard): { added: boolean } {
    const exists = db
      .prepare('SELECT id FROM cards WHERE id = ? OR (url = ? AND name = ?)')
      .get(card.id, card.url, card.name);
    if (exists) return { added: false };

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO cards (id, name, summary, problem, customer, niche_tags_json, stage, funding_usd, source, url, published_at, fetched_at, text, is_seed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        card.id,
        card.name,
        card.summary,
        card.problem,
        card.customer,
        JSON.stringify(card.niche_tags),
        card.stage,
        card.funding_usd,
        card.source,
        card.url,
        card.published_at,
        card.fetched_at,
        card.text,
        card.is_seed ? 1 : 0
      );

      db.prepare(
        'INSERT INTO card_sources (id, card_id, platform, url, fetched_at) VALUES (?, ?, ?, ?, ?)'
      ).run(`cs_${crypto.randomBytes(5).toString('hex')}`, card.id, card.source, card.url, card.fetched_at);

      // Split into deterministic chunks preserving card_id (c0 = summary+problem, c1 = full text)
      const chunks = [
        { id: `${card.id}#c0`, quote: `${card.name}: ${card.summary} Problem: ${card.problem}` },
        { id: `${card.id}#c1`, quote: card.text.slice(0, 480) },
      ];
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO chunks (chunk_id, card_id, quote, embedding_json, published_at) VALUES (?, ?, ?, NULL, ?)'
      );
      for (const ch of chunks) {
        stmt.run(ch.id, card.id, ch.quote, card.published_at);
      }
    });

    tx();
    return { added: true };
  },

  recordIngestionRun(source: string, added: number, dropped: number, injectionsBlocked: number, status = 'completed') {
    const runId = `ing_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare(
      'INSERT INTO ingestion_runs (run_id, source, added, dropped, injections_blocked, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(runId, source, added, dropped, injectionsBlocked, status, new Date().toISOString());
    return runId;
  },

  listIngestionRuns() {
    return db
      .prepare('SELECT * FROM ingestion_runs ORDER BY created_at DESC LIMIT 20')
      .all();
  },
};

export const traceRepo = {
  appendTraceJsonl(record: TraceRecord) {
    const filePath = path.join(TRACES_DIR, `${record.run_id.replace(/[^a-zA-Z0-9_-]/g, '')}.jsonl`);
    fs.appendFileSync(filePath, JSON.stringify(record) + '\n', 'utf-8');
  },

  readTraceJsonl(runId: string): TraceRecord[] {
    const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, '');
    const filePath = path.join(TRACES_DIR, `${safeId}.jsonl`);
    if (!fs.existsSync(filePath)) return [];
    return fs
      .readFileSync(filePath, 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TraceRecord);
  },

  upsertTraceIndex(
    runId: string,
    userId: string,
    workflow: string,
    costUsd: number,
    latencyMs: number,
    status: string,
    steps: number,
    fallbackCount = 0,
    cacheHits = 0
  ) {
    db.prepare(
      `INSERT INTO traces_index (run_id, user_id, workflow, cost_usd, latency_ms, status, steps, fallback_count, cache_hits, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET
         cost_usd = excluded.cost_usd,
         latency_ms = excluded.latency_ms,
         status = excluded.status,
         steps = excluded.steps,
         fallback_count = excluded.fallback_count,
         cache_hits = excluded.cache_hits`
    ).run(runId, userId, workflow, costUsd, latencyMs, status, steps, fallbackCount, cacheHits, new Date().toISOString());
  },

  recordApproval(runId: string, userId: string, action: string, decision: 'approved' | 'declined', estimatedCostUsd: number) {
    db.prepare(
      'INSERT INTO approvals (id, run_id, user_id, action, decision, estimated_cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(`apr_${crypto.randomBytes(4).toString('hex')}`, runId, userId, action, decision, estimatedCostUsd, new Date().toISOString());
  },
};

// Seed initial KB cards + demo student account on first boot
export function initializeSeedData() {
  if (cardRepo.count() === 0) {
    let added = 0;
    for (const card of SEED_CARDS) {
      const res = cardRepo.upsertCardWithChunks(card);
      if (res.added) added++;
    }
    cardRepo.recordIngestionRun('initial_snapshot_seed', added, 0, 0, 'completed');
  }

  // Seed a demo student account for instant exploration (passwords hashed with scrypt)
  const demoEmail = 'student@fast.edu.pk';
  if (!userRepo.findByEmail(demoEmail)) {
    userRepo.create(demoEmail, 'Ayesha Khan', 'student123');
  }
}

initializeSeedData();
