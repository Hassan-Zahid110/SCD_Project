"""
M10t Offline Evaluation Script: Compares Base 3B vs Fine-Tuned LoRA vs Hosted Model
on the >=60 hand-checked test split (MAE, within-1pt agreement, valid JSON %, real evidence ID %, latency, cost).
"""
import argparse
import json
from pathlib import Path

def compute_metrics(predictions: list[dict], gold: list[dict]) -> dict:
    n = max(1, len(gold))
    valid_json = 0
    real_evidence = 0
    abs_errors = []
    within_1 = 0
    latencies = []
    costs = []

    for pred, ref in zip(predictions, gold):
        latencies.append(pred.get("latency_ms", 0))
        costs.append(pred.get("cost_usd", 0.0))
        if pred.get("valid_json"):
            valid_json += 1
            err = abs(float(pred["score"]) - float(ref["score"]))
            abs_errors.append(err)
            if err <= 1.0:
                within_1 += 1
            valid_pool = set(ref.get("allowed_evidence_ids", []))
            cited = pred.get("evidence_ids", [])
            if cited and all(eid in valid_pool for eid in cited):
                real_evidence += 1

    mae = sum(abs_errors) / max(1, len(abs_errors))
    return {
        "n": len(gold),
        "mae": round(mae, 3),
        "within_1pt_rate": round(within_1 / n, 3),
        "valid_json_rate": round(valid_json / n, 3),
        "real_evidence_id_rate": round(real_evidence / n, 3),
        "avg_latency_ms": round(sum(latencies) / n, 1),
        "avg_cost_usd": round(sum(costs) / n, 6),
    }

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--gold", type=Path, required=True)
    parser.add_argument("--preds", type=Path, required=True)
    args = parser.parse_args()
    gold = [json.loads(line) for line in args.gold.read_text().splitlines() if line.strip()]
    preds = [json.loads(line) for line in args.preds.read_text().splitlines() if line.strip()]
    print(json.dumps(compute_metrics(preds, gold), indent=2))

if __name__ == "__main__":
    main()
