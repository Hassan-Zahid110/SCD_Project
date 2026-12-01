export type GoalType = 'startup' | 'portfolio' | 'course_project';
export type ComputeType = 'laptop' | 'free_gpu' | 'paid';
export type DimensionName =
  | 'demand_pain'
  | 'competition'
  | 'differentiation'
  | 'feasibility'
  | 'risk'
  | 'learning';

export type VerdictLabel = 'GO' | 'PIVOT' | 'NO-GO' | 'INSUFFICIENT_EVIDENCE';
export type StabilityLabel = 'STABLE' | 'BORDERLINE';
export type GateStatus = 'pass' | 'fail';

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  created_at: string;
}

export interface StudentProfile {
  user_id: string;
  skills: string[];
  hours_per_week: number;
  weeks_available: number;
  team_size: number;
  compute: ComputeType;
  goal: GoalType;
  interests: string[];
  updated_at?: string;
}

export interface IdeaCard {
  id: string;
  name: string;
  summary: string;
  problem: string;
  customer: string;
  niche_tags: string[];
  stage: 'launched' | 'seed' | 'series_a' | 'growth' | 'oss' | 'unknown';
  funding_usd: number;
  source: 'hackernews' | 'github' | 'yc_directory' | 'producthunt' | 'reddit' | 'web_search';
  url: string;
  published_at: string;
  fetched_at: string;
  text: string;
  is_seed?: boolean;
}

export interface EvidenceItem {
  evidence_id: string;
  card_id: string;
  quote: string;
  source: string;
  url: string;
  retrieved_at: string;
  card_name?: string;
  niche?: string;
  relevance_score?: number;
}

export interface DimensionScore {
  dimension: DimensionName;
  score: number; // 0 to 5
  confidence: number; // 0 to 1
  evidence_ids: string[];
  features: Record<string, number | string | boolean>;
  reason: string;
  rubric_version: string;
  model: string;
  abstained?: boolean;
  challenge_penalty?: number;
}

export interface GateDetail {
  status: GateStatus;
  reason: string;
  detail?: string;
}

export interface GateResults {
  evidence: GateStatus;
  feasibility: GateStatus;
  risk: GateStatus;
  duplicate: GateStatus;
  details: {
    evidence: GateDetail;
    feasibility: GateDetail;
    risk: GateDetail;
    duplicate: GateDetail;
  };
}

export interface WhatWouldMakeGoItem {
  dimension: DimensionName;
  change: string;
  delta: number;
  target_score: number;
  new_score: number;
  new_verdict: VerdictLabel;
  new_stability: StabilityLabel;
}

export interface SensitivityFlip {
  perturbation: string;
  new_score: number;
  new_verdict: VerdictLabel;
}

export interface VerdictRecord {
  id?: string;
  idea_id: string;
  version: number;
  run_id: string;
  verdict: VerdictLabel;
  stability: StabilityLabel;
  score: number;
  confidence: number;
  gates: GateResults;
  weights: Record<DimensionName, number>;
  thresholds: {
    T_go: number;
    T_no: number;
    floor: number;
  };
  scores: DimensionScore[];
  weakest_dimension: DimensionName;
  what_would_make_go: WhatWouldMakeGoItem[];
  sensitivity: {
    runs: number;
    flipped: number;
    flips: SensitivityFlip[];
  };
  versions: {
    engine: string;
    rubrics: string;
    profile_weights: string;
    prompts: string;
  };
  missing_evidence?: string[];
  evidence_items?: EvidenceItem[];
  created_at?: string;
  cache_hit?: boolean;
}

export interface IdeaSubmission {
  title: string;
  summary: string;
  problem: string;
  customer: string;
  solution?: string;
  niche?: string;
  estimated_hours?: number;
}

export interface IdeaVersionRecord {
  id: string;
  idea_id: string;
  version: number;
  text: string;
  submission: IdeaSubmission;
  change_note?: string;
  created_at: string;
  verdict?: VerdictRecord;
}

export interface IdeaRecord {
  id: string;
  user_id: string;
  title: string;
  source: 'own' | 'generated';
  niche: string;
  created_at: string;
  latest_version?: number;
  latest_verdict?: VerdictRecord;
  versions?: IdeaVersionRecord[];
}

