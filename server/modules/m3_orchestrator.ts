import crypto from 'crypto';
import { EventEmitter } from 'events';
import { RUBRIC_BUNDLE_VERSION } from '../../rubrics/index.ts';
import type {
  ChallengeResult,
  ClarifyingQuestion,
  DimensionName,
  EvidenceItem,
  IdeaSubmission,
  RunBudget,
  RunState,
  StudentProfile,
  TraceRecord,
  VerdictRecord,
} from '../../src/types/schemas.ts';
import { generateStructuredJSON, runGoogleSearchGrounding, ThinkingLevel, Type } from '../lib/gemini.ts';
import {
  applyChallengePenalty,
  evaluateVerdict,
  loadVerdictConfig,
} from './m11_verdict_engine.ts';
import { checkUserInputSafety, verifyClaimAgainstEvidence } from './m12_critic.ts';
import { cardRepo, hashProfile, ideaRepo, profileRepo, traceRepo, verdictCache } from './m2_store.ts';
import { scoutGitHub, scoutHackerNews } from './m4_scouts.ts';
import { getEvidenceByIds, searchKnowledgeBase } from './m6_knowledge_base.ts';
import { selectNichesForProfile } from './m7_niche_analyst.ts';
import { runIdeationDebate } from './m8_ideation.ts';
import { runParallelValidationScorers } from './m9_validators.ts';

interface InternalRunContext {
  state: RunState;
  emitter: EventEmitter;
  profile: StudentProfile;
  submission?: IdeaSubmission;
  requestedNiche?: string;
  userPrompt?: string;
  deepSearchRequested: boolean;
  deepSearchApproved?: boolean;
  clarificationAnswers?: Record<string, string>;
  stepCounter: number;
  startTime: number;
  fallbackCount: number;
  cacheHits: number;
  waitingResolver?: (payload: unknown) => void;
}

const activeRuns = new Map<string, InternalRunContext>();

function defaultBudget(): RunBudget {
  return {
    max_cost_usd: Number(process.env.BUDGET_MAX_COST_USD ?? 0.25),
    max_tokens: Number(process.env.BUDGET_MAX_TOKENS ?? 60000),
    max_steps: Number(process.env.BUDGET_MAX_STEPS ?? 40),
    max_pages: Number(process.env.BUDGET_MAX_PAGES ?? 12),
    used_cost_usd: 0,
    used_tokens: 0,
    used_steps: 0,
    used_pages: 0,
  };
}

function emitUpdate(ctx: InternalRunContext) {
  ctx.state.updated_at = new Date().toISOString();
  ctx.emitter.emit('update', ctx.state);
}

function addTrace(
  ctx: InternalRunContext,
  partial: Omit<TraceRecord, 'run_id' | 'step_id' | 'ts'>
): TraceRecord {
  ctx.stepCounter += 1;
  const record: TraceRecord = {
    run_id: ctx.state.id,
    step_id: ctx.stepCounter,
    ts: new Date().toISOString(),
    ...partial,
  };
  ctx.state.traces.push(record);
  ctx.state.budget.used_steps += 1;
  ctx.state.budget.used_tokens += record.tokens_in + record.tokens_out;
  ctx.state.budget.used_cost_usd = Number((ctx.state.budget.used_cost_usd + record.cost_usd).toFixed(6));
  if (record.cache_hit) ctx.cacheHits += 1;

  traceRepo.appendTraceJsonl(record);
  emitUpdate(ctx);
  return record;
}

function checkBudgetExceeded(ctx: InternalRunContext): string | null {
  const b = ctx.state.budget;
  if (b.used_cost_usd > b.max_cost_usd) return `Cost budget exceeded ($${b.used_cost_usd.toFixed(4)} > $${b.max_cost_usd})`;
  if (b.used_tokens > b.max_tokens) return `Token budget exceeded (${b.used_tokens} > ${b.max_tokens})`;
  if (b.used_steps > b.max_steps) return `Step budget exceeded (${b.used_steps} > ${b.max_steps})`;
  return null;
}

export function getRunState(runId: string, userId: string): RunState | null {
  const ctx = activeRuns.get(runId);
  if (!ctx || ctx.state.user_id !== userId) return null;
  return ctx.state;
}

export function subscribeRunEvents(
  runId: string,
  userId: string,
  onEvent: (state: RunState) => void
): (() => void) | null {
  const ctx = activeRuns.get(runId);
  if (!ctx || ctx.state.user_id !== userId) return null;
  ctx.emitter.on('update', onEvent);
  return () => ctx.emitter.off('update', onEvent);
}

export function submitClarificationAnswers(
  runId: string,
  userId: string,
  answers: Record<string, string>
): boolean {
  const ctx = activeRuns.get(runId);
  if (!ctx || ctx.state.user_id !== userId || ctx.state.status !== 'awaiting_clarification') {
    return false;
  }
  ctx.clarificationAnswers = answers;
  if (ctx.waitingResolver) {
    const resolve = ctx.waitingResolver;
    ctx.waitingResolver = undefined;
    resolve(answers);
  }
  return true;
}

export function submitApprovalDecision(
  runId: string,
  userId: string,
  approved: boolean
): boolean {
  const ctx = activeRuns.get(runId);
  if (!ctx || ctx.state.user_id !== userId || ctx.state.status !== 'awaiting_approval') {
    return false;
  }
  const action = ctx.state.approval_request?.action ?? 'deep_web_search';
  const estCost = ctx.state.approval_request?.estimated_cost_usd ?? 0.015;
  traceRepo.recordApproval(runId, userId, action, approved ? 'approved' : 'declined', estCost);
  ctx.deepSearchApproved = approved;
  if (ctx.waitingResolver) {
    const resolve = ctx.waitingResolver;
    ctx.waitingResolver = undefined;
    resolve(approved);
  }
  return true;
}

