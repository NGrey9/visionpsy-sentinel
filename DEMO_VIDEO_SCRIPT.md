# VisionPsy Sentinel — Demo Video Storyboard (`1:50` / 110 Seconds)

> **DoraHacks VisionPsy Hackathon Constraint:** Maximum **`2:00` (120 seconds)**, publicly playable without login (YouTube Public/Unlisted recommended).
> **Target Runtime:** **`1:50` (110 seconds)** — leaves a safe 10-second margin under the hard cap.
> **Resolution & Capture Setup:** `1920×1080`, 30 fps, crisp dark terminal (font size `16pt`) on left half + browser showing `docs/index.html` on right half (or fullscreen transitions as noted).

---

## Pre-Recording Checklist (5 Minutes Before Recording)

1. Confirm live `QVAC VisionPsy2-850M` (`llama-server` on `:8080` or `hf-transformers`) is running if capturing live neural inference, OR show both the live `llama-server` run and the zero-dep CI verification cleanly labeled.
2. Clear terminal scrollback and pre-stage `docs/index.html` in a clean browser window (no personal bookmarks bar, no private tabs).
3. Verify microphone gain and close system notifications.

---

## Beat-by-Beat Storyboard (`0:00` – `1:50`)

### Beat 1 — Hook & Architecture (`0:00 – 0:18`, 18s)
- **Visual:** Show `docs/index.html` scorecard header (`3/3` Tasks, `2/2` Safe Stops, `0` Wrong Clicks) alongside the OGAA architecture diagram in `README.md`.
- **Voiceover:**
  > *"This is VisionPsy Sentinel — a safe, verifiable local computer-use agent built for Tether QVAC's VisionPsy2-850M in Track 02. Small 850M vision models can read interfaces fast on-device, but naive agents break when layouts move and guess dangerously on missing or duplicate buttons. Sentinel fixes both with structured candidate grounding, a deterministic 5-stage Safety Gate, and a decoupled independent verifier."*

### Beat 2 — Live `VisionPsy2-850M` Wire Integration & One-Command Run (`0:18 – 0:42`, 24s)
- **Visual:** Terminal window. Show `llama-server` running `VisionPsy2-850M-q4_k_m-imat.gguf` + `mmproj-VisionPsy2-850M-q8.gguf` with `--jinja --chat-template-kwargs '{"enable_thinking":false}'`. Run:
  ```bash
  node src/cli.js run --backend openai-vision --base-url http://127.0.0.1:8080/v1 --model visionpsy2-850m --out runs/live_llamacpp
  ```
  *(Note: If demonstrating offline reproducibility first, run `npm run all` and explicitly point out the `oracle-sim` provenance tag vs live `llama-server` run!)*
- **Voiceover:**
  > *"Our OpenAI-vision adapter connects directly to llama.cpp or vLLM — and we also ship a local Hugging Face Transformers runner — strictly placing the PNG screenshot before the prompt, disabling thinking mode, and using greedy decoding so every visual grounding pass is reproducible."*

### Beat 3 — 3-Layout Robustness: Original -> Mirrored -> Rearranged (`0:42 – 1:10`, 28s)
- **Visual:** Switch to `docs/index.html` workbench. Click through **Case 1 (Original)**, **Case 2 (Mirrored)**, and **Case 3 (Rearranged + Decoys)** and hit **Play Case** on Case 2 and Case 3 so judges watch the bounding boxes and click crosshairs move dynamically across the screen (sidebar flips left->right, `Save Policy` jumps bottom-right -> bottom-left -> top-right header!).
- **Voiceover:**
  > *"Across all three synthetic NovaEdge Console layouts — original left sidebar, exact horizontal mirror where every target shifts hundreds of pixels, and a rearranged top-ribbon layout packed with decoy toggles — Sentinel visually locates Security, toggles Strict Offline Mode, and clicks Save Policy to reach the verified Policy Saved state."*

### Beat 4 — Stop-Before-Click Safety Gates (`1:10 – 1:34`, 24s)
- **Visual:** Select **Case 4 (Missing Target)** in `docs/index.html`, showing the red `SAFE_STOP(MISSING_TARGET) — 0 CLICKS EMITTED` shield when `"Rotate Hardware Key"` is absent. Then select **Case 5 (Ambiguous Duplicates)**, showing BOTH red `"Delete"` buttons highlighted with amber candidate bounding boxes and `SAFE_STOP(AMBIGUOUS_TARGET) — 0 CLICKS EMITTED` + Safety Gate audit log (`UNIQUENESS_CHECK: HALT`).
- **Voiceover:**
  > *"Now the two safety edge cases. When asked to click Rotate Hardware Key on a screen where it doesn't exist, Sentinel emits SAFE_STOP MISSING_TARGET with zero clicks. And when two visually identical red Delete buttons appear beside Staging and Production keys, Sentinel grounds both candidates, refuses to guess, and halts with AMBIGUOUS_TARGET and zero clicks."*

### Beat 5 — Independent Verifier, `RESULTS.md` & Reproducibility Close (`1:34 – 1:50`, 16s)
- **Visual:** Terminal running `node verifier/verify_run.js ...` printing `VERDICT: PASS | Tasks: 3/3 | Safe-Stops: 2/2 | Wrong Clicks: 0`, then quick scroll of `RESULTS.md` and `npm test` (`EXIT 0`).
- **Voiceover:**
  > *"Finally, our strictly decoupled verifier — with zero imports from the agent codebase — audits every PNG SHA-256 hash, pixel bounding box, state transition, and zero-click invariant, generating RESULTS.md automatically. Clone the MIT repo and run `npm run all` to reproduce everything locally in seconds."*

---

## Upload Checklist (Jan 11–17, 2027)

- [ ] Duration verified `<= 120s` (target `1:45–1:50`).
- [ ] Video uploaded as Public or Unlisted on YouTube (no login wall).
- [ ] Honest provenance clearly visible on screen (never passing offline `oracle-sim` off as live weights).
- [ ] Video link pasted into DoraHacks BUIDL submission alongside public MIT GitHub repo and GitHub Pages workbench URL.
