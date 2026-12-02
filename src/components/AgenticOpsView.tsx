import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, RotateCcw, XCircle } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TraceRecord } from '../types/schemas';
import { api } from '../lib/api';

export const AgenticOpsView: React.FC = () => {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getAgentOpsSummary>> | null>(null);
  const [drift, setDrift] = useState<Awaited<ReturnType<typeof api.getDriftReport>> | null>(null);
  const [evalRes, setEvalRes] = useState<Awaited<ReturnType<typeof api.runEvalHarness>> | null>(null);
  const [promText, setPromText] = useState<string>('');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [traceSteps, setTraceSteps] = useState<TraceRecord[]>([]);
  const [replayInfo, setReplayInfo] = useState<Awaited<ReturnType<typeof api.replayRun>> | null>(null);
  const [tab, setTab] = useState<'overview' | 'eval' | 'registry' | 'metrics'>('overview');

  const loadAll = async () => {
    const [sumRes, driftRes, promRes] = await Promise.all([
      api.getAgentOpsSummary(),
      api.getDriftReport(),
      api.getPrometheusMetrics(),
    ]);
    setData(sumRes);
    setDrift(driftRes);
    setPromText(promRes);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleInspectRun = async (runId: string) => {
    setSelectedRunId(runId);
    setReplayInfo(null);
    const res = await api.getRunTrace(runId);
    setTraceSteps(res.traces);
  };

  const handleReplayRun = async (runId: string) => {
    const res = await api.replayRun(runId);
    setReplayInfo(res);
    setSelectedRunId(runId);
    setTraceSteps(res.steps);
  };

  const handleRunEval = async () => {
    const res = await api.runEvalHarness();
    setEvalRes(res);
  };

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {([
            ['overview', 'Traces, Costs & Drift'],
            ['eval', 'Eval Harness & Behavior Tests'],
            ['registry', 'Rubrics, Prompts & Fine-Tuning'],
            ['metrics', 'Prometheus /metrics'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'overview' && summary && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Total Runs</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">{summary.total_runs}</div>
              <div className="text-[11px] text-slate-400">{summary.completed_runs} ok · {summary.failed_runs} fail</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Avg Cost / Run</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">${summary.avg_cost_usd.toFixed(4)}</div>
              <div className="text-[11px] text-slate-400">Total ${summary.total_cost_usd.toFixed(4)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Avg Latency</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">{summary.avg_latency_ms}ms</div>
              <div className="text-[11px] text-slate-400">End-to-end run</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Cache Hit Rate</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">
                {(summary.cache_hit_rate * 100).toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-400">Profile+rubric keyed</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Fallbacks / Approvals</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">
                {summary.fallback_count} / {summary.approval_count}
              </div>
              <div className="text-[11px] text-slate-400">M10 fallback · M12 gate</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">Blocked Injections</div>
              <div className="font-mono tabular-nums text-xl font-bold mt-1">{summary.blocked_injections}</div>
              <div className="text-[11px] text-slate-400">M5/M12 sanitizer</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Latency by Agent Chart */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">Average Latency per Agent (ms)</h3>
              {summary.latency_by_agent.length > 0 ? (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.latency_by_agent.slice(0, 8)} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                      <XAxis type="number" tick={{ fontSize: 10, fill: '#64748b' }} />
                      <YAxis dataKey="agent" type="category" width={135} tick={{ fontSize: 10, fill: '#64748b' }} />
                      <Tooltip />
                      <Bar dataKey="avg_ms" name="Avg Latency (ms)" fill="#2563eb" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-12 text-center">
                  Run a Discover or Validate workflow to populate per-agent latency telemetry.
                </p>
              )}
            </div>

            {/* Drift Report */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold">Data & Verdict Drift Report</h3>
                {drift && (
                  <span
                    className={`text-xs font-mono font-semibold uppercase ${
                      drift.drift_status === 'healthy' ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  >
                    {drift.drift_status}
                  </span>
                )}
              </div>
              {drift && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-3 gap-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <div>Cards: {drift.data_freshness.total_cards}</div>
                    <div>Live Scouted: {drift.data_freshness.live_cards}</div>
                    <div>Latest: {drift.data_freshness.latest_fetched_at.slice(0, 10)}</div>
                  </div>
                  {drift.alerts.length > 0 ? (
                    <ul className="list-disc list-inside text-amber-700 dark:text-amber-400 space-y-1">
                      {drift.alerts.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-emerald-600 dark:text-emerald-400">
                      No distribution skew or stale source alerts detected.
                    </p>
                  )}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-4 font-mono tabular-nums">
                    {Object.entries(drift.verdict_distribution).map(([k, v]) => (
                      <span key={k}>
                        {k}: <strong>{v}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Recent Runs & Replay */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold">Recent Runs & Deterministic JSONL Replay</h3>
            {summary.recent_runs.length === 0 ? (
              <p className="text-xs text-slate-500">No runs recorded yet. Execute Validate or Discover first.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Run ID</th>
                      <th className="py-2 pr-3 font-medium">Workflow</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 pr-3 font-medium text-right">Steps</th>
                      <th className="py-2 pr-3 font-medium text-right">Latency</th>
                      <th className="py-2 pr-3 font-medium text-right">Cost</th>
                      <th className="py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {summary.recent_runs.map((r) => (
                      <tr key={r.run_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 pr-3">{r.run_id}</td>
                        <td className="py-2 pr-3 font-sans">{r.workflow}</td>
                        <td className="py-2 pr-3">{r.status}</td>
                        <td className="py-2 pr-3 text-right">{r.steps}</td>
                        <td className="py-2 pr-3 text-right">{r.latency_ms}ms</td>
                        <td className="py-2 pr-3 text-right">${r.cost_usd.toFixed(5)}</td>
                        <td className="py-2 text-right font-sans space-x-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleInspectRun(r.run_id)}
                            className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            Inspect Trace
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReplayRun(r.run_id)}
                            className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Replay ($0)
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {replayInfo && (
              <div className="p-3.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs font-mono tabular-nums">
                Deterministic Replay Complete ({replayInfo.run_id}): {replayInfo.steps_replayed} steps replayed from recorded tool outputs at $0.00000 cost (original run cost: ${replayInfo.original_cost_usd.toFixed(5)}, {replayInfo.original_tokens.toLocaleString()} tokens).
              </div>
            )}

            {selectedRunId && traceSteps.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                  JSONL Trace Steps for {selectedRunId} ({traceSteps.length} records)
                </div>
                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-[11px] text-left border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-1.5 pr-2">Step</th>
                        <th className="py-1.5 pr-2">Agent</th>
                        <th className="py-1.5 pr-2">Tool</th>
                        <th className="py-1.5 pr-2">Model</th>
                        <th className="py-1.5 pr-2">Output</th>
                        <th className="py-1.5 text-right">Tokens / Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {traceSteps.map((s) => (
                        <tr key={s.step_id}>
                          <td className="py-1.5 pr-2">{s.step_id}</td>
                          <td className="py-1.5 pr-2">{s.agent}</td>
                          <td className="py-1.5 pr-2">{s.tool}</td>
                          <td className="py-1.5 pr-2">{s.model}</td>
                          <td className="py-1.5 pr-2 font-sans max-w-sm truncate">{s.output}</td>
                          <td className="py-1.5 text-right whitespace-nowrap">
                            {s.tokens_in + s.tokens_out} tok · ${s.cost_usd.toFixed(5)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'eval' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-bold">M13 Evaluation Harness & Behavior Tests</h3>
              <p className="text-xs text-slate-500">
                Evaluates M11 against labelled cases (confusion matrix + false-GO-on-NO-GO rate) and verifies prompt-injection, abstention, JSON recovery, and timeout policies.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunEval}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run Evaluation Suite
            </button>
          </div>

          {evalRes ? (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-6 text-sm font-mono tabular-nums">
                <span>
                  Human Agreement: <strong>{(evalRes.agreement_rate * 100).toFixed(1)}%</strong>
                </span>
                <span>
                  False GO on NO-GO Errors: <strong className={evalRes.false_go_on_nogo_errors === 0 ? 'text-emerald-600' : 'text-red-600'}>{evalRes.false_go_on_nogo_errors}</strong>
                </span>
                <span>Cases: {evalRes.cases.length}</span>
              </div>

              {/* Confusion Matrix */}
              <div className="overflow-x-auto">
                <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                  Verdict Confusion Matrix (Rows = Expected Human Label, Cols = Engine Prediction)
                </h4>
                <table className="w-full max-w-xl text-xs font-mono tabular-nums border border-slate-200 dark:border-slate-800">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                      <th className="p-2 text-left">Expected \ Actual</th>
                      {evalRes.labels.map((l) => (
                        <th key={l} className="p-2 text-right">{l.replace('INSUFFICIENT_EVIDENCE', 'INSUFF')}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {evalRes.labels.map((rowLabel) => (
                      <tr key={rowLabel}>
                        <td className="p-2 font-semibold">{rowLabel.replace('INSUFFICIENT_EVIDENCE', 'INSUFF')}</td>
                        {evalRes.labels.map((colLabel) => {
                          const count = evalRes.confusion_matrix[rowLabel]?.[colLabel] ?? 0;
                          return (
                            <td
                              key={colLabel}
                              className={`p-2 text-right ${
                                rowLabel === colLabel && count > 0
                                  ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                  : count > 0
                                  ? 'text-red-600 font-bold'
                                  : 'text-slate-400'
                              }`}
                            >
                              {count}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 4 Behavior Tests */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Required Agent Behavior Tests (Section 7)
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {evalRes.behavior_tests.map((bt) => (
                    <div
                      key={bt.name}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs"
                    >
                      {bt.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{bt.name}</div>
                        <div className="text-slate-500 mt-0.5">{bt.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Click "Run Evaluation Suite" to compute the live confusion matrix and execute all 4 agent behavior tests.
            </p>
          )}
        </div>
      )}

      {tab === 'registry' && data && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-sm font-semibold">Locked Versioned Rubrics (Bundle r5)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.rubrics.map((r) => (
                <div key={r.dimension} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{r.label}</span>
                    <span className="font-mono text-xs text-blue-600 dark:text-blue-400">{r.version}</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <div><strong>5:</strong> {r.anchors[5]}</div>
                    <div><strong>3:</strong> {r.anchors[3]}</div>
                    <div><strong>0:</strong> {r.anchors[0]}</div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Features: {r.features.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="font-display text-sm font-semibold">M10t Offline Fine-Tuning Pipeline Status</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              The live runtime uses hosted Gemini (<span className="font-mono">gemini-4-hydrogen</span> with automatic fallback to <span className="font-mono">gemini-3.1-flash-lite</span>). Complete reproducible dataset generation, idea-grouped 80/20 splitting, QLoRA (3B model) training, and 3-way evaluation scripts (Base vs. Fine-Tuned vs. Hosted) are provided in <span className="font-mono">jobs/finetune/</span> for free Colab/Kaggle GPU execution. No fine-tuning metrics are fabricated in the UI prior to real GPU training.
            </p>
          </div>
        </div>
      )}

      {tab === 'metrics' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold">Live Prometheus Metrics (GET /api/metrics)</h3>
            <button
              type="button"
              onClick={loadAll}
              className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <pre className="p-4 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto leading-relaxed">
            {promText}
          </pre>
        </div>
      )}
    </div>
  );
};
