/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Compass,
  Database,
  GitCompare,
  History,
  LayoutDashboard,
  LogOut,
  Moon,
  ShieldCheck,
  Sliders,
  Sun,
} from 'lucide-react';
import type { IdeaRecord, StudentProfile, UserAccount, VerdictLabel } from './types/schemas';
import { api, setAuthToken } from './lib/api';
import { AgenticOpsView } from './components/AgenticOpsView';
import { DiscoverView, ValidateView } from './components/DiscoverValidateViews';
import { HistoryCompareView } from './components/HistoryCompareView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { LandingAuth } from './components/LandingAuth';
import { ProfileSettingsView } from './components/ProfileSettingsView';

type NavView =
  | 'dashboard'
  | 'discover'
  | 'validate'
  | 'history'
  | 'compare'
  | 'kb'
  | 'agentops'
  | 'profile';

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'validate', label: 'Validate', icon: ShieldCheck },
  { id: 'history', label: 'Idea History', icon: History },
  { id: 'compare', label: 'Compare Ideas', icon: GitCompare },
  { id: 'kb', label: 'Knowledge Base', icon: Database },
  { id: 'agentops', label: 'AgenticOps', icon: Activity },
  { id: 'profile', label: 'Profile & Config', icon: Sliders },
];

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [view, setView] = useState<NavView>('dashboard');
  const [ideas, setIdeas] = useState<IdeaRecord[]>([]);
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const refreshIdeas = useCallback(async () => {
    try {
      const res = await api.listIdeas();
      setIdeas(res.ideas);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (user) {
      refreshIdeas();
    }
  }, [user, refreshIdeas]);

  const handleAuthenticated = (acc: UserAccount, prof: StudentProfile) => {
    setUser(acc);
    setProfile(prof);
    setView('dashboard');
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setProfile(null);
    setIdeas([]);
    setSelectedIdeaId(null);
  };

  const handleOpenIdea = (ideaId: string) => {
    setSelectedIdeaId(ideaId);
    setView('history');
  };

  if (!user || !profile) {
    return (
      <LandingAuth
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const counts: Record<VerdictLabel, number> = {
    GO: 0,
    PIVOT: 0,
    'NO-GO': 0,
    INSUFFICIENT_EVIDENCE: 0,
  };
  for (const idea of ideas) {
    const v = idea.latest_verdict?.verdict;
    if (v && v in counts) counts[v] += 1;
  }

  const totalHours = profile.hours_per_week * profile.weeks_available * profile.team_size;
  const activeNav = NAV_ITEMS.find((n) => n.id === view);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Workspace Sidebar (252px fixed on desktop) */}
      <aside className="hidden md:flex md:w-[252px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-16 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Idea Validator
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  if (item.id !== 'history') setSelectedIdeaId(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-slate-900 dark:text-white truncate">{user.name}</div>
            <div className="text-slate-500 truncate">{user.email}</div>
            <div className="font-mono text-[11px] text-slate-500 mt-1">
              {totalHours}h · {profile.goal.replace('_', ' ')}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-red-600 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Breadcrumb Bar */}
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 hidden sm:inline">Workspace</span>
            <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
            <span className="font-display font-semibold text-slate-900 dark:text-white truncate">
              {activeNav?.label ?? 'Dashboard'}
            </span>
          </div>

          {/* Mobile compact nav */}
          <div className="flex md:hidden items-center gap-2">
            <select
              value={view}
              onChange={(e) => setView(e.target.value as NavView)}
              className="px-2.5 py-1.5 text-xs bg-slate-100 dark:bg-slate-800 rounded-md"
            >
              {NAV_ITEMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setView('validate')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Validate Idea
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <main className="flex-1 p-6 lg:p-8 max-w-6xl w-full mx-auto space-y-6">
          {view === 'dashboard' && (
            <div className="space-y-6">
              {/* Welcome & Quick Actions */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-1.5">
                  <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                    Welcome back, {user.name.split(' ')[0]}
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Active profile: <span className="font-mono text-slate-900 dark:text-slate-200">{totalHours}h</span> capacity ({profile.hours_per_week}h/wk × {profile.weeks_available} wks × {profile.team_size} team) · Goal: <span className="font-medium text-slate-900 dark:text-slate-200">{profile.goal.replace('_', ' ')}</span> · Skills: {profile.skills.join(', ')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => setView('discover')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Discover Ideas
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('validate')}
                    className="px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Validate My Idea
                  </button>
                </div>
              </div>

              {/* Verdict Distribution Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500">GO Verdicts</div>
                  <div className="font-mono tabular-nums text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    {counts.GO}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500">PIVOT Verdicts</div>
                  <div className="font-mono tabular-nums text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
                    {counts.PIVOT}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500">NO-GO Verdicts</div>
                  <div className="font-mono tabular-nums text-2xl font-bold text-red-600 dark:text-red-400 mt-1">
                    {counts['NO-GO']}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Insufficient Evidence</div>
                  <div className="font-mono tabular-nums text-2xl font-bold text-slate-600 dark:text-slate-300 mt-1">
                    {counts.INSUFFICIENT_EVIDENCE}
                  </div>
                </div>
              </div>

              {/* Recent Validated Ideas */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold">Recent Ideas & Verdicts</h2>
                  <button
                    type="button"
                    onClick={() => setView('history')}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    View All History
                  </button>
                </div>

                {ideas.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      You have not validated or discovered any ideas yet.
                    </p>
                    <div className="flex items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => setView('discover')}
                        className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                      >
                        Run Multi-Agent Discover
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('validate')}
                        className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                      >
                        Submit Idea to Validate
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ideas.slice(0, 6).map((idea) => {
                      const v = idea.latest_verdict;
                      return (
                        <div
                          key={idea.id}
                          className="py-3.5 flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => handleOpenIdea(idea.id)}
                              className="text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-600 text-left cursor-pointer"
                            >
                              {idea.title}
                            </button>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {idea.source === 'generated' ? 'Discover' : 'Validate'} · {idea.niche} · v{idea.latest_version ?? 1}
                            </div>
                          </div>
                          <div className="flex items-center gap-5 shrink-0 font-mono tabular-nums text-xs">
                            <span
                              className={`font-bold ${
                                v?.verdict === 'GO'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : v?.verdict === 'PIVOT'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : v?.verdict === 'NO-GO'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {v?.verdict.replace('_', ' ')} ({v?.stability})
                            </span>
                            <span className="text-slate-700 dark:text-slate-300">
                              {v?.score.toFixed(1)}/100
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenIdea(idea.id)}
                              className="font-sans font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                            >
                              Open
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {view === 'discover' && (
            <DiscoverView
              profile={profile}
              onIdeasChanged={refreshIdeas}
              onOpenIdea={handleOpenIdea}
            />
          )}

          {view === 'validate' && (
            <ValidateView profile={profile} onIdeasChanged={refreshIdeas} />
          )}

          {(view === 'history' || view === 'compare') && (
            <HistoryCompareView
              ideas={ideas}
              selectedIdeaId={selectedIdeaId}
              onSelectIdea={setSelectedIdeaId}
              onIdeasChanged={refreshIdeas}
              initialMode={view === 'compare' ? 'compare' : 'history'}
            />
          )}

          {view === 'kb' && <KnowledgeBaseView />}

          {view === 'agentops' && <AgenticOpsView />}

          {view === 'profile' && (
            <ProfileSettingsView profile={profile} onProfileSaved={setProfile} />
          )}
        </main>
      </div>
    </div>
  );
}
