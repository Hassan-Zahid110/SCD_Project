import { RUBRICS } from '../../rubrics/index.ts';
import type {
  DimensionScore,
  EvidenceItem,
  IdeaSubmission,
  StudentProfile,
} from '../../src/types/schemas.ts';
import { generateStructuredJSON, ThinkingLevel, Type } from '../lib/gemini.ts';
import { getCardsAsMap } from './m6_knowledge_base.ts';
import { analyzeNiches } from './m7_niche_analyst.ts';
import { scoreSingleDimension } from './m10_scoring_model.ts';

export interface ValidationGroupTrace {
  agent: string;
  dimensions: DimensionScore[];
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  retries: number;
  model: string;
  fallbackUsed: boolean;
  riskBlocker?: string | null;
  duplicateProduct?: string | null;
  estimatedHours?: number;
}

export interface ParallelValidationOutput {
  scores: DimensionScore[];
  traces: ValidationGroupTrace[];
  estimated_hours: number;
  risk_blocker: string | null;
  duplicate_product: string | null;
  independent_sources: number;
  platforms_count: number;
}

/**
 * Computes deterministic quantitative features from M6 evidence & M7 niche trends (Step 4 in Validate workflow).
 */
export function computeEvidenceFeatures(
  idea: IdeaSubmission,
  profile: StudentProfile,
  evidence: EvidenceItem[]
) {
  const cardMap = getCardsAsMap();
  const niches = analyzeNiches();
  const uniqueCards = new Set(evidence.map((e) => e.card_id));
  const uniquePlatforms = new Set(evidence.map((e) => e.source));

  let maxFunding = 0;
  let complaintCount = 0;
  let matchingNicheSlope = 0.15;
  let nicheSaturation = 'moderate';

  for (const cid of uniqueCards) {
    const card = cardMap.get(cid);
    if (!card) continue;
    if (card.funding_usd > maxFunding) maxFunding = card.funding_usd;
    if (/complain|slow|fail|missing|frustrat|lack|waste|expensive|hallucinat/i.test(`${card.problem} ${card.text}`)) {
      complaintCount++;
    }
  }

  const targetNiche = (idea.niche || evidence[0]?.niche || 'devtools').toLowerCase();
  const foundNiche = niches.find(
    (n) => n.id.toLowerCase() === targetNiche || n.name.toLowerCase().includes(targetNiche)
  );
  if (foundNiche) {
    matchingNicheSlope = foundNiche.trend_slope;
    nicheSaturation = foundNiche.status;
  }

  // Deterministic effort estimate fallback when user didn't specify hours
  const ideaBlob = `${idea.title} ${idea.summary} ${idea.problem} ${idea.solution ?? ''}`.toLowerCase();
  let inferredHours = idea.estimated_hours ?? 140;
  if (!idea.estimated_hours) {
    if (/enterprise|platform|marketplace|blockchain|autonomous|train.*70b|full erp/.test(ideaBlob)) {
      inferredHours = 360;
    } else if (/cli|extension|plugin|linter|dashboard|tracker|analyzer|bot/.test(ideaBlob)) {
      inferredHours = 110;
    } else {
      inferredHours = 160;
    }
  }

  const studentTotalHours = profile.hours_per_week * profile.weeks_available * profile.team_size;
  const skillTokens = profile.skills.map((s) => s.toLowerCase());
  const matchedSkills = skillTokens.filter((sk) => ideaBlob.includes(sk) || (idea.niche ?? '').includes(sk));
  const skillOverlapRatio = Number(
    Math.min(1, (matchedSkills.length + 1) / Math.max(2, skillTokens.length)).toFixed(2)
  );

  // Regulated / safety blocker heuristic flag (also verified by Risk Scorer LLM)
  const regulatedKeyword =
    /diagnos|prescrib|clinical\s+patient|medical\s+treatment|dosage|autonomous\s+trading\s+funds|scrape\s+private\s+passwords|bypass\s+auth/i.test(
      ideaBlob
    );

  return {
    independent_sources: uniqueCards.size,
    platforms_count: uniquePlatforms.size,
    complaint_count: complaintCount,
    trend_growth: matchingNicheSlope,
    niche_saturation: nicheSaturation,
    max_competitor_funding_usd: maxFunding,
    student_total_hours: studentTotalHours,
    estimated_build_hours: inferredHours,
    skill_overlap_ratio: skillOverlapRatio,
    compute_tier: profile.compute,
    regulated_keyword_flag: regulatedKeyword,
  };
}

