import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, ShieldAlert } from 'lucide-react';
import type { RunState } from '../types/schemas';
import { api } from '../lib/api';

interface LiveAgentStreamProps {
  run: RunState;
  onActionSubmitted?: () => void;
}

export const LiveAgentStream: React.FC<LiveAgentStreamProps> = ({ run, onActionSubmitted }) => {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [showTraces, setShowTraces] = useState(true);

  const isRunning = run.status === 'running' || run.status === 'queued';
  const costPct = Math.min(100, Math.round((run.budget.used_cost_usd / Math.max(0.001, run.budget.max_cost_usd)) * 100));

  const handleSubmitAnswers = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.answerClarification(run.id, answers);
      onActionSubmitted?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproval = async (approved: boolean) => {
    setSubmitting(true);
    try {
      await api.approveRunStep(run.id, approved);
      onActionSubmitted?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
      {/* Header & Live Progress */}
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {isRunning && <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />}
            {run.status === 'completed' && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
            {(run.status === 'failed' || run.status === 'budget_stopped') && (
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            )}
            {(run.status === 'awaiting_approval' || run.status === 'awaiting_clarification') && (
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {run.current_step}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                Run {run.id} · Agent: {run.current_agent} · Status: {run.status.replace('_', ' ')}
              </p>
            </div>
          </div>

          {/* Real Budget Telemetry */}
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            <span>
              Spend: ${run.budget.used_cost_usd.toFixed(5)} / ${run.budget.max_cost_usd.toFixed(2)} ({costPct}%)
            </span>
            <span>·</span>
            <span>
              Tokens: {run.budget.used_tokens.toLocaleString()} / {run.budget.max_tokens.toLocaleString()}
            </span>
            <span>·</span>
            <span>
              Steps: {run.budget.used_steps}/{run.budget.max_steps}
            </span>
          </div>
        </div>

        <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              run.status === 'failed'
                ? 'bg-red-600'
                : run.status === 'completed'
                ? 'bg-emerald-600'
                : 'bg-blue-600'
            }`}
            style={{ width: `${run.progress_pct}%` }}
          />
        </div>

        {run.error && (
          <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-4 py-3">
            {run.error}
          </div>
        )}
      </div>

      {/* U5 Interactive Clarifying Questions Prompt */}
      {run.status === 'awaiting_clarification' && run.questions && run.questions.length > 0 && (
        <form onSubmit={handleSubmitAnswers} className="p-6 bg-amber-50/50 dark:bg-amber-950/20 space-y-4">
          <div>
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Clarifying Questions Required
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Answering these specific gaps can directly change your Feasibility, Duplicate, or Demand verdict.
            </p>
          </div>
          <div className="space-y-4">
            {run.questions.map((q) => (
              <div key={q.id} className="space-y-2">
                <label className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                  {q.question}
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400">{q.why_it_matters}</p>
                {q.suggested_options && q.suggested_options.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {q.suggested_options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
                          answers[q.id] === opt
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-blue-500'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  required
                  value={answers[q.id] ?? ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Type your answer or select an option above..."
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            ))}
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer disabled:opacity-60"
          >
            {submitting ? 'Resuming Agents...' : 'Submit Answers & Continue Validation'}
          </button>
        </form>
      )}

      {/* U4 Interactive Approval Prompt for Expensive Deep Search */}
      {run.status === 'awaiting_approval' && run.approval_request && (
        <div className="p-6 bg-amber-50/50 dark:bg-amber-950/20 space-y-4">
          <div className="space-y-1">
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Approval Required: External Deep Search & Live Scouting
            </h4>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {run.approval_request.reason}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
            <span>Estimated Additional Spend: ${run.approval_request.estimated_cost_usd.toFixed(4)}</span>
            <span>·</span>
            <span>Estimated Tokens: ~{run.approval_request.estimated_tokens.toLocaleString()}</span>
            <span>·</span>
            <span>Run Cap: ${run.approval_request.budget_cap_usd.toFixed(2)}</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleApproval(true)}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer disabled:opacity-60"
            >
              Approve Deep Search
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleApproval(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-60"
            >
              Decline (Use Local KB Only)
            </button>
          </div>
        </div>
      )}

      {/* Live M8 Multi-Agent Debate Feed (for Discover workflow) */}
      {run.debate_log && run.debate_log.length > 0 && (
        <div className="p-6 space-y-3">
          <h4 className="font-display text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Multi-Agent Ideation Debate (M8 Ideator · Gap Analyst · Skeptic · M12 Critic)
          </h4>
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {run.debate_log.map((d, idx) => (
              <div
                key={idx}
                className="py-2.5 border-b border-slate-100 dark:border-slate-800/80 last:border-0 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      Round {d.round} · {d.agent.replace('_', ' ')}
                    </span>
                    <span className="text-slate-400">/</span>
                    <span className="font-medium text-slate-700 dark:text-slate-300">{d.idea_title}</span>
                  </div>
                  {d.outcome && (
                    <span
                      className={`font-mono font-medium ${
                        d.outcome === 'defeated'
                          ? 'text-red-600 dark:text-red-400'
                          : d.outcome === 'survived' || d.outcome === 'objection_rejected'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {d.outcome.replace('_', ' ')}
                    </span>
                  )}
                </div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{d.message}</p>
                {d.evidence_ids.length > 0 && (
                  <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                    Evidence: {d.evidence_ids.join(', ')}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Step Trace Table */}
      <div className="p-6 space-y-3">
        <button
          type="button"
          onClick={() => setShowTraces(!showTraces)}
          className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          <span>Live Execution Trace ({run.traces.length} steps recorded to M13 JSONL)</span>
          {showTraces ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showTraces && run.traces.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">Agent</th>
                  <th className="py-2 pr-3 font-medium">Tool / Action</th>
                  <th className="py-2 pr-3 font-medium">Output</th>
                  <th className="py-2 pr-3 font-medium text-right">Latency</th>
                  <th className="py-2 font-medium text-right">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {run.traces.map((t) => (
                  <tr key={t.step_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 pr-3 font-mono tabular-nums text-slate-400">{t.step_id}</td>
                    <td className="py-2 pr-3 font-mono text-slate-900 dark:text-slate-200 whitespace-nowrap">
                      {t.agent}
                    </td>
                    <td className="py-2 pr-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {t.tool}
                      {t.cache_hit ? ' (cache hit)' : ''}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-300 max-w-md truncate" title={t.output}>
                      {t.output}
                    </td>
                    <td className="py-2 pr-3 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {t.latency_ms}ms
                    </td>
                    <td className="py-2 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      ${t.cost_usd.toFixed(5)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
