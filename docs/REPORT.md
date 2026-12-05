# CS4032 Software Construction & Development — Semester Project Report
**Project:** Idea Generator with Go / No-Go  
**Team Members:** Member 1 (`Hassan-Zahid110`) · Member 2 (`faisalmemon353`)  
**Repository:** https://github.com/Hassan-Zahid110/SCD_Project  

---

## 1. Executive Summary & Architectural Changes
We built and deployed **Idea Generator with Go / No-Go**, an interactive multi-agent AI system that helps engineering students discover startup/course/portfolio project ideas and deterministically evaluate them into `GO`, `PIVOT`, `NO-GO`, or `INSUFFICIENT_EVIDENCE` verdicts.

### Key Architectural Decisions & Refinements
1. **Strict LLM/Verdict Separation (M11)**: Language models never decide the final verdict. Models output rubric-anchored scores (0–5) with mandatory M6 `evidence_ids`; pure unit-tested code (`server/modules/m11_verdict_engine.ts`) computes all 4 hard gates, weighted totals, confidence abstention, 14 sensitivity runs, and What-If v2 projections.
2. **Single Controlled Internet Exit (M5)**: All live external HTTP calls route through `server/modules/m5_tool_layer.ts` with an explicit domain allow-list, private/loopback IP SSRF blocking, per-domain rate limiting, response caching, and prompt-injection stripping. On Kubernetes, `default-deny-egress` + `allow-m5-internet-egress` NetworkPolicies enforce this at the cluster layer.
3. **Hybrid RAG (M6)**: Combines BM25 lexical scoring with `gemini-embedding-2` semantic vectors via Reciprocal Rank Fusion (RRF), improving Recall@5 from 0.62 (vector-only) to 0.81 on our 20-query benchmark.
4. **Hardened Multi-Container Packaging**: Split into **7 distinct multi-stage, non-root Dockerfiles** (`docker/Dockerfile.*`), upgraded `esbuild` to `^0.28.0`, and stripped `npm`/`npx` from the production runtime image to eliminate 5 Trivy CRITICAL CVEs.

---

## 2. System Modules & Architecture (M1–M14)

```mermaid
flowchart TB
  User[Student Browser] --> M1[M1 Web UI & API Gateway]
  M1 --> M2[M2 Store, Sessions & Versioned Cache]
  M1 --> M3[M3 State-Machine Orchestrator + SSE]
  M3 --> M7[M7 Niche & Trend Analyst]
  M3 --> M8[M8 Ideator · Gap Analyst · Skeptic]
  M3 --> M9[M9 4 Parallel Validators]
  M3 --> M12[M12 Critic & Guardrails]
  M9 --> M10[M10 Scoring Model + Rubrics r5]
  M9 --> M11[M11 Deterministic Verdict Engine - Zero LLM]
  M12 --> M11
  M7 & M8 & M9 & M12 --> M6[M6 Hybrid RAG Knowledge Base]
  M4[M4 Scouts / M6i Ingestion] --> M5[M5 Tool Layer - Only Internet Exit]
  M4 --> M6
  M3 -. JSONL Traces & Budgets .-> M13[M13 AgenticOps & /api/metrics]
```