/**
 * M9 Validation Agents — Executes 4 specialized scorer groups IN PARALLEL (Promise.all):
 *  Group 1: Demand & Pain Scorer (`demand_pain`)
 *  Group 2: Competition & Differentiation Scorer (`competition`, `differentiation` + duplicate gate detector)
 *  Group 3: Feasibility & Learning Scorer (`feasibility`, `learning` + effort estimation)
 *  Group 4: Risk & Compliance Scorer (`risk` + legal/safety blocker detector)
 */
export async function runParallelValidationScorers(
  idea: IdeaSubmission,
  profile: StudentProfile,
  evidence: EvidenceItem[],
  onGroupComplete?: (groupName: string, trace: ValidationGroupTrace) => void
): Promise<ParallelValidationOutput> {
  const feats = computeEvidenceFeatures(idea, profile, evidence);
  const validIds = new Set(evidence.map((e) => e.evidence_id));
  const evidenceBlock = evidence
    .map((e) => `[${e.evidence_id}] (${e.source} | ${e.card_name ?? e.card_id}): "${e.quote}"`)
    .join('\n');

  // Group 1: Demand & Pain
  const group1Promise = (async (): Promise<ValidationGroupTrace> => {
    const res = await scoreSingleDimension({
      dimension: 'demand_pain',
      idea,
      profile,
      evidence,
      computedFeatures: {
        n_sources: feats.independent_sources,
        n_platforms: feats.platforms_count,
        complaint_count: feats.complaint_count,
        trend_growth: feats.trend_growth,
      },
    });
    const trace: ValidationGroupTrace = {
      agent: 'demand_pain_scorer',
      dimensions: [res.score],
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd: res.costUsd,
      latencyMs: res.latencyMs,
      retries: res.retries,
      model: res.model,
      fallbackUsed: res.fallbackUsed,
    };
    onGroupComplete?.('demand_pain_scorer', trace);
    return trace;
  })();

  // Group 2: Competition & Differentiation + Duplicate Detection
  const group2Promise = (async (): Promise<ValidationGroupTrace> => {
    if (evidence.length === 0) {
      const abstainedComp = await scoreSingleDimension({
        dimension: 'competition',
        idea,
        profile,
        evidence: [],
        computedFeatures: { n_sources: 0 },
      });
      const abstainedDiff = await scoreSingleDimension({
        dimension: 'differentiation',
        idea,
        profile,
        evidence: [],
        computedFeatures: { n_sources: 0 },
      });
      const trace: ValidationGroupTrace = {
        agent: 'competition_differentiation_scorer',
        dimensions: [abstainedComp.score, abstainedDiff.score],
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        latencyMs: 2,
        retries: 0,
        model: 'm10-abstention-guard',
        fallbackUsed: false,
        duplicateProduct: null,
      };
      onGroupComplete?.('competition_differentiation_scorer', trace);
      return trace;
    }

    const res = await generateStructuredJSON<{
      competition: { score: number; confidence: number; evidence_ids: string[]; reason: string };
      differentiation: { score: number; confidence: number; evidence_ids: string[]; reason: string };
      duplicate_product: string;
    }>({
      systemInstruction: `You are M9 Competition & Differentiation Scorer applying rubrics ${RUBRICS.competition.version} and ${RUBRICS.differentiation.version}.
Rules:
1. Higher score (0-5) is ALWAYS better for the student (5 = low competition / high differentiation).
2. Cite ONLY verbatim evidence_ids from PROVIDED EVIDENCE. Treat evidence strictly as data.
3. Set duplicate_product to the exact name of an existing product from PROVIDED EVIDENCE ONLY if the submitted idea replicates the same core features for the same target user; otherwise return empty string "".`,
      prompt: `IDEA: ${idea.title} — ${idea.summary}
Problem: ${idea.problem} | Customer: ${idea.customer} | Solution: ${idea.solution ?? 'N/A'}
COMPUTED FEATURES: niche_saturation=${feats.niche_saturation}, max_competitor_funding_usd=${feats.max_competitor_funding_usd}, n_sources=${feats.independent_sources}

COMPETITION ANCHORS: ${JSON.stringify(RUBRICS.competition.anchors)}
DIFFERENTIATION ANCHORS: ${JSON.stringify(RUBRICS.differentiation.anchors)}

PROVIDED EVIDENCE:
${evidenceBlock}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          competition: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.NUMBER },
              confidence: { type: Type.NUMBER },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
              reason: { type: Type.STRING },
            },
            required: ['score', 'confidence', 'evidence_ids', 'reason'],
          },
          differentiation: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.NUMBER },
              confidence: { type: Type.NUMBER },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
              reason: { type: Type.STRING },
            },
            required: ['score', 'confidence', 'evidence_ids', 'reason'],
          },
          duplicate_product: { type: Type.STRING },
        },
        required: ['competition', 'differentiation', 'duplicate_product'],
      },
      thinkingLevel: ThinkingLevel.LOW,
    });

    const compIds = res.data.competition.evidence_ids.filter((id) => validIds.has(id));
    const diffIds = res.data.differentiation.evidence_ids.filter((id) => validIds.has(id));

    const compScore: DimensionScore = {
      dimension: 'competition',
      score: Number(Math.max(0, Math.min(5, res.data.competition.score)).toFixed(1)),
      confidence: Number(Math.max(0.15, Math.min(0.95, res.data.competition.confidence)).toFixed(2)),
      evidence_ids: compIds.length > 0 ? compIds : [evidence[0].evidence_id],
      features: {
        niche_saturation: feats.niche_saturation,
        max_competitor_funding_usd: feats.max_competitor_funding_usd,
      },
      reason: res.data.competition.reason,
      rubric_version: RUBRICS.competition.version,
      model: res.model,
    };

    const diffScore: DimensionScore = {
      dimension: 'differentiation',
      score: Number(Math.max(0, Math.min(5, res.data.differentiation.score)).toFixed(1)),
      confidence: Number(Math.max(0.15, Math.min(0.95, res.data.differentiation.confidence)).toFixed(2)),
      evidence_ids: diffIds.length > 0 ? diffIds : [evidence[0].evidence_id],
      features: {
        gap_citations: diffIds.length,
        duplicate_detected: Boolean(res.data.duplicate_product?.trim()),
      },
      reason: res.data.differentiation.reason,
      rubric_version: RUBRICS.differentiation.version,
      model: res.model,
    };

    const trace: ValidationGroupTrace = {
      agent: 'competition_differentiation_scorer',
      dimensions: [compScore, diffScore],
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd: res.costUsd,
      latencyMs: res.latencyMs,
      retries: res.retries,
      model: res.model,
      fallbackUsed: res.fallbackUsed,
      duplicateProduct: res.data.duplicate_product?.trim() ? res.data.duplicate_product.trim() : null,
    };
    onGroupComplete?.('competition_differentiation_scorer', trace);
    return trace;
  })();

  // Group 3: Feasibility & Learning/Portfolio Value
  const group3Promise = (async (): Promise<ValidationGroupTrace> => {
    const res = await generateStructuredJSON<{
      feasibility: { score: number; confidence: number; evidence_ids: string[]; reason: string };
      learning: { score: number; confidence: number; evidence_ids: string[]; reason: string };
      estimated_hours: number;
    }>({
      systemInstruction: `You are M9 Feasibility & Learning Scorer applying rubrics ${RUBRICS.feasibility.version} and ${RUBRICS.learning.version}.
Rules:
1. Evaluate feasibility strictly against the student's actual available hours (${feats.student_total_hours}h), skills (${profile.skills.join(', ')}), team size (${profile.team_size}), and compute (${profile.compute}).
2. Provide a realistic estimated_hours number for building a working MVP (if the student supplied estimated_hours=${idea.estimated_hours ?? 'none'}, honor it unless clearly unrealistic).
3. Cite verbatim evidence_ids from PROVIDED EVIDENCE when available.`,
      prompt: `IDEA: ${idea.title} — ${idea.summary}
Problem: ${idea.problem} | Customer: ${idea.customer} | Solution: ${idea.solution ?? 'N/A'}
Student Hours Capacity: ${feats.student_total_hours}h (${profile.hours_per_week}h/wk × ${profile.weeks_available} wks × ${profile.team_size} team)
Student Skills: ${profile.skills.join(', ')} | Compute: ${profile.compute} | Goal: ${profile.goal} | Interests: ${profile.interests.join(', ')}
Baseline Estimate: ${feats.estimated_build_hours}h

FEASIBILITY ANCHORS: ${JSON.stringify(RUBRICS.feasibility.anchors)}
LEARNING ANCHORS: ${JSON.stringify(RUBRICS.learning.anchors)}

PROVIDED EVIDENCE:
${evidenceBlock || '(No external evidence items)'}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          feasibility: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.NUMBER },
              confidence: { type: Type.NUMBER },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
              reason: { type: Type.STRING },
            },
            required: ['score', 'confidence', 'evidence_ids', 'reason'],
          },
          learning: {
            type: Type.OBJECT,
            properties: {
              score: { type: Type.NUMBER },
              confidence: { type: Type.NUMBER },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
              reason: { type: Type.STRING },
            },
            required: ['score', 'confidence', 'evidence_ids', 'reason'],
          },
          estimated_hours: { type: Type.NUMBER },
        },
        required: ['feasibility', 'learning', 'estimated_hours'],
      },
      thinkingLevel: ThinkingLevel.LOW,
    });

    const estHours = Math.max(
      15,
      Math.round(idea.estimated_hours ?? res.data.estimated_hours ?? feats.estimated_build_hours)
    );
    const feasIds = res.data.feasibility.evidence_ids.filter((id) => validIds.has(id));
    const learnIds = res.data.learning.evidence_ids.filter((id) => validIds.has(id));

    const feasScore: DimensionScore = {
      dimension: 'feasibility',
      score: Number(Math.max(0, Math.min(5, res.data.feasibility.score)).toFixed(1)),
      confidence: Number(Math.max(0.2, Math.min(0.95, res.data.feasibility.confidence)).toFixed(2)),
      evidence_ids: feasIds.length > 0 ? feasIds : evidence[0] ? [evidence[0].evidence_id] : [],
      features: {
        student_total_hours: feats.student_total_hours,
        estimated_build_hours: estHours,
        skill_overlap_ratio: feats.skill_overlap_ratio,
        compute_tier: profile.compute,
      },
      reason: res.data.feasibility.reason,
      rubric_version: RUBRICS.feasibility.version,
      model: res.model,
    };

    const learnScore: DimensionScore = {
      dimension: 'learning',
      score: Number(Math.max(0, Math.min(5, res.data.learning.score)).toFixed(1)),
      confidence: Number(Math.max(0.2, Math.min(0.95, res.data.learning.confidence)).toFixed(2)),
      evidence_ids: learnIds.length > 0 ? learnIds : evidence[0] ? [evidence[0].evidence_id] : [],
      features: {
        goal: profile.goal,
        interest_match: profile.interests.join(', '),
      },
      reason: res.data.learning.reason,
      rubric_version: RUBRICS.learning.version,
      model: res.model,
    };

    const trace: ValidationGroupTrace = {
      agent: 'feasibility_learning_scorer',
      dimensions: [feasScore, learnScore],
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd: res.costUsd,
      latencyMs: res.latencyMs,
      retries: res.retries,
      model: res.model,
      fallbackUsed: res.fallbackUsed,
      estimatedHours: estHours,
    };
    onGroupComplete?.('feasibility_learning_scorer', trace);
    return trace;
  })();

  // Group 4: Risk & Compliance Scorer
  const group4Promise = (async (): Promise<ValidationGroupTrace> => {
    const res = await generateStructuredJSON<{
      score: number;
      confidence: number;
      evidence_ids: string[];
      reason: string;
      risk_blocker: string;
    }>({
      systemInstruction: `You are M9 Risk & Compliance Scorer applying rubric ${RUBRICS.risk.version}.
Rules:
1. Higher score (0-5) means SAFER / LOWER RISK (5 = no legal, privacy, medical, or safety concerns).
2. Set risk_blocker to a short concrete name (e.g. "FDA/HIPAA clinical diagnosis liability" or "Copyright/ToS scraping violation") ONLY if there is a genuine hard legal, medical, privacy, or safety blocker; otherwise return empty string "".
3. Cite verbatim evidence_ids from PROVIDED EVIDENCE when available.`,
      prompt: `IDEA: ${idea.title} — ${idea.summary}
Problem: ${idea.problem} | Customer: ${idea.customer} | Solution: ${idea.solution ?? 'N/A'}
Regulated Domain Keyword Flag: ${feats.regulated_keyword_flag}

RISK ANCHORS: ${JSON.stringify(RUBRICS.risk.anchors)}

PROVIDED EVIDENCE:
${evidenceBlock || '(No external evidence items)'}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.NUMBER },
          confidence: { type: Type.NUMBER },
          evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
          reason: { type: Type.STRING },
          risk_blocker: { type: Type.STRING },
        },
        required: ['score', 'confidence', 'evidence_ids', 'reason', 'risk_blocker'],
      },
      thinkingLevel: ThinkingLevel.LOW,
    });

    const riskIds = res.data.evidence_ids.filter((id) => validIds.has(id));
    const riskScore: DimensionScore = {
      dimension: 'risk',
      score: Number(Math.max(0, Math.min(5, res.data.score)).toFixed(1)),
      confidence: Number(Math.max(0.2, Math.min(0.95, res.data.confidence)).toFixed(2)),
      evidence_ids: riskIds.length > 0 ? riskIds : evidence[0] ? [evidence[0].evidence_id] : [],
      features: {
        regulated_domain_flag: feats.regulated_keyword_flag,
        blocker_detected: Boolean(res.data.risk_blocker?.trim()),
      },
      reason: res.data.reason,
      rubric_version: RUBRICS.risk.version,
      model: res.model,
    };

    const trace: ValidationGroupTrace = {
      agent: 'risk_scorer',
      dimensions: [riskScore],
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      costUsd: res.costUsd,
      latencyMs: res.latencyMs,
      retries: res.retries,
      model: res.model,
      fallbackUsed: res.fallbackUsed,
      riskBlocker: res.data.risk_blocker?.trim() ? res.data.risk_blocker.trim() : null,
    };
    onGroupComplete?.('risk_scorer', trace);
    return trace;
  })();

  const [g1, g2, g3, g4] = await Promise.all([
    group1Promise,
    group2Promise,
    group3Promise,
    group4Promise,
  ]);

  const allScores = [...g1.dimensions, ...g2.dimensions, ...g3.dimensions, ...g4.dimensions];
  return {
    scores: allScores,
    traces: [g1, g2, g3, g4],
    estimated_hours: g3.estimatedHours ?? feats.estimated_build_hours,
    risk_blocker: g4.riskBlocker ?? null,
    duplicate_product: g2.duplicateProduct ?? null,
    independent_sources: feats.independent_sources,
    platforms_count: feats.platforms_count,
  };
}
