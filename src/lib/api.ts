import type {
  AgentOpsSummary,
  ChallengeResult,
  DimensionName,
  EvidenceItem,
  IdeaCard,
  IdeaRecord,
  IdeaSubmission,
  IdeaVersionRecord,
  NicheAnalytics,
  RubricDefinition,
  RunState,
  StudentProfile,
  TraceRecord,
  UserAccount,
  VerdictRecord,
} from '../types/schemas';

// Bearer token is stored strictly in JS module memory (never localStorage/sessionStorage).
let authToken: string | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return data as T;
}

export const api = {
  // Auth
  register(payload: { email: string; name: string; password: string }) {
    return request<{ token: string; user: UserAccount; profile: StudentProfile }>(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: UserAccount; profile: StudentProfile }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  // Profile
  getProfile() {
    return request<StudentProfile>('/api/profile');
  },
  updateProfile(profile: Omit<StudentProfile, 'user_id' | 'updated_at'>) {
    return request<StudentProfile>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    });
  },

  // Discover & Validate Runs
  startDiscover(payload: { niche?: string; prompt?: string; deep_search?: boolean }) {
    return request<{ run_id: string; status: string }>('/api/discover', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  startValidate(payload: IdeaSubmission & { deep_search?: boolean; skip_clarify?: boolean }) {
    return request<{ run_id: string; status: string }>('/api/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  getRun(runId: string) {
    return request<RunState>(`/api/runs/${encodeURIComponent(runId)}`);
  },
  answerClarification(runId: string, answers: Record<string, string>) {
    return request<{ status: string }>(`/api/runs/${encodeURIComponent(runId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    });
  },
  approveRunStep(runId: string, approved: boolean) {
    return request<{ status: string; approved: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/approve`,
      { method: 'POST', body: JSON.stringify({ approved }) }
    );
  },

  // Ideas, History, Challenge, What-If, Compare
  listIdeas() {
    return request<{ ideas: IdeaRecord[] }>('/api/ideas');
  },
  getIdea(ideaId: string) {
    return request<IdeaRecord>(`/api/ideas/${encodeURIComponent(ideaId)}`);
  },
  challengeIdea(ideaId: string, dimension: DimensionName, objection?: string) {
    return request<ChallengeResult>(`/api/ideas/${encodeURIComponent(ideaId)}/challenge`, {
      method: 'POST',
      body: JSON.stringify({ dimension, objection }),
    });
  },
  applyWhatIf(ideaId: string, change: string, dimension?: DimensionName) {
    return request<{
      idea_id: string;
      previous_version: IdeaVersionRecord;
      new_version: IdeaVersionRecord;
    }>(`/api/ideas/${encodeURIComponent(ideaId)}/whatif`, {
      method: 'POST',
      body: JSON.stringify({ change, dimension }),
    });
  },
  compareIdeas(a: string, b: string) {
    return request<{ a: IdeaRecord; b: IdeaRecord }>(
      `/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`
    );
  },

  // Knowledge Base & Scouts
  getKbStats() {
    return request<{
      stats: {
        total_cards: number;
        total_chunks: number;
        embedded_chunks: number;
        seed_cards: number;
        live_cards: number;
        by_source: Record<string, number>;
        latest_fetched_at: string;
        ingestion_runs: Array<{
          run_id: string;
          source: string;
          added: number;
          dropped: number;
          injections_blocked: number;
          status: string;
          created_at: string;
        }>;
        cache_stats: { entries: number; hits: number; misses: number; hit_rate: number };
      };
      niches: NicheAnalytics[];
      allowed_domains: string[];
      tool_metrics: {
        requests_total: number;
        cache_hits: number;
        blocked_domains: number;
        blocked_injections: number;
        timeouts: number;
      };
    }>('/api/kb/stats');
  },
  listKbCards(source = 'all', q = '') {
    return request<{ cards: IdeaCard[]; total: number }>(
      `/api/kb/cards?source=${encodeURIComponent(source)}&q=${encodeURIComponent(q)}`
    );
  },
  searchKb(query: string, filters?: { source?: string; niche?: string; top_k?: number }) {
    return request<{
      items: EvidenceItem[];
      cacheHit: boolean;
      totalCandidates: number;
      usedVectorEmbeddings: boolean;
    }>('/api/kb/search', {
      method: 'POST',
      body: JSON.stringify({ query, ...(filters ?? {}) }),
    });
  },
  runScouts(topic: string) {
    return request<{
      results: Array<{
        source: string;
        fetched: number;
        added: number;
        dropped_duplicates: number;
        injections_blocked: number;
        latency_ms: number;
        error?: string;
      }>;
    }>('/api/kb/scout', {
      method: 'POST',
      body: JSON.stringify({ topic }),
    });
  },
  evaluateRetrieval() {
    return request<{
      total_queries: number;
      recall_at_5: number;
      mrr: number;
      baseline_threshold: number;
      gate_passed: boolean;
      details: Array<{
        query: string;
        expected: string[];
        retrieved: string[];
        hit_at_5: boolean;
        reciprocal_rank: number;
      }>;
    }>('/api/kb/evaluate', { method: 'POST' });
  },

  // AgenticOps
  getAgentOpsSummary() {
    return request<{
      summary: AgentOpsSummary;
      verdict_cache: { entries: number; hits: number; misses: number; hit_rate: number };
      rubrics: RubricDefinition[];
      prompts: Array<{ version: string; agent: string; summary: string }>;
      config: Record<string, unknown>;
    }>('/api/agentops/summary');
  },
  getRunTrace(runId: string) {
    return request<{ run_id: string; traces: TraceRecord[] }>(
      `/api/agentops/runs/${encodeURIComponent(runId)}/trace`
    );
  },
  replayRun(runId: string) {
    return request<{
      run_id: string;
      replayed_at: string;
      steps_replayed: number;
      replay_cost_usd: number;
      original_cost_usd: number;
      original_tokens: number;
      deterministic_match: boolean;
      steps: TraceRecord[];
    }>(`/api/agentops/replay/${encodeURIComponent(runId)}`, { method: 'POST' });
  },
  runEvalHarness() {
    return request<{
      evaluated_at: string;
      agreement_rate: number;
      false_go_on_nogo_errors: number;
      labels: string[];
      confusion_matrix: Record<string, Record<string, number>>;
      cases: Array<{
        id: string;
        name: string;
        expected: string;
        actual: string;
        score: number;
        stability: string;
      }>;
      behavior_tests: Array<{ name: string; passed: boolean; detail: string }>;
    }>('/api/agentops/evaluate', { method: 'POST' });
  },
  getDriftReport() {
    return request<{
      generated_at: string;
      data_freshness: {
        latest_fetched_at: string;
        total_cards: number;
        seed_cards: number;
        live_cards: number;
        source_count: number;
      };
      niche_coverage: Array<{
        niche: string;
        cards: number;
        status: string;
        trend_slope: number;
      }>;
      verdict_distribution: Record<string, number>;
      drift_status: string;
      alerts: string[];
    }>('/api/agentops/drift');
  },
  async getPrometheusMetrics(): Promise<string> {
    const res = await fetch('/api/metrics');
    return res.text();
  },

  // Public deterministic worked-example simulator
  simulatePublicVerdict(payload: unknown) {
    return request<VerdictRecord>('/api/public/simulate-verdict', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

export function streamRunEvents(
  runId: string,
  onUpdate: (state: RunState) => void,
  onError?: (err: string) => void
): () => void {
  const token = getAuthToken() ?? '';
  const url = `/api/runs/${encodeURIComponent(runId)}/events?token=${encodeURIComponent(token)}`;
  const es = new EventSource(url);

  es.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as RunState;
      onUpdate(parsed);
      if (
        parsed.status === 'completed' ||
        parsed.status === 'failed' ||
        parsed.status === 'budget_stopped'
      ) {
        es.close();
      }
    } catch {
      // Ignore malformed heartbeat
    }
  };

  es.onerror = () => {
    es.close();
    // Fallback poll once in case SSE closed cleanly at completion
    api
      .getRun(runId)
      .then((state) => onUpdate(state))
      .catch((e) => onError?.(e instanceof Error ? e.message : 'Stream disconnected'));
  };

  return () => es.close();
}