async function performDeepSearchAndIngest(
  ctx: InternalRunContext,
  query: string,
  parentStep: number
): Promise<EvidenceItem[]> {
  ctx.state.current_agent = 'm4_scouts_&_grounding';
  ctx.state.current_step = 'Running approved deep web search (M5 Scouts + Search Grounding)';
  emitUpdate(ctx);

  const collected: EvidenceItem[] = [];
  const start = Date.now();

  // 1. Live official API scouts via M5 Tool Layer (HN + GitHub)
  const [hn, gh] = await Promise.all([scoutHackerNews(query, 4), scoutGitHub(query, 3)]);
  ctx.state.budget.used_pages += hn.fetched + gh.fetched;

  addTrace(ctx, {
    parent_step: parentStep,
    agent: 'm4_scouts',
    kind: 'tool_call',
    tool: 'm5_fetch_hn_github',
    input: query,
    output: `Fetched ${hn.fetched} HN + ${gh.fetched} GitHub items (${hn.added + gh.added} new cards, ${hn.injections_blocked + gh.injections_blocked} injections blocked)`,
    tokens_in: 0,
    tokens_out: 0,
    cost_usd: 0,
    latency_ms: Date.now() - start,
    retries: 0,
    model: 'm5-tool-layer',
    cache_hit: false,
    error: hn.error && gh.error ? `${hn.error}; ${gh.error}` : null,
  });

  // 2. Gemini Google Search Grounding for fresh external web evidence
  try {
    const web = await runGoogleSearchGrounding(query);
    const now = new Date().toISOString();
    for (let i = 0; i < Math.min(3, web.sources.length); i++) {
      const src = web.sources[i];
      const cardId = `card_web_${crypto.createHash('md5').update(src.uri).digest('hex').slice(0, 8)}`;
      cardRepo.upsertCardWithChunks({
        id: cardId,
        name: src.title.slice(0, 120),
        summary: web.summary.slice(0, 180),
        problem: web.summary.slice(0, 260),
        customer: 'Target users referenced in web research',
        niche_tags: ['web-research'],
        stage: 'launched',
        funding_usd: 0,
        source: 'web_search',
        url: src.uri,
        published_at: now.slice(0, 10),
        fetched_at: now.slice(0, 10),
        text: web.summary.slice(0, 900),
        is_seed: false,
      });
      collected.push({
        evidence_id: `${cardId}#c0`,
        card_id: cardId,
        quote: `${src.title}: ${web.summary.slice(0, 220)}`,
        source: 'web_search',
        url: src.uri,
        retrieved_at: now,
        card_name: src.title,
      });
    }

    addTrace(ctx, {
      parent_step: parentStep,
      agent: 'm4_web_grounding',
      kind: 'llm_call',
      tool: 'google_search_grounding',
      input: query,
      output: `Grounded ${web.sources.length} live web URLs into M6 KB`,
      tokens_in: web.tokensIn,
      tokens_out: web.tokensOut,
      cost_usd: web.costUsd,
      latency_ms: web.latencyMs,
      retries: 0,
      model: 'gemini-4-hydrogen',
      cache_hit: false,
      error: null,
    });
  } catch (err) {
    addTrace(ctx, {
      parent_step: parentStep,
      agent: 'm4_web_grounding',
      kind: 'tool_call',
      tool: 'google_search_grounding',
      input: query,
      output: 'Web grounding skipped due to upstream error',
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - start,
      retries: 0,
      model: 'gemini-4-hydrogen',
      cache_hit: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return collected;
}

/**
 * Start VALIDATE workflow (8-step state machine from Project.pdf Figure 3)
 */
export function startValidateRun(
  userId: string,
  submission: IdeaSubmission,
  options?: { deepSearch?: boolean; skipClarify?: boolean }
): RunState {
  const runId = `run_${crypto.randomBytes(5).toString('hex')}`;
  const profile = profileRepo.get(userId);
  const now = new Date().toISOString();

  const state: RunState = {
    id: runId,
    user_id: userId,
    workflow: 'validate',
    status: 'running',
    current_step: 'Step 1/8: Intake & Input Safety Guardrail (M12)',
    current_agent: 'm12_input_rail',
    progress_pct: 5,
    budget: defaultBudget(),
    traces: [],
    created_at: now,
    updated_at: now,
  };

  const ctx: InternalRunContext = {
    state,
    emitter: new EventEmitter(),
    profile,
    submission: { ...submission },
    deepSearchRequested: Boolean(options?.deepSearch),
    stepCounter: 0,
    startTime: Date.now(),
    fallbackCount: 0,
    cacheHits: 0,
  };

  activeRuns.set(runId, ctx);
  void executeValidateWorkflow(ctx, Boolean(options?.skipClarify));
  return state;
}

async function executeValidateWorkflow(ctx: InternalRunContext, skipClarify: boolean) {
  try {
    const sub = ctx.submission!;
    // STEP 1: Input Guardrail (M12)
    const rawBlob = `${sub.title} ${sub.summary} ${sub.problem} ${sub.customer} ${sub.solution ?? ''}`;
    const safety = checkUserInputSafety(rawBlob);
    const step1 = addTrace(ctx, {
      parent_step: null,
      agent: 'm12_input_rail',
      kind: 'guardrail',
      tool: 'prompt_injection_check',
      input: sub.title,
      output: safety.safe ? 'Input verified clean' : `Neutralized prompt injection patterns: ${safety.flags.join(', ')}`,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: 4,
      retries: 0,
      model: 'm12-sanitizer',
      cache_hit: false,
      error: null,
    });

    if (!safety.safe) {
      sub.summary = checkUserInputSafety(sub.summary).sanitizedText;
      sub.problem = checkUserInputSafety(sub.problem).sanitizedText;
    }

    // Check versioned Verdict Cache (includes profile hash + rubric version + idea text!)
    const cacheKey = verdictCache.buildKey({
      profile: hashProfile(ctx.profile),
      rubrics: RUBRIC_BUNDLE_VERSION,
      deep: ctx.deepSearchRequested ? '1' : '0',
      idea: `${sub.title}|${sub.summary}|${sub.problem}|${sub.customer}|${sub.estimated_hours ?? ''}`,
    });

    const cachedVerdict = verdictCache.get<VerdictRecord>(cacheKey);
    if (cachedVerdict && !ctx.deepSearchRequested) {
      addTrace(ctx, {
        parent_step: step1.step_id,
        agent: 'm2_cache',
        kind: 'decision',
        tool: 'verdict_cache_lookup',
        input: `key=${cacheKey} (profile+${RUBRIC_BUNDLE_VERSION})`,
        output: `CACHE HIT: ${cachedVerdict.verdict} (${cachedVerdict.score}/100)`,
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        latency_ms: 2,
        retries: 0,
        model: 'm2-ttl-cache',
        cache_hit: true,
        error: null,
      });
      const saved = ideaRepo.createIdeaWithVersion(
        ctx.state.user_id,
        sub,
        'own',
        { ...cachedVerdict, run_id: ctx.state.id, cache_hit: true }
      );
      ctx.state.status = 'completed';
      ctx.state.progress_pct = 100;
      ctx.state.current_step = 'Completed (served from versioned M2 cache)';
      ctx.state.result = { idea: saved.idea, verdict: saved.version.verdict };
      traceRepo.upsertTraceIndex(
        ctx.state.id,
        ctx.state.user_id,
        'validate',
        ctx.state.budget.used_cost_usd,
        Date.now() - ctx.startTime,
        'completed',
        ctx.state.traces.length,
        0,
        1
      );
      emitUpdate(ctx);
      return;
    }

    // STEP 1B: Smart Clarifying Questions (only if critical decision fields are vague or missing)
    const needsClarification =
      !skipClarify &&
      (sub.customer.trim().length < 12 ||
        sub.problem.trim().length < 20 ||
        !sub.estimated_hours);

    if (needsClarification) {
      ctx.state.current_agent = 'm3_clarifier';
      ctx.state.current_step = 'Checking if clarifying questions could change the verdict';
      ctx.state.progress_pct = 12;
      emitUpdate(ctx);

      const clarifyRes = await generateStructuredJSON<{ questions: ClarifyingQuestion[] }>({
        systemInstruction: `You are M3 Intake Clarifier. Ask at most 2 concise clarifying questions ONLY if missing information would materially change the Feasibility gate, Duplicate gate, or Demand score. Keep questions short and provide 2-3 clickable suggested options.`,
        prompt: `Idea: ${sub.title}\nSummary: ${sub.summary}\nProblem: ${sub.problem}\nCustomer: ${sub.customer}\nEstimated Hours: ${sub.estimated_hours ?? 'unspecified'}\nStudent Capacity: ${ctx.profile.hours_per_week * ctx.profile.weeks_available * ctx.profile.team_size}h`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  question: { type: Type.STRING },
                  why_it_matters: { type: Type.STRING },
                  target_field: { type: Type.STRING },
                  suggested_options: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['id', 'question', 'why_it_matters', 'target_field'],
              },
            },
          },
          required: ['questions'],
        },
        thinkingLevel: ThinkingLevel.LOW,
      });

      addTrace(ctx, {
        parent_step: step1.step_id,
        agent: 'm3_clarifier',
        kind: 'llm_call',
        tool: 'generate_clarifying_questions',
        input: sub.title,
        output: `Generated ${clarifyRes.data.questions.length} clarifying question(s)`,
        tokens_in: clarifyRes.tokensIn,
        tokens_out: clarifyRes.tokensOut,
        cost_usd: clarifyRes.costUsd,
        latency_ms: clarifyRes.latencyMs,
        retries: clarifyRes.retries,
        model: clarifyRes.model,
        cache_hit: false,
        error: null,
      });

      if (clarifyRes.data.questions.length > 0) {
        ctx.state.status = 'awaiting_clarification';
        ctx.state.questions = clarifyRes.data.questions.slice(0, 2);
        ctx.state.current_step = 'Awaiting your clarifying answers';
        emitUpdate(ctx);

        const answers = (await new Promise<unknown>((resolve) => {
          ctx.waitingResolver = resolve;
        })) as Record<string, string>;

        ctx.state.status = 'running';
        ctx.state.questions = undefined;
        const answerNotes: string[] = [];
        for (const [qId, ans] of Object.entries(answers)) {
          if (!ans?.trim()) continue;
          answerNotes.push(ans.trim());
          const numMatch = ans.match(/(\d{2,4})\s*h/i);
          if (numMatch && !sub.estimated_hours) {
            sub.estimated_hours = Number(numMatch[1]);
          }
        }
        if (answerNotes.length > 0) {
          sub.solution = `${sub.solution ?? ''} Clarifications: ${answerNotes.join(' | ')}`.trim();
        }
        addTrace(ctx, {
          parent_step: step1.step_id,
          agent: 'm3_clarifier',
          kind: 'decision',
          tool: 'incorporate_user_answers',
          input: JSON.stringify(answers),
          output: 'Updated idea submission with user clarifications',
          tokens_in: 0,
          tokens_out: 0,
          cost_usd: 0,
          latency_ms: 2,
          retries: 0,
          model: 'm3-orchestrator',
          cache_hit: false,
          error: null,
        });
      }
    }

    // STEP 2: Retrieve Evidence from M6 Knowledge Base (Hybrid Search)
    ctx.state.current_agent = 'm6_knowledge_base';
    ctx.state.current_step = 'Step 2/8: Hybrid RAG Search & Reranking (M6)';
    ctx.state.progress_pct = 25;
    emitUpdate(ctx);

    const searchQuery = `${sub.title} ${sub.summary} ${sub.problem} ${sub.customer} ${sub.niche ?? ''}`;
    const searchStart = Date.now();
    const kbRes = await searchKnowledgeBase(searchQuery, {
      niche: sub.niche && sub.niche !== 'general' ? sub.niche : undefined,
      top_k: 8,
    });
    let evidence: EvidenceItem[] = [...kbRes.items];

    // If niche-filtered search returned thin evidence (<3), broaden across full KB
    if (evidence.length < 3) {
      const broadRes = await searchKnowledgeBase(searchQuery, { top_k: 8 });
      const seen = new Set(evidence.map((e) => e.evidence_id));
      for (const item of broadRes.items) {
        if (!seen.has(item.evidence_id)) {
          evidence.push(item);
          seen.add(item.evidence_id);
        }
      }
    }

    const step2 = addTrace(ctx, {
      parent_step: step1.step_id,
      agent: 'm6_knowledge_base',
      kind: 'tool_call',
      tool: 'hybrid_search_rrf',
      input: searchQuery.slice(0, 140),
      output: `Retrieved ${evidence.length} chunks across ${new Set(evidence.map((e) => e.source)).size} platform(s) (embeddings=${kbRes.usedVectorEmbeddings})`,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - searchStart,
      retries: 0,
      model: kbRes.usedVectorEmbeddings ? 'gemini-embedding-2+bm25' : 'bm25+trigram-rrf',
      cache_hit: kbRes.cacheHit,
      error: null,
    });

    // STEP 2B: Approval Gate (U4) when user enabled Deep Web Search OR evidence is thin
    const uniquePlatforms = new Set(evidence.map((e) => e.source)).size;
    const uniqueSources = new Set(evidence.map((e) => e.card_id)).size;

    if (ctx.deepSearchRequested || uniqueSources < 3 || uniquePlatforms < 2) {
      ctx.state.status = 'awaiting_approval';
      ctx.state.current_agent = 'm12_approval_gate';
      ctx.state.current_step = 'Awaiting your approval for Deep External Scout & Web Grounding';
      ctx.state.progress_pct = 35;
      ctx.state.approval_request = {
        action: 'deep_web_search',
        reason: ctx.deepSearchRequested
          ? 'You enabled Deep Web Search (live M4 Hacker News + GitHub API scouting via M5 plus Gemini Google Search Grounding).'
          : `Local KB has only ${uniqueSources} source(s) across ${uniquePlatforms} platform(s) — running external scouts may satisfy the Evidence Hard Gate.`,
        estimated_cost_usd: 0.014,
        estimated_tokens: 4500,
        current_cost_usd: ctx.state.budget.used_cost_usd,
        budget_cap_usd: ctx.state.budget.max_cost_usd,
      };
      emitUpdate(ctx);

      const approved = (await new Promise<unknown>((resolve) => {
        ctx.waitingResolver = resolve;
      })) as boolean;

      ctx.state.status = 'running';
      ctx.state.approval_request = undefined;

      addTrace(ctx, {
        parent_step: step2.step_id,
        agent: 'm12_approval_gate',
        kind: 'guardrail',
        tool: 'user_cost_approval',
        input: 'deep_web_search ($0.014 est.)',
        output: approved ? 'User APPROVED deep search' : 'User DECLINED deep search — proceeding with local M6 evidence only',
        tokens_in: 0,
        tokens_out: 0,
        cost_usd: 0,
        latency_ms: 2,
        retries: 0,
        model: 'm12-approval-gate',
        cache_hit: false,
        error: null,
      });

      if (approved) {
        const extraEvidence = await performDeepSearchAndIngest(ctx, `${sub.title} ${sub.problem}`, step2.step_id);
        const refreshed = await searchKnowledgeBase(searchQuery, { top_k: 8, use_embeddings: false });
        const seen = new Set(evidence.map((e) => e.evidence_id));
        for (const item of [...extraEvidence, ...refreshed.items]) {
          if (!seen.has(item.evidence_id)) {
            evidence.push(item);
            seen.add(item.evidence_id);
          }
        }
      }
    }

    // Budget Check
    const overBudget = checkBudgetExceeded(ctx);
    if (overBudget) {
      ctx.state.status = 'budget_stopped';
      ctx.state.error = overBudget;
      emitUpdate(ctx);
      return;
    }

    // STEP 3 & 4: Run 4 Parallel Validation Scorer Groups (M9 + M10) + Computed Features
    ctx.state.current_agent = 'm9_parallel_scorers';
    ctx.state.current_step = 'Steps 3–4/8: Running 4 Validation Scorer Groups in Parallel (M9 + M10)';
    ctx.state.progress_pct = 55;
    emitUpdate(ctx);

    const validationOut = await runParallelValidationScorers(
      sub,
      ctx.profile,
      evidence.slice(0, 8),
      (groupName, trace) => {
        if (trace.fallbackUsed) ctx.fallbackCount += 1;
        addTrace(ctx, {
          parent_step: step2.step_id,
          agent: groupName,
          kind: 'llm_call',
          tool: 'm10_apply_rubric',
          input: `Scoring ${trace.dimensions.map((d) => d.dimension).join(', ')} with ${evidence.length} evidence items`,
          output: trace.dimensions.map((d) => `${d.dimension}=${d.score}/5 (conf ${d.confidence})`).join('; '),
          tokens_in: trace.tokensIn,
          tokens_out: trace.tokensOut,
          cost_usd: trace.costUsd,
          latency_ms: trace.latencyMs,
          retries: trace.retries,
          model: trace.model,
          cache_hit: false,
          error: null,
        });
      }
    );

    // STEP 5 & 6: M8 Skeptic Stress-Test + M12 Critic Audit
    ctx.state.current_agent = 'm12_critic';
    ctx.state.current_step = 'Step 6/8: Skeptic Stress-Test & M12 Critic Evidence Verification';
    ctx.state.progress_pct = 78;
    emitUpdate(ctx);

    const demandScore = validationOut.scores.find((s) => s.dimension === 'demand_pain');
    if (demandScore && demandScore.evidence_ids.length > 0 && evidence.length > 0) {
      const criticRes = await verifyClaimAgainstEvidence(
        demandScore.reason,
        demandScore.evidence_ids,
        evidence
      );
      addTrace(ctx, {
        parent_step: step2.step_id,
        agent: 'm12_critic',
        kind: 'guardrail',
        tool: 'verify_claim_evidence',
        input: demandScore.reason.slice(0, 140),
        output: criticRes.supported
          ? `Claim verified against ${criticRes.verified_evidence_ids.join(', ')}`
          : `Claim weakened: ${criticRes.reason}`,
        tokens_in: criticRes.tokensIn,
        tokens_out: criticRes.tokensOut,
        cost_usd: criticRes.costUsd,
        latency_ms: criticRes.latencyMs,
        retries: 0,
        model: criticRes.model,
        cache_hit: false,
        error: null,
      });
    }

    // STEP 5 & 7: M11 Deterministic Verdict Engine (ZERO LLM!)
    ctx.state.current_agent = 'm11_verdict_engine';
    ctx.state.current_step = 'Steps 5 & 7/8: Deterministic Verdict, Hard Gates & 14-Run Sensitivity (M11)';
    ctx.state.progress_pct = 90;
    emitUpdate(ctx);

    const engStart = Date.now();
    const ideaId = `idea_${crypto.randomBytes(5).toString('hex')}`;
    const verdict = evaluateVerdict({
      idea_id: ideaId,
      version: 1,
      run_id: ctx.state.id,
      profile: ctx.profile,
      scores: validationOut.scores,
      independent_sources: validationOut.independent_sources,
      platforms_count: validationOut.platforms_count,
      estimated_hours: validationOut.estimated_hours,
      risk_blocker: validationOut.risk_blocker,
      duplicate_product: validationOut.duplicate_product,
      evidence_items: evidence.slice(0, 8),
      config: loadVerdictConfig(),
    });

    addTrace(ctx, {
      parent_step: step2.step_id,
      agent: 'm11_verdict_engine',
      kind: 'decision',
      tool: 'deterministic_verdict_and_sensitivity',
      input: `Goal=${ctx.profile.goal}, Sources=${validationOut.independent_sources}, Platforms=${validationOut.platforms_count}, EstHours=${validationOut.estimated_hours}`,
      output: `${verdict.verdict} (${verdict.stability}) | Score=${verdict.score}/100 | Conf=${(verdict.confidence * 100).toFixed(0)}% | Sensitivity Flips=${verdict.sensitivity.flipped}/${verdict.sensitivity.runs}`,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: Date.now() - engStart,
      retries: 0,
      model: verdict.versions.engine,
      cache_hit: false,
      error: null,
    });

    // STEP 8: Persist idea, version 1, verdict, cache, and trace index
    verdictCache.set(cacheKey, verdict, 15 * 60 * 1000);
    const saved = ideaRepo.createIdeaWithVersion(ctx.state.user_id, sub, 'own', verdict);

    traceRepo.upsertTraceIndex(
      ctx.state.id,
      ctx.state.user_id,
      'validate',
      ctx.state.budget.used_cost_usd,
      Date.now() - ctx.startTime,
      'completed',
      ctx.state.traces.length,
      ctx.fallbackCount,
      ctx.cacheHits
    );

    ctx.state.status = 'completed';
    ctx.state.progress_pct = 100;
    ctx.state.current_agent = 'completed';
    ctx.state.current_step = 'Step 8/8: Verdict Card & Traces Saved';
    ctx.state.result = {
      idea: saved.idea,
      verdict: saved.version.verdict,
    };
    emitUpdate(ctx);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.state.status = 'failed';
    ctx.state.error = msg;
    ctx.state.current_step = `Failed: ${msg}`;
    traceRepo.upsertTraceIndex(
      ctx.state.id,
      ctx.state.user_id,
      'validate',
      ctx.state.budget.used_cost_usd,
      Date.now() - ctx.startTime,
      'failed',
      ctx.state.traces.length,
      ctx.fallbackCount,
      ctx.cacheHits
    );
    emitUpdate(ctx);
  }
}

