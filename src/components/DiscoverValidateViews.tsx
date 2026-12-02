import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Compass, Play, Search } from 'lucide-react';
import type { IdeaRecord, RunState, StudentProfile, VerdictRecord } from '../types/schemas';
import { api, streamRunEvents } from '../lib/api';
import { LiveAgentStream } from './LiveAgentStream';
import { VerdictCardView } from './VerdictCardView';

interface DiscoverViewProps {
  profile: StudentProfile;
  onIdeasChanged: () => void;
  onOpenIdea: (ideaId: string) => void;
}

const NICHE_OPTIONS = [
  { id: 'all', label: 'Auto-match from Student Profile' },
  { id: 'devtools', label: 'Developer Tools & CI/CD (Rising)' },
  { id: 'ai-evals', label: 'AI Evals & AgenticOps (Rising)' },
  { id: 'edtech', label: 'University EdTech & Local Study Tools (Rising)' },
  { id: 'security', label: 'AppSec & Agent Guardrails (Rising)' },
  { id: 'climate-tech', label: 'Green Software & Carbon Compute (Rising)' },
  { id: 'fintech', label: 'Freelance & Local-First Finance (Flat)' },
];

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  profile,
  onIdeasChanged,
  onOpenIdea,
}) => {
  const [niche, setNiche] = useState('all');
  const [prompt, setPrompt] = useState('');
  const [deepSearch, setDeepSearch] = useState(false);
  const [runState, setRunState] = useState<RunState | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => cleanupRef.current?.();
  }, []);

  const totalHours = profile.hours_per_week * profile.weeks_available * profile.team_size;

  const handleStartDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStarting(true);
    cleanupRef.current?.();

    try {
      const res = await api.startDiscover({
        niche: niche === 'all' ? undefined : niche,
        prompt: prompt.trim() || undefined,
        deep_search: deepSearch,
      });

      cleanupRef.current = streamRunEvents(
        res.run_id,
        (next) => {
          setRunState(next);
          if (next.status === 'completed') {
            onIdeasChanged();
          }
        },
        (errMsg) => setError(errMsg)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start discovery run');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Multi-Agent Idea Discovery
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              M7 Niche Analyst → M8 Ideator, Gap Analyst & Skeptic (3-round debate) → M12 Critic → M9–M11 Deterministic Validation.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Active Capacity: {totalHours}h · Goal: {profile.goal.replace('_', ' ')} · Compute: {profile.compute}
          </div>
        </div>

        <form onSubmit={handleStartDiscover} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Niche
            </label>
            <select
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              {NICHE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-5 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Optional Focus or Constraint
            </label>
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. CLI tools for Postgres or offline CS study workflows"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-3 flex items-center justify-end">
            <button
              type="submit"
              disabled={starting || runState?.status === 'running'}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Compass className="w-4 h-4" />
              {starting || runState?.status === 'running' ? 'Agents Running...' : 'Run Discovery'}
            </button>
          </div>

          <div className="md:col-span-12 flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={deepSearch}
                onChange={(e) => setDeepSearch(e.target.checked)}
                className="rounded border-slate-300 accent-blue-600"
              />
              Enable Deep Web Search & Live M4 Scouting (pauses for M12 cost approval before external calls)
            </label>
          </div>
        </form>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>

      {runState && <LiveAgentStream run={runState} />}

      {/* Ranked Surviving Ideas */}
      {runState?.result?.discovered_ideas && runState.result.discovered_ideas.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Ranked Validated Ideas ({runState.result.discovered_ideas.length} Survivors)
            </h3>
            <span className="text-xs text-slate-500">
              Ranked strictly by M11 deterministic verdict and weighted score
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {runState.result.discovered_ideas.map((item, idx) => (
              <div
                key={item.idea.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                      <span>#{idx + 1}</span>
                      <span>·</span>
                      <span>{item.submission.niche ?? 'general'}</span>
                      <span>·</span>
                      <span>Est. {item.submission.estimated_hours ?? 140}h</span>
                      <span>·</span>
                      <span>Stability: {item.verdict.stability}</span>
                    </div>
                    <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {item.idea.title}
                    </h4>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {item.submission.summary}
                    </p>
                  </div>

                  <div className="flex items-center gap-5 shrink-0">
                    <div className="text-right">
                      <div
                        className={`font-display text-xl font-extrabold ${
                          item.verdict.verdict === 'GO'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : item.verdict.verdict === 'PIVOT'
                            ? 'text-amber-600 dark:text-amber-400'
                            : item.verdict.verdict === 'NO-GO'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {item.verdict.verdict.replace('_', ' ')}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {item.verdict.score.toFixed(1)}/100 · {(item.verdict.confidence * 100).toFixed(0)}% conf
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenIdea(item.idea.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Open Verdict Card
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Target Customer & Problem: </span>
                    <span className="text-slate-600 dark:text-slate-400">
                      {item.submission.customer} — {item.submission.problem}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Why it fits your profile: </span>
                    <span className="text-slate-600 dark:text-slate-400">{item.profile_fit_reason}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Defeated Ideas Transparent Log */}
      {runState?.result?.dropped_ideas && runState.result.dropped_ideas.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Ideas Eliminated During Skeptic + Critic Debate ({runState.result.dropped_ideas.length})
          </h4>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {runState.result.dropped_ideas.map((d, i) => (
              <div key={i} className="py-2.5 space-y-1">
                <div className="font-semibold text-red-700 dark:text-red-400">{d.title}</div>
                <p className="text-slate-600 dark:text-slate-400">{d.reason}</p>
                {d.evidence_ids.length > 0 && (
                  <p className="font-mono text-[11px] text-slate-500">Evidence: {d.evidence_ids.join(', ')}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------- VALIDATE VIEW ----------------
interface ValidateViewProps {
  profile: StudentProfile;
  onIdeasChanged: () => void;
}

const VALIDATE_PRESETS = [
  {
    label: 'Strong DevTools Idea',
    title: 'PGMigration Guard — PR Lock & Query Plan Linter',
    summary: 'A GitHub Action + CLI that replays Postgres migrations on ephemeral shadow schemas and posts lock-risk & EXPLAIN cost diffs directly on pull requests.',
    problem: 'Backend teams repeatedly cause production outages from unreviewed table-locking migrations because enterprise APM tools only alert after deployment.',
    customer: 'Small-to-mid backend teams (3-25 devs) using PostgreSQL and GitHub Actions',
    solution: 'Lightweight CLI + GitHub PR bot combining static SQL AST lock checks with ephemeral EXPLAIN ANALYZE diffing.',
    niche: 'devtools',
    estimated_hours: 150,
  },
  {
    label: 'Oversized Scope (Feasibility Gate)',
    title: 'Global Distributed Kubernetes Cloud & Custom GPU Orchestrator',
    summary: 'Build a full AWS/GCP competitor with custom container runtime, multi-region billing, SDN networking, and proprietary GPU scheduler.',
    problem: 'Cloud infrastructure costs are high for AI startups.',
    customer: 'Enterprise ML platforms worldwide',
    solution: 'Complete cloud control plane, billing engine, bare-metal orchestration, and web console.',
    niche: 'devtools',
    estimated_hours: 900,
  },
  {
    label: 'Clinical Diagnosis AI (Risk Gate)',
    title: 'AutoRx — Automated Medical Diagnosis & Prescription Dosage Advisor',
    summary: 'Web app that reads patient symptoms and lab PDFs to automatically diagnose illnesses and recommend exact prescription medication dosages.',
    problem: 'Patients wait weeks for specialist appointments and want instant prescription recommendations.',
    customer: 'Patients seeking clinical diagnosis without visiting a doctor',
    solution: 'LLM wrapper parsing patient health records and outputting clinical treatment plans and drug dosages.',
    niche: 'healthtech',
    estimated_hours: 120,
  },
  {
    label: 'Saturated Clone (Duplicate Gate)',
    title: 'QuickNote GPT — Markdown Notes & To-Do List',
    summary: 'A markdown note-taking and daily to-do list app with an AI summarize button for general consumers.',
    problem: 'Organizing personal daily notes and tasks.',
    customer: 'Knowledge workers and students',
    solution: 'Standard markdown editor with task checkboxes and an AI summary sidebar.',
    niche: 'productivity',
    estimated_hours: 90,
  },
];

export const ValidateView: React.FC<ValidateViewProps> = ({ profile, onIdeasChanged }) => {
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [problem, setProblem] = useState('');
  const [customer, setCustomer] = useState('');
  const [solution, setSolution] = useState('');
  const [niche, setNiche] = useState('devtools');
  const [estimatedHours, setEstimatedHours] = useState<string>('150');
  const [deepSearch, setDeepSearch] = useState(false);

  const [runState, setRunState] = useState<RunState | null>(null);
  const [activeVerdict, setActiveVerdict] = useState<VerdictRecord | null>(null);
  const [activeIdea, setActiveIdea] = useState<IdeaRecord | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => cleanupRef.current?.();
  }, []);

  const totalHours = profile.hours_per_week * profile.weeks_available * profile.team_size;

  const applyPreset = (p: (typeof VALIDATE_PRESETS)[number]) => {
    setTitle(p.title);
    setSummary(p.summary);
    setProblem(p.problem);
    setCustomer(p.customer);
    setSolution(p.solution);
    setNiche(p.niche);
    setEstimatedHours(String(p.estimated_hours));
  };

  const handleValidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStarting(true);
    setActiveVerdict(null);
    setActiveIdea(undefined);
    cleanupRef.current?.();

    try {
      const res = await api.startValidate({
        title,
        summary,
        problem,
        customer,
        solution: solution || undefined,
        niche,
        estimated_hours: estimatedHours ? Number(estimatedHours) : undefined,
        deep_search: deepSearch,
      });

      cleanupRef.current = streamRunEvents(
        res.run_id,
        (next) => {
          setRunState(next);
          if (next.status === 'completed' && next.result?.verdict) {
            setActiveVerdict(next.result.verdict);
            setActiveIdea(next.result.idea);
            onIdeasChanged();
          }
        },
        (errMsg) => setError(errMsg)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed to start');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Validate Your Project Idea
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Retrieves multi-platform evidence, runs 4 parallel rubric scorer groups, checks all 4 hard gates, and computes 14 sensitivity tests.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            Student Capacity: {totalHours}h · Goal: {profile.goal.replace('_', ' ')}
          </div>
        </div>

        {/* Quick test presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500">Load sample scenario:</span>
          {VALIDATE_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p)}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {p.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleValidate} className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-8 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Idea Title
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Local-First Lecture Slide & Transcript Search Engine"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Niche
            </label>
            <select
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              <option value="devtools">DevTools</option>
              <option value="ai-evals">AI Evals</option>
              <option value="edtech">EdTech</option>
              <option value="security">Security</option>
              <option value="climate-tech">Climate Tech</option>
              <option value="fintech">FinTech</option>
              <option value="healthtech">HealthTech</option>
              <option value="productivity">Productivity</option>
            </select>
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Est. Hours (blank to clarify)
            </label>
            <input
              type="number"
              min={5}
              max={5000}
              value={estimatedHours}
              onChange={(e) => setEstimatedHours(e.target.value)}
              placeholder="e.g. 140"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-12 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              One-Line Summary
            </label>
            <input
              type="text"
              required
              minLength={10}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What does the product do in one clear sentence?"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-6 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Problem Statement
            </label>
            <textarea
              required
              rows={3}
              minLength={8}
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
              placeholder="What recurring pain or gap does this solve?"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-6 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Target Customer & Proposed Solution
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={customer}
              onChange={(e) => setCustomer(e.target.value)}
              placeholder="Target user segment (e.g. CS students preparing for technical exams)"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg mb-2"
            />
            <input
              type="text"
              value={solution}
              onChange={(e) => setSolution(e.target.value)}
              placeholder="Key differentiator / technical approach (optional)"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>

          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={deepSearch}
                onChange={(e) => setDeepSearch(e.target.checked)}
                className="rounded border-slate-300 accent-blue-600"
              />
              <Search className="w-3.5 h-3.5" />
              Request Deep Web Search & Live M4 Scouting (triggers M12 cost approval prompt)
            </label>

            <button
              type="submit"
              disabled={starting || runState?.status === 'running'}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              {starting || runState?.status === 'running' ? 'Validating...' : 'Run Validation'}
            </button>
          </div>
        </form>

        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </div>

      {runState && <LiveAgentStream run={runState} />}

      {activeVerdict && (
        <VerdictCardView
          idea={activeIdea}
          verdict={activeVerdict}
          onVerdictUpdated={(updated) => {
            setActiveVerdict(updated);
            onIdeasChanged();
          }}
        />
      )}
    </div>
  );
};
