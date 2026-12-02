import React, { useState } from 'react';
import { CheckCircle2, Save } from 'lucide-react';
import type { ComputeType, GoalType, StudentProfile } from '../types/schemas';
import { api } from '../lib/api';

interface ProfileSettingsViewProps {
  profile: StudentProfile;
  onProfileSaved: (updated: StudentProfile) => void;
}

const GOAL_WEIGHTS: Record<GoalType, Record<string, number>> = {
  startup: { Demand: 25, Competition: 20, Differentiation: 20, Feasibility: 15, Risk: 15, Learning: 5 },
  portfolio: { Demand: 15, Competition: 15, Differentiation: 15, Feasibility: 25, Risk: 10, Learning: 20 },
  course_project: { Demand: 10, Competition: 10, Differentiation: 15, Feasibility: 35, Risk: 10, Learning: 20 },
};

export const ProfileSettingsView: React.FC<ProfileSettingsViewProps> = ({
  profile,
  onProfileSaved,
}) => {
  const [skillsText, setSkillsText] = useState(profile.skills.join(', '));
  const [interestsText, setInterestsText] = useState(profile.interests.join(', '));
  const [hoursPerWeek, setHoursPerWeek] = useState(profile.hours_per_week);
  const [weeksAvailable, setWeeksAvailable] = useState(profile.weeks_available);
  const [teamSize, setTeamSize] = useState(profile.team_size);
  const [compute, setCompute] = useState<ComputeType>(profile.compute);
  const [goal, setGoal] = useState<GoalType>(profile.goal);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalCapacityHours = hoursPerWeek * weeksAvailable * teamSize;
  const activeWeights = GOAL_WEIGHTS[goal];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedOk(false);
    setError(null);
    try {
      const skills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const interests = interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const updated = await api.updateProfile({
        skills: skills.length ? skills : ['python'],
        interests: interests.length ? interests : ['devtools'],
        hours_per_week: Number(hoursPerWeek),
        weeks_available: Number(weeksAvailable),
        team_size: Number(teamSize),
        compute,
        goal,
      });
      onProfileSaved(updated);
      setSavedOk(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
      >
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Student Profile & Constraints (M2)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Changes immediately alter your Feasibility Hard Gate hours budget, goal-specific M11 weights, and cache keys.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Hours / Week
            </label>
            <input
              type="number"
              min={1}
              max={80}
              value={hoursPerWeek}
              onChange={(e) => setHoursPerWeek(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Weeks Available
            </label>
            <input
              type="number"
              min={1}
              max={52}
              value={weeksAvailable}
              onChange={(e) => setWeeksAvailable(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Team Size
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={teamSize}
              onChange={(e) => setTeamSize(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Primary Goal (Sets M11 Weights)
            </label>
            <select
              value={goal}
              onChange={(e) => setGoal(e.target.value as GoalType)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              <option value="startup">Startup (High Demand & Differentiation)</option>
              <option value="portfolio">Portfolio (Balanced Feasibility & Learning)</option>
              <option value="course_project">Course Project (High Feasibility 35%)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Compute Resources
            </label>
            <select
              value={compute}
              onChange={(e) => setCompute(e.target.value as ComputeType)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              <option value="laptop">Laptop CPU Only</option>
              <option value="free_gpu">Free GPU (Colab / Kaggle)</option>
              <option value="paid">Paid Cloud GPU</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Technical Skills (comma-separated)
          </label>
          <input
            type="text"
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Domain Interests (comma-separated)
          </label>
          <input
            type="text"
            value={interestsText}
            onChange={(e) => setInterestsText(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
          />
        </div>

        {error && <p className="text-xs text-red-600">{error}</p>}
        {savedOk && (
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
            Profile saved. Future Discover & Validate runs will use your updated capacity and weights.
          </p>
        )}

        <div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Live Impact Preview */}
      <div className="lg:col-span-5 space-y-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Live M11 Feasibility & Weight Impact
          </h3>
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500">Feasibility Hard Gate Budget</div>
            <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {totalCapacityHours} hours
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Any idea requiring more than {totalCapacityHours}h fails the Feasibility Gate automatically (NO-GO).
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Active Dimension Weights ({goal.replace('_', ' ')})
            </div>
            {Object.entries(activeWeights).map(([dim, w]) => (
              <div key={dim} className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="font-sans text-slate-600 dark:text-slate-400">{dim}</span>
                <span className="font-semibold text-slate-900 dark:text-white">{w}%</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-2 text-xs text-slate-600 dark:text-slate-400">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Runtime AI & Security Configuration
          </h3>
          <p>Primary Agent & Scorer Model: <span className="font-mono text-slate-900 dark:text-slate-200">gemini-4-hydrogen</span> (server-side)</p>
          <p>Fallback Scorer Model: <span className="font-mono text-slate-900 dark:text-slate-200">gemini-3.1-flash-lite</span></p>
          <p>RAG Embedding Model: <span className="font-mono text-slate-900 dark:text-slate-200">gemini-embedding-2</span></p>
          <p>Per-Run Guardrails: <span className="font-mono text-slate-900 dark:text-slate-200">$0.25 max · 60,000 tokens · 40 steps · 3 debate rounds</span></p>
          <p>All AI credentials remain strictly server-side via environment configuration.</p>
        </div>
      </div>
    </div>
  );
};
