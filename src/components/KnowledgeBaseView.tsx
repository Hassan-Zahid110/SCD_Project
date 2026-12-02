import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Search } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { EvidenceItem, IdeaCard, NicheAnalytics } from '../types/schemas';
import { api } from '../lib/api';

function safeHref(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '#';
  } catch {
    return '#';
  }
}

export const KnowledgeBaseView: React.FC = () => {
  const [kbData, setKbData] = useState<Awaited<ReturnType<typeof api.getKbStats>> | null>(null);
  const [cards, setCards] = useState<IdeaCard[]>([]);
  const [selectedNiche, setSelectedNiche] = useState<NicheAnalytics | null>(null);

  // Hybrid Search Tester
  const [searchQuery, setSearchQuery] = useState('Postgres migration lock PR check');
  const [searchResults, setSearchResults] = useState<{
    items: EvidenceItem[];
    cacheHit: boolean;
    usedVectorEmbeddings: boolean;
  } | null>(null);
  const [searching, setSearching] = useState(false);

  // Live Scout Ingestion
  const [scoutTopic, setScoutTopic] = useState('developer tools AI');
  const [scouting, setScouting] = useState(false);
  const [scoutReport, setScoutReport] = useState<
    Array<{ source: string; fetched: number; added: number; dropped_duplicates: number; injections_blocked: number; error?: string }>
  >([]);

  // 20-Query Retrieval Benchmark
  const [evaluating, setEvaluating] = useState(false);
  const [evalReport, setEvalReport] = useState<Awaited<ReturnType<typeof api.evaluateRetrieval>> | null>(null);

  const loadData = async () => {
    const [statsRes, cardsRes] = await Promise.all([api.getKbStats(), api.listKbCards()]);
    setKbData(statsRes);
    setCards(cardsRes.cards);
    if (!selectedNiche && statsRes.niches.length > 0) {
      setSelectedNiche(statsRes.niches[0]);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleHybridSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const res = await api.searchKb(searchQuery, { top_k: 6 });
      setSearchResults(res);
    } finally {
      setSearching(false);
    }
  };

  const handleRunScouts = async (e: React.FormEvent) => {
    e.preventDefault();
    setScouting(true);
    try {
      const res = await api.runScouts(scoutTopic);
      setScoutReport(res.results);
      await loadData();
    } finally {
      setScouting(false);
    }
  };

  const handleEvalRetrieval = async () => {
    setEvaluating(true);
    try {
      const res = await api.evaluateRetrieval();
      setEvalReport(res);
    } finally {
      setEvaluating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      {kbData && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">Total Idea Cards</div>
            <div className="font-mono tabular-nums text-2xl font-bold mt-1">{kbData.stats.total_cards}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {kbData.stats.seed_cards} seed · {kbData.stats.live_cards} live scouted
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">Indexed Chunks</div>
            <div className="font-mono tabular-nums text-2xl font-bold mt-1">{kbData.stats.total_chunks}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {kbData.stats.embedded_chunks} vector-embedded
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">Active Sources</div>
            <div className="font-mono tabular-nums text-2xl font-bold mt-1">
              {Object.keys(kbData.stats.by_source).length}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 truncate">
              {Object.keys(kbData.stats.by_source).join(', ')}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">Tracked Niches (M7)</div>
            <div className="font-mono tabular-nums text-2xl font-bold mt-1">{kbData.niches.length}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {kbData.niches.filter((n) => n.status === 'rising').length} rising trends
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-slate-500">Injections Blocked (M5)</div>
            <div className="font-mono tabular-nums text-2xl font-bold mt-1">
              {kbData.tool_metrics.blocked_injections}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {kbData.allowed_domains.length} allow-listed hosts
            </div>
          </div>
        </div>
      )}

      {/* M7 Niche & Trend Map */}
      {kbData && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">M7 Niche Opportunity Map</h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {kbData.niches.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setSelectedNiche(n)}
                  className={`w-full text-left py-2.5 px-2 rounded-md transition-colors cursor-pointer flex items-center justify-between ${
                    selectedNiche?.id === n.id
                      ? 'bg-blue-50 dark:bg-blue-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">{n.name}</div>
                    <div className="text-xs text-slate-500 font-mono">
                      {n.size} cards · slope {n.trend_slope > 0 ? `+${n.trend_slope}` : n.trend_slope}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-mono font-semibold uppercase ${
                      n.status === 'rising'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : n.status === 'saturated'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {n.status}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            {selectedNiche && (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {selectedNiche.name} — Monthly Trend Series
                    </h3>
                    <p className="text-xs text-slate-500 font-mono">
                      Status: {selectedNiche.status} · Slope: {selectedNiche.trend_slope} · Top sources: {selectedNiche.top_sources.join(', ')}
                    </p>
                  </div>
                </div>

                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={selectedNiche.monthly_series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="mentions" name="Mentions" stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} />
                      <Line type="monotone" dataKey="launches" name="Launches" stroke="#16a34a" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Identified Market Gaps Feeding M8 Ideator & M9 Scorers:
                  </div>
                  <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    {selectedNiche.gaps.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Interactive Hybrid RAG Search + Live M4 Scouts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* M6 Hybrid Search */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold">M6 Hybrid RAG Search (BM25 + Gemini Embeddings + RRF)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Test live retrieval returning immutable chunk evidence IDs and citations.
            </p>
          </div>
          <form onSubmit={handleHybridSearch} className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search complaints, products, niches..."
              className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <button
              type="submit"
              disabled={searching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Search
            </button>
          </form>

          {searchResults && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-mono text-slate-500">
                {searchResults.items.length} results · Cache hit: {String(searchResults.cacheHit)} · Vector embeddings:{' '}
                {String(searchResults.usedVectorEmbeddings)}
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {searchResults.items.map((item) => (
                  <div key={item.evidence_id} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                        {item.evidence_id} · {item.source}
                      </span>
                      <a
                        href={safeHref(item.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-600"
                      >
                        Link <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{item.quote}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* M4 Live Scout Ingestion + 20-Query Retrieval Benchmark */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="space-y-3">
            <div>
              <h3 className="font-display text-sm font-semibold">M4 Live Scouts + M6i Idempotent Ingestion (via M5)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Fetches live public records from Hacker News Algolia API, GitHub REST API, and YC OSS Directory through M5 allow-list & sanitizer.
              </p>
            </div>
            <form onSubmit={handleRunScouts} className="flex gap-2">
              <input
                type="text"
                value={scoutTopic}
                onChange={(e) => setScoutTopic(e.target.value)}
                placeholder="Topic query (e.g. kubernetes devtools)"
                className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                disabled={scouting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scouting ? 'animate-spin' : ''}`} />
                {scouting ? 'Scouting...' : 'Run Live Scouts'}
              </button>
            </form>

            {scoutReport.length > 0 && (
              <div className="text-xs font-mono tabular-nums space-y-1 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                {scoutReport.map((r) => (
                  <div key={r.source} className="flex items-center justify-between">
                    <span>{r.source}</span>
                    <span>
                      {r.error
                        ? `Error: ${r.error}`
                        : `fetched ${r.fetched} · +${r.added} new · ${r.dropped_duplicates} dupes`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-display text-sm font-semibold">20-Query Retrieval Quality Gate</h4>
                <p className="text-xs text-slate-500">Measures Recall@5 and MRR against hand-written test queries.</p>
              </div>
              <button
                type="button"
                disabled={evaluating}
                onClick={handleEvalRetrieval}
                className="px-3 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {evaluating ? 'Running...' : 'Run 20-Query Eval'}
              </button>
            </div>

            {evalReport && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs font-mono tabular-nums">
                <span>Recall@5: {(evalReport.recall_at_5 * 100).toFixed(1)}%</span>
                <span>MRR: {evalReport.mrr.toFixed(3)}</span>
                <span>Baseline: {(evalReport.baseline_threshold * 100).toFixed(0)}%</span>
                <span className={evalReport.gate_passed ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                  {evalReport.gate_passed ? 'GATE PASSED' : 'GATE FAILED'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Stored Cards Preview */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <h3 className="font-display text-sm font-semibold">Knowledge Base Cards ({cards.length} shown)</h3>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 pr-3 font-medium">Card ID</th>
                <th className="py-2 pr-3 font-medium">Name</th>
                <th className="py-2 pr-3 font-medium">Source · Origin</th>
                <th className="py-2 pr-3 font-medium">Niches</th>
                <th className="py-2 font-medium text-right">Published</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {cards.slice(0, 30).map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 pr-3 font-mono text-slate-500 whitespace-nowrap">{c.id}</td>
                  <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white max-w-xs truncate">
                    <a href={safeHref(c.url)} target="_blank" rel="noopener noreferrer" className="hover:text-blue-600 hover:underline">
                      {c.name}
                    </a>
                  </td>
                  <td className="py-2 pr-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {c.source} · {c.is_seed ? 'snapshot seed' : 'live scout'}
                  </td>
                  <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{c.niche_tags.join(', ')}</td>
                  <td className="py-2 font-mono tabular-nums text-right text-slate-500 whitespace-nowrap">
                    {c.published_at}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
