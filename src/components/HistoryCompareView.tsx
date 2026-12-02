import React, { useEffect, useState } from 'react';
import { ArrowLeft, GitCompare, Search } from 'lucide-react';
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import type { DimensionName, IdeaRecord } from '../types/schemas';
import { api } from '../lib/api';
import { VerdictCardView } from './VerdictCardView';

const DIM_LABELS: Record<DimensionName, string> = {
  demand_pain: 'Demand & Pain',
  competition: 'Competition',
  differentiation: 'Differentiation',
  feasibility: 'Feasibility',
  risk: 'Risk Safety',
  learning: 'Learning Value',
};

interface HistoryCompareViewProps {
  ideas: IdeaRecord[];
  selectedIdeaId: string | null;
  onSelectIdea: (ideaId: string | null) => void;
  onIdeasChanged: () => void;
  initialMode?: 'history' | 'compare';
}

export const HistoryCompareView: React.FC<HistoryCompareViewProps> = ({
  ideas,
  selectedIdeaId,
  onSelectIdea,
  onIdeasChanged,
  initialMode = 'history',
}) => {
  const [mode, setMode] = useState<'history' | 'compare'>(initialMode);
  const [search, setSearch] = useState('');
  const [verdictFilter, setVerdictFilter] = useState<string>('all');
  const [detailedIdea, setDetailedIdea] = useState<IdeaRecord | null>(null);
  const [activeVersionNum, setActiveVersionNum] = useState<number>(1);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Compare state
  const [compareA, setCompareA] = useState<string>(ideas[0]?.id ?? '');
  const [compareB, setCompareB] = useState<string>(ideas[1]?.id ?? '');
  const [compared, setCompared] = useState<{ a: IdeaRecord; b: IdeaRecord } | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!selectedIdeaId) {
      setDetailedIdea(null);
      return;
    }
    setLoadingDetail(true);
    api
      .getIdea(selectedIdeaId)
      .then((res) => {
        setDetailedIdea(res);
        setActiveVersionNum(res.latest_version ?? 1);
      })
      .finally(() => setLoadingDetail(false));
  }, [selectedIdeaId]);

  useEffect(() => {
    if (mode !== 'compare') return;
    if (!compareA && ideas[0]) setCompareA(ideas[0].id);
    if (!compareB && ideas[1]) setCompareB(ideas[1].id);
  }, [mode, ideas, compareA, compareB]);

  useEffect(() => {
    if (mode !== 'compare' || !compareA || !compareB || compareA === compareB) {
      setCompared(null);
      return;
    }
    api
      .compareIdeas(compareA, compareB)
      .then(setCompared)
      .catch(() => setCompared(null));
  }, [mode, compareA, compareB]);

  // Single Idea Detail View with Version Switcher
  if (selectedIdeaId && detailedIdea) {
    const versionObj =
      detailedIdea.versions?.find((v) => v.version === activeVersionNum) ??
      detailedIdea.versions?.[detailedIdea.versions.length - 1];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onSelectIdea(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to History
          </button>

          {detailedIdea.versions && detailedIdea.versions.length > 1 && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {detailedIdea.versions.map((v) => (
                <button
                  key={v.version}
                  type="button"
                  onClick={() => setActiveVersionNum(v.version)}
                  className={`px-3 py-1 text-xs font-mono font-medium rounded-md cursor-pointer ${
                    activeVersionNum === v.version
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  v{v.version} ({v.verdict?.verdict})
                </button>
              ))}
            </div>
          )}
        </div>

        {versionObj?.change_note && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
            <strong className="text-slate-900 dark:text-white">Version v{versionObj.version} Change Note: </strong>
            {versionObj.change_note}
          </div>
        )}

        {versionObj?.verdict && (
          <VerdictCardView
            idea={detailedIdea}
            verdict={versionObj.verdict}
            onVerdictUpdated={() => {
              onIdeasChanged();
              api.getIdea(detailedIdea.id).then((fresh) => {
                setDetailedIdea(fresh);
                setActiveVersionNum(fresh.latest_version ?? 1);
              });
            }}
          />
        )}
      </div>
    );
  }

  const filtered = ideas.filter((i) => {
    const matchesSearch =
      !search.trim() ||
      `${i.title} ${i.niche}`.toLowerCase().includes(search.toLowerCase());
    const matchesVerdict =
      verdictFilter === 'all' || i.latest_verdict?.verdict === verdictFilter;
    return matchesSearch && matchesVerdict;
  });

  const dims: DimensionName[] = [
    'demand_pain',
    'competition',
    'differentiation',
    'feasibility',
    'risk',
    'learning',
  ];

  const compareRadar =
    compared && compared.a.latest_verdict && compared.b.latest_verdict
      ? dims.map((d) => ({
          dimension: DIM_LABELS[d],
          A: compared.a.latest_verdict?.scores.find((s) => s.dimension === d)?.score ?? 0,
          B: compared.b.latest_verdict?.scores.find((s) => s.dimension === d)?.score ?? 0,
        }))
      : [];

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('history')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'history'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Saved Ideas & Versions ({ideas.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('compare')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'compare'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            Compare Two Ideas
          </button>
        </div>

        {mode === 'history' && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ideas..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <select
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              <option value="all">All Verdicts</option>
              <option value="GO">GO</option>
              <option value="PIVOT">PIVOT</option>
              <option value="NO-GO">NO-GO</option>
              <option value="INSUFFICIENT_EVIDENCE">INSUFFICIENT EVIDENCE</option>
            </select>
          </div>
        )}
      </div>

      {loadingDetail && (
        <div className="text-sm text-slate-500">Loading verdict history...</div>
      )}

      {/* History Table */}
      {mode === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No validated ideas match your filter yet.
              </p>
              <p className="text-xs text-slate-500">
                Run Discover or Validate to generate evidence-backed verdicts and version history.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-3 px-4 font-medium">Idea Title</th>
                    <th className="py-3 px-4 font-medium">Origin · Niche</th>
                    <th className="py-3 px-4 font-medium">Verdict</th>
                    <th className="py-3 px-4 font-medium text-right">Score</th>
                    <th className="py-3 px-4 font-medium text-right">Conf.</th>
                    <th className="py-3 px-4 font-medium text-right">Ver.</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((idea) => {
                    const v = idea.latest_verdict;
                    return (
                      <tr
                        key={idea.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-white max-w-sm truncate">
                          {idea.title}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {idea.source === 'generated' ? 'Discover' : 'Own Idea'} · {idea.niche}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-mono text-xs font-bold ${
                              v?.verdict === 'GO'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : v?.verdict === 'PIVOT'
                                ? 'text-amber-600 dark:text-amber-400'
                                : v?.verdict === 'NO-GO'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500'
                            }`}
                          >
                            {v?.verdict.replace('_', ' ') ?? '—'}
                          </span>
                          {v?.stability && (
                            <span className="text-[11px] font-mono text-slate-400 ml-2">
                              {v.stability}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                          {v ? v.score.toFixed(1) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {v ? `${(v.confidence * 100).toFixed(0)}%` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                          v{idea.latest_version ?? 1}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onSelectIdea(idea.id)}
                            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            Inspect Verdict
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Side-by-Side Comparison View (U9) */}
      {mode === 'compare' && (
        <div className="space-y-6">
          {ideas.length < 2 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
              Validate or discover at least 2 ideas to compare them side-by-side across all six dimensions.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-blue-600 dark:text-blue-400">
                    Idea A
                  </label>
                  <select
                    value={compareA}
                    onChange={(e) => setCompareA(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    {ideas.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title} ({i.latest_verdict?.verdict} · {i.latest_verdict?.score.toFixed(1)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    Idea B
                  </label>
                  <select
                    value={compareB}
                    onChange={(e) => setCompareB(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    {ideas.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.title} ({i.latest_verdict?.verdict} · {i.latest_verdict?.score.toFixed(1)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {compared && compared.a.latest_verdict && compared.b.latest_verdict && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                    <h3 className="font-display text-sm font-semibold mb-2">
                      Six-Dimension Overlay
                    </h3>
                    <div className="h-72 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart data={compareRadar}>
                          <PolarGrid stroke="#94a3b8" strokeOpacity={0.25} />
                          <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 10, fill: '#64748b' }} />
                          <PolarRadiusAxis domain={[0, 5]} tick={{ fontSize: 9 }} />
                          <Radar name={compared.a.title.slice(0, 22)} dataKey="A" stroke="#2563eb" fill="#2563eb" fillOpacity={0.2} />
                          <Radar name={compared.b.title.slice(0, 22)} dataKey="B" stroke="#16a34a" fill="#16a34a" fillOpacity={0.2} />
                          <Legend wrapperStyle={{ fontSize: '11px' }} />
                          <Tooltip />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3 font-medium">Metric</th>
                          <th className="py-2 pr-3 font-medium text-blue-600 dark:text-blue-400">
                            {compared.a.title.slice(0, 26)}
                          </th>
                          <th className="py-2 pr-3 font-medium text-emerald-600 dark:text-emerald-400">
                            {compared.b.title.slice(0, 26)}
                          </th>
                          <th className="py-2 font-medium text-right">Delta (A − B)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                        <tr>
                          <td className="py-2.5 pr-3 font-sans font-semibold text-slate-900 dark:text-white">Verdict</td>
                          <td className="py-2.5 pr-3 font-bold">{compared.a.latest_verdict.verdict} ({compared.a.latest_verdict.stability})</td>
                          <td className="py-2.5 pr-3 font-bold">{compared.b.latest_verdict.verdict} ({compared.b.latest_verdict.stability})</td>
                          <td className="py-2.5 text-right text-slate-400">—</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 pr-3 font-sans font-semibold text-slate-900 dark:text-white">Weighted Score</td>
                          <td className="py-2.5 pr-3">{compared.a.latest_verdict.score.toFixed(1)}</td>
                          <td className="py-2.5 pr-3">{compared.b.latest_verdict.score.toFixed(1)}</td>
                          <td className="py-2.5 text-right">
                            {(compared.a.latest_verdict.score - compared.b.latest_verdict.score).toFixed(1)}
                          </td>
                        </tr>
                        {dims.map((d) => {
                          const sa = compared.a.latest_verdict!.scores.find((s) => s.dimension === d)?.score ?? 0;
                          const sb = compared.b.latest_verdict!.scores.find((s) => s.dimension === d)?.score ?? 0;
                          const diff = sa - sb;
                          return (
                            <tr key={d}>
                              <td className="py-2 pr-3 font-sans text-slate-700 dark:text-slate-300">{DIM_LABELS[d]}</td>
                              <td className="py-2 pr-3">{sa.toFixed(1)} / 5</td>
                              <td className="py-2 pr-3">{sb.toFixed(1)} / 5</td>
                              <td
                                className={`py-2 text-right font-semibold ${
                                  diff > 0 ? 'text-blue-600' : diff < 0 ? 'text-emerald-600' : 'text-slate-400'
                                }`}
                              >
                                {diff > 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