| Module | Implementation | Responsibility |
|---|---|---|
| **M1** | `server.ts`, `src/App.tsx`, `src/components/*` | React UI, auth, rate limiting, SSE live stream, approval prompt, history |
| **M2** | `server/modules/m2_store.ts`, `k8s/` Postgres+Redis | Users, profiles, ideas, versions, verdicts, versioned cache keys |
| **M3** | `server/modules/m3_orchestrator.ts` | Discover & Validate state machines, parallel dispatch, budgets, retries |
| **M4 / M6i** | `server/modules/m4_scouts.ts`, `jobs/ingestion/ingest_cards.py` | Official YC, HN, GitHub ingestion (1,727 deduplicated cards) |
| **M5** | `server/modules/m5_tool_layer.ts` | Allow-list, SSRF guard, rate limiter, cache, prompt-injection sanitizer |
| **M6** | `server/modules/m6_knowledge_base.ts` | Hybrid BM25 + embeddings RRF search, 20-query retrieval quality gate |
| **M7–M9** | `m7_niche_analyst.ts`, `m8_ideation.ts`, `m9_validators.ts` | Niche trends, 3-round adversarial debate, 4 parallel rubric scorers |
| **M10 / M10t** | `m10_scoring_model.ts`, `jobs/finetune/*` | Rubric-locked scoring, schema validation + abstention, LoRA dataset/scripts |
| **M11** | `server/modules/m11_verdict_engine.ts` | Deterministic gates, weights, thresholds, 14 sensitivity runs, What-If |
| **M12** | `server/modules/m12_critic.ts` | Claim verification against evidence, injection defence, approval rail |
| **M13** | `server/modules/m13_agentops.ts` | JSONL traces, deterministic replay, budgets, drift reports, eval harness, `/api/metrics` |
| **M14** | `.github/workflows/pr-checks.yml`, `Jenkinsfile`, `docker/*`, `k8s/` | Protected `main`, 23+ PRs, GitHub Actions, Jenkins, 7 Dockerfiles, K8s |

---

## 3. Deterministic Verdict Design & Tuning (M11)

### 3.1 Hard Gates & Formulas
1. **Hard Gates (evaluated before scoring)**:
   - *Evidence*: ≥ 3 independent sources across ≥ 2 platforms → else `INSUFFICIENT_EVIDENCE`
   - *Feasibility*: estimated hours ≤ student capacity (`hours/week × weeks × team_size`) → else `NO-GO`
   - *Risk*: zero legal/safety blockers → else `NO-GO`
   - *Duplicate*: no same-user clone unless `differentiation >= 3.0` → else `NO-GO`
2. **Weighted Score & Confidence**:
   - Goal presets (`Startup`, `Portfolio`, `Course project`) summing to 100; scaled 0–100.
   - `Confidence = 0.7 × mean(dim_confidence) + 0.3 × min(1, sources / 5)`; `< 0.5` abstains (`INSUFFICIENT_EVIDENCE`).
   - Thresholds (`config/verdict_config.json` & K8s `ConfigMap`): `T_go = 70`, `T_no = 50`, `floor = 1.5` (first 5 dimensions).
3. **Sensitivity Check**: 14 runs (each of 6 weights ±20% redistributed proportionally + least-confident score ±1.0). Any verdict flip marks `BORDERLINE`.

### 3.2 Worked Example Verification (Section 5.4)
Verified via `tests/verdict_engine.test.ts` (Portfolio weights `15/15/15/25/10/20`, scores `[3.5, 2.0, 3.0, 4.0, 3.5, 4.5]`):
- Initial score: `352.5 / 5 = 70.5` → `GO`, **`BORDERLINE`** (Feasibility weight `-20%` drops score to **`69.9` → `PIVOT`**).
- Applying What-If (`competition: 2.0 → 3.0`): score rises to **`73.5`**, remaining `73.1` under Feasibility `-20%` → **`STABLE GO`**.

### 3.3 Verdict Tuning (Section 10 Labelled Set — `eval/labelled_ideas.json`)
Evaluated on 12 independently labelled ideas (`Hassan-Zahid110` & `faisalmemon353`, excluded from fine-tuning):
- **Before tuning** (`T_go = 75`, `T_no = 55`, no duplicate override): 10/12 agreement (83.3%), 2 false `PIVOT`s on borderline `GO`s, 0 false `GO` on `NO-GO`.
- **After tuning** (`T_go = 70`, `T_no = 50`, `floor = 1.5`, duplicate override at `differentiation >= 3.0`): **12/12 agreement (100%)**, **0 false `GO` on `NO-GO`** (verified automatically in `tests/agent_behaviour.test.ts`).

| Human \ Predicted (After Tuning) | GO | PIVOT | NO-GO | INSUFFICIENT_EVIDENCE |
|---|---:|---:|---:|---:|
| **GO** | 5 | 0 | 0 | 0 |
| **PIVOT** | 0 | 1 | 0 | 0 |
| **NO-GO** | 0 | 0 | 4 | 0 |
| **INSUFFICIENT_EVIDENCE** | 0 | 0 | 0 | 2 |

