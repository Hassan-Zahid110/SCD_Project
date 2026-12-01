import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { PROMPT_REGISTRY, RUBRICS } from './rubrics/index.ts';
import type { DimensionName } from './src/types/schemas.ts';
import { scoreSingleDimension } from './server/modules/m10_scoring_model.ts';
import { evaluateVerdict, loadVerdictConfig } from './server/modules/m11_verdict_engine.ts';
import { verifyClaimAgainstEvidence } from './server/modules/m12_critic.ts';
import {
  formatPrometheusMetrics,
  generateDriftReport,
  getAgentOpsSummary,
  replayStoredRun,
  runEvaluationHarness,
} from './server/modules/m13_agentops.ts';
import {
  cardRepo,
  createSessionToken,
  ideaRepo,
  profileRepo,
  traceRepo,
  userRepo,
  verdictCache,
  verifyPassword,
  verifySessionToken,
} from './server/modules/m2_store.ts';
import {
  getRunState,
  runChallengeOnIdea,
  runWhatIfNewVersion,
  startDiscoverRun,
  startValidateRun,
  submitApprovalDecision,
  submitClarificationAnswers,
  subscribeRunEvents,
} from './server/modules/m3_orchestrator.ts';
import { runAllScouts } from './server/modules/m4_scouts.ts';
import { getAllowedDomains, m5Fetch, toolMetrics } from './server/modules/m5_tool_layer.ts';
import {
  evaluateRetrievalQuality,
  getKnowledgeBaseStats,
  searchKnowledgeBase,
} from './server/modules/m6_knowledge_base.ts';
import { analyzeNiches } from './server/modules/m7_niche_analyst.ts';

interface AuthRequest extends Request {
  user?: { id: string; email: string; name: string };
}

// Simple per-IP sliding window rate limiter for M1 API Gateway
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(maxPerMin = 120) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'local';
    const now = Date.now();
    const bucket = rateLimitBuckets.get(ip);
    if (!bucket || bucket.resetAt < now) {
      rateLimitBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxPerMin) {
      return res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment.' });
    }
    return next();
  };
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const rawToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : queryToken;

  if (!rawToken) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const verified = verifySessionToken(rawToken);
  if (!verified) {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }
  req.user = { id: verified.sub, email: verified.email, name: verified.name };
  return next();
}

// Zod validation schemas for M1 Gateway
const RegisterSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(6).max(128),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const ProfileSchema = z.object({
  skills: z.array(z.string().min(1).max(40)).min(1).max(20),
  hours_per_week: z.number().int().min(1).max(80),
  weeks_available: z.number().int().min(1).max(52),
  team_size: z.number().int().min(1).max(10),
  compute: z.enum(['laptop', 'free_gpu', 'paid']),
  goal: z.enum(['startup', 'portfolio', 'course_project']),
  interests: z.array(z.string().min(1).max(40)).min(1).max(15),
});

const ValidateSchema = z.object({
  title: z.string().min(3).max(160),
  summary: z.string().min(10).max(600),
  problem: z.string().min(8).max(1000),
  customer: z.string().min(3).max(300),
  solution: z.string().max(1200).optional(),
  niche: z.string().max(80).optional(),
  estimated_hours: z.number().min(5).max(5000).optional(),
  deep_search: z.boolean().optional(),
  skip_clarify: z.boolean().optional(),
});

