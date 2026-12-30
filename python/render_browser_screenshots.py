#!/usr/bin/env python3
"""
Optional Playwright Chromium Screenshot Renderer.

VisionPsy Sentinel already generates deterministic 1024x640 PNG screenshots in
pure zero-dependency Node.js (`npm run generate`). If you prefer Chromium-rendered
PNGs from the generated `.html` UI screens for demo recordings or live VisionPsy2
experiments, run this optional helper script:

    python python/render_browser_screenshots.py --out benchmark/generated_chromium
"""

import argparse
import json
from pathlib import Path


def main():
    ap = argparse.ArgumentParser(description="Render generated Track 02 HTML screens to PNG using Playwright Chromium")
    ap.add_argument("--manifest", default="benchmark/generated/benchmark_manifest.json")
    ap.add_argument("--out", default="benchmark/generated_chromium")
    args = ap.parse_args()

    from playwright.sync_api import sync_playwright

    repo_root = Path(__file__).resolve().parent.parent
    manifest = json.loads((repo_root / args.manifest).read_text(encoding="utf-8"))
    out_root = repo_root / args.out
    out_root.mkdir(parents=True, exist_ok=True)

    vp = manifest["viewport"]
    count = 0

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": vp["width"], "height": vp["height"]})
        for case in manifest["cases"]:
            case_out = out_root / case["case_id"]
            case_out.mkdir(parents=True, exist_ok=True)
            for state_id, scr in case["screens"].items():
                html_path = (repo_root / scr["html_path"]).resolve()
                page.goto(html_path.as_uri())
                page.screenshot(path=str(case_out / f"{state_id}.png"))
                count += 1
        browser.close()

    print(f"Rendered {count} Chromium PNG screenshots into {args.out}")


if __name__ == "__main__":
    main()