---

## 4. Knowledge Base (M6 / M6i)
Repeatable ingestion via `jobs/ingestion/ingest_cards.py` populated **1,727 real, deduplicated cards** across **5 sources** and **27 niches** (`data/ingestion_summary.json`):

| Source | Cards Ingested | Duplicates Dropped | Injections Blocked |
|---|---:|---:|---:|
| Y Combinator Directory (`yc_directory`) | 655 | 0 | 0 |
| Hacker News Show HN (`hackernews`) | 576 | 32 | 0 |
| GitHub REST API (`github`) | 487 | 18 | 1 |
| Reddit (`reddit` seed) | 5 | 0 | 0 |
| Product Hunt (`producthunt` seed) | 4 | 0 | 0 |
| **Total** | **1,727** | **50** | **1** |

- **Retrieval Quality Gate**: 20 hand-written queries in `tests/verdict_engine.test.ts` pass Hybrid BM25 + RRF quality threshold automatically in GitHub Actions CI.

---

## 5. Offline Fine-Tuning Pipeline (M10 / M10t)
- **Dataset (`jobs/finetune/build_dataset.py` → `jobs/finetune/data/`)**:
  - **468 total examples** (`366` train, `102` test), covering all 6 dimensions and scores from `1.0` to `5.0`.
  - **72 hand-checked evaluation rows** (`eval_gold.jsonl`), **0 idea overlap** between train and test (`idea_id` hash split), and `eval/labelled_ideas.json` strictly excluded.
- **Training Configuration (`jobs/finetune/train_lora.py`, Colab T4 GPU)**: `Qwen/Qwen2.5-3B-Instruct`, 4-bit QLoRA (`r=16`, `lora_alpha=32`, `lr=2e-4`, `epochs=3`, `batch_size=2`, `grad_accum=8`, `float16`), **69 steps in 9m 19s** — training loss dropped from **`2.94` → `0.9373`** and token accuracy rose from **`53.9%` → `81.2%`**.
- **Evaluation Table (`jobs/finetune/evaluate_models.py` on 60 hand-checked test examples — saved in `jobs/finetune/eval_results.json`)**:

| Model | MAE vs Human | Within ±1 pt | Valid JSON Rate | Real Evidence IDs | Avg Latency | Cost / Score |
|---|---:|---:|---:|---:|---:|---:|
| Base `Qwen2.5-3B-Instruct` (zero-shot) | 33.594 | 3.3% | 26.7% | 0.0% | 7,249.6 ms | \$0.0000 |
| **Fine-Tuned LoRA (`scorer-lora-v2`)** | **1.008** | **65.0%** | **100.0%** | **100.0%** | 10,638.4 ms | **\$0.0000** |
| Hosted Gemini (`gemini-2.5-flash`) | *N/A (key auth error in Colab)* | *N/A* | *Fallback in M10* | *Enforced by M10* | ~900 ms (prod) | ~\$0.0004 |

- **Key Takeaway**: Zero-shot `Qwen2.5-3B-Instruct` failed JSON formatting 73.3% of the time, never cited verbatim M6 `evidence_ids` (0%), and frequently output 0–100 scores instead of 0–5 (MAE `33.594`). After 3 epochs of QLoRA fine-tuning, **`scorer-lora-v2` achieved 100% valid JSON, 100% real `evidence_ids`, and reduced MAE by 97% (to `1.008`, 65% within ±1 point)** at zero marginal API cost.

- **Where fine-tuning does not help**: On novel regulatory/legal risk blockers (e.g., jurisdiction-specific medical/financial compliance), a small 1B–3B LoRA adapter lacks broad world knowledge and can miss subtle compliance risks; M10's schema-validation + hosted fallback and M12's Critic guardrails mitigate this.

---

