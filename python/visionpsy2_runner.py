#!/usr/bin/env python3
"""
VisionPsy Sentinel — Local Hugging Face Transformers Runner for QVAC VisionPsy2-850M.

Targets the official Apache-2.0 Tether AI Research checkpoint:
    https://huggingface.co/qvac/VisionPsy2-850M (and qvac/VisionPsy2-490M)

Key VisionPsy2 protocol requirements enforced here:
  1. Uses stock `AutoModelForImageTextToText` + `AutoProcessor` (no `trust_remote_code`).
  2. Places the screenshot image BEFORE the text prompt in the user message content.
  3. Explicitly passes `enable_thinking=False` to `apply_chat_template` (non-thinking mode).
  4. Uses deterministic greedy decoding (`do_sample=False`).

Usage:
  # Check environment readiness (requires transformers>=5.9, torch>=2.4, torchvision, pillow):
  python python/visionpsy2_runner.py --check-env

  # Verify image loading + exact multimodal payload without downloading weights:
  python python/visionpsy2_runner.py --dry-run-payload --image benchmark/generated/case1_original_layout/step_0.png --prompt "Find Security"

  # Single-shot real VisionPsy2-850M inference:
  python python/visionpsy2_runner.py --model qvac/VisionPsy2-850M --image path/to/screen.png --prompt "..."

  # Persistent JSONL worker mode (used by `node src/cli.js run --backend hf-transformers`):
  python python/visionpsy2_runner.py --serve-stdio --model qvac/VisionPsy2-850M
"""

import argparse
import importlib
import json
import sys
import time
from pathlib import Path


def parse_version_tuple(version_str: str):
    parts = []
    for token in version_str.split("."):
        digits = "".join(ch for ch in token if ch.isdigit())
        if digits:
            parts.append(int(digits))
        if len(parts) == 3:
            break
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def check_environment():
    report = {
        "python": sys.version.split()[0],
        "packages": {},
        "cuda_available": False,
        "ready_for_visionpsy2": False,
        "notes": [],
    }

    for pkg in ("transformers", "torch", "torchvision", "PIL"):
        try:
            mod = importlib.import_module(pkg)
            ver = getattr(mod, "__version__", "installed")
            report["packages"][pkg] = {"installed": True, "version": ver}
        except ImportError:
            report["packages"][pkg] = {"installed": False, "version": None}

    if report["packages"]["torch"]["installed"]:
        import torch
        report["cuda_available"] = bool(torch.cuda.is_available())
        report["device_recommendation"] = "cuda" if report["cuda_available"] else "cpu"

    tf_info = report["packages"]["transformers"]
    tf_ok = tf_info["installed"] and parse_version_tuple(tf_info["version"]) >= (5, 9, 0)
    torch_ok = report["packages"]["torch"]["installed"]
    tv_ok = report["packages"]["torchvision"]["installed"]
    pil_ok = report["packages"]["PIL"]["installed"]

    if not tf_ok:
        report["notes"].append(
            "VisionPsy2-850M uses stock Qwen3_5ForConditionalGeneration and requires transformers>=5.9.0. "
            "Install via: pip install -r python/requirements.txt"
        )
    if not tv_ok:
        report["notes"].append("torchvision is required by the Qwen3.5 image processor.")
    if not pil_ok:
        report["notes"].append("Pillow (PIL) is required to load PNG screenshots.")

    report["ready_for_visionpsy2"] = bool(tf_ok and torch_ok and tv_ok and pil_ok)
    return report


def build_visionpsy2_messages(image_obj, prompt_text: str):
    """Build exact VisionPsy2 user message with IMAGE strictly BEFORE TEXT."""
    return [
        {
            "role": "user",
            "content": [
                {"type": "image", "image": image_obj},
                {"type": "text", "text": prompt_text},
            ],
        }
    ]


