# ADR-002: Strictly Deterministic Verdict Engine (Zero LLM in M11)

- **Title**: Separate LLM Rubric Scoring (M9/M10) from Deterministic Policy Evaluation (M11)
- **Status**: Accepted
- **Context**: LLM judges exhibit score drift and inconsistent pass/fail decisions when asked to directly output final verdicts (`GO` / `PIVOT` / `NO-GO`).
- **Options**: (1) Single LLM prompt outputting final verdict, (2) LLM judges outputting scores + LLM summarizer adjusting verdict, (3) Locked rubric LLM scorers feeding a 100% deterministic, unit-tested Verdict Engine (`M11`).
- **Decision**: Option 3 — implemented in `server/modules/m11_verdict_engine.ts` with zero LLM imports.
- **Why**: Guarantees identical outputs for identical inputs, makes all 4 hard gates and 14-run sensitivity checks unit-testable (including the exact Section 5.4 worked example `70.5 -> 69.9 BORDERLINE`), and prevents hallucinated verdicts when evidence is thin.
- **Cost**: Requires explicit schema validation between M10 and M11 and deterministic gate metadata extraction.
- **AI use**: Code structure drafted with AI assistance and verified with unit tests covering every gate, floor, threshold, and sensitivity flip.