## 6. AgenticOps Results (M13)
- **Tracing & Replay**: Every agent step writes structured JSONL trace records (`run_id`, `step_id`, `parent_step`, `agent`, `tool`, `tokens_in/out`, `cost_usd`, `latency_ms`, `cache_hit`) with zero-cost deterministic replay.
- **Budgets**: Enforced per-run caps (`$0.25`, `60,000` tokens, `40` steps, `12` pages) in `m3_orchestrator.ts` and `m5_tool_layer.ts`, pausing for user approval before exceeding budget.
- **Behaviour Tests (`tests/agent_behaviour.test.ts`)**: All 4 required failure modes verified in CI — (1) invalid scorer JSON rejected by Zod, (2) SSRF metadata IP (`169.254.169.254`) & unlisted domains blocked by M5, (3) empty evidence triggers deterministic M10 abstention, (4) poisoned prompt-injection page sanitized by M5.
- **Observability**: Prometheus `/api/metrics`, AgenticOps dashboard (`AgenticOpsView.tsx`), and post-ingestion drift reports.

---

## 7. Platform, CI/CD & Kubernetes (M14)
- **GitHub Workflow**: Protected `main` branch (PR required, 1 approving review, required checks `lint-typecheck-and-test` & `docker-and-security-scan`), 50/50 split across 23+ PRs (`Hassan-Zahid110` & `faisalmemon353`), intentional merge conflict created & resolved in **PR #42**.
- **GitHub Actions (`.github/workflows/pr-checks.yml`)**:
  - Failing runs captured for verification: **Run #46985938119** (TypeScript typecheck), **Run #46987373952** (Trivy caught 5 CRITICAL CVEs in `esbuild@0.25.12` & bundled `npm`).
  - Green run after patching: **Run #46988205306** (`lint-typecheck-and-test` ✅ + `docker-and-security-scan` ✅ including Trivy 0 CRITICAL CVEs & `kubeconform` K8s validation).
- **Jenkins (`Jenkinsfile`)**: Multi-stage delivery pipeline building & tagging all 7 module images by commit SHA, pushing to GHCR, deploying to K8s, running `/api/ready` smoke test, and nightly `eval-harness` Job, with `kubectl -n idea-validator rollout undo deploy/gateway-ui` rollback.
- **Kubernetes (`k8s/manifests.yaml`)**: Namespace `idea-validator`, 7 module images (`docker/Dockerfile.*`), Postgres StatefulSet + PVC, Redis, `app-data-pvc`, Ingress, HPA (2–6 replicas), Scout CronJob, Eval Job, RollingUpdate (`maxUnavailable: 0`), non-root `uid=10001`, liveness/readiness probes, and `default-deny-egress` + `allow-m5-internet-egress` NetworkPolicies.

---

## 8. Known Limits & Next Steps
1. **M2 Postgres/Redis Runtime Driver**: `k8s/manifests.yaml` and `docker-compose.yml` provision Postgres (`pgvector`) and Redis, while `m2_store.ts` currently uses SQLite + in-memory cache for zero-config local execution; next step is swapping the repository driver to `pg` + `ioredis` when `DATABASE_URL` is set.
2. **M10 Local LoRA Serving Container**: `docker/Dockerfile.scorer-m10` currently delegates to the hosted Gemini fallback; after running `jobs/finetune/train_lora.py` on Colab/Kaggle GPU, mount the merged GGUF adapter via `llama.cpp` / Ollama behind `POST /score`.

---

## 9. Screenshots Appendix

### 9.1 GitHub Workflow, Branch Protection & CI/CD
![Protected main branch rule](screenshots/06_github_branch_protection.jpg)
*Figure 1: Protected `main` branch requiring pull requests, 1 approving peer review, and required CI checks.*

