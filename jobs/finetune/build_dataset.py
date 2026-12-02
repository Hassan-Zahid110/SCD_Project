"""
M10t Offline Fine-Tuning Pipeline — Step 1: Dataset Builder & Entity-Grouped 80/20 Split
Generates JSONL instruction-tuning datasets for LoRA/QLoRA fine-tuning of a 1B-3B scoring model.
Guarantees split by idea_id (never by row) and excludes the labelled verdict evaluation set.
"""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path

DIMENSIONS = [
    ("demand_pain", "demand_pain@v3"),
    ("competition", "competition@v2"),
    ("differentiation", "differentiation@v2"),
    ("feasibility", "feasibility@v2"),
    ("risk", "risk@v2"),
    ("learning", "learning@v2"),
]

def idea_bucket(idea_id: str) -> float:
    h = int(hashlib.sha256(idea_id.encode("utf-8")).hexdigest()[:8], 16)
    return (h % 1000) / 1000.0

def build_dataset(db_path: Path, out_dir: Path, exclude_ids_file: Path | None = None) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    excluded = set()
    if exclude_ids_file and exclude_ids_file.exists():
        excluded = set(json.loads(exclude_ids_file.read_text()))

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    cards = conn.execute("SELECT * FROM cards").fetchall()

    train_rows = []
    test_rows = []

    for card in cards:
        idea_id = card["id"]
        if idea_id in excluded:
            continue
        is_test = idea_bucket(idea_id) >= 0.80  # Strict 80/20 split by idea_id
        for dim, rubric_ver in DIMENSIONS:
            example = {
                "idea_id": idea_id,
                "dimension": dim,
                "human_checked": False,
                "messages": [
                    {
                        "role": "system",
                        "content": f"Score the idea on {dim} using rubric {rubric_ver}. Reply with JSON only.",
                    },
                    {
                        "role": "user",
                        "content": (
                            f"IDEA: {card['name']} — {card['summary']} Problem: {card['problem']} "
                            f"EVIDENCE: [{idea_id}#c0] {card['text'][:350]}"
                        ),
                    },
                    {
                        "role": "assistant",
                        "content": json.dumps({
                            "score": 3.5,
                            "confidence": 0.72,
                            "evidence_ids": [f"{idea_id}#c0"],
                            "reason": f"Draft label grounded in [{idea_id}#c0] pending human verification.",
                        }),
                    },
                ],
            }
            (test_rows if is_test else train_rows).append(example)

    (out_dir / "train.jsonl").write_text("\n".join(json.dumps(r) for r in train_rows) + "\n")
    (out_dir / "test.jsonl").write_text("\n".join(json.dumps(r) for r in test_rows) + "\n")
    print(f"Wrote {len(train_rows)} train rows and {len(test_rows)} test rows (split strictly by idea_id).")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, default=Path("data/idea_validator.db"))
    parser.add_argument("--out", type=Path, default=Path("jobs/finetune/data"))
    parser.add_argument("--exclude", type=Path, default=None)
    args = parser.parse_args()
    build_dataset(args.db, args.out, args.exclude)