class VisionPsy2TransformersEngine:
    def __init__(self, model_id: str, device: str = "auto", dtype: str = "auto", max_new_tokens: int = 384):
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor

        self.model_id = model_id
        self.max_new_tokens = max_new_tokens

        if dtype == "bfloat16":
            torch_dtype = torch.bfloat16
        elif dtype == "float32":
            torch_dtype = torch.float32
        else:
            torch_dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float32

        device_map = device if device != "cpu" else None

        self.processor = AutoProcessor.from_pretrained(model_id)
        load_kwargs = {"dtype": torch_dtype}
        if device_map is not None:
            load_kwargs["device_map"] = device_map

        self.model = AutoModelForImageTextToText.from_pretrained(model_id, **load_kwargs)
        if device == "cpu":
            self.model = self.model.to("cpu")
        self.model.eval()
        self.torch = torch

    def infer(self, image_path: str, prompt: str):
        from PIL import Image

        t0 = time.perf_counter()
        img = Image.open(image_path).convert("RGB")
        messages = build_visionpsy2_messages(img, prompt)

        inputs = self.processor.apply_chat_template(
            messages,
            add_generation_prompt=True,
            tokenize=True,
            return_dict=True,
            return_tensors="pt",
            enable_thinking=False,
        ).to(self.model.device)

        with self.torch.inference_mode():
            out = self.model.generate(
                **inputs,
                max_new_tokens=self.max_new_tokens,
                do_sample=False,
            )

        generated_ids = out[0, inputs["input_ids"].shape[1]:]
        text = self.processor.decode(generated_ids, skip_special_tokens=True)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        return {
            "text": text,
            "latency_ms": latency_ms,
            "model_id": self.model_id,
            "device": str(self.model.device),
            "usage": {
                "prompt_tokens": int(inputs["input_ids"].shape[1]),
                "completion_tokens": int(generated_ids.shape[0]),
            },
        }


def dry_run_payload(image_path: str, prompt: str, model_id: str):
    from PIL import Image

    img_file = Path(image_path)
    if not img_file.exists():
        raise FileNotFoundError(f"Image not found: {image_path}")

    with Image.open(img_file) as im:
        width, height = im.size
        mode = im.mode

    messages = build_visionpsy2_messages(f"<PIL.Image {width}x{height} {mode}>", prompt)
    return {
        "dry_run": True,
        "model_id": model_id,
        "image_verified": {"width": width, "height": height, "mode": mode},
        "chat_template_kwargs": {"enable_thinking": False},
        "generation_kwargs": {"do_sample": False},
        "content_order": [part["type"] for part in messages[0]["content"]],
        "messages_preview": messages,
    }


def main():
    ap = argparse.ArgumentParser(description="VisionPsy Sentinel — Hugging Face Transformers Runner for VisionPsy2-850M")
    ap.add_argument("--model", default="qvac/VisionPsy2-850M", help="HF model ID or local checkpoint path")
    ap.add_argument("--image", help="Path to PNG/JPG screenshot")
    ap.add_argument("--prompt", default="Inspect this screenshot and return grounding JSON.")
    ap.add_argument("--prompt-file", help="Optional path to UTF-8 file containing the grounding prompt")
    ap.add_argument("--max-new-tokens", type=int, default=384)
    ap.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    ap.add_argument("--dtype", default="auto", choices=["auto", "bfloat16", "float32"])
    ap.add_argument("--check-env", action="store_true", help="Print JSON environment compatibility report and exit")
    ap.add_argument("--dry-run-payload", action="store_true", help="Validate image and multimodal message order without loading weights")
    ap.add_argument("--serve-stdio", action="store_true", help="Run persistent JSONL stdin/stdout worker for benchmark runner")
    args = ap.parse_args()

    if args.check_env:
        print(json.dumps(check_environment(), indent=2))
        return 0

    prompt_text = args.prompt
    if args.prompt_file:
        prompt_text = Path(args.prompt_file).read_text(encoding="utf-8")

    if args.dry_run_payload:
        if not args.image:
            print(json.dumps({"error": "--image is required with --dry-run-payload"}))
            return 2
        print(json.dumps(dry_run_payload(args.image, prompt_text, args.model), indent=2))
        return 0

    env = check_environment()
    if not env["ready_for_visionpsy2"]:
        msg = "Environment not ready for qvac/VisionPsy2-850M: " + " ".join(env["notes"])
        print(json.dumps({"error": msg}), file=sys.stderr)
        return 1

    engine = VisionPsy2TransformersEngine(
        model_id=args.model,
        device=args.device,
        dtype=args.dtype,
        max_new_tokens=args.max_new_tokens,
    )

    if args.serve_stdio:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                result = engine.infer(req["image_path"], req["prompt"])
                sys.stdout.write(json.dumps(result) + "\n")
                sys.stdout.flush()
            except Exception as exc:
                sys.stdout.write(json.dumps({"error": str(exc)}) + "\n")
                sys.stdout.flush()
        return 0

    if not args.image:
        ap.error("--image is required for single-shot inference")

    result = engine.infer(args.image, prompt_text)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