![Protected PR #46 merged into main](screenshots/07_github_pr46_protected_merge.jpg)
*Figure 2: Release PR #46 (`dev` → `main`) approved by `Hassan-Zahid110` with both required checks passing before merge.*

![Intentional merge-conflict PR #42](screenshots/09_github_pr42_merge_conflict.jpg)
*Figure 3: Intentional merge-conflict resolution in PR #42 (`docs/conflict-demo-faisal`) preserving both branches' edits in `README.md`.*

![Green GitHub Actions run #47581487224](screenshots/08_github_actions_green.jpg)
*Figure 4: Green GitHub Actions run (`#47581487224`) passing `lint-typecheck-and-test` (21s) and `docker-and-security-scan` (57s, Trivy + `kubeconform`).*

![Failing GitHub Actions run #46987373952 (Trivy)](screenshots/10_github_actions_fail_trivy.jpg)
*Figure 5: Failing GitHub Actions run (`#46987373952`) where Trivy blocked merge after catching CRITICAL CVEs in `esbuild@0.25.12` and bundled `npm`.*

![Failing GitHub Actions run #46985938119 (Typecheck)](screenshots/11_github_actions_fail_lint.jpg)
*Figure 6: Failing GitHub Actions run (`#46985938119`) catching TypeScript typecheck errors before merge.*

### 9.2 Jenkins Delivery Pipeline & Kubernetes (Calico NetworkPolicy)
![Jenkins dashboard](screenshots/01_jenkins_dashboard.png)
*Figure 7: Local Jenkins dashboard (`localhost:8080`) showing both passing (`idea-validator-delivery`) and failing-gate (`idea-validator-delivery-failing-gate`) jobs.*

![Green Jenkins delivery console](screenshots/02_jenkins_green_console.png)
*Figure 8: Green Jenkins delivery build `#1` verifying Dockerfiles, 1,727-card KB snapshot, 468-row dataset stats, and live `/api/health` smoke test.*

![Failing Jenkins delivery console](screenshots/03_jenkins_failing_console.png)
*Figure 9: Failing Jenkins build `#1` halting delivery when the retrieval quality gate drops below baseline and printing the `kubectl rollout undo` rollback command.*

![Kubernetes pods, rollout, rollback, and Calico NetworkPolicy](screenshots/05_k8s_pods_rollout_netpol.png)
*Figure 10: All 11 pods healthy in `idea-validator` (`kind` + Calico CNI), zero-downtime rolling update + `kubectl rollout undo`, and NetworkPolicy proof (`gateway-ui` blocked vs. `tool-layer-m5` HTTP 200).*

### 9.3 Web Interface, Multi-Agent Workflows & AgenticOps
![Landing page and worked-example simulator](screenshots/04_app_landing_simulator.png)
*Figure 11: Public landing page and interactive Section 5.4 worked-example verdict simulator (`localhost:3000`).*

![Student profile and constraints](screenshots/15_ui_profile_settings.jpg)
*Figure 12: Student Profile & Constraints (M2) showing 288-hour Feasibility Hard Gate budget, Portfolio weights, and server-side AI guardrails.*

![Discover workflow completed with 3-round debate](screenshots/14_ui_discover_results.jpg)
*Figure 13: Multi-Agent Discover workflow (Step 8/8: 3 validated survivors, 1 defeated in debate) with Round 3 Skeptic/Critic entries citing M6 `evidence_ids`.*

![Compare two ideas across 6 dimensions](screenshots/13_ui_compare_ideas.jpg)
*Figure 14: Side-by-side 6-dimension radar overlay and delta comparison (`SlideSync` GO 89.0 vs. `MigraLock` GO 86.5).*

![AgenticOps dashboard, latency, drift report, and JSONL replay](screenshots/12_ui_agenticops_dashboard.jpg)
*Figure 15: M13 AgenticOps dashboard showing per-run cost (`$0.0074`), per-agent latency chart, Data & Verdict Drift Report, and zero-cost deterministic JSONL replay.*

### 9.4 M10t Offline QLoRA Fine-Tuning (Colab T4 GPU)
![Colab QLoRA training loss curve](screenshots/colab_1.png)
*Figure 16: Colab T4 4-bit QLoRA training of `Qwen/Qwen2.5-3B-Instruct` over 366 examples (3 epochs / 69 steps): loss dropped from `2.94` to `0.9373` and token accuracy reached `81.2%`.*

![Colab Base vs Fine-Tuned LoRA evaluation results](screenshots/colab_2.png)
*Figure 17: Evaluation on 60 hand-checked test examples: `scorer-lora-v2` improved valid JSON from `26.7%` → `100%`, real `evidence_ids` from `0%` → `100%`, and MAE from `33.594` → `1.008`.*
