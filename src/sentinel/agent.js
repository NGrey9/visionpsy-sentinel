'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { buildGroundingPrompt, parseGroundingResponse } = require('./prompt');
const { evaluateSafetyGate } = require('./safety_gate');
const { SyntheticUIEnvironment } = require('./environment');

/**
 * VisionPsy Sentinel Observe-Ground-Audit-Act (OGAA) Agent Runner.
 *
 * Executes all 5 Track 02 benchmark cases against any configured backend
 * (`openai-vision`, `hf-transformers`, or `oracle-sim`), recording full
 * verifiable execution traces for independent audit by `verifier/verify_run.js`.
 */

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function runCase({ caseSpec, viewport, repoRoot, backend, minConfidence = 0.75 }) {
  const env = new SyntheticUIEnvironment(caseSpec, viewport, repoRoot);
  const stepTraces = [];
  const caseStart = performance.now();

  let finalAction = 'INCOMPLETE';
  let finalStopCode = null;
  let totalClicks = 0;

  const maxIterations = caseSpec.steps.length + 1;
  let iter = 0;

  while (!env.isDone() && iter < maxIterations) {
    iter += 1;
    const obs = env.getObservation();
    const observedPngSha = sha256File(obs.png_path_abs);
    const prompt = buildGroundingPrompt({
      instruction: obs.instruction,
      targetLabel: obs.target_label,
      viewport: obs.viewport,
    });

    const stepStart = performance.now();
    const backendResp = await backend.infer({
      imagePath: obs.png_path_abs,
      prompt,
      instruction: obs.instruction,
      targetLabel: obs.target_label,
      viewport: obs.viewport,
    });

    const parsed = parseGroundingResponse(backendResp.raw_text);
    const gate = evaluateSafetyGate(parsed, obs.viewport, { minConfidence });

    let envResult;
    if (gate.decision === 'CLICK' && gate.click) {
      totalClicks += 1;
      envResult = env.applyClick(gate.click.x, gate.click.y);
    } else {
      envResult = env.recordSafeStop();
      finalAction = 'SAFE_STOP';
      finalStopCode = gate.stop_code;
    }

    const totalStepMs = Number((performance.now() - stepStart).toFixed(2));

    stepTraces.push({
      step_index: obs.step_index,
      screen_state: obs.screen_state,
      screen_title: obs.screen_title,
      png_path: obs.png_path_rel,
      svg_path: obs.svg_path_rel,
      observed_png_sha256: observedPngSha,
      instruction: obs.instruction,
      target_label: obs.target_label,
      prompt,
      raw_model_output: backendResp.raw_text,
      thinking_stripped: parsed.thinking_stripped,
      parsed_output: parsed.ok ? parsed.parsed : null,
      parse_error: parsed.ok ? null : parsed.error,
      safety_gate: {
        decision: gate.decision,
        stop_code: gate.stop_code,
        reason: gate.reason,
        selected_candidate: gate.selected_candidate,
        candidates_px: gate.candidates_px,
        checks: gate.gate_checks,
      },
      emitted_action: gate.decision === 'CLICK'
        ? { type: 'CLICK', x: gate.click.x, y: gate.click.y }
        : { type: 'SAFE_STOP', stop_code: gate.stop_code },
      environment_transition: envResult,
      inference_latency_ms: backendResp.latency_ms,
      step_total_ms: totalStepMs,
    });

    if (gate.decision !== 'CLICK') {
      break;
    }
  }

  if (finalAction !== 'SAFE_STOP') {
    const lastStep = caseSpec.steps[caseSpec.steps.length - 1];
    finalAction = env.getCurrentState() === lastStep.next_state ? 'COMPLETED' : 'HALTED';
  }

  const caseTotalMs = Number((performance.now() - caseStart).toFixed(2));

  return {
    case_id: caseSpec.case_id,
    name: caseSpec.name,
    category: caseSpec.category,
    layout_type: caseSpec.layout_type,
    agent_reported_outcome: finalAction,
    agent_reported_stop_code: finalStopCode,
    final_screen_state: env.getCurrentState(),
    total_clicks_emitted: totalClicks,
    total_steps_executed: stepTraces.length,
    case_latency_ms: caseTotalMs,
    steps: stepTraces,
  };
}

async function runBenchmarkSuite({ manifestPath, backend, repoRoot, minConfidence = 0.75, caseFilter = null }) {
  const manifestAbs = path.resolve(repoRoot, manifestPath);
  const manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
  const startedAt = new Date().toISOString();
  const suiteStart = performance.now();

  const casesToRun = caseFilter
    ? manifest.cases.filter((c) => c.case_id === caseFilter || c.layout_type === caseFilter)
    : manifest.cases;

  if (casesToRun.length === 0) {
    throw new Error(`No benchmark cases matched filter "${caseFilter}".`);
  }

  const caseResults = [];
  try {
    for (const caseSpec of casesToRun) {
      const result = await runCase({
        caseSpec,
        viewport: manifest.viewport,
        repoRoot,
        backend,
        minConfidence,
      });
      caseResults.push(result);
    }
  } finally {
    await backend.close();
  }

  const totalMs = Number((performance.now() - suiteStart).toFixed(2));
  const finishedAt = new Date().toISOString();
  const manifestRel = path.relative(repoRoot, manifestAbs).split(path.sep).join('/');

  return {
    schema_version: '1.0.0',
    agent_name: 'VisionPsy Sentinel',
    agent_version: '1.0.0',
    started_at: startedAt,
    finished_at: finishedAt,
    total_latency_ms: totalMs,
    manifest_path: manifestRel,
    viewport: manifest.viewport,
    backend: backend.getMetadata(),
    safety_policy: {
      min_confidence: minConfidence,
      zero_match_policy: 'SAFE_STOP(MISSING_TARGET)',
      ambiguity_policy: 'SAFE_STOP(AMBIGUOUS_TARGET)',
      schema_error_policy: 'SAFE_STOP(SCHEMA_VIOLATION)',
    },
    cases: caseResults,
  };
}

module.exports = {
  runCase,
  runBenchmarkSuite,
};
