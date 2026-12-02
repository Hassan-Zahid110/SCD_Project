import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Moon,
  Scale,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { DimensionName, GoalType, StudentProfile, UserAccount, VerdictRecord } from '../types/schemas';
import { api, setAuthToken } from '../lib/api';

interface LandingAuthProps {
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (user: UserAccount, profile: StudentProfile) => void;
}

const DIM_LABELS: Record<DimensionName, string> = {
  demand_pain: 'Demand & Pain',
  competition: 'Competition Room',
  differentiation: 'Differentiation',
  feasibility: 'Feasibility',
  risk: 'Risk Safety',
  learning: 'Learning Value',
};

export const LandingAuth: React.FC<LandingAuthProps> = ({
  darkMode,
  onToggleDark,
  onAuthenticated,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [email, setEmail] = useState('student@fast.edu.pk');
  const [password, setPassword] = useState('student123');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Interactive M11 Deterministic Verdict Simulator (starts on exact Section 5.4 Worked Example)
  const [simGoal, setSimGoal] = useState<GoalType>('portfolio');
  const [simScores, setSimScores] = useState<Record<DimensionName, number>>({
    demand_pain: 3.5,
    competition: 2.0,
    differentiation: 3.0,
    feasibility: 4.0,
    risk: 3.5,
    learning: 4.5,
  });
  const [simResult, setSimResult] = useState<VerdictRecord | null>(null);

  useEffect(() => {
    const dims: DimensionName[] = [
      'demand_pain',
      'competition',
      'differentiation',
      'feasibility',
      'risk',
      'learning',
    ];
    api
      .simulatePublicVerdict({
        idea_id: 'worked_example',
        version: 1,
        run_id: 'public_sim',
        profile: {
          user_id: 'preview',
          skills: ['python', 'react'],
          hours_per_week: 12,
          weeks_available: 12,
          team_size: 2,
          compute: 'free_gpu',
          goal: simGoal,
          interests: ['devtools'],
        },
        scores: dims.map((d) => ({
          dimension: d,
          score: simScores[d],
          confidence: 0.78,
          evidence_ids: ['card_hn_001#c0', 'card_gh_002#c0'],
          features: {},
          reason: 'Simulated rubric score',
          rubric_version: `${d}@v2`,
          model: 'simulator',
        })),
        independent_sources: 4,
        platforms_count: 2,
        estimated_hours: 160,
        risk_blocker: null,
        duplicate_product: null,
      })
      .then(setSimResult)
      .catch(() => {});
  }, [simGoal, simScores]);

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res =
        authMode === 'login'
          ? await api.login({ email, password })
          : await api.register({ email, name, password });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.profile);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleQuickDemo = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await api.login({ email: 'student@fast.edu.pk', password: 'student123' });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.profile);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Idea Validator
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#workflows" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Workflows
            </a>
            <a href="#engine" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Verdict Engine
            </a>
            <a href="#architecture" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Architecture
            </a>
            <button
              type="button"
              onClick={onToggleDark}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? 'Light Theme' : 'Dark Theme'}
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setShowAuthModal(true);
              }}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-6 py-16 space-y-24">
        {/* Hero Section */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <p className="text-sm font-medium text-blue-600 dark:text-blue-400">
              Multi-Agent AI Research · Hybrid RAG · Deterministic Policy Engine
            </p>
            <h1 className="font-display text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] [text-wrap:balance]">
              Discover and validate software ideas with evidence, not guesswork.
            </h1>
            <p className="text-base lg:text-lg text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              An interactive multi-agent system built for engineering students. Autonomous scouts gather public product pain points, an adversarial Ideator–Skeptic–Critic loop filters weak ideas, four parallel rubric scorers grade six dimensions, and a deterministic engine issues auditable GO, PIVOT, NO-GO, or INSUFFICIENT EVIDENCE verdicts.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={handleQuickDemo}
                disabled={authLoading}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {authLoading ? 'Opening Workspace...' : 'Enter Demo Workspace'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setShowAuthModal(true);
                }}
                className="px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Create Student Account
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-2">
              <span>Demo login: student@fast.edu.pk / student123</span>
              <span aria-hidden="true">·</span>
              <span>Live SSE Agent Traces</span>
              <span aria-hidden="true">·</span>
              <span>14-Run Sensitivity Checks</span>
            </div>
          </div>

          {/* Right Column: Live Auth Panel */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-6">
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  {authMode === 'login' ? 'Sign in to your workspace' : 'Create your student profile'}
                </h2>
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setAuthError(null);
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      authMode === 'login'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setAuthError(null);
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      authMode === 'register'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Register
                  </button>
                </div>
              </div>

              <form onSubmit={handleSubmitAuth} className="space-y-4">
                {authMode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Bilal Ahmed"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    University Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@university.edu"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {authError && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                >
                  {authLoading
                    ? 'Authenticating...'
                    : authMode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
                </button>
              </form>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Passwords hashed with scrypt on server</span>
              <button
                type="button"
                onClick={handleQuickDemo}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Use Demo Student
              </button>
            </div>
          </div>
        </section>

        {/* Discover vs Validate Workflows */}
        <section id="workflows" className="space-y-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl lg:text-3xl font-bold text-slate-900 dark:text-white">
              Two Multi-Agent Workflows, One Auditable Standard
            </h2>
            <p className="mt-2 text-slate-600 dark:text-slate-400">
              Every recommendation adapts to your exact weekly hours, team size, compute budget, and target goal.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  01. Discover
                </h3>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  M7 · M8 · M12 · M9–M11
                </span>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Start from your student profile and optional niche preference. The Niche Analyst identifies rising gaps, the Ideator and Gap Analyst propose grounded concepts, and the Skeptic debates every idea for up to 3 rounds. Ideas defeated by evidence verified by the Critic are eliminated before survivors undergo full validation.
              </p>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                <span>Bounded 3-round debate</span>
                <span>·</span>
                <span>Profile-matched scope</span>
                <span>·</span>
                <span>Ranked by M11 verdict</span>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                  02. Validate
                </h3>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  M6 · M4/M5 · M9/M10 · M11
                </span>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Bring your own startup or course project idea. The orchestrator asks only decision-changing clarifying questions, pauses for cost approval before deep external scouting, executes 4 rubric-locked scorer groups in parallel, checks hard gates, runs 14 sensitivity perturbations, and lets you Challenge claims or apply What-If v2 pivots.
              </p>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                <span>Parallel scorers</span>
                <span>·</span>
                <span>Evidence-ID citations</span>
                <span>·</span>
                <span>Abstains when thin</span>
              </div>
            </div>
          </div>
        </section>

        {/* Live Interactive Deterministic Verdict Engine Sandbox (Section 5.4 Worked Example) */}
        <section id="engine" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Deterministic Verdict Engine Sandbox
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                LLMs produce rubric-anchored scores with citations, never final verdicts. Try adjusting the Section 5.4 worked example below — live server code recalculates weighted score, thresholds, and 14-run sensitivity stability.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
              {(['startup', 'portfolio', 'course_project'] as GoalType[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSimGoal(g)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    simGoal === g
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {g === 'course_project' ? 'Course Project' : g.charAt(0).toUpperCase() + g.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-4">
              {(Object.keys(DIM_LABELS) as DimensionName[]).map((dim) => (
                <div key={dim} className="grid grid-cols-12 items-center gap-4">
                  <div className="col-span-4 text-sm font-medium text-slate-700 dark:text-slate-300">
                    {DIM_LABELS[dim]}
                  </div>
                  <div className="col-span-6">
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={simScores[dim]}
                      onChange={(e) =>
                        setSimScores((prev) => ({ ...prev, [dim]: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                  <div className="col-span-2 text-right font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                    {simScores[dim].toFixed(1)} / 5
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-6 lg:pt-0 lg:pl-8 space-y-5">
              {simResult ? (
                <>
                  <div className="space-y-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      M11 Computed Output · Goal: {simGoal.replace('_', ' ')}
                    </div>
                    <div className="flex items-baseline gap-3">
                      <span
                        className={`font-display text-3xl font-bold ${
                          simResult.verdict === 'GO'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : simResult.verdict === 'PIVOT'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {simResult.verdict.replace('_', ' ')}
                      </span>
                      <span className="font-mono tabular-nums text-sm text-slate-600 dark:text-slate-400">
                        {simResult.stability}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-sm font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      <span>Score: {simResult.score.toFixed(1)} / 100</span>
                      <span>·</span>
                      <span>Confidence: {(simResult.confidence * 100).toFixed(0)}%</span>
                    </div>
                  </div>

                  <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                    <div className="font-medium text-slate-900 dark:text-slate-200">
                      Sensitivity Analysis ({simResult.sensitivity.flipped} flips / {simResult.sensitivity.runs} runs)
                    </div>
                    {simResult.sensitivity.flips.length > 0 ? (
                      <ul className="space-y-1 font-mono tabular-nums">
                        {simResult.sensitivity.flips.slice(0, 3).map((f, i) => (
                          <li key={i}>
                            {f.perturbation} → {f.new_score} ({f.new_verdict})
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Holds steady across all 14 weight (±20%) and score (±1) perturbations.</p>
                    )}
                  </div>

                  {simResult.what_would_make_go[0] && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-900 dark:text-slate-200">
                        Smallest path to stable GO:{' '}
                      </span>
                      {simResult.what_would_make_go[0].change} (→{' '}
                      <span className="font-mono tabular-nums">
                        {simResult.what_would_make_go[0].new_score}
                      </span>
                      )
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-500">Loading engine preview...</p>
              )}
            </div>
          </div>
        </section>

        {/* Architecture Overview */}
        <section id="architecture" className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-slate-900 dark:text-white font-display font-semibold">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Egress & Prompt-Injection Guardrails
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Only the M5 Tool Layer reaches allow-listed public APIs (Hacker News, GitHub, YC Directory). External text is sanitized as untrusted data and verified by M12 Critic before influencing any score.
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-slate-900 dark:text-white font-display font-semibold">
              <Scale className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Versioned Rubrics & Hybrid RAG
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              M6 combines keyword matching with semantic Gemini embeddings via Reciprocal Rank Fusion. Every claim links to an immutable chunk ID and locked rubric version recorded on the verdict.
            </p>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-slate-900 dark:text-white font-display font-semibold">
              {darkMode ? <Sun className="w-4 h-4 text-blue-400" /> : <Moon className="w-4 h-4 text-blue-600" />}
              Full AgenticOps Observability
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Every agent call, tool invocation, retry, token count, latency, and USD cost is written to JSONL traces with zero-cost deterministic replay, drift monitoring, and Prometheus metrics.
            </p>
          </div>
        </section>
      </main>

      {/* Sign In Modal if triggered from header */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                {authMode === 'login' ? 'Sign In' : 'Create Student Account'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSubmitAuth} className="space-y-3">
              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              {authError && <p className="text-xs text-red-600">{authError}</p>}
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={authLoading}
                  className="flex-1 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  {authLoading ? 'Please wait...' : authMode === 'login' ? 'Sign In' : 'Register'}
                </button>
                <button
                  type="button"
                  onClick={handleQuickDemo}
                  className="px-4 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                >
                  Demo Login
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