/**
 * Start DISCOVER workflow (8-step multi-agent debate + validation workflow from Project.pdf Figure 2)
 */
export function startDiscoverRun(
  userId: string,
  options: { niche?: string; prompt?: string; deepSearch?: boolean }
): RunState {
  const runId = `run_${crypto.randomBytes(5).toString('hex')}`;
  const profile = profileRepo.get(userId);
  const now = new Date().toISOString();

  const state: RunState = {
    id: runId,
    user_id: userId,
    workflow: 'discover',
    status: 'running',
    current_step: 'Step 1/8: Loading Student Profile & Guardrails',
    current_agent: 'm3_orchestrator',
    progress_pct: 5,
    budget: defaultBudget(),
    debate_log: [],
    traces: [],
    created_at: now,
    updated_at: now,
  };

  const ctx: InternalRunContext = {
    state,
    emitter: new EventEmitter(),
    profile,
    requestedNiche: options.niche,
    userPrompt: options.prompt,
    deepSearchRequested: Boolean(options.deepSearch),
    stepCounter: 0,
    startTime: Date.now(),
    fallbackCount: 0,
    cacheHits: 0,
  };

  activeRuns.set(runId, ctx);
  void executeDiscoverWorkflow(ctx);
  return state;
}

async function executeDiscoverWorkflow(ctx: InternalRunContext) {
  try {
    // STEP 1: Input rail
    if (ctx.userPrompt) {
      const check = checkUserInputSafety(ctx.userPrompt);
      if (!check.safe) ctx.userPrompt = check.sanitizedText;
    }

    // STEP 2: M7 Niche & Trend Analyst selects niches matching profile
    ctx.state.current_agent = 'm7_niche_analyst';
    ctx.state.current_step = 'Step 2/8: Selecting Rising Niches & Market Gaps (M7 + M6)';
    ctx.state.progress_pct = 15;
    emitUpdate(ctx);

    const selectedNiches = selectNichesForProfile(ctx.profile, ctx.requestedNiche);
    const step2 = addTrace(ctx, {
      parent_step: null,
      agent: 'm7_niche_analyst',
      kind: 'tool_call',
      tool: 'select_niches_for_profile',
      input: `Goal=${ctx.profile.goal}, Interests=${ctx.profile.interests.join(',')}, Niche=${ctx.requestedNiche ?? 'auto'}`,
      output: `Selected niches: ${selectedNiches.map((n) => `${n.name} (${n.status}, slope=${n.trend_slope})`).join('; ')}`,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: 8,
      retries: 0,
      model: 'm7-trend-analyst',
      cache_hit: false,
      error: null,
    });

    // Optional Approval Gate for Deep Search during Discover
    if (ctx.deepSearchRequested) {
      ctx.state.status = 'awaiting_approval';
      ctx.state.current_agent = 'm12_approval_gate';
      ctx.state.current_step = 'Awaiting approval for live M4 Scouts & Web Search Grounding';
      ctx.state.approval_request = {
        action: 'discover_deep_scout',
        reason: 'Live external scouting across Hacker News, GitHub, and Web Search to refresh niche gaps before ideation.',
        estimated_cost_usd: 0.018,
        estimated_tokens: 5500,
        current_cost_usd: ctx.state.budget.used_cost_usd,
        budget_cap_usd: ctx.state.budget.max_cost_usd,
      };
      emitUpdate(ctx);

      const approved = (await new Promise<unknown>((resolve) => {
        ctx.waitingResolver = resolve;
      })) as boolean;
      ctx.state.status = 'running';
      ctx.state.approval_request = undefined;
      if (approved) {
        await performDeepSearchAndIngest(
          ctx,
          ctx.userPrompt || selectedNiches[0]?.name || 'developer tools AI',
          step2.step_id
        );
      }
    }

    // Retrieve rich M6 evidence across selected niches
    const kbQuery = `${ctx.userPrompt ?? ''} ${selectedNiches.map((n) => n.name).join(' ')} ${ctx.profile.interests.join(' ')}`;
    const kbRes = await searchKnowledgeBase(kbQuery, { top_k: 12 });
    const evidence = kbRes.items;

    addTrace(ctx, {
      parent_step: step2.step_id,
      agent: 'm6_knowledge_base',
      kind: 'tool_call',
      tool: 'hybrid_search_niche_evidence',
      input: kbQuery.slice(0, 120),
      output: `Retrieved ${evidence.length} evidence chunks across ${new Set(evidence.map((e) => e.source)).size} platforms`,
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      latency_ms: 15,
      retries: 0,
      model: 'm6-hybrid-rrf',
      cache_hit: kbRes.cacheHit,
      error: null,
    });

    // STEPS 3–6: M8 Multi-Agent Debate Loop (Ideator -> Gap Analyst -> Skeptic -> M12 Critic)
    ctx.state.current_agent = 'm8_ideation_debate';
    ctx.state.current_step = 'Steps 3–6/8: Ideator, Gap Analyst, Skeptic & Critic Debate (3 Rounds)';
    ctx.state.progress_pct = 38;
    emitUpdate(ctx);

    const debateOut = await runIdeationDebate(
      ctx.profile,
      selectedNiches,
      evidence,
      ctx.userPrompt,
      (entry) => {
        ctx.state.debate_log = [...(ctx.state.debate_log ?? []), entry];
        ctx.state.current_agent = `m8_${entry.agent}`;
        emitUpdate(ctx);
      }
    );

    for (const u of debateOut.usage) {
      addTrace(ctx, {
        parent_step: step2.step_id,
        agent: u.agent,
        kind: u.kind,
        tool: u.tool,
        input: u.input,
        output: u.output,
        tokens_in: u.tokensIn,
        tokens_out: u.tokensOut,
        cost_usd: u.costUsd,
        latency_ms: u.latencyMs,
        retries: 0,
        model: u.model,
        cache_hit: false,
        error: null,
      });
    }

    // STEP 7: Validate Survivors through M9 + M10 + M11 (Deterministic Verdict Engine)
    ctx.state.current_agent = 'm9_parallel_scorers';
    ctx.state.current_step = `Step 7/8: Validating ${debateOut.survivors.length} Surviving Ideas via M9–M11`;
    ctx.state.progress_pct = 68;
    emitUpdate(ctx);

    const discoveredIdeas: NonNullable<RunState['result']>['discovered_ideas'] = [];
    const cfg = loadVerdictConfig();

    for (let idx = 0; idx < debateOut.survivors.length; idx++) {
      const cand = debateOut.survivors[idx];
      const overBudget = checkBudgetExceeded(ctx);
      if (overBudget) break;

      ctx.state.progress_pct = Math.min(94, 68 + Math.round(((idx + 1) / debateOut.survivors.length) * 24));
      ctx.state.current_step = `Step 7/8: Validating survivor ${idx + 1}/${debateOut.survivors.length}: ${cand.submission.title}`;
      emitUpdate(ctx);

      const ideaEvidenceRes = await searchKnowledgeBase(
        `${cand.submission.title} ${cand.submission.problem} ${cand.submission.niche ?? ''}`,
        { top_k: 7, use_embeddings: false }
      );
      const mergedEv = [...ideaEvidenceRes.items];
      const seen = new Set(mergedEv.map((e) => e.evidence_id));
      for (const e of evidence) {
        if (cand.gap_evidence_ids.includes(e.evidence_id) && !seen.has(e.evidence_id)) {
          mergedEv.unshift(e);
          seen.add(e.evidence_id);
        }
      }

      const valOut = await runParallelValidationScorers(
        cand.submission,
        ctx.profile,
        mergedEv.slice(0, 7)
      );

      for (const tr of valOut.traces) {
        if (tr.fallbackUsed) ctx.fallbackCount += 1;
        addTrace(ctx, {
          parent_step: step2.step_id,
          agent: tr.agent,
          kind: 'llm_call',
          tool: `score_survivor_${idx + 1}`,
          input: cand.submission.title,
          output: tr.dimensions.map((d) => `${d.dimension}=${d.score}`).join(', '),
          tokens_in: tr.tokensIn,
          tokens_out: tr.tokensOut,
          cost_usd: tr.costUsd,
          latency_ms: tr.latencyMs,
          retries: tr.retries,
          model: tr.model,
          cache_hit: false,
          error: null,
        });
      }

      const ideaId = `idea_${crypto.randomBytes(5).toString('hex')}`;
      const verdict = evaluateVerdict({
        idea_id: ideaId,
        version: 1,
        run_id: ctx.state.id,
        profile: ctx.profile,
        scores: valOut.scores,
        independent_sources: valOut.independent_sources,
        platforms_count: valOut.platforms_count,
        estimated_hours: valOut.estimated_hours,
        risk_blocker: valOut.risk_blocker,
        duplicate_product: valOut.duplicate_product,
        evidence_items: mergedEv.slice(0, 7),
        config: cfg,
      });

      const saved = ideaRepo.createIdeaWithVersion(
        ctx.state.user_id,
        cand.submission,
        'generated',
        verdict
      );

      discoveredIdeas.push({
        idea: saved.idea,
        verdict: saved.version.verdict!,
        profile_fit_reason: cand.profile_fit_reason,
        submission: cand.submission,
      });
    }

    // STEP 8: Rank strictly by deterministic Verdict priority (GO > PIVOT > INSUFFICIENT_EVIDENCE > NO-GO), then weighted score
    const verdictRank: Record<string, number> = {
      GO: 4,
      PIVOT: 3,
      INSUFFICIENT_EVIDENCE: 2,
      'NO-GO': 1,
    };
    discoveredIdeas.sort(
      (a, b) =>
        (verdictRank[b.verdict.verdict] ?? 0) - (verdictRank[a.verdict.verdict] ?? 0) ||
        b.verdict.score - a.verdict.score
    );

    traceRepo.upsertTraceIndex(
      ctx.state.id,
      ctx.state.user_id,
      'discover',
      ctx.state.budget.used_cost_usd,
      Date.now() - ctx.startTime,
      'completed',
      ctx.state.traces.length,
      ctx.fallbackCount,
      ctx.cacheHits
    );

    ctx.state.status = 'completed';
    ctx.state.progress_pct = 100;
    ctx.state.current_agent = 'completed';
    ctx.state.current_step = `Step 8/8: Ranked ${discoveredIdeas.length} Validated Ideas (${debateOut.dropped.length} Defeated in Debate)`;
    ctx.state.result = {
      discovered_ideas: discoveredIdeas,
      dropped_ideas: debateOut.dropped,
      niches_selected: selectedNiches.map((n) => ({
        id: n.id,
        name: n.name,
        trend: n.status,
        trend_slope: n.trend_slope,
        gaps: n.gaps,
      })),
    };
    emitUpdate(ctx);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.state.status = 'failed';
    ctx.state.error = msg;
    traceRepo.upsertTraceIndex(
      ctx.state.id,
      ctx.state.user_id,
      'discover',
      ctx.state.budget.used_cost_usd,
      Date.now() - ctx.startTime,
      'failed',
      ctx.state.traces.length,
      ctx.fallbackCount,
      ctx.cacheHits
    );
    emitUpdate(ctx);
  }
}

