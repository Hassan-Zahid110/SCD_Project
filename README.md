# Idea Generator with Go / No-Go

An interactive multi-agent AI system that helps engineering students discover, debate, and deterministically validate startup and software project ideas using evidence-backed Hybrid RAG and AgenticOps.

## Core Capabilities

- **Discover Workflow (M7 → M8 → M12 → M9–M11)**: Selects rising niches matching the student profile, runs a bounded 3-round adversarial debate (Ideator, Gap Analyst, Skeptic, Critic), eliminates evidence-defeated ideas, and ranks validated survivors.
- **Validate Workflow (M6 → M4/M5 → M9/M10 → M11)**: Asks only decision-changing clarifying questions, requests explicit approval before expensive deep external search, executes 4 parallel rubric-locked scorer groups, enforces 4 deterministic hard gates, and runs 14 sensitivity perturbations.
- **Challenge & What-If v2**: Challenge any dimension claim through the M8 Skeptic + M12 Critic audit (applying bounded score/confidence adjustments if verified), or apply concrete What-If pivots to generate and compare version `v2+`.
- **Hybrid RAG & Live Scouts (M4, M5, M6)**: Combines BM25 keyword scoring with `gemini-embedding-2` semantic vectors via Reciprocal Rank Fusion, includes a 20-query retrieval quality benchmark, and routes official Hacker News, GitHub, and YC API calls strictly through M5 with SSRF protection and prompt-injection sanitization.
- **AgenticOps (M13)**: Append-only JSONL run traces, zero-cost deterministic replay, per-run cost/token/step budgets, drift reports, confusion-matrix evaluation harness, 4 agent behavior tests, and Prometheus `/api/metrics`.

## Quick Start (Local Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables by copying `.env.example` to `.env` and setting `GEMINI_API_KEY` (server-side only).
3. Start the full-stack server (Express API + Vite React UI on port 3000):
   ```bash
   npm run dev
   ```
4. Run unit, security, and 20-query retrieval tests:
   ```bash
   npm test
   ```
5. Typecheck and build production assets:
   ```bash
   npm run lint && npm run build
   ```

## Demo Credentials

- Email: `student@fast.edu.pk`
- Password: `student123`

## Deployment & Offline Fine-Tuning

- **Docker Compose (local dev)**: `docker compose up --build`
- **Kubernetes**: `kubectl apply -f k8s/manifests.yaml` (requires a NetworkPolicy-enforcing CNI such as Calico or Cilium so only M5 pods reach the public internet). Rollback via `kubectl -n idea-validator rollout undo deploy/gateway-ui`.
- **CI/CD**: GitHub Actions PR checks in `.github/workflows/pr-checks.yml` and delivery pipeline in `Jenkinsfile`.
- **M10t Offline Fine-Tuning (Colab/Kaggle GPU)**:
  ```bash
  python jobs/finetune/build_dataset.py --db data/idea_validator.db
  python jobs/finetune/train_lora.py --train-file jobs/finetune/data/train.jsonl
  python jobs/finetune/evaluate_models.py --gold eval_gold.jsonl --preds eval_preds.jsonl
  ```

## Verification & Rollback Checklist
- Backend & KB verified: 1,727 real cards ingested via `jobs/ingestion/ingest_cards.py`.
- CI/CD & K8s verified: 7 multi-stage Dockerfiles + `kubeconform` + Trivy CRITICAL scan passing.
