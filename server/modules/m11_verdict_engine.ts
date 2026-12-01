import fs from 'fs';
import path from 'path';
import type {
  DimensionName,
  DimensionScore,
  EvidenceItem,
  GateResults,
  GoalType,
  SensitivityFlip,
  StabilityLabel,
  StudentProfile,
  VerdictLabel,
  VerdictRecord,
  WhatWouldMakeGoItem,
} from '../../src/types/schemas.ts';

export const ALL_DIMENSIONS: DimensionName[] = [
  'demand_pain',
  'competition',
  'differentiation',
  'feasibility',
  'risk',
  'learning',
];

export const FIRST_FIVE_DIMENSIONS: DimensionName[] = [
  'demand_pain',
  'competition',
  'differentiation',
  'feasibility',
  'risk',
];

export interface VerdictConfig {
  engine_version: string;
  rubrics_bundle_version: string;
  profile_weights_version: string;
  prompts_bundle_version: string;
  thresholds: {
    T_go: number;
    T_no: number;
    floor: number;
    min_confidence: number;
    duplicate_diff_override: number;
  };
  gates: {
    min_sources: number;
    min_platforms: number;
  };
  weights: Record<GoalType, Record<DimensionName, number>>;
}

const DEFAULT_CONFIG: VerdictConfig = {
  engine_version: 'm11@v1.2',
  rubrics_bundle_version: 'r5',
  profile_weights_version: 'w2',
  prompts_bundle_version: 'p4',
  thresholds: {
    T_go: 70,
    T_no: 50,
    floor: 1.5,
    min_confidence: 0.5,
    duplicate_diff_override: 3.0,
  },
  gates: {
    min_sources: 3,
    min_platforms: 2,
  },
  weights: {
    startup: {
      demand_pain: 25,
      competition: 20,
      differentiation: 20,
      feasibility: 15,
      risk: 15,
      learning: 5,
    },
    portfolio: {
      demand_pain: 15,
      competition: 15,
      differentiation: 15,
      feasibility: 25,
      risk: 10,
      learning: 20,
    },
    course_project: {
      demand_pain: 10,
      competition: 10,
      differentiation: 15,
      feasibility: 35,
      risk: 10,
      learning: 20,
    },
  },
};

export function loadVerdictConfig(): VerdictConfig {
  try {
    const configPath = process.env.VERDICT_CONFIG_PATH
      ? path.resolve(process.cwd(), process.env.VERDICT_CONFIG_PATH)
      : path.resolve(process.cwd(), 'config/verdict_config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        thresholds: { ...DEFAULT_CONFIG.thresholds, ...(parsed.thresholds ?? {}) },
        gates: { ...DEFAULT_CONFIG.gates, ...(parsed.gates ?? {}) },
        weights: { ...DEFAULT_CONFIG.weights, ...(parsed.weights ?? {}) },
      };
    }
  } catch {
    // Fallback to default config
  }
  return DEFAULT_CONFIG;
}

export interface VerdictEngineInput {
  idea_id: string;
  version: number;
  run_id: string;
  profile: StudentProfile;
  scores: DimensionScore[];
  independent_sources: number;
  platforms_count: number;
  estimated_hours: number;
  risk_blocker: string | null;
  duplicate_product: string | null;
  evidence_items?: EvidenceItem[];
  config?: VerdictConfig;
}

export function computeWeightedScore(
  scoresByDim: Record<DimensionName, number>,
  weights: Record<DimensionName, number>
): number {
  let sum = 0;
  for (const dim of ALL_DIMENSIONS) {
    sum += (weights[dim] ?? 0) * (scoresByDim[dim] ?? 0);
  }
  return Number((sum / 5).toFixed(2));
}

