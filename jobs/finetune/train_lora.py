"""
M10t Offline Fine-Tuning Pipeline — Step 2: QLoRA Training Script (1B–3B Open Model)
Designed for free Colab T4 / Kaggle GPU using Hugging Face Transformers, PEFT, and TRL.
Hyperparameters are logged to jobs/finetune/training_config.json for reproducibility.
"""
import argparse
import json
from pathlib import Path

DEFAULT_CONFIG = {
    "base_model": "Qwen/Qwen2.5-3B-Instruct",
    "lora_r": 16,
    "lora_alpha": 32,
    "lora_dropout": 0.05,
    "target_modules": ["q_proj", "k_proj", "v_proj", "o_proj"],
    "learning_rate": 2e-4,
    "epochs": 3,
    "batch_size": 4,
    "grad_accum_steps": 4,
    "max_seq_len": 1024,
    "quantization": "4bit-nf4",
}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--train-file", type=Path, default=Path("jobs/finetune/data/train.jsonl"))
    parser.add_argument("--output-dir", type=Path, default=Path("jobs/finetune/artifacts/scorer-lora-v2"))
    args = parser.parse_args()

    # Lazy imports so static checks work on CPU-only environments without torch/GPU installed
    import torch
    from datasets import load_dataset
    from peft import LoraConfig
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    from trl import SFTConfig, SFTTrainer

    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16,
    )

    tokenizer = AutoTokenizer.from_pretrained(DEFAULT_CONFIG["base_model"])
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        DEFAULT_CONFIG["base_model"],
        quantization_config=bnb_config,
        device_map="auto",
    )

    peft_cfg = LoraConfig(
        r=DEFAULT_CONFIG["lora_r"],
        lora_alpha=DEFAULT_CONFIG["lora_alpha"],
        lora_dropout=DEFAULT_CONFIG["lora_dropout"],
        target_modules=DEFAULT_CONFIG["target_modules"],
        task_type="CAUSAL_LM",
    )

    dataset = load_dataset("json", data_files=str(args.train_file), split="train")

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=dataset,
        peft_config=peft_cfg,
        args=SFTConfig(
            output_dir=str(args.output_dir),
            num_train_epochs=DEFAULT_CONFIG["epochs"],
            per_device_train_batch_size=DEFAULT_CONFIG["batch_size"],
            gradient_accumulation_steps=DEFAULT_CONFIG["grad_accum_steps"],
            learning_rate=DEFAULT_CONFIG["learning_rate"],
            logging_steps=10,
            save_strategy="epoch",
            bf16=torch.cuda.is_bf16_supported(),
        ),
    )

    trainer.train()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    trainer.save_model(str(args.output_dir))
    (args.output_dir / "training_config.json").write_text(json.dumps(DEFAULT_CONFIG, indent=2))
    print(f"Saved LoRA adapter and hyperparameters to {args.output_dir}")

if __name__ == "__main__":
    main()