export interface TraceRecord {
  run_id: string;
  step_id: number;
  parent_step: number | null;
  agent: string;
  kind: 'tool_call' | 'llm_call' | 'decision' | 'guardrail' | 'debate';
  tool: string;
  input: string;
  output: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number;
  retries: number;
  model: string;
  cache_hit: boolean;
  error: string | null;
  ts: string;
}

export interface ClarifyingQuestion {
  id: string;
  question: string;
  why_it_matters: string;
  target_field: 'customer' | 'problem' | 'differentiation' | 'estimated_hours' | 'risk_scope';
  suggested_options?: string[];
}

export interface ApprovalRequest {
  action: string;
  reason: string;
  estimated_cost_usd: number;
  estimated_tokens: number;
  current_cost_usd: number;
  budget_cap_usd: number;
}

export interface DebateEntry {
  round: number;
  agent: 'ideator' | 'gap_analyst' | 'skeptic' | 'critic';
  idea_title: string;
  message: string;
  evidence_ids: string[];
  outcome?: 'proposed' | 'enriched' | 'challenged' | 'defeated' | 'survived' | 'objection_rejected';
}

export interface RunBudget {
  max_cost_usd: number;
  max_tokens: number;
  max_steps: number;
  max_pages: number;
  used_cost_usd: number;
  used_tokens: number;
  used_steps: number;
  used_pages: number;
}

export interface RunState {
  id: string;
  user_id: string;
  workflow: 'discover' | 'validate' | 'challenge' | 'whatif';
  status:
    | 'queued'
    | 'running'
    | 'awaiting_clarification'
    | 'awaiting_approval'
    | 'completed'
    | 'failed'
    | 'budget_stopped';
  current_step: string;
  current_agent: string;
  progress_pct: number;
  budget: RunBudget;
  questions?: ClarifyingQuestion[];
  approval_request?: ApprovalRequest;
  debate_log?: DebateEntry[];
  result?: {
    verdict?: VerdictRecord;
    idea?: IdeaRecord;
    discovered_ideas?: Array<{
      idea: IdeaRecord;
      verdict: VerdictRecord;
      profile_fit_reason: string;
      submission: IdeaSubmission;
    }>;
    dropped_ideas?: Array<{
      title: string;
      reason: string;
      evidence_ids: string[];
    }>;
    niches_selected?: Array<{
      id: string;
      name: string;
      trend: 'rising' | 'flat' | 'saturated';
      trend_slope: number;
      gaps: string[];
    }>;
  };
  error?: string;
  traces: TraceRecord[];
  created_at: string;
  updated_at: string;
}

export interface ChallengeResult {
  idea_id: string;
  version: number;
  dimension: DimensionName;
  claim_challenged: string;
  objection: string;
  critic_status: 'supported' | 'unsupported';
  critic_reason: string;
  verified_evidence_ids: string[];
  score_before: number;
  score_after: number;
  confidence_before: number;
  confidence_after: number;
  updated_verdict: VerdictRecord;
}

export interface NicheAnalytics {
  id: string;
  name: string;
  size: number;
  trend_slope: number;
  status: 'rising' | 'flat' | 'saturated';
  monthly_series: Array<{
    month: string;
    launches: number;
    mentions: number;
  }>;
  gaps: string[];
  top_sources: string[];
}

export interface RubricDefinition {
  dimension: DimensionName;
  label: string;
  version: string;
  scale: string;
  higher_is_better: boolean;
  anchors: Record<number, string>;
  features: string[];
  example: {
    input: string;
    expected_score: number;
    evidence_ids: string[];
  };
}

export interface AgentOpsSummary {
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  avg_cost_usd: number;
  total_cost_usd: number;
  avg_latency_ms: number;
  cache_hit_rate: number;
  fallback_count: number;
  approval_count: number;
  blocked_injections: number;
  verdict_distribution: Record<VerdictLabel, number>;
  latency_by_agent: Array<{ agent: string; avg_ms: number; calls: number; avg_cost_usd: number }>;
  recent_runs: Array<{
    run_id: string;
    workflow: string;
    status: string;
    cost_usd: number;
    latency_ms: number;
    steps: number;
    created_at: string;
  }>;
}
