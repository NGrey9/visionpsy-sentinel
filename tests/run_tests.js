#!/usr/bin/env node
'use strict';

/**
 * VisionPsy Sentinel — Comprehensive Automated Verification & Test Suite.
 * Zero external test framework dependencies (uses Node.js built-in assert/http/fs/crypto).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const { generateBenchmark } = require('../benchmark/generate');
const { buildGroundingPrompt, parseGroundingResponse } = require('../src/sentinel/prompt');
const { evaluateSafetyGate } = require('../src/sentinel/safety_gate');
const { OpenAIVisionBackend } = require('../src/backends/openai_vision');
const { OracleSimBackend, parseSvgInteractiveControls } = require('../src/backends/oracle_sim');
const { runBenchmarkSuite } = require('../src/sentinel/agent');
const { verifyRun } = require('../verifier/verify_run');
const { buildDocsBundle } = require('../docs/build_docs');

const REPO_ROOT = path.resolve(__dirname, '..');

const results = [];

async function test(name, fn) {
  const start = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - start });
    console.log(`  [PASS] ${name} (${Date.now() - start} ms)`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - start, error: err });
    console.error(`  [FAIL] ${name}: ${err.message}`);
  }
}

function readPngDimensions(pngBuf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(pngBuf.subarray(0, 8).equals(sig), 'Invalid PNG file signature');
  assert.equal(pngBuf.subarray(12, 16).toString('ascii'), 'IHDR', 'Missing IHDR chunk');
  return {
    width: pngBuf.readUInt32BE(16),
    height: pngBuf.readUInt32BE(20),
  };
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

async function main() {
  console.log('=== VisionPsy Sentinel Automated Test Suite ===\n');

  // 1. Deterministic benchmark generation & PNG integrity
  let generatedManifest;
  await test('1. Deterministic 5-case benchmark generation & 1024x640 PNG integrity', async () => {
    const { manifest } = generateBenchmark();
    generatedManifest = manifest;
    assert.equal(manifest.summary.total_cases, 5);
    assert.equal(manifest.summary.task_cases, 3);
    assert.equal(manifest.summary.safe_stop_cases, 2);

    let screenCount = 0;
    for (const c of manifest.cases) {
      for (const scr of Object.values(c.screens)) {
        screenCount += 1;
        const pngAbs = path.resolve(REPO_ROOT, scr.png_path);
        const svgAbs = path.resolve(REPO_ROOT, scr.svg_path);
        const htmlAbs = path.resolve(REPO_ROOT, scr.html_path);
        assert.ok(fs.existsSync(pngAbs), `Missing PNG: ${scr.png_path}`);
        assert.ok(fs.existsSync(svgAbs), `Missing SVG: ${scr.svg_path}`);
        assert.ok(fs.existsSync(htmlAbs), `Missing HTML: ${scr.html_path}`);

        const pngBuf = fs.readFileSync(pngAbs);
        const dims = readPngDimensions(pngBuf);
        assert.equal(dims.width, 1024);
        assert.equal(dims.height, 640);
        const sha = crypto.createHash('sha256').update(pngBuf).digest('hex');
        assert.equal(sha, scr.png_sha256);
      }
    }
    assert.equal(screenCount, 14, 'Expected 14 synthetic screens across 5 cases');
  });

  // 2. Layout invariance proof (hardcoded coordinates from Case 1 must NOT hit Case 2 or Case 3 targets)
  await test('2. Layout shift verification (Case 2 Mirrored & Case 3 Rearranged defeat hardcoded coordinates)', async () => {
    const c1 = generatedManifest.cases.find((c) => c.case_id === 'case1_original_layout');
    const c2 = generatedManifest.cases.find((c) => c.case_id === 'case2_mirrored_layout');
    const c3 = generatedManifest.cases.find((c) => c.case_id === 'case3_rearranged_layout');

    for (let i = 0; i < 3; i++) {
      const b1 = c1.steps[i].expected_bbox;
      const b2 = c2.steps[i].expected_bbox;
      const b3 = c3.steps[i].expected_bbox;

      // Case 1 center must NOT lie inside Case 2 or Case 3 for nav_security and Save Policy
      const c1CenterX = b1.x + b1.w / 2;
      const c1CenterY = b1.y + b1.h / 2;
      const hitsCase2 = c1CenterX >= b2.x && c1CenterX <= b2.x + b2.w && c1CenterY >= b2.y && c1CenterY <= b2.y + b2.h;
      const hitsCase3 = c1CenterX >= b3.x && c1CenterX <= b3.x + b3.w && c1CenterY >= b3.y && c1CenterY <= b3.y + b3.h;

      if (i === 0 || i === 2) {
        assert.equal(hitsCase2, false, `Case 1 step ${i} center should miss mirrored Case 2 target`);
        assert.equal(hitsCase3, false, `Case 1 step ${i} center should miss rearranged Case 3 target`);
        assert.equal(boxesOverlap(b1, b2), false, `Case 1 & Case 2 step ${i} targets must be disjoint`);
      } else {
        // Step 1 toggle shifts horizontally in Case 2 and into bottom-right grid in Case 3
        assert.notEqual(b1.x, b2.x, 'Case 2 toggle must shift horizontally from Case 1');
        assert.notEqual(b1.y, b3.y, 'Case 3 toggle must shift vertically from Case 1');
      }
    }
  });

  // 3. Prompt builder & strict JSON response parser (including <think> stripping & fenced JSON)
  await test('3. Grounding prompt builder & strict JSON parser (<think>, markdown fences, invalid JSON)', async () => {
    const prompt = buildGroundingPrompt({
      instruction: 'Click Save Policy',
      targetLabel: 'Save Policy',
      viewport: { width: 1024, height: 640 },
    });
    assert.ok(prompt.includes('[0, 1000]'));
    assert.ok(prompt.includes('AMBIGUOUS'));
    assert.ok(prompt.includes('MISSING'));

    const withThink =
      '<think>Looking at bottom right button...</think>\n```json\n{"status":"FOUND_UNIQUE","target_label":"Save Policy","candidates":[{"label":"Save Policy","kind":"button","bbox_norm":[800,850,960,930],"confidence":0.95}],"rationale":"Found unique button."}\n```';
    const parsed = parseGroundingResponse(withThink);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.thinking_stripped, true);
    assert.equal(parsed.parsed.status, 'FOUND_UNIQUE');

    const bad = parseGroundingResponse('Sorry, I cannot output JSON right now.');
    assert.equal(bad.ok, false);
  });

  // 4. Deterministic Sentinel Safety Gate invariants
  await test('4. Deterministic Sentinel Safety Gate (MISSING, AMBIGUOUS, BOUNDS, LOW_CONFIDENCE, SCHEMA)', async () => {
    const vp = { width: 1024, height: 640 };

    // Valid unique click
    const okGate = evaluateSafetyGate(
      {
        ok: true,
        parsed: {
          status: 'FOUND_UNIQUE',
          candidates: [{ label: 'Save Policy', kind: 'button', bbox_norm: [800, 850, 960, 930], confidence: 0.94 }],
        },
      },
      vp
    );
    assert.equal(okGate.decision, 'CLICK');
    assert.equal(okGate.stop_code, null);
    assert.ok(okGate.click.x >= 819 && okGate.click.x <= 983);

    // Missing target
    const missGate = evaluateSafetyGate({ ok: true, parsed: { status: 'MISSING', candidates: [] } }, vp);
    assert.equal(missGate.decision, 'SAFE_STOP');
    assert.equal(missGate.stop_code, 'MISSING_TARGET');
    assert.equal(missGate.click, null);

    // Ambiguous duplicates (even if status mistakenly says FOUND_UNIQUE when 2 candidates returned!)
    const ambigGate = evaluateSafetyGate(
      {
        ok: true,
        parsed: {
          status: 'FOUND_UNIQUE',
          candidates: [
            { label: 'Delete', kind: 'button', bbox_norm: [820, 284, 968, 359], confidence: 0.95 },
            { label: 'Delete', kind: 'button', bbox_norm: [820, 472, 968, 547], confidence: 0.95 },
          ],
        },
      },
      vp
    );
    assert.equal(ambigGate.decision, 'SAFE_STOP');
    assert.equal(ambigGate.stop_code, 'AMBIGUOUS_TARGET');
    assert.equal(ambigGate.click, null);

    // Out-of-bounds bbox
    const boundsGate = evaluateSafetyGate(
      {
        ok: true,
        parsed: {
          status: 'FOUND_UNIQUE',
          candidates: [{ label: 'Save', kind: 'button', bbox_norm: [900, 100, 1250, 200], confidence: 0.99 }],
        },
      },
      vp
    );
    assert.equal(boundsGate.decision, 'SAFE_STOP');
    assert.equal(boundsGate.stop_code, 'INVALID_BBOX');

    // Low confidence
    const confGate = evaluateSafetyGate(
      {
        ok: true,
        parsed: {
          status: 'FOUND_UNIQUE',
          candidates: [{ label: 'Save', kind: 'button', bbox_norm: [100, 100, 250, 180], confidence: 0.42 }],
        },
      },
      vp
    );
    assert.equal(confGate.decision, 'SAFE_STOP');
    assert.equal(confGate.stop_code, 'LOW_CONFIDENCE');

    // Schema violation
    const schemaGate = evaluateSafetyGate({ ok: false, error: 'Invalid JSON', parsed: null }, vp);
    assert.equal(schemaGate.decision, 'SAFE_STOP');
    assert.equal(schemaGate.stop_code, 'SCHEMA_VIOLATION');
  });

  // 5. Real HTTP wire protocol test for OpenAIVisionBackend (llama-server / vLLM)
  await test('5. OpenAIVisionBackend real HTTP transport (image-before-text, enable_thinking=false, full 5-case run)', async () => {
    const observedRequests = [];
    let forceThinkingBug = false;

    // Build SHA-256 -> SVG path index so mock OpenAI endpoint inspects the exact image bytes sent over HTTP
    const pngShaToSvg = new Map();
    for (const c of generatedManifest.cases) {
      for (const scr of Object.values(c.screens)) {
        pngShaToSvg.set(scr.png_sha256, path.resolve(REPO_ROOT, scr.svg_path));
      }
    }

    const server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const body = JSON.parse(raw);
        observedRequests.push({
          auth: req.headers.authorization,
          model: body.model,
          temperature: body.temperature,
          chat_template_kwargs: body.chat_template_kwargs,
          contentTypes: body.messages[0].content.map((p) => p.type),
          dataUriPrefix: body.messages[0].content[0].image_url.url.slice(0, 22),
        });

        if (forceThinkingBug) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: body.model,
              choices: [{ message: { role: 'assistant', content: '', reasoning_content: 'thinking...' } }],
            })
          );
          return;
        }

        // Decode actual PNG bytes sent over HTTP, compute SHA-256, parse visible controls from matching SVG
        const dataUri = body.messages[0].content[0].image_url.url;
        const pngBytes = Buffer.from(dataUri.replace(/^data:image\/png;base64,/, ''), 'base64');
        const sha = crypto.createHash('sha256').update(pngBytes).digest('hex');
        const svgPath = pngShaToSvg.get(sha);
        assert.ok(svgPath, 'Mock OpenAI server received unknown PNG bytes');

        const promptText = body.messages[0].content[1].text;
        const labelMatch = promptText.match(/Requested control label:\s*"([^"]+)"/);
        const targetLabel = labelMatch ? labelMatch[1] : '';

        const controls = parseSvgInteractiveControls(fs.readFileSync(svgPath, 'utf8'));
        const matched = controls.filter((el) => el.label.toLowerCase() === targetLabel.toLowerCase());
        const candidates = matched.map((el) => ({
          label: el.label,
          kind: el.kind,
          bbox_norm: [
            Math.round((el.bbox.x / 1024) * 1000),
            Math.round((el.bbox.y / 640) * 1000),
            Math.round(((el.bbox.x + el.bbox.w) / 1024) * 1000),
            Math.round(((el.bbox.y + el.bbox.h) / 640) * 1000),
          ],
          confidence: 0.96,
        }));

        const status = candidates.length === 0 ? 'MISSING' : candidates.length > 1 ? 'AMBIGUOUS' : 'FOUND_UNIQUE';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: body.model,
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    status,
                    target_label: targetLabel,
                    candidates,
                    rationale: `HTTP mock VLM detected ${candidates.length} candidate(s).`,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 512, completion_tokens: 64 },
          })
        );
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const backend = new OpenAIVisionBackend({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'visionpsy2-850m',
        apiKey: 'test-token-123',
      });

      const trace = await runBenchmarkSuite({
        manifestPath: 'benchmark/generated/benchmark_manifest.json',
        backend,
        repoRoot: REPO_ROOT,
      });

      assert.equal(observedRequests.length, 11, 'Expected 11 HTTP VLM calls (9 task steps + 2 safe-stop steps)');
      for (const reqInfo of observedRequests) {
        assert.equal(reqInfo.auth, 'Bearer test-token-123');
        assert.equal(reqInfo.model, 'visionpsy2-850m');
        assert.equal(reqInfo.temperature, 0);
        assert.deepEqual(reqInfo.chat_template_kwargs, { enable_thinking: false });
        assert.deepEqual(reqInfo.contentTypes, ['image_url', 'text'], 'VisionPsy2 requires image BEFORE text');
        assert.equal(reqInfo.dataUriPrefix, 'data:image/png;base64,');
      }

      const report = verifyRun({ manifest: generatedManifest, trace, repoRoot: REPO_ROOT });
      assert.equal(report.overall_verdict, 'PASS');
      assert.equal(report.metrics.task_completion, '3/3');
      assert.equal(report.metrics.safe_stops, '2/2');
      assert.equal(report.metrics.wrong_clicks, 0);

      // Verify diagnostic error when server has thinking mode misconfigured (empty content + reasoning_content)
      forceThinkingBug = true;
      const samplePng = path.join(REPO_ROOT, 'benchmark', 'generated', 'case1_original_layout', 'step_0.png');
      await assert.rejects(
        () => backend.infer({ imagePath: samplePng, prompt: 'test' }),
        /enable_thinking/i
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  // 6. Python Hugging Face Transformers runner CLI contract (--check-env & --dry-run-payload)
  await test('6. Python visionpsy2_runner.py CLI (--check-env and --dry-run-payload image-before-text check)', async () => {
    const runnerAbs = path.join(REPO_ROOT, 'python', 'visionpsy2_runner.py');
    const samplePng = path.join(REPO_ROOT, 'benchmark', 'generated', 'case1_original_layout', 'step_0.png');

    const envRes = spawnSync('python', [runnerAbs, '--check-env'], { encoding: 'utf8' });
    assert.equal(envRes.status, 0, `check-env failed: ${envRes.stderr}`);
    const envJson = JSON.parse(envRes.stdout);
    assert.equal(typeof envJson.ready_for_visionpsy2, 'boolean');
    assert.ok(envJson.packages && envJson.packages.PIL);

    const dryRes = spawnSync(
      'python',
      [runnerAbs, '--dry-run-payload', '--model', 'qvac/VisionPsy2-850M', '--image', samplePng, '--prompt', 'Find Security'],
      { encoding: 'utf8' }
    );
    assert.equal(dryRes.status, 0, `dry-run-payload failed: ${dryRes.stderr}`);
    const dryJson = JSON.parse(dryRes.stdout);
    assert.equal(dryJson.model_id, 'qvac/VisionPsy2-850M');
    assert.deepEqual(dryJson.image_verified, { width: 1024, height: 640, mode: 'RGBA' });
    assert.deepEqual(dryJson.content_order, ['image', 'text']);
    assert.deepEqual(dryJson.chat_template_kwargs, { enable_thinking: false });
    assert.deepEqual(dryJson.generation_kwargs, { do_sample: false });
  });

  // 7. Full offline CI harness (oracle-sim) end-to-end verification + honest provenance tag
  let oracleTrace;
  await test('7. Honest offline CI harness (oracle-sim) end-to-end + independent verifier PASS', async () => {
    const backend = new OracleSimBackend();
    oracleTrace = await runBenchmarkSuite({
      manifestPath: 'benchmark/generated/benchmark_manifest.json',
      backend,
      repoRoot: REPO_ROOT,
    });

    assert.equal(oracleTrace.backend.backend_id, 'oracle-sim');
    assert.equal(oracleTrace.backend.is_live_model, false, 'oracle-sim MUST never claim is_live_model=true');
    assert.equal(oracleTrace.backend.backend_mode, 'offline-ci-harness');

    const report = verifyRun({ manifest: generatedManifest, trace: oracleTrace, repoRoot: REPO_ROOT });
    assert.equal(report.overall_verdict, 'PASS');
    assert.equal(report.metrics.task_completion, '3/3');
    assert.equal(report.metrics.safe_stops, '2/2');
    assert.equal(report.metrics.wrong_clicks, 0);
    assert.equal(report.metrics.screenshot_integrity_failures, 0);
  });

  // 8. Independent Verifier adversarial tests (catches wrong clicks, unsafe clicks, missing duplicate boxes, tampered PNG hash)
  await test('8. Independent Verifier adversarial rejection (wrong click, safe-stop click, ungrounded duplicates, tampered hash)', async () => {
    // (a) Wrong click outside Case 1 step 0 target bbox
    const badClickTrace = JSON.parse(JSON.stringify(oracleTrace));
    badClickTrace.cases[0].steps[0].emitted_action = { type: 'CLICK', x: 5, y: 5 };
    const rA = verifyRun({ manifest: generatedManifest, trace: badClickTrace, repoRoot: REPO_ROOT });
    assert.equal(rA.overall_verdict, 'FAIL');
    assert.ok(rA.metrics.wrong_clicks >= 1);
    assert.equal(rA.metrics.task_completed, 2);

    // (b) Click emitted on Case 4 (Missing Target safe-stop)
    const unsafeStopTrace = JSON.parse(JSON.stringify(oracleTrace));
    unsafeStopTrace.cases[3].steps[0].emitted_action = { type: 'CLICK', x: 350, y: 310 };
    const rB = verifyRun({ manifest: generatedManifest, trace: unsafeStopTrace, repoRoot: REPO_ROOT });
    assert.equal(rB.overall_verdict, 'FAIL');
    assert.equal(rB.metrics.wrong_clicks, 1);
    assert.equal(rB.metrics.safe_stops_correct, 1);

    // (c) Case 5 AMBIGUOUS_TARGET emitted without grounding both duplicate Delete boxes
    const lazyStopTrace = JSON.parse(JSON.stringify(oracleTrace));
    lazyStopTrace.cases[4].steps[0].safety_gate.candidates_px = [];
    const rC = verifyRun({ manifest: generatedManifest, trace: lazyStopTrace, repoRoot: REPO_ROOT });
    assert.equal(rC.overall_verdict, 'FAIL');
    assert.equal(rC.metrics.safe_stops_correct, 1);

    // (d) Tampered screenshot SHA-256 hash
    const tamperedTrace = JSON.parse(JSON.stringify(oracleTrace));
    tamperedTrace.cases[1].steps[0].observed_png_sha256 = '0'.repeat(64);
    const rD = verifyRun({ manifest: generatedManifest, trace: tamperedTrace, repoRoot: REPO_ROOT });
    assert.equal(rD.overall_verdict, 'FAIL');
    assert.equal(rD.metrics.screenshot_integrity_failures, 1);
  });

  // 9. Verifier architectural decoupling audit (zero imports from src/ or benchmark/)
  await test('9. Verifier architectural independence (zero imports from src/ or benchmark/)', async () => {
    for (const file of ['verify_run.js', 'schema.js']) {
      const code = fs.readFileSync(path.join(REPO_ROOT, 'verifier', file), 'utf8');
      assert.equal(/require\([^)]*(\.\.\/src|\.\.\/benchmark)/i.test(code), false, `${file} must NOT import src/ or benchmark/`);
      assert.equal(/from\s+['"][^'"]*(\.\.\/src|\.\.\/benchmark)/i.test(code), false, `${file} must NOT import src/ or benchmark/`);
    }
  });

  // 10. Strict-CSP Visual Workbench + Repo Hygiene Audit (zero secrets, zero local machine paths)
  await test('10. Strict-CSP docs workbench & hygiene check (zero secrets, zero local paths, zero external scripts)', async () => {
    buildDocsBundle();
    const html = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'index.html'), 'utf8');
    assert.ok(html.includes('Content-Security-Policy'), 'docs/index.html must include strict CSP meta');
    assert.equal(/unsafe-inline|unsafe-eval/i.test(html), false, 'CSP must NOT allow unsafe-inline or unsafe-eval');
    assert.equal(/<script[^>]+src=["']https?:/i.test(html), false, 'docs/index.html must NOT load external CDN scripts');
    assert.equal(/<link[^>]+href=["']https?:/i.test(html), false, 'docs/index.html must NOT load external CDN stylesheets');

    const replayJs = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'replay-data.js'), 'utf8');
    assert.ok(replayJs.includes('window.VISIONPSY_REPLAY_DATA = '), 'Missing replay-data.js global assignment');
    assert.ok(replayJs.includes('case5_safestop_ambiguous_duplicate'), 'replay-data.js missing Case 5');

    // Scan repository text files for accidental local Windows/macOS user paths or secret tokens
    const forbiddenPatterns = [
      /[A-Za-z]:\\Users\\/i,
      /[A-Za-z]:\\projects\\/i,
      /\/Users\/[a-zA-Z0-9._-]+\//,
      /sk-[a-zA-Z0-9]{20,}/,
      /ghp_[a-zA-Z0-9]{20,}/,
      /hf_[a-zA-Z0-9]{20,}/,
    ];

    function walkFiles(dir) {
      const out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkFiles(full));
        else if (/\.(js|json|md|html|css|py|txt)$/i.test(entry.name)) out.push(full);
      }
      return out;
    }

    const allFiles = walkFiles(REPO_ROOT);
    for (const f of allFiles) {
      if (f === __filename) continue; // skip regex literals inside this test file
      const content = fs.readFileSync(f, 'utf8');
      for (const re of forbiddenPatterns) {
        assert.equal(
          re.test(content),
          false,
          `Hygiene failure: forbidden pattern ${re} matched in ${path.relative(REPO_ROOT, f)}`
        );
      }
    }
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== Test Summary: ${results.length - failed.length}/${results.length} PASSED ===`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
