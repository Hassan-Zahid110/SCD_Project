import type {
  DebateEntry,
  EvidenceItem,
  IdeaSubmission,
  NicheAnalytics,
  StudentProfile,
} from '../../src/types/schemas.ts';
import { generateStructuredJSON, ThinkingLevel, Type } from '../lib/gemini.ts';
import { verifyClaimAgainstEvidence } from './m12_critic.ts';

export interface ProposedIdeaCandidate {
  submission: IdeaSubmission;
  profile_fit_reason: string;
  gap_evidence_ids: string[];
  complaints_addressed: string[];
}

export interface IdeationDebateOutput {
  survivors: ProposedIdeaCandidate[];
  dropped: Array<{ title: string; reason: string; evidence_ids: string[] }>;
  debate_log: DebateEntry[];
  usage: Array<{
    agent: string;
    kind: 'llm_call' | 'debate' | 'guardrail';
    tool: string;
    input: string;
    output: string;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    latencyMs: number;
    model: string;
  }>;
}

/**
 * M8 Idea Generator Multi-Agent Debate (Ideator -> Gap Analyst -> Skeptic -> M12 Critic):
 * Bounded debate loop (max 3 rounds). Ideas defeated by M12-verified Skeptic objections are dropped.
 */
export async function runIdeationDebate(
  profile: StudentProfile,
  niches: NicheAnalytics[],
  evidence: EvidenceItem[],
  userPrompt?: string,
  onDebateEvent?: (entry: DebateEntry) => void
): Promise<IdeationDebateOutput> {
  const validIds = new Set(evidence.map((e) => e.evidence_id));
  const studentHours = profile.hours_per_week * profile.weeks_available * profile.team_size;
  const debateLog: DebateEntry[] = [];
  const usage: IdeationDebateOutput['usage'] = [];

  const evidenceBlock = evidence
    .map((e) => `[${e.evidence_id}] (${e.source} | ${e.card_name}): "${e.quote}"`)
    .join('\n');

  const nichesBlock = niches
    .map((n) => `- ${n.name} (${n.id}, status=${n.status}, slope=${n.trend_slope}): gaps=${n.gaps.join('; ')}`)
    .join('\n');

  // --- ROUND 1: M8 Ideator proposes 4 concrete, profile-matched ideas citing gap evidence ---
  const ideatorRes = await generateStructuredJSON<{
    ideas: Array<{
      title: string;
      summary: string;
      problem: string;
      customer: string;
      solution: string;
      niche: string;
      estimated_hours: number;
      profile_fit_reason: string;
      gap_evidence_ids: string[];
    }>;
  }>({
    systemInstruction: `You are M8 Ideator inside a multi-agent startup/project discovery system.
Propose 4 distinct, concrete software project ideas built strictly from verified market gaps in the PROVIDED EVIDENCE.
CRITICAL RULES:
1. Do NOT propose generic renamed copies of Notion/Todoist/ChatPDF.
2. Tailor 3 ideas tightly to fit the student's ${studentHours}h total hours, skills (${profile.skills.join(', ')}), compute (${profile.compute}), and goal (${profile.goal}).
3. Make 1 idea slightly ambitious or overlapping with an incumbent so the Skeptic debate can legitimately pressure-test the cohort.
4. Every idea MUST cite at least 2 verbatim evidence_ids from PROVIDED EVIDENCE.`,
    prompt: `STUDENT PROFILE:
Skills: ${profile.skills.join(', ')}
Capacity: ${studentHours}h (${profile.hours_per_week}h/wk × ${profile.weeks_available} wks × ${profile.team_size} team)
Compute: ${profile.compute} | Goal: ${profile.goal} | Interests: ${profile.interests.join(', ')}
User Focus: ${userPrompt?.trim() || 'Best fit opportunities from rising niches'}

SELECTED NICHES (M7):
${nichesBlock}

PROVIDED EVIDENCE (M6):
${evidenceBlock}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        ideas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              problem: { type: Type.STRING },
              customer: { type: Type.STRING },
              solution: { type: Type.STRING },
              niche: { type: Type.STRING },
              estimated_hours: { type: Type.NUMBER },
              profile_fit_reason: { type: Type.STRING },
              gap_evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'title',
              'summary',
              'problem',
              'customer',
              'solution',
              'niche',
              'estimated_hours',
              'profile_fit_reason',
              'gap_evidence_ids',
            ],
          },
        },
      },
      required: ['ideas'],
    },
    thinkingLevel: ThinkingLevel.LOW,
  });

  usage.push({
    agent: 'm8_ideator',
    kind: 'llm_call',
    tool: 'propose_ideas',
    input: `Niches: ${niches.map((n) => n.id).join(', ')}`,
    output: `Proposed ${ideatorRes.data.ideas.length} candidate ideas`,
    tokensIn: ideatorRes.tokensIn,
    tokensOut: ideatorRes.tokensOut,
    costUsd: ideatorRes.costUsd,
    latencyMs: ideatorRes.latencyMs,
    model: ideatorRes.model,
  });

  let candidates: ProposedIdeaCandidate[] = ideatorRes.data.ideas.slice(0, 4).map((item) => {
    const cleanIds = item.gap_evidence_ids.filter((id) => validIds.has(id));
    const entry: DebateEntry = {
      round: 1,
      agent: 'ideator',
      idea_title: item.title,
      message: `${item.summary} (${Math.round(item.estimated_hours)}h est.) — ${item.profile_fit_reason}`,
      evidence_ids: cleanIds.length > 0 ? cleanIds : evidence.slice(0, 2).map((e) => e.evidence_id),
      outcome: 'proposed',
    };
    debateLog.push(entry);
    onDebateEvent?.(entry);

    return {
      submission: {
        title: item.title,
        summary: item.summary,
        problem: item.problem,
        customer: item.customer,
        solution: item.solution,
        niche: item.niche,
        estimated_hours: Math.round(item.estimated_hours),
      },
      profile_fit_reason: item.profile_fit_reason,
      gap_evidence_ids: entry.evidence_ids,
      complaints_addressed: [],
    };
  });

  // --- ROUND 2: M8 Gap Analyst enriches each idea with specific complaints & missing features ---
  const gapRes = await generateStructuredJSON<{
    enrichments: Array<{
      idea_title: string;
      complaints: string[];
      missing_feature_wedge: string;
      evidence_ids: string[];
    }>;
  }>({
    systemInstruction: `You are M8 Gap Analyst. For each proposed idea, extract concrete user complaints and missing incumbent features directly from PROVIDED EVIDENCE. Cite only verbatim evidence_ids.`,
    prompt: `PROPOSED IDEAS:
${candidates.map((c, i) => `${i + 1}. ${c.submission.title}: ${c.submission.summary}`).join('\n')}

PROVIDED EVIDENCE:
${evidenceBlock}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        enrichments: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              idea_title: { type: Type.STRING },
              complaints: { type: Type.ARRAY, items: { type: Type.STRING } },
              missing_feature_wedge: { type: Type.STRING },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['idea_title', 'complaints', 'missing_feature_wedge', 'evidence_ids'],
          },
        },
      },
      required: ['enrichments'],
    },
    thinkingLevel: ThinkingLevel.LOW,
  });

  usage.push({
    agent: 'm8_gap_analyst',
    kind: 'debate',
    tool: 'extract_gaps',
    input: `Enriching ${candidates.length} ideas`,
    output: `Added gap wedges for ${gapRes.data.enrichments.length} ideas`,
    tokensIn: gapRes.tokensIn,
    tokensOut: gapRes.tokensOut,
    costUsd: gapRes.costUsd,
    latencyMs: gapRes.latencyMs,
    model: gapRes.model,
  });

  for (const enr of gapRes.data.enrichments) {
    const target = candidates.find(
      (c) => c.submission.title.toLowerCase() === enr.idea_title.toLowerCase()
    );
    const cleanIds = enr.evidence_ids.filter((id) => validIds.has(id));
    if (target) {
      target.complaints_addressed = enr.complaints;
      target.submission.solution = `${target.submission.solution ?? ''} Gap wedge: ${enr.missing_feature_wedge}`.trim();
      target.gap_evidence_ids = Array.from(new Set([...target.gap_evidence_ids, ...cleanIds]));
    }
    const entry: DebateEntry = {
      round: 2,
      agent: 'gap_analyst',
      idea_title: enr.idea_title,
      message: `Wedge: ${enr.missing_feature_wedge} (${enr.complaints.slice(0, 2).join('; ')})`,
      evidence_ids: cleanIds,
      outcome: 'enriched',
    };
    debateLog.push(entry);
    onDebateEvent?.(entry);
  }

  // --- ROUND 3: M8 Skeptic attacks each idea; M12 Critic keeps ONLY evidence-backed objections ---
  const skepticRes = await generateStructuredJSON<{
    objections: Array<{
      idea_title: string;
      objection: string;
      severity: 'fatal' | 'moderate';
      evidence_ids: string[];
    }>;
  }>({
    systemInstruction: `You are M8 Skeptic. Challenge each proposed idea using contradictory evidence from PROVIDED EVIDENCE (crowded incumbents, scope exceeding ${studentHours}h, regulatory blockers, or weak differentiation).
Rules:
1. Mark severity="fatal" ONLY for the 1 weakest idea that has a strong evidence-backed flaw (e.g., saturated clones, clear effort mismatch, or weak wedge). Keep genuinely strong ideas at severity="moderate".
2. Cite verbatim evidence_ids from PROVIDED EVIDENCE.`,
    prompt: `STUDENT CAPACITY: ${studentHours}h | Goal: ${profile.goal}
CANDIDATES:
${candidates.map((c, i) => `${i + 1}. ${c.submission.title} (${c.submission.estimated_hours}h): ${c.submission.summary} | Solution: ${c.submission.solution}`).join('\n')}

PROVIDED EVIDENCE:
${evidenceBlock}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        objections: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              idea_title: { type: Type.STRING },
              objection: { type: Type.STRING },
              severity: { type: Type.STRING },
              evidence_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['idea_title', 'objection', 'severity', 'evidence_ids'],
          },
        },
      },
      required: ['objections'],
    },
    thinkingLevel: ThinkingLevel.LOW,
  });

  usage.push({
    agent: 'm8_skeptic',
    kind: 'debate',
    tool: 'challenge_candidates',
    input: `Reviewing ${candidates.length} candidates`,
    output: `Raised ${skepticRes.data.objections.length} objections`,
    tokensIn: skepticRes.tokensIn,
    tokensOut: skepticRes.tokensOut,
    costUsd: skepticRes.costUsd,
    latencyMs: skepticRes.latencyMs,
    model: skepticRes.model,
  });

  const dropped: Array<{ title: string; reason: string; evidence_ids: string[] }> = [];
  const defeatedTitles = new Set<string>();

  for (const obj of skepticRes.data.objections) {
    const cleanIds = obj.evidence_ids.filter((id) => validIds.has(id));
    const skepEntry: DebateEntry = {
      round: 3,
      agent: 'skeptic',
      idea_title: obj.idea_title,
      message: `[${obj.severity.toUpperCase()}] ${obj.objection}`,
      evidence_ids: cleanIds,
      outcome: 'challenged',
    };
    debateLog.push(skepEntry);
    onDebateEvent?.(skepEntry);

    // M12 Critic checks fatal objections strictly against cited M6 evidence
    if (obj.severity === 'fatal' && defeatedTitles.size < Math.max(1, candidates.length - 2)) {
      const check = await verifyClaimAgainstEvidence(obj.objection, cleanIds, evidence);
      usage.push({
        agent: 'm12_critic',
        kind: 'guardrail',
        tool: 'verify_skeptic_objection',
        input: obj.objection.slice(0, 140),
        output: check.supported ? `Supported (${check.verified_evidence_ids.join(',')})` : 'Rejected: unsupported',
        tokensIn: check.tokensIn,
        tokensOut: check.tokensOut,
        costUsd: check.costUsd,
        latencyMs: check.latencyMs,
        model: check.model,
      });

      const criticEntry: DebateEntry = {
        round: 3,
        agent: 'critic',
        idea_title: obj.idea_title,
        message: check.supported
          ? `Upheld fatal objection — idea dropped: ${check.reason}`
          : `Rejected Skeptic objection (insufficient evidence) — idea survives: ${check.reason}`,
        evidence_ids: check.verified_evidence_ids,
        outcome: check.supported ? 'defeated' : 'objection_rejected',
      };
      debateLog.push(criticEntry);
      onDebateEvent?.(criticEntry);

      if (check.supported) {
        defeatedTitles.add(obj.idea_title.toLowerCase());
        dropped.push({
          title: obj.idea_title,
          reason: `${obj.objection} (${check.reason})`,
          evidence_ids: check.verified_evidence_ids,
        });
      }
    } else {
      const criticEntry: DebateEntry = {
        round: 3,
        agent: 'critic',
        idea_title: obj.idea_title,
        message: 'Moderate risk noted for M9 validation scorers; idea advances to full validation.',
        evidence_ids: cleanIds,
        outcome: 'survived',
      };
      debateLog.push(criticEntry);
      onDebateEvent?.(criticEntry);
    }
  }

  const survivors = candidates.filter(
    (c) => !defeatedTitles.has(c.submission.title.toLowerCase())
  );

  return {
    survivors: survivors.length > 0 ? survivors.slice(0, 3) : candidates.slice(0, 2),
    dropped,
    debate_log: debateLog,
    usage,
  };
}
