import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Loader2,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import type {
  ChallengeResult,
  DimensionName,
  EvidenceItem,
  IdeaRecord,
  IdeaVersionRecord,
  VerdictRecord,
} from '../types/schemas';
import { api } from '../lib/api';

const DIMENSION_LABELS: Record<DimensionName, string> = {
  demand_pain: 'Demand & Pain',
  competition: 'Competition Room',
  differentiation: 'Differentiation',
  feasibility: 'Feasibility',
  risk: 'Risk Safety',
  learning: 'Learning Value',
};

function safeHref(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}

interface VerdictCardViewProps {
  idea?: IdeaRecord;
  verdict: VerdictRecord;
  onVerdictUpdated?: (updatedVerdict: VerdictRecord, newVersion?: IdeaVersionRecord) => void;
}

export const VerdictCardView: React.FC<VerdictCardViewProps> = ({
  idea,
  verdict,
  onVerdictUpdated,
}) => {
  const [challengeDim, setChallengeDim] = useState<DimensionName | null>(null);
  const [objectionText, setObjectionText] = useState('');
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [challengeResult, setChallengeResult] = useState<ChallengeResult | null>(null);

  const [whatIfLoading, setWhatIfLoading] = useState<string | null>(null);
  const [customWhatIf, setCustomWhatIf] = useState('');
  const [whatIfDiff, setWhatIfDiff] = useState<{
    prev: IdeaVersionRecord;
    next: IdeaVersionRecord;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const evidenceMap = new Map<string, EvidenceItem>();
  for (const ev of verdict.evidence_items ?? []) {
    evidenceMap.set(ev.evidence_id, ev);
  }

  const radarData = verdict.scores.map((s) => ({
    dimension: DIMENSION_LABELS[s.dimension],
    score: s.score,
    fullMark: 5,
  }));

  const verdictColor =
    verdict.verdict === 'GO'
      ? 'text-emerald-600 dark:text-emerald-400'
      : verdict.verdict === 'PIVOT'
      ? 'text-amber-600 dark:text-amber-400'
      : verdict.verdict === 'NO-GO'
      ? 'text-red-600 dark:text-red-400'
      : 'text-slate-600 dark:text-slate-300';

  const handleRunChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeDim || !verdict.idea_id) return;
    setChallengeLoading(true);
    setActionError(null);
    try {
      const res = await api.challengeIdea(verdict.idea_id, challengeDim, objectionText || undefined);
      setChallengeResult(res);
      setChallengeDim(null);
      setObjectionText('');
      onVerdictUpdated?.(res.updated_verdict);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Challenge failed');
    } finally {
      setChallengeLoading(false);
    }
  };

  const handleApplyWhatIf = async (changeText: string, dim?: DimensionName) => {
    if (!changeText.trim() || !verdict.idea_id) return;
    setWhatIfLoading(changeText);
    setActionError(null);
    try {
      const res = await api.applyWhatIf(verdict.idea_id, changeText, dim);
      setWhatIfDiff({ prev: res.previous_version, next: res.new_version });
      if (res.new_version.verdict) {
        onVerdictUpdated?.(res.new_version.verdict, res.new_version);
      }
      setCustomWhatIf('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'What-if evaluation failed');
    } finally {
      setWhatIfLoading(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Primary Verdict Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
              <span>Version v{verdict.version}</span>
              <span>·</span>
              <span>Engine {verdict.versions.engine}</span>
              <span>·</span>
              <span>Rubrics {verdict.versions.rubrics}</span>
              {verdict.cache_hit && (
                <>
                  <span>·</span>
                  <span className="text-blue-600 dark:text-blue-400">Served from M2 Cache</span>
                </>
              )}
            </div>
            {idea && (
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {idea.title}
              </h2>
            )}
            <div className="flex flex-wrap items-baseline gap-4 pt-1">
              <span className={`font-display text-3xl font-extrabold tracking-tight ${verdictColor}`}>
                {verdict.verdict.replace('_', ' ')}
              </span>
              <span className="text-sm font-mono font-medium text-slate-600 dark:text-slate-400">
                Stability: {verdict.stability}
              </span>
              <span className="text-sm text-slate-500 dark:text-slate-400">
                Weakest: {DIMENSION_LABELS[verdict.weakest_dimension]}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-4 lg:pt-0 lg:pl-8 shrink-0">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Weighted Score</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {verdict.score.toFixed(1)}
                <span className="text-sm font-normal text-slate-400">/100</span>
              </div>
              <div className="text-[11px] font-mono text-slate-500">
                GO ≥ {verdict.thresholds.T_go} · NO &lt; {verdict.thresholds.T_no}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Confidence</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {(verdict.confidence * 100).toFixed(0)}%
              </div>
              <div className="text-[11px] font-mono text-slate-500">Min 50% required</div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Sensitivity</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {verdict.sensitivity.flipped}/{verdict.sensitivity.runs}
              </div>
              <div className="text-[11px] font-mono text-slate-500">Verdict flips</div>
            </div>
          </div>
        </div>

        {/* U10: Explicit INSUFFICIENT EVIDENCE explanation */}
        {verdict.verdict === 'INSUFFICIENT_EVIDENCE' && (
          <div className="bg-slate-100 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-700 rounded-lg p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Abstained Instead of Guessing — Missing Evidence
            </div>
            <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-300 space-y-1">
              {(verdict.missing_evidence ?? ['Insufficient multi-platform sources or confidence below 50%.']).map(
                (msg, i) => (
                  <li key={i}>{msg}</li>
                )
              )}
            </ul>
          </div>
        )}

        {/* Hard Gates Grid */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
            Deterministic Hard Gates (Checked Before Weighted Scoring)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {(['evidence', 'feasibility', 'risk', 'duplicate'] as const).map((gKey) => {
              const gate = verdict.gates.details[gKey];
              const passed = gate.status === 'pass';
              return (
                <div
                  key={gKey}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold capitalize text-slate-900 dark:text-white">
                      {gKey} Gate
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${
                        passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug">{gate.reason}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {actionError && (
        <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-4 py-3">
          {actionError}
        </div>
      )}

      {/* Challenge Critic Result Banner */}
      {challengeResult && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              M12 Critic Challenge Audit — {DIMENSION_LABELS[challengeResult.dimension]}
            </h4>
            <span
              className={`font-mono text-xs font-semibold ${
                challengeResult.critic_status === 'supported'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {challengeResult.critic_status === 'supported'
                ? 'OBJECTION ACCEPTED (SCORE ADJUSTED)'
                : 'OBJECTION DISCARDED (UNSUPPORTED)'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            <strong className="text-slate-800 dark:text-slate-200">Objection:</strong> {challengeResult.objection}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            <strong className="text-slate-800 dark:text-slate-200">Critic Ruling:</strong> {challengeResult.critic_reason}
          </p>
          <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 pt-1">
            Score: {challengeResult.score_before.toFixed(1)} → {challengeResult.score_after.toFixed(1)} · Confidence:{' '}
            {(challengeResult.confidence_before * 100).toFixed(0)}% → {(challengeResult.confidence_after * 100).toFixed(0)}%
          </div>
        </div>
      )}

      {/* What-If Version Diff Banner */}
      {whatIfDiff && (
        <div className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-blue-700 dark:text-blue-400">
            <GitBranch className="w-4 h-4" />
            Created Version v{whatIfDiff.next.version} via M9 + M11 Re-evaluation
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Applied change: {whatIfDiff.next.change_note}
          </p>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200">
            <span>
              v{whatIfDiff.prev.version}: {whatIfDiff.prev.verdict?.verdict} ({whatIfDiff.prev.verdict?.score.toFixed(1)}/100)
            </span>
            <span>→</span>
            <span className="font-bold">
              v{whatIfDiff.next.version}: {whatIfDiff.next.verdict?.verdict} ({whatIfDiff.next.verdict?.score.toFixed(1)}/100,{' '}
              {whatIfDiff.next.verdict?.stability})
            </span>
          </div>
        </div>
      )}

      {/* 6 Dimensions + Radar Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Six Dimension Scores & Evidence Citations
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Floor: {verdict.thresholds.floor} on first 5 dimensions
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {verdict.scores.map((ds) => {
              const weight = verdict.weights[ds.dimension] ?? 0;
              const belowFloor = ds.dimension !== 'learning' && ds.score < verdict.thresholds.floor;
              return (
                <div key={ds.dimension} className="py-4 first:pt-1 last:pb-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {DIMENSION_LABELS[ds.dimension]}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Weight {weight}% · Conf {(ds.confidence * 100).toFixed(0)}% · {ds.rubric_version}
                      </span>
                      {belowFloor && (
                        <span className="text-xs font-mono font-semibold text-red-600 dark:text-red-400">
                          Below floor
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                        {ds.score.toFixed(1)} / 5.0
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setChallengeDim(challengeDim === ds.dimension ? null : ds.dimension);
                          setObjectionText('');
                        }}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Challenge
                      </button>
                    </div>
                  </div>

                  {/* Score bar */}
                  <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        ds.score >= 3.5
                          ? 'bg-emerald-600'
                          : ds.score >= 2.0
                          ? 'bg-blue-600'
                          : 'bg-red-500'
                      }`}
                      style={{ width: `${(ds.score / 5) * 100}%` }}
                    />
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{ds.reason}</p>

                  {/* Evidence IDs linking to real source URLs */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono">
                    {ds.evidence_ids.length > 0 ? (
                      ds.evidence_ids.map((eid) => {
                        const ev = evidenceMap.get(eid);
                        return ev ? (
                          <a
                            key={eid}
                            href={safeHref(ev.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                            title={ev.quote}
                          >
                            {eid} ({ev.source})
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span key={eid} className="text-slate-500">
                            {eid}
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-slate-400">No evidence citations</span>
                    )}
                  </div>

                  {/* Inline Challenge Form */}
                  {challengeDim === ds.dimension && (
                    <form
                      onSubmit={handleRunChallenge}
                      className="mt-3 p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                        Challenge {DIMENSION_LABELS[ds.dimension]} Claim (M8 Skeptic + M12 Critic Audit)
                      </div>
                      <input
                        type="text"
                        value={objectionText}
                        onChange={(e) => setObjectionText(e.target.value)}
                        placeholder="Optional: enter a specific counter-claim (leave blank for M8 Skeptic to generate one from M6 evidence)"
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={challengeLoading}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-60"
                        >
                          {challengeLoading ? 'Auditing Evidence...' : 'Run Critic Challenge'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setChallengeDim(null)}
                          className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Radar Chart + Sensitivity + What-Would-Make-GO */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-2">
              Six-Dimension Profile
            </h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid stroke="#94a3b8" strokeOpacity={0.25} />
                  <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 10, fill: '#64748b' }} />
                  <PolarRadiusAxis angle={30} domain={[0, 5]} tick={{ fontSize: 9 }} />
                  <Radar
                    name="Score"
                    dataKey="score"
                    stroke="#2563eb"
                    fill="#2563eb"
                    fillOpacity={0.22}
                  />
                  <Tooltip />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Sensitivity Flips */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Sensitivity & Stability ({verdict.stability})
            </h3>
            {verdict.sensitivity.flips.length > 0 ? (
              <div className="space-y-1.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                <p className="font-sans text-amber-700 dark:text-amber-400">
                  Verdict flips under {verdict.sensitivity.flipped} of {verdict.sensitivity.runs} perturbations:
                </p>
                {verdict.sensitivity.flips.slice(0, 5).map((f, i) => (
                  <div key={i} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <span className="truncate pr-2">{f.perturbation}</span>
                    <span className="shrink-0 font-semibold">
                      {f.new_score} ({f.new_verdict})
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Holds steady across all {verdict.sensitivity.runs} weight (±20%) and least-confident score (±1) tests.
              </p>
            )}
          </div>

          {/* U7: What Would Make This GO? */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                What Would Make This GO?
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Applying a change re-runs M9 scorers and M11 engine to compute version v{verdict.version + 1}.
              </p>
            </div>

            {verdict.what_would_make_go.length > 0 ? (
              <div className="space-y-3">
                {verdict.what_would_make_go.map((w, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {w.change}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        Projected: {w.new_score}/100 ({w.new_verdict}, {w.new_stability})
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(whatIfLoading)}
                        onClick={() => handleApplyWhatIf(w.change, w.dimension)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {whatIfLoading === w.change && <Loader2 className="w-3 h-3 animate-spin" />}
                        Apply (Create v{verdict.version + 1})
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-emerald-600 dark:text-emerald-400">
                This idea already achieved a STABLE GO verdict.
              </p>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Or test a custom What-If pivot
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customWhatIf}
                  onChange={(e) => setCustomWhatIf(e.target.value)}
                  placeholder="e.g. Narrow to solo Postgres devs and cut scope to 100h"
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
                <button
                  type="button"
                  disabled={!customWhatIf.trim() || Boolean(whatIfLoading)}
                  onClick={() => handleApplyWhatIf(customWhatIf)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Run v{verdict.version + 1}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Supporting Evidence Quotes Table */}
      {verdict.evidence_items && verdict.evidence_items.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Retrieved Evidence Grounding ({verdict.evidence_items.length} M6 Chunks)
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {verdict.evidence_items.map((ev) => (
              <div key={ev.evidence_id} className="py-3 flex flex-col md:flex-row md:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                      {ev.evidence_id}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-medium text-slate-900 dark:text-white">{ev.card_name ?? ev.card_id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{ev.source}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    "{ev.quote}"
                  </p>
                </div>
                <a
                  href={safeHref(ev.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Source
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
