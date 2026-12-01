import type { DimensionName, RubricDefinition } from '../src/types/schemas.ts';

export const RUBRIC_BUNDLE_VERSION = 'r5';
export const PROMPT_BUNDLE_VERSION = 'p4';

export const RUBRICS: Record<DimensionName, RubricDefinition> = {
  demand_pain: {
    dimension: 'demand_pain',
    label: 'Demand & Pain',
    version: 'demand_pain@v3',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'Five or more independent sources across 2+ platforms show the same recurring, acute problem with measurable growth in the last 6 months.',
      4: 'Four independent sources across 2+ platforms validate clear recurring pain and willingness to adopt a solution.',
      3: 'Two to three credible sources document the problem, though urgency or recent growth trend is moderate.',
      2: 'Limited mentions or vitamin-level inconvenience with weak urgency.',
      1: 'A single weak, anecdotal, or outdated mention of the problem.',
      0: 'No verifiable evidence of the problem in retrieved sources.',
    },
    features: ['n_sources', 'n_platforms', 'complaint_count', 'trend_growth'],
    example: {
      input: 'Automated PostgreSQL query regression alerts in CI/CD with 6 HN/GitHub complaints over 4 months.',
      expected_score: 4.5,
      evidence_ids: ['card_hn_001#c0', 'card_gh_002#c0'],
    },
  },
  competition: {
    dimension: 'competition',
    label: 'Competition Room',
    version: 'competition@v2',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'Few or weak direct competitors; incumbents are legacy, expensive, or ignore this segment, leaving clear room to enter.',
      4: 'Small number of niche competitors with visible gaps or weak execution.',
      3: 'Moderate competition from established tools, but viable entry exists for a focused wedge.',
      2: 'Crowded market with well-funded incumbents and strong distribution moats.',
      1: 'Dominated by entrenched leaders or free bundled platform features; very hard to win users.',
      0: 'Winner-take-all monopoly or saturated commodity clone space with zero room to enter.',
    },
    features: ['direct_competitors', 'max_competitor_funding_usd', 'niche_saturation'],
    example: {
      input: 'Generic markdown note-taking app competing directly with Notion, Obsidian, and Apple Notes.',
      expected_score: 1.0,
      evidence_ids: ['card_yc_009#c0'],
    },
  },
  differentiation: {
    dimension: 'differentiation',
    label: 'Differentiation',
    version: 'differentiation@v2',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'Clear, defensible architectural or workflow gap backed by explicit user complaints that no retrieved incumbent solves.',
      4: 'Strong unique angle or underserved vertical wedge clearly distinct from existing tools.',
      3: 'Meaningful feature or UX differentiation over incumbents (clears the duplicate-gate override threshold).',
      2: 'Minor convenience tweak or UI wrapper over existing products.',
      1: 'Near-duplicate of an existing product with superficial branding differences.',
      0: 'Exact clone of an existing product for the same target user with no cited gap.',
    },
    features: ['gap_citations', 'duplicate_similarity', 'missing_feature_count'],
    example: {
      input: 'Local-first privacy-preserving lecture captioning + slide indexer for offline university labs.',
      expected_score: 4.0,
      evidence_ids: ['card_gh_005#c0', 'card_rd_002#c0'],
    },
  },
  feasibility: {
    dimension: 'feasibility',
    label: 'Feasibility for Student',
    version: 'feasibility@v2',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'Fits the student’s available hours, team size, existing skills, and compute resources with generous safety margin (>=30% buffer).',
      4: 'Fits available hours and mostly matches skills/compute with modest ramp-up.',
      3: 'Tight but achievable within available hours if scope is tightly disciplined.',
      2: 'Requires unfamiliar stack, heavy GPU/compute beyond tier, or exceeds available hours by 15–40%.',
      1: 'Severe mismatch with student hours, team size, or compute budget.',
      0: 'Impossible within the student’s constraints (e.g., multi-year enterprise platform or massive training cluster).',
    },
    features: ['student_total_hours', 'estimated_build_hours', 'skill_overlap_ratio', 'compute_match'],
    example: {
      input: 'React + Python CLI & web dashboard built by 2 students with 240 total hours and Python/React skills.',
      expected_score: 4.5,
      evidence_ids: ['card_gh_001#c0'],
    },
  },
  risk: {
    dimension: 'risk',
    label: 'Risk Safety',
    version: 'risk@v2',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'No legal, medical/HIPAA, financial compliance, copyright, safety, or single-platform shutdown risks.',
      4: 'Low operational risk; standard privacy hygiene and public API terms suffice.',
      3: 'Moderate platform API dependency or data privacy considerations that are manageable.',
      2: 'High fragility to ToS changes, scraping blocks, or sensitive PII handling.',
      1: 'Major regulatory, copyright, safety, or compliance exposure.',
      0: 'Hard legal, privacy, medical, or safety blocker (triggers Risk Hard Gate failure).',
    },
    features: ['regulated_domain_flag', 'platform_dependency_count', 'tos_risk'],
    example: {
      input: 'Automated medical diagnosis tool recommending prescription dosages to patients.',
      expected_score: 0.5,
      evidence_ids: ['card_hn_012#c0'],
    },
  },
  learning: {
    dimension: 'learning',
    label: 'Learning & Portfolio Value',
    version: 'learning@v2',
    scale: '0-5',
    higher_is_better: true,
    anchors: {
      5: 'Directly builds high-signal engineering skills aligned with student interests and produces an impressive, demonstrable portfolio artifact.',
      4: 'Strong technical depth and clear resume/interview talking points.',
      3: 'Solid practical practice, though uses mostly routine patterns.',
      2: 'Limited technical growth; repetitive CRUD with minimal engineering challenge.',
      1: 'Trivial wrapper offering almost no portfolio differentiation.',
      0: 'Zero meaningful learning value or misaligned with student goals.',
    },
    features: ['interest_alignment', 'skill_stretch', 'portfolio_artifact_depth'],
    example: {
      input: 'Multi-agent RAG evaluation harness with hybrid retrieval and deterministic policy engine.',
      expected_score: 4.8,
      evidence_ids: ['card_gh_003#c0'],
    },
  },
};

export const PROMPT_REGISTRY: Record<string, { version: string; agent: string; summary: string }> = {
  ideator: {
    version: 'ideator@p4',
    agent: 'M8 Ideator',
    summary: 'Proposes student-tailored project ideas grounded in M7 rising niches and M6 evidence gaps.',
  },
  gap_analyst: {
    version: 'gap_analyst@p4',
    agent: 'M8 Gap Analyst',
    summary: 'Extracts concrete customer complaints and missing features from M6 chunks with exact evidence IDs.',
  },
  skeptic: {
    version: 'skeptic@p4',
    agent: 'M8 Skeptic',
    summary: 'Attacks ideas with contradictory market, competitor, and scope evidence; cannot invent facts.',
  },
  critic: {
    version: 'critic@p4',
    agent: 'M12 Critic & Guardrails',
    summary: 'Verifies every claim and Skeptic objection against cited M6 chunks; drops unsupported claims.',
  },
  scorers: {
    version: 'scorers@p4',
    agent: 'M9 Parallel Validation Scorers',
    summary: 'Four parallel scorer groups applying versioned rubrics r5 with mandatory evidence citations.',
  },
  clarifier: {
    version: 'clarifier@p4',
    agent: 'M3 Intake Clarifier',
    summary: 'Asks 0–2 decision-changing clarifying questions only when critical validation inputs are missing.',
  },
};
