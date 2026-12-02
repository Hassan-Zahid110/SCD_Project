# System Architecture — Idea Generator with Go / No-Go

## Module Boundaries (M1–M14)

```mermaid
flowchart TB
  UI[M1 Web UI & Express API Gateway] --> M2[M2 SQLite/Postgres Store & Versioned Cache]
  UI --> M3[M3 State-Machine Orchestrator + SSE]
  M3 --> M7[M7 Niche & Trend Analyst]
  M3 --> M8[M8 Ideator · Gap Analyst · Skeptic Debate]
  M3 --> M9[M9 4 Parallel Validation Scorer Groups]
  M3 --> M12[M12 Critic & Guardrails]
  M9 --> M10[M10 Scoring Model + Locked Rubrics r5]
  M9 --> M11[M11 Deterministic Verdict Engine - Zero LLM]
  M12 --> M11
  M7 --> M6[M6 Hybrid RAG Knowledge Base]
  M8 --> M6
  M9 --> M6
  M12 --> M6
  M4[M4 Scout Agents: HN, GitHub, YC] --> M5[M5 Tool Layer - Only Internet Exit]
  M4 --> M6
  M3 -. JSONL Traces & Budgets .-> M13[M13 AgenticOps & Prometheus Metrics]
```

## Key Architectural Invariants

1. **Deterministic Verdict Isolation (M11)**: Language models never decide `GO`, `PIVOT`, `NO-GO`, or `INSUFFICIENT_EVIDENCE`. Models output rubric-anchored scores with verifiable M6 `evidence_ids`; pure code in `server/modules/m11_verdict_engine.ts` evaluates the 4 hard gates, weighted score, confidence, and 14 sensitivity runs.
2. **Single Internet Exit (M5)**: All external HTTP calls pass through `server/modules/m5_tool_layer.ts`, enforcing an explicit domain allow-list, private/loopback IP blocking, per-domain rate spacing, response caching, and prompt-injection stripping.
3. **Versioned Cache Keys (M2)**: Cached verdicts key on `sha256(profile_hash + rubric_bundle_version + idea_submission)` so profile or rubric changes never serve stale verdicts.
4. **Live Server-Side AI**: All `@google/genai` calls execute strictly on the server via `server/lib/gemini.ts`.