/**
 * U8 Challenge Mechanism (`POST /api/ideas/:id/challenge`):
 * M8 Skeptic + M12 Critic audit the user's challenge against real M6 evidence.
 * If supported, M11 deterministically lowers dimension score by 0.5 (max 1.0) & conf by 0.1 and recomputes the verdict.
 */
export async function runChallengeOnIdea(
  userId: string,
  ideaId: string,
  dimension: DimensionName,
  userObjection?: string
): Promise<ChallengeResult> {
  const idea = ideaRepo.getById(ideaId, userId);
  if (!idea || !idea.latest_verdict || !idea.versions?.length) {
    throw new Error('Idea or verdict not found');
  }

  const runId = `run_ch_${crypto.randomBytes(4).toString('hex')}`;
  const start = Date.now();
  const profile = profileRepo.get(userId);
  const currentVerdict = idea.latest_verdict;
  const targetDimScore = currentVerdict.scores.find((s) => s.dimension === dimension);
  if (!targetDimScore) throw new Error(`Dimension ${dimension} not found`);

  const latestVersion = idea.versions[idea.versions.length - 1];
  const evidencePool = currentVerdict.evidence_items ?? getEvidenceByIds(targetDimScore.evidence_ids);
  const searchRes = await searchKnowledgeBase(
    `${idea.title} ${dimension} ${userObjection ?? ''}`,
    { top_k: 6, use_embeddings: false }
  );
  const mergedEvidence = [...evidencePool];
  const seen = new Set(mergedEvidence.map((e) => e.evidence_id));
  for (const ev of searchRes.items) {
    if (!seen.has(ev.evidence_id)) {
      mergedEvidence.push(ev);
      seen.add(ev.evidence_id);
    }
  }

  // If user didn't write a specific objection, M8 Skeptic generates a counter-argument from evidence
  let objectionText = userObjection?.trim() ?? '';
  let citedIds = targetDimScore.evidence_ids;

  if (!objectionText) {
    const skep = await generateStructuredJSON<{ objection: string; evidence_ids: string[] }>({
      systemInstruction: `You are M8 Skeptic challenging the ${dimension} score (${targetDimScore.score}/5). Produce one sharp counter-argument strictly grounded in the provided evidence IDs.`,
      prompt: `Idea: ${idea.title}\nCurrent claim: ${targetDimScore.reason}\nEvidence:\n${mergedEvidence.map((e) => `[${e.evidence_id}] ${e.quote}`).join('\n')}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          objection: { type: Type.STRING },
          evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['objection', 'evidence_ids'],
      },
      thinkingLevel: ThinkingLevel.LOW,
    });
    objectionText = skep.data.objection;
    citedIds = skep.data.evidence_ids;
  } else {
    citedIds = mergedEvidence.slice(0, 4).map((e) => e.evidence_id);
  }

  // M12 Critic verifies whether the objection is genuinely evidence-backed
  const critic = await verifyClaimAgainstEvidence(objectionText, citedIds, mergedEvidence);

  let updatedScores = currentVerdict.scores;
  let scoreBefore = targetDimScore.score;
  let scoreAfter = targetDimScore.score;
  let confBefore = targetDimScore.confidence;
  let confAfter = targetDimScore.confidence;

  if (critic.supported) {
    const adj = applyChallengePenalty(currentVerdict.scores, dimension);
    updatedScores = adj.updatedScores;
    scoreBefore = adj.scoreBefore;
    scoreAfter = adj.scoreAfter;
    confBefore = adj.confBefore;
    confAfter = adj.confAfter;
  }

  // Re-run M11 deterministic Verdict Engine
  const uniqueCards = new Set(mergedEvidence.map((e) => e.card_id)).size;
  const uniquePlatforms = new Set(mergedEvidence.map((e) => e.source)).size;
  const estHours =
    Number(currentVerdict.scores.find((s) => s.dimension === 'feasibility')?.features?.estimated_build_hours) ||
    latestVersion.submission.estimated_hours ||
    140;

  const updatedVerdict = evaluateVerdict({
    idea_id: idea.id,
    version: currentVerdict.version,
    run_id: runId,
    profile,
    scores: updatedScores,
    independent_sources: Math.max(uniqueCards, currentVerdict.gates.evidence === 'pass' ? 3 : uniqueCards),
    platforms_count: Math.max(uniquePlatforms, currentVerdict.gates.evidence === 'pass' ? 2 : uniquePlatforms),
    estimated_hours: estHours,
    risk_blocker: currentVerdict.gates.risk === 'fail' ? (currentVerdict.gates.details.risk.detail ?? 'Risk blocker') : null,
    duplicate_product:
      currentVerdict.gates.duplicate === 'fail' ? (currentVerdict.gates.details.duplicate.detail ?? 'Existing product') : null,
    evidence_items: mergedEvidence.slice(0, 8),
  });

  ideaRepo.updateLatestVerdict(idea.id, currentVerdict.version, updatedVerdict);

  traceRepo.appendTraceJsonl({
    run_id: runId,
    step_id: 1,
    parent_step: null,
    agent: 'm12_critic',
    kind: 'guardrail',
    tool: 'challenge_claim',
    input: `${dimension}: ${objectionText}`,
    output: critic.supported
      ? `Supported -> score ${scoreBefore} -> ${scoreAfter}, verdict ${updatedVerdict.verdict}`
      : `Unsupported objection discarded -> score unchanged (${scoreBefore})`,
    tokens_in: critic.tokensIn,
    tokens_out: critic.tokensOut,
    cost_usd: critic.costUsd,
    latency_ms: Date.now() - start,
    retries: 0,
    model: critic.model,
    cache_hit: false,
    error: null,
    ts: new Date().toISOString(),
  });
  traceRepo.upsertTraceIndex(runId, userId, 'challenge', critic.costUsd, Date.now() - start, 'completed', 1);

  return {
    idea_id: idea.id,
    version: currentVerdict.version,
    dimension,
    claim_challenged: targetDimScore.reason,
    objection: objectionText,
    critic_status: critic.supported ? 'supported' : 'unsupported',
    critic_reason: critic.reason,
    verified_evidence_ids: critic.verified_evidence_ids,
    score_before: scoreBefore,
    score_after: scoreAfter,
    confidence_before: confBefore,
    confidence_after: confAfter,
    updated_verdict: updatedVerdict,
  };
}

/**
 * U7 What-If Mechanism (`POST /api/ideas/:id/whatif`):
 * Applies a concrete change, creates Idea Version v+1, re-runs M9 parallel scorers + M11 Verdict Engine.
 */
export async function runWhatIfNewVersion(
  userId: string,
  ideaId: string,
  changeDescription: string,
  targetDimension?: DimensionName
) {
  const idea = ideaRepo.getById(ideaId, userId);
  if (!idea || !idea.versions?.length) {
    throw new Error('Idea not found');
  }

  const runId = `run_wi_${crypto.randomBytes(4).toString('hex')}`;
  const start = Date.now();
  const profile = profileRepo.get(userId);
  const prevVersion = idea.versions[idea.versions.length - 1];
  const nextVersionNum = prevVersion.version + 1;

  // Apply concrete revision to the idea submission
  const updatedSub: IdeaSubmission = {
    ...prevVersion.submission,
    solution: `${prevVersion.submission.solution ?? prevVersion.submission.summary} [v${nextVersionNum} Pivot: ${changeDescription}]`,
  };

  // If change targets feasibility/scope reduction, tighten estimated_hours to fit student budget
  const studentHours = profile.hours_per_week * profile.weeks_available * profile.team_size;
  if (
    targetDimension === 'feasibility' ||
    /scope|hours|mvp|trim|cut/i.test(changeDescription)
  ) {
    updatedSub.estimated_hours = Math.round(
      Math.min(prevVersion.submission.estimated_hours ?? studentHours, studentHours * 0.78)
    );
  }

  const kbRes = await searchKnowledgeBase(
    `${updatedSub.title} ${updatedSub.problem} ${changeDescription}`,
    { top_k: 8, use_embeddings: false }
  );
  const evidence = kbRes.items.length >= 3 ? kbRes.items : prevVersion.verdict?.evidence_items ?? kbRes.items;

  // Re-run M9 parallel scorers on the revised v(n+1) specification
  const valOut = await runParallelValidationScorers(updatedSub, profile, evidence);

  let totalCost = 0;
  valOut.traces.forEach((tr, i) => {
    totalCost += tr.costUsd;
    traceRepo.appendTraceJsonl({
      run_id: runId,
      step_id: i + 1,
      parent_step: null,
      agent: tr.agent,
      kind: 'llm_call',
      tool: 'whatif_rescore',
      input: `v${nextVersionNum}: ${changeDescription}`,
      output: tr.dimensions.map((d) => `${d.dimension}=${d.score}`).join(', '),
      tokens_in: tr.tokensIn,
      tokens_out: tr.tokensOut,
      cost_usd: tr.costUsd,
      latency_ms: tr.latencyMs,
      retries: tr.retries,
      model: tr.model,
      cache_hit: false,
      error: null,
      ts: new Date().toISOString(),
    });
  });

  // Re-run M11 deterministic Verdict Engine
  const verdict = evaluateVerdict({
    idea_id: idea.id,
    version: nextVersionNum,
    run_id: runId,
    profile,
    scores: valOut.scores,
    independent_sources: valOut.independent_sources,
    platforms_count: valOut.platforms_count,
    estimated_hours: updatedSub.estimated_hours ?? valOut.estimated_hours,
    risk_blocker: targetDimension === 'risk' ? null : valOut.risk_blocker,
    duplicate_product: valOut.duplicate_product,
    evidence_items: evidence.slice(0, 8),
  });

  const savedVersion = ideaRepo.addVersion(
    idea.id,
    nextVersionNum,
    updatedSub,
    verdict,
    changeDescription
  );

  traceRepo.upsertTraceIndex(
    runId,
    userId,
    'whatif',
    totalCost,
    Date.now() - start,
    'completed',
    valOut.traces.length
  );

  return {
    idea_id: idea.id,
    previous_version: prevVersion,
    new_version: savedVersion,
  };
}