export function computeOverallConfidence(
  scores: DimensionScore[],
  independentSources: number
): number {
  if (scores.length === 0) return 0;
  const meanConf = scores.reduce((acc, s) => acc + clamp(s.confidence, 0, 1), 0) / scores.length;
  const sourceFactor = Math.min(1, independentSources / 5);
  return Number((0.7 * meanConf + 0.3 * sourceFactor).toFixed(3));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function classifyScore(
  weightedScore: number,
  scoresByDim: Record<DimensionName, number>,
  thresholds: { T_go: number; T_no: number; floor: number }
): VerdictLabel {
  const hasFloorBreach = FIRST_FIVE_DIMENSIONS.some(
    (dim) => (scoresByDim[dim] ?? 0) < thresholds.floor
  );
  if (weightedScore >= thresholds.T_go && !hasFloorBreach) {
    return 'GO';
  }
  if (weightedScore >= thresholds.T_no) {
    return 'PIVOT';
  }
  return 'NO-GO';
}

function findWeakestDimension(scores: DimensionScore[]): DimensionName {
  let weakest = scores[0];
  for (const s of scores) {
    if (s.score < weakest.score) {
      weakest = s;
    }
  }
  return weakest ? weakest.dimension : 'demand_pain';
}

function redistributeWeights(
  weights: Record<DimensionName, number>,
  targetDim: DimensionName,
  factor: number // 1.2 for +20%, 0.8 for -20%
): Record<DimensionName, number> {
  const original = weights[targetDim];
  const updated = original * factor;
  const delta = original - updated; // positive when lowering target weight
  const othersSum = ALL_DIMENSIONS.filter((d) => d !== targetDim).reduce(
    (sum, d) => sum + weights[d],
    0
  );

  const next = { ...weights, [targetDim]: updated };
  if (othersSum > 0) {
    for (const dim of ALL_DIMENSIONS) {
      if (dim !== targetDim) {
        next[dim] = weights[dim] + delta * (weights[dim] / othersSum);
      }
    }
  }
  return next;
}

export function runSensitivityAnalysis(
  baseVerdict: VerdictLabel,
  scores: DimensionScore[],
  scoresByDim: Record<DimensionName, number>,
  weights: Record<DimensionName, number>,
  thresholds: { T_go: number; T_no: number; floor: number }
): { runs: number; flipped: number; flips: SensitivityFlip[]; stability: StabilityLabel } {
  const flips: SensitivityFlip[] = [];
  let runs = 0;

  // 12 runs: each weight +20% and -20% with proportional redistribution
  for (const dim of ALL_DIMENSIONS) {
    for (const [label, factor] of [
      [`${dim} weight +20%`, 1.2],
      [`${dim} weight -20%`, 0.8],
    ] as const) {
      runs++;
      const perturbedWeights = redistributeWeights(weights, dim, factor);
      const newScore = computeWeightedScore(scoresByDim, perturbedWeights);
      const newVerdict = classifyScore(newScore, scoresByDim, thresholds);
      if (newVerdict !== baseVerdict) {
        flips.push({
          perturbation: label,
          new_score: Number(newScore.toFixed(1)),
          new_verdict: newVerdict,
        });
      }
    }
  }

  // 2 runs: least confident dimension score +/- 1.0
  let leastConf = scores[0];
  for (const s of scores) {
    if (s.confidence < leastConf.confidence) {
      leastConf = s;
    }
  }
  if (leastConf) {
    for (const delta of [1.0, -1.0]) {
      runs++;
      const perturbedScores = {
        ...scoresByDim,
        [leastConf.dimension]: clamp(scoresByDim[leastConf.dimension] + delta, 0, 5),
      };
      const newScore = computeWeightedScore(perturbedScores, weights);
      const newVerdict = classifyScore(newScore, perturbedScores, thresholds);
      if (newVerdict !== baseVerdict) {
        flips.push({
          perturbation: `${leastConf.dimension} (least confident) ${delta > 0 ? '+1.0' : '-1.0'}`,
          new_score: Number(newScore.toFixed(1)),
          new_verdict: newVerdict,
        });
      }
    }
  }

  return {
    runs,
    flipped: flips.length,
    flips,
    stability: flips.length > 0 ? 'BORDERLINE' : 'STABLE',
  };
}

const ACTION_SUGGESTIONS: Record<DimensionName, string> = {
  demand_pain: 'Validate acute user pain with 3+ additional independent community threads or user interviews.',
  competition: 'Narrow the target segment to an underserved niche wedge with fewer entrenched incumbents.',
  differentiation: 'Sharpen the core workflow gap that incumbents leave unresolved (target differentiation >= 3.5).',
  feasibility: 'Trim MVP scope by 30–40% or focus on a single core workflow that fits available student hours.',
  risk: 'Remove regulated/PII data dependencies and rely strictly on official public APIs.',
  learning: 'Incorporate a stronger systems or ML engineering component aligned with your target portfolio skills.',
};

function computeWhatWouldMakeGo(
  currentVerdict: VerdictLabel,
  currentStability: StabilityLabel,
  scores: DimensionScore[],
  scoresByDim: Record<DimensionName, number>,
  weights: Record<DimensionName, number>,
  thresholds: { T_go: number; T_no: number; floor: number },
  gates: GateResults,
  studentHours: number,
  estimatedHours: number
): WhatWouldMakeGoItem[] {
  const suggestions: WhatWouldMakeGoItem[] = [];

  if (gates.evidence === 'fail') {
    suggestions.push({
      dimension: 'demand_pain',
      change: 'Gather at least 3 independent sources across 2+ platforms (enable Deep Web Search or run Scouts).',
      delta: 1.0,
      target_score: Math.min(5, Number((scoresByDim.demand_pain + 1).toFixed(1))),
      new_score: computeWeightedScore(
        { ...scoresByDim, demand_pain: Math.min(5, scoresByDim.demand_pain + 1) },
        weights
      ),
      new_verdict: 'PIVOT',
      new_stability: 'BORDERLINE',
    });
    return suggestions;
  }

  if (gates.feasibility === 'fail') {
    const gap = Math.max(10, Math.round(estimatedHours - studentHours));
    const improved = { ...scoresByDim, feasibility: Math.min(5, Math.max(3.5, scoresByDim.feasibility + 1.5)) };
    const newScore = computeWeightedScore(improved, weights);
    const newVerdict = classifyScore(newScore, improved, thresholds);
    suggestions.push({
      dimension: 'feasibility',
      change: `Cut MVP scope by ~${gap} hours to fit within your ${Math.round(studentHours)}h student budget.`,
      delta: Number((improved.feasibility - scoresByDim.feasibility).toFixed(1)),
      target_score: Number(improved.feasibility.toFixed(1)),
      new_score: Number(newScore.toFixed(1)),
      new_verdict: newVerdict,
      new_stability: 'STABLE',
    });
  }

  if (gates.duplicate === 'fail') {
    const improved = { ...scoresByDim, differentiation: Math.max(3.5, scoresByDim.differentiation) };
    const newScore = computeWeightedScore(improved, weights);
    const newVerdict = classifyScore(newScore, improved, thresholds);
    suggestions.push({
      dimension: 'differentiation',
      change: 'Differentiate workflow from the incumbent clone to raise Differentiation to >= 3.5.',
      delta: Number((improved.differentiation - scoresByDim.differentiation).toFixed(1)),
      target_score: Number(improved.differentiation.toFixed(1)),
      new_score: Number(newScore.toFixed(1)),
      new_verdict: newVerdict,
      new_stability: 'STABLE',
    });
  }

  if (gates.risk === 'fail') {
    const improved = { ...scoresByDim, risk: 3.5 };
    const newScore = computeWeightedScore(improved, weights);
    suggestions.push({
      dimension: 'risk',
      change: `Eliminate the identified risk blocker (${gates.details.risk.detail ?? 'regulatory/safety issue'}).`,
      delta: Number((improved.risk - scoresByDim.risk).toFixed(1)),
      target_score: 3.5,
      new_score: Number(newScore.toFixed(1)),
      new_verdict: classifyScore(newScore, improved, thresholds),
      new_stability: 'STABLE',
    });
  }

  if (currentVerdict === 'GO' && currentStability === 'STABLE') {
    return suggestions;
  }

  // Try single-dimension improvements in smallest steps (0.5, 1.0, 1.5, 2.0) to reach GO (preferring STABLE GO)
  const candidates: Array<WhatWouldMakeGoItem & { priority: number }> = [];
  for (const dim of ALL_DIMENSIONS) {
    const current = scoresByDim[dim];
    if (current >= 4.8) continue;

    for (const step of [0.5, 1.0, 1.5, 2.0, 2.5]) {
      const target = Number(Math.min(5, current + step).toFixed(1));
      if (target <= current) continue;
      const testScoresByDim = { ...scoresByDim, [dim]: target };
      const newScore = computeWeightedScore(testScoresByDim, weights);
      const newVerdict = classifyScore(newScore, testScoresByDim, thresholds);
      if (newVerdict === 'GO') {
        const testScoresArr = scores.map((s) =>
          s.dimension === dim ? { ...s, score: target } : s
        );
        const sens = runSensitivityAnalysis(newVerdict, testScoresArr, testScoresByDim, weights, thresholds);
        if (currentVerdict !== 'GO' || sens.stability === 'STABLE') {
          candidates.push({
            dimension: dim,
            change: `Raise ${dim.replace('_', ' ')} from ${current.toFixed(1)} to ${target.toFixed(1)}: ${ACTION_SUGGESTIONS[dim]}`,
            delta: Number((target - current).toFixed(1)),
            target_score: target,
            new_score: Number(newScore.toFixed(1)),
            new_verdict: newVerdict,
            new_stability: sens.stability,
            priority: step + (sens.stability === 'STABLE' ? 0 : 0.6),
          });
          break;
        }
      }
    }
  }

  candidates.sort((a, b) => a.priority - b.priority || b.new_score - a.new_score);
  for (const c of candidates.slice(0, 3)) {
    const { priority: _p, ...item } = c;
    suggestions.push(item);
  }

  // If no single dimension reaches GO, propose boosting the two lowest-scoring weighted dimensions
  if (suggestions.length === 0) {
    const sorted = [...ALL_DIMENSIONS].sort((a, b) => scoresByDim[a] - scoresByDim[b]);
    const weakest = sorted[0];
    const target = Math.min(5, Number((scoresByDim[weakest] + 1.5).toFixed(1)));
    const nextMap = { ...scoresByDim, [weakest]: target };
    const newScore = computeWeightedScore(nextMap, weights);
    suggestions.push({
      dimension: weakest,
      change: `Improve ${weakest.replace('_', ' ')} from ${scoresByDim[weakest].toFixed(1)} to ${target.toFixed(1)}: ${ACTION_SUGGESTIONS[weakest]}`,
      delta: Number((target - scoresByDim[weakest]).toFixed(1)),
      target_score: target,
      new_score: Number(newScore.toFixed(1)),
      new_verdict: classifyScore(newScore, nextMap, thresholds),
      new_stability: 'BORDERLINE',
    });
  }

  return suggestions;
}

/**
 * M11 — Deterministic Verdict Engine (ZERO LLM calls).
 * Same input always produces the exact same verdict, score, gates, confidence, and stability.
 */
export function evaluateVerdict(input: VerdictEngineInput): VerdictRecord {
  const cfg = input.config ?? loadVerdictConfig();
  const weights = cfg.weights[input.profile.goal] ?? cfg.weights.portfolio;
  const thresholds = {
    T_go: cfg.thresholds.T_go,
    T_no: cfg.thresholds.T_no,
    floor: cfg.thresholds.floor,
  };

  // Normalize all 6 dimensions cleanly
  const scoreMap = {} as Record<DimensionName, number>;
  const normalizedScores: DimensionScore[] = ALL_DIMENSIONS.map((dim) => {
    const found = input.scores.find((s) => s.dimension === dim);
    const val = found ? clamp(Number(found.score), 0, 5) : 0;
    scoreMap[dim] = Number(val.toFixed(2));
    return (
      found ?? {
        dimension: dim,
        score: 0,
        confidence: 0,
        evidence_ids: [],
        features: {},
        reason: 'Abstained: no score produced for this dimension.',
        rubric_version: `${dim}@v2`,
        model: 'abstained',
        abstained: true,
      }
    );
  });

  // Student total hours capacity
  const studentAvailableHours = Math.max(
    1,
    input.profile.hours_per_week * input.profile.weeks_available * input.profile.team_size
  );

  // 1. Evaluate Hard Gates FIRST (Section 5.2)
  const evidencePass =
    input.independent_sources >= cfg.gates.min_sources &&
    input.platforms_count >= cfg.gates.min_platforms;
  const feasibilityPass = input.estimated_hours <= studentAvailableHours;
  const riskPass = !input.risk_blocker;
  const duplicatePass =
    !input.duplicate_product || scoreMap.differentiation >= cfg.thresholds.duplicate_diff_override;

  const missingEvidence: string[] = [];
  if (input.independent_sources < cfg.gates.min_sources) {
    missingEvidence.push(
      `Only ${input.independent_sources} independent source(s) found (minimum ${cfg.gates.min_sources} required).`
    );
  }
  if (input.platforms_count < cfg.gates.min_platforms) {
    missingEvidence.push(
      `Evidence spans only ${input.platforms_count} platform(s) (minimum ${cfg.gates.min_platforms} required).`
    );
  }

  const gates: GateResults = {
    evidence: evidencePass ? 'pass' : 'fail',
    feasibility: feasibilityPass ? 'pass' : 'fail',
    risk: riskPass ? 'pass' : 'fail',
    duplicate: duplicatePass ? 'pass' : 'fail',
    details: {
      evidence: {
        status: evidencePass ? 'pass' : 'fail',
        reason: evidencePass
          ? `${input.independent_sources} independent sources across ${input.platforms_count} platforms.`
          : `Requires >= ${cfg.gates.min_sources} sources across >= ${cfg.gates.min_platforms} platforms (found ${input.independent_sources} across ${input.platforms_count}).`,
      },
      feasibility: {
        status: feasibilityPass ? 'pass' : 'fail',
        reason: feasibilityPass
          ? `Estimated ${Math.round(input.estimated_hours)}h fits within ${Math.round(studentAvailableHours)}h student capacity.`
          : `Requires ~${Math.round(input.estimated_hours)}h, exceeding your ${Math.round(studentAvailableHours)}h capacity by ${Math.round(input.estimated_hours - studentAvailableHours)}h.`,
        detail: feasibilityPass
          ? undefined
          : `${Math.round(input.estimated_hours - studentAvailableHours)}h gap`,
      },
      risk: {
        status: riskPass ? 'pass' : 'fail',
        reason: riskPass
          ? 'No legal, privacy, regulatory, or safety blocker identified.'
          : `Blocker identified: ${input.risk_blocker}`,
        detail: input.risk_blocker ?? undefined,
      },
      duplicate: {
        status: duplicatePass ? 'pass' : 'fail',
        reason: duplicatePass
          ? input.duplicate_product
            ? `Similar product (${input.duplicate_product}) exists, but Differentiation (${scoreMap.differentiation.toFixed(1)}) clears the >= 3.0 override.`
            : 'No exact same-user clone identified in the knowledge base.'
          : `Duplicates existing product "${input.duplicate_product}" with Differentiation ${scoreMap.differentiation.toFixed(1)} (< 3.0 required).`,
        detail: input.duplicate_product ?? undefined,
      },
    },
  };

  // 2. Compute weighted score & overall confidence
  const weightedScore = Number(computeWeightedScore(scoreMap, weights).toFixed(1));
  const confidence = computeOverallConfidence(normalizedScores, input.independent_sources);
  const weakestDimension = findWeakestDimension(normalizedScores);

  // 3. Determine verdict following exact Section 5 Figure 4 decision flow
  let verdict: VerdictLabel;
  let stability: StabilityLabel = 'STABLE';
  let sensitivity: { runs: number; flipped: number; flips: SensitivityFlip[] } = {
    runs: 0,
    flipped: 0,
    flips: [],
  };

  if (!evidencePass) {
    verdict = 'INSUFFICIENT_EVIDENCE';
  } else if (!feasibilityPass || !riskPass || !duplicatePass) {
    verdict = 'NO-GO';
  } else if (confidence < cfg.thresholds.min_confidence) {
    verdict = 'INSUFFICIENT_EVIDENCE';
    missingEvidence.push(
      `Overall confidence is ${(confidence * 100).toFixed(0)}% (below the ${(cfg.thresholds.min_confidence * 100).toFixed(0)}% abstention threshold).`
    );
  } else {
    verdict = classifyScore(weightedScore, scoreMap, thresholds);
    const sensResult = runSensitivityAnalysis(
      verdict,
      normalizedScores,
      scoreMap,
      weights,
      thresholds
    );
    stability = sensResult.stability;
    sensitivity = {
      runs: sensResult.runs,
      flipped: sensResult.flipped,
      flips: sensResult.flips,
    };
  }

  // 4. Compute What Would Make This GO
  const whatWouldMakeGo = computeWhatWouldMakeGo(
    verdict,
    stability,
    normalizedScores,
    scoreMap,
    weights,
    thresholds,
    gates,
    studentAvailableHours,
    input.estimated_hours
  );

  return {
    idea_id: input.idea_id,
    version: input.version,
    run_id: input.run_id,
    verdict,
    stability,
    score: weightedScore,
    confidence,
    gates,
    weights,
    thresholds,
    scores: normalizedScores,
    weakest_dimension: weakestDimension,
    what_would_make_go: whatWouldMakeGo,
    sensitivity,
    versions: {
      engine: cfg.engine_version,
      rubrics: cfg.rubrics_bundle_version,
      profile_weights: cfg.profile_weights_version,
      prompts: cfg.prompts_bundle_version,
    },
    missing_evidence: missingEvidence.length > 0 ? missingEvidence : undefined,
    evidence_items: input.evidence_items,
    created_at: new Date().toISOString(),
  };
}

/**
 * Deterministic Challenge adjustment (Section 5.3):
 * Each critic-accepted evidence-backed objection lowers matching score by 0.5 (max 1.0 total penalty)
 * and lowers its confidence by 0.1.
 */
export function applyChallengePenalty(
  scores: DimensionScore[],
  dimension: DimensionName
): { updatedScores: DimensionScore[]; scoreBefore: number; scoreAfter: number; confBefore: number; confAfter: number } {
  let scoreBefore = 0;
  let scoreAfter = 0;
  let confBefore = 0;
  let confAfter = 0;

  const updatedScores = scores.map((s) => {
    if (s.dimension !== dimension) return s;
    scoreBefore = s.score;
    confBefore = s.confidence;
    const prevPenalty = s.challenge_penalty ?? 0;
    const remainingCap = Math.max(0, 1.0 - prevPenalty);
    const delta = Math.min(0.5, remainingCap);
    scoreAfter = Number(Math.max(0, s.score - delta).toFixed(2));
    confAfter = Number(Math.max(0.1, s.confidence - (delta > 0 ? 0.1 : 0)).toFixed(2));
    return {
      ...s,
      score: scoreAfter,
      confidence: confAfter,
      challenge_penalty: Number((prevPenalty + delta).toFixed(2)),
    };
  });

  return { updatedScores, scoreBefore, scoreAfter, confBefore, confAfter };
}
