import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LiveAgentStream } from '../src/components/LiveAgentStream.tsx';
import { ProfileSettingsView } from '../src/components/ProfileSettingsView.tsx';
import type { RunState, StudentProfile } from '../src/types/schemas.ts';

const MOCK_PROFILE: StudentProfile = {
  user_id: 'u_ui_test',
  skills: ['typescript', 'python', 'kubernetes'],
  hours_per_week: 12,
  weeks_available: 10,
  team_size: 2,
  compute: 'free_gpu',
  goal: 'portfolio',
  interests: ['devtools', 'ai-agents'],
};

const MOCK_RUN: RunState = {
  id: 'run_ui_001',
  user_id: 'u_ui_test',
  workflow: 'validate',
  status: 'awaiting_approval',
  current_step: 'Approval required before deep external scouting',
  current_agent: 'm3_orchestrator',
  progress_pct: 45,
  budget: {
    max_cost_usd: 0.25,
    max_tokens: 60000,
    max_steps: 40,
    max_pages: 12,
    used_cost_usd: 0.04,
    used_tokens: 4200,
    used_steps: 6,
    used_pages: 2,
  },
  approval_request: {
    action: 'deep_external_scout',
    reason: 'Run live HN, GitHub, and YC scout queries via M5 Tool Layer',
    estimated_cost_usd: 0.06,
    estimated_tokens: 4500,
    current_cost_usd: 0.04,
    budget_cap_usd: 0.25,
  },
  traces: [],
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:05.000Z',
};

test('UI Component: ProfileSettingsView renders student capacity and portfolio weights', () => {
  const html = renderToStaticMarkup(
    React.createElement(ProfileSettingsView, {
      profile: MOCK_PROFILE,
      onProfileSaved: () => {},
    })
  );
  assert.ok(html.includes('typescript, python, kubernetes'), 'Expected skills to render');
  assert.ok(html.includes('240'), 'Expected total capacity hours (12*10*2=240) to render');
  assert.ok(html.includes('Feasibility'), 'Expected goal weights table to render');
});

test('UI Component: LiveAgentStream renders running status, budget spend, and approval prompt', () => {
  const html = renderToStaticMarkup(
    React.createElement(LiveAgentStream, {
      run: MOCK_RUN,
    })
  );
  assert.ok(html.includes('m3_orchestrator'), 'Expected current agent name in stream');
  assert.ok(html.includes('Run live HN, GitHub, and YC scout queries'), 'Expected approval description');
  assert.ok(html.includes('0.04') || html.includes('16%'), 'Expected budget usage to render');
});
