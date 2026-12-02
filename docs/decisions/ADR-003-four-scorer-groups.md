# ADR-003: Mapping Four Parallel Validation Scorer Groups to Six Scoring Dimensions

- **Title**: Preserve Six Independent Versioned Rubrics Across Four Parallel Scorer Agents
- **Status**: Accepted
- **Context**: The project specification calls for four parallel validation scorers in M9 while requiring six distinct dimension scores (`demand_pain`, `competition`, `differentiation`, `feasibility`, `risk`, `learning`).
- **Options**: (1) Run 6 sequential scorers (higher latency), (2) Merge dimensions into 4 scores (violates 6-dimension weights), (3) Run 4 parallel scorer groups where Competition+Differentiation and Feasibility+Learning share context while applying separate locked rubrics.
- **Decision**: Option 3 — implemented in `server/modules/m9_validators.ts` using `Promise.all` across 4 parallel groups: (1) Demand & Pain, (2) Competition & Differentiation, (3) Feasibility & Learning/Portfolio Value, (4) Risk & Compliance.
- **Why**: Minimizes wall-clock latency via 4-way parallelism while preserving all 6 independent dimension scores, separate rubric versions (`r5`), and separate confidence/evidence citations for M11.
- **Cost**: Dual-dimension scorer schemas must validate both sub-objects cleanly and preserve independent evidence IDs per dimension.
- **AI use**: Implemented with AI assistance and verified via end-to-end Validate runs and M11 schema checks.