const DiscoverSchema = z.object({
  niche: z.string().max(80).optional(),
  prompt: z.string().max(500).optional(),
  deep_search: z.boolean().optional(),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimiter(180));

  // --- Health & Readiness Probes (Mandatory on every service per Section 3) ---
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'idea-generator-gateway', ts: new Date().toISOString() });
  });

  app.get('/api/ready', (_req, res) => {
    try {
      const cards = cardRepo.count();
      res.json({
        ready: true,
        db: 'connected',
        kb_cards: cards,
        ai_configured: Boolean(process.env.GEMINI_API_KEY),
      });
    } catch {
      res.status(503).json({ ready: false, db: 'unavailable' });
    }
  });

  // --- M1 Public Auth Endpoints ---
  app.post('/api/auth/register', (req, res) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid registration input', details: parsed.error.flatten() });
    }
    const existing = userRepo.findByEmail(parsed.data.email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const user = userRepo.create(parsed.data.email, parsed.data.name, parsed.data.password);
    const token = createSessionToken(user);
    const profile = profileRepo.get(user.id);
    return res.status(201).json({ token, user, profile });
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid email or password format.' });
    }
    const found = userRepo.findByEmail(parsed.data.email);
    if (!found || !verifyPassword(parsed.data.password, found.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = { id: found.id, email: found.email, name: found.name, created_at: found.created_at };
    const token = createSessionToken(user);
    const profile = profileRepo.get(user.id);
    return res.json({ token, user, profile });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    const user = userRepo.findById(req.user!.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const profile = profileRepo.get(user.id);
    return res.json({ user, profile });
  });

  // --- M2 Student Profile Endpoints ---
  app.get('/api/profile', requireAuth, (req: AuthRequest, res) => {
    return res.json(profileRepo.get(req.user!.id));
  });

  app.put('/api/profile', requireAuth, (req: AuthRequest, res) => {
    const parsed = ProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid profile values', details: parsed.error.flatten() });
    }
    const updated = profileRepo.upsert({ user_id: req.user!.id, ...parsed.data });
    return res.json(updated);
  });

  // --- M3 Discover & Validate Orchestrator Endpoints ---
  app.post('/api/discover', requireAuth, (req: AuthRequest, res) => {
    const parsed = DiscoverSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid discover parameters' });
    }
    const run = startDiscoverRun(req.user!.id, {
      niche: parsed.data.niche,
      prompt: parsed.data.prompt,
      deepSearch: parsed.data.deep_search,
    });
    return res.status(202).json({ run_id: run.id, status: run.status });
  });

  app.post('/api/validate', requireAuth, (req: AuthRequest, res) => {
    const parsed = ValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid idea submission', details: parsed.error.flatten() });
    }
    const run = startValidateRun(
      req.user!.id,
      {
        title: parsed.data.title,
        summary: parsed.data.summary,
        problem: parsed.data.problem,
        customer: parsed.data.customer,
        solution: parsed.data.solution,
        niche: parsed.data.niche,
        estimated_hours: parsed.data.estimated_hours,
      },
      { deepSearch: parsed.data.deep_search, skipClarify: parsed.data.skip_clarify }
    );
    return res.status(202).json({ run_id: run.id, status: run.status });
  });

  app.get('/api/runs/:id', requireAuth, (req: AuthRequest, res) => {
    const state = getRunState(req.params.id, req.user!.id);
    if (!state) return res.status(404).json({ error: 'Run not found' });
    return res.json(state);
  });

  // Live SSE stream for Real-Time Agent Activity (U3)
  app.get('/api/runs/:id/events', requireAuth, (req: AuthRequest, res) => {
    const state = getRunState(req.params.id, req.user!.id);
    if (!state) return res.status(404).json({ error: 'Run not found' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Send immediate snapshot
    send(state);

    if (state.status === 'completed' || state.status === 'failed' || state.status === 'budget_stopped') {
      res.end();
      return;
    }

    const unsubscribe = subscribeRunEvents(req.params.id, req.user!.id, (nextState) => {
      send(nextState);
      if (
        nextState.status === 'completed' ||
        nextState.status === 'failed' ||
        nextState.status === 'budget_stopped'
      ) {
        unsubscribe?.();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe?.();
    });
  });

  app.post('/api/runs/:id/answer', requireAuth, (req: AuthRequest, res) => {
    const answers = req.body?.answers;
    if (!answers || typeof answers !== 'object') {
      return res.status(400).json({ error: 'answers object is required' });
    }
    const ok = submitClarificationAnswers(req.params.id, req.user!.id, answers);
    if (!ok) return res.status(400).json({ error: 'Run is not awaiting clarification' });
    return res.json({ status: 'resumed' });
  });

  app.post('/api/runs/:id/approve', requireAuth, (req: AuthRequest, res) => {
    const approved = Boolean(req.body?.approved);
    const ok = submitApprovalDecision(req.params.id, req.user!.id, approved);
    if (!ok) return res.status(400).json({ error: 'Run is not awaiting approval' });
    return res.json({ status: 'resumed', approved });
  });

  // --- Idea History, Versions, Challenge, What-If & Compare (U6–U9) ---
  app.get('/api/ideas', requireAuth, (req: AuthRequest, res) => {
    return res.json({ ideas: ideaRepo.listForUser(req.user!.id) });
  });

  app.get('/api/ideas/:id', requireAuth, (req: AuthRequest, res) => {
    const idea = ideaRepo.getById(req.params.id, req.user!.id);
    if (!idea) return res.status(404).json({ error: 'Idea not found' });
    return res.json(idea);
  });

  app.get('/api/ideas/:id/versions', requireAuth, (req: AuthRequest, res) => {
    const idea = ideaRepo.getById(req.params.id, req.user!.id);
    if (!idea) return res.status(404).json({ error: 'Idea not found' });
    return res.json({ idea_id: idea.id, versions: idea.versions ?? [] });
  });

  app.post('/api/ideas/:id/challenge', requireAuth, async (req: AuthRequest, res) => {
    const dimension = req.body?.dimension as DimensionName;
    const objection = typeof req.body?.objection === 'string' ? req.body.objection : undefined;
    if (!dimension) return res.status(400).json({ error: 'dimension is required' });
    try {
      const result = await runChallengeOnIdea(req.user!.id, req.params.id, dimension, objection);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ideas/:id/whatif', requireAuth, async (req: AuthRequest, res) => {
    const change = typeof req.body?.change === 'string' ? req.body.change.trim() : '';
    const dimension = req.body?.dimension as DimensionName | undefined;
    if (!change) return res.status(400).json({ error: 'change description is required' });
    try {
      const result = await runWhatIfNewVersion(req.user!.id, req.params.id, change, dimension);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/compare', requireAuth, (req: AuthRequest, res) => {
    const idA = String(req.query.a ?? '');
    const idB = String(req.query.b ?? '');
    const ideaA = ideaRepo.getById(idA, req.user!.id);
    const ideaB = ideaRepo.getById(idB, req.user!.id);
    if (!ideaA || !ideaB) {
      return res.status(404).json({ error: 'Both idea IDs must belong to your account.' });
    }
    return res.json({ a: ideaA, b: ideaB });
  });

  // --- M4, M5, M6, M7 Knowledge Base & Niche Analytics ---
  app.get('/api/kb/stats', requireAuth, (_req, res) => {
    return res.json({
      stats: getKnowledgeBaseStats(),
      niches: analyzeNiches(),
      allowed_domains: getAllowedDomains(),
      tool_metrics: toolMetrics,
    });
  });

  app.get('/api/kb/cards', requireAuth, (req, res) => {
    const source = String(req.query.source ?? 'all');
    const q = String(req.query.q ?? '').toLowerCase().trim();
    let cards = cardRepo.listAll();
    if (source !== 'all') cards = cards.filter((c) => c.source === source);
    if (q) {
      cards = cards.filter((c) =>
        `${c.name} ${c.summary} ${c.problem} ${c.niche_tags.join(' ')}`.toLowerCase().includes(q)
      );
    }
    return res.json({ cards: cards.slice(0, 80), total: cards.length });
  });

  app.post('/api/kb/search', requireAuth, async (req, res) => {
    const query = String(req.body?.query ?? '').trim();
    if (!query) return res.status(400).json({ error: 'query is required' });
    const results = await searchKnowledgeBase(query, {
      source: req.body?.source,
      niche: req.body?.niche,
      since_date: req.body?.since_date,
      top_k: Number(req.body?.top_k ?? 6),
    });
    return res.json(results);
  });

  app.post('/api/kb/scout', requireAuth, async (req, res) => {
    const topic = String(req.body?.topic ?? 'developer tools AI').trim();
    const results = await runAllScouts(topic);
    return res.json({ results, stats: getKnowledgeBaseStats() });
  });

  app.post('/api/kb/evaluate', requireAuth, async (_req, res) => {
    const report = await evaluateRetrievalQuality();
    return res.json(report);
  });

  // --- M13 AgenticOps, Traces, Replay, Drift, Eval Harness, Config & Metrics ---
  app.get('/api/agentops/summary', requireAuth, (_req, res) => {
    return res.json({
      summary: getAgentOpsSummary(),
      verdict_cache: verdictCache.stats(),
      rubrics: Object.values(RUBRICS),
      prompts: Object.values(PROMPT_REGISTRY),
      config: loadVerdictConfig(),
    });
  });

  app.get('/api/agentops/runs/:id/trace', requireAuth, (req, res) => {
    const traces = traceRepo.readTraceJsonl(req.params.id);
    return res.json({ run_id: req.params.id, traces });
  });

  app.post('/api/agentops/replay/:id', requireAuth, (req, res) => {
    const replayed = replayStoredRun(req.params.id);
    if (!replayed) return res.status(404).json({ error: 'No trace JSONL found for this run ID' });
    return res.json(replayed);
  });

  app.post('/api/agentops/evaluate', requireAuth, (_req, res) => {
    return res.json(runEvaluationHarness());
  });

  app.get('/api/agentops/drift', requireAuth, (_req, res) => {
    return res.json(generateDriftReport());
  });

  app.get('/api/metrics', (req, res) => {
    if (req.headers.accept?.includes('application/json')) {
      return res.json(getAgentOpsSummary());
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4');
    return res.send(formatPrometheusMetrics());
  });

  // --- Internal Microservice Contract Endpoints (Section 3 of Project_Guide.pdf) ---
  app.post('/api/internal/fetch', requireAuth, async (req, res) => {
    const url = String(req.body?.url ?? '');
    const result = await m5Fetch(url);
    return res.status(result.ok ? 200 : result.status).json(result);
  });

  app.post('/api/internal/search', requireAuth, async (req, res) => {
    const query = String(req.body?.query ?? '');
    const result = await searchKnowledgeBase(query, req.body?.filters ?? {});
    return res.json(result);
  });

  app.post('/api/internal/score', requireAuth, async (req, res) => {
    try {
      const result = await scoreSingleDimension(req.body);
      return res.json(result.score);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/internal/verdict', requireAuth, (req, res) => {
    try {
      const result = evaluateVerdict(req.body);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/internal/check', requireAuth, async (req, res) => {
    try {
      const result = await verifyClaimAgainstEvidence(
        String(req.body?.claim ?? ''),
        Array.isArray(req.body?.evidence_ids) ? req.body.evidence_ids : [],
        Array.isArray(req.body?.evidence) ? req.body.evidence : []
      );
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Deterministic preview endpoint for public landing page worked-example simulator
  app.post('/api/public/simulate-verdict', (req, res) => {
    try {
      const result = evaluateVerdict(req.body);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Mount Vite Middleware (dev) or static dist/ (prod) ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT ?? 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Idea Generator Go/No-Go server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
