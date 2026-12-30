#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { generateBenchmark } = require('../benchmark/generate');
const { createBackend } = require('./backends');
const { runBenchmarkSuite } = require('./sentinel/agent');

const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] && !args[0].startsWith('--') ? args.shift() : 'help';
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return { command, flags };
}

function printHelp() {
  console.log(`VisionPsy Sentinel CLI (Track 02 — Safe Visual Computer-Use Agent for QVAC VisionPsy2-850M)

Usage:
  node src/cli.js generate
      Generate all 5 deterministic Track 02 synthetic HTML/SVG/PNG UI screens + manifest.

  node src/cli.js run [options]
      Run the 5-case Track 02 benchmark suite and emit trace.json.
      Options:
        --backend <name>        openai-vision | hf-transformers | oracle-sim (default: oracle-sim)
        --base-url <url>        OpenAI-compatible vision endpoint (default: http://127.0.0.1:8080/v1)
        --model <id>            Model ID (default: visionpsy2-850m or qvac/VisionPsy2-850M)
        --api-key <key>         API key for openai-vision (default: $VISIONPSY_API_KEY or EMPTY)
        --python <bin>          Python executable for hf-transformers (default: python)
        --device <dev>          auto | cpu | cuda for hf-transformers (default: auto)
        --min-confidence <num>  Safety Gate minimum confidence threshold (default: 0.75)
        --manifest <path>       Benchmark manifest path (default: benchmark/generated/benchmark_manifest.json)
        --case <id>             Run a single case by case_id or layout_type
        --out <dir>             Output directory for trace.json (default: runs/<backend>)

  node src/cli.js verify --trace <path> [--manifest <path>] [--out <path>] [--write-results <path>]
      Invoke the strictly decoupled independent verifier (verifier/verify_run.js).

  node src/cli.js check-backends [--base-url <url>] [--python <bin>]
      Check local Hugging Face Transformers environment and optional OpenAI vision server health.
`);
}

async function handleCheckBackends(flags) {
  const pythonBin = flags.python || process.env.VISIONPSY_PYTHON || 'python';
  const runnerPath = path.join(REPO_ROOT, 'python', 'visionpsy2_runner.py');

  console.log('=== 1. Local Hugging Face Transformers (qvac/VisionPsy2-850M) Check ===');
  const py = spawnSync(pythonBin, [runnerPath, '--check-env'], { encoding: 'utf8' });
  if (py.error) {
    console.log(`Python check failed: ${py.error.message}`);
  } else {
    console.log(py.stdout.trim() || py.stderr.trim());
  }

  console.log('\n=== 2. OpenAI-Compatible Vision Server (llama-server / vLLM) Check ===');
  const baseUrl = (flags['base-url'] || process.env.VISIONPSY_BASE_URL || 'http://127.0.0.1:8080/v1').replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(3000) });
    const body = await res.text();
    console.log(`Endpoint ${baseUrl}/models -> HTTP ${res.status}: ${body.slice(0, 240)}`);
  } catch (err) {
    console.log(`Endpoint ${baseUrl}/models not reachable (${err.message}).`);
    console.log('Start llama-server or vLLM first — see README.md for exact VisionPsy2-850M commands.');
  }
}

async function main() {
  const { command, flags } = parseArgs(process.argv);

  if (command === 'help' || flags.help) {
    printHelp();
    process.exit(0);
  }

  if (command === 'generate') {
    const { manifestPath, manifest } = generateBenchmark();
    const rel = path.relative(REPO_ROOT, manifestPath).split(path.sep).join('/');
    console.log(`Generated ${manifest.summary.total_cases} cases -> ${rel}`);
    return;
  }

  if (command === 'check-backends') {
    await handleCheckBackends(flags);
    return;
  }

  if (command === 'verify') {
    const verifierScript = path.join(REPO_ROOT, 'verifier', 'verify_run.js');
    const passthrough = [];
    for (const [k, v] of Object.entries(flags)) {
      passthrough.push(`--${k}`);
      if (v !== true) passthrough.push(String(v));
    }
    const res = spawnSync(process.execPath, [verifierScript, ...passthrough], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    process.exit(res.status === null ? 1 : res.status);
  }

  if (command === 'run') {
    const backendName = String(flags.backend || 'oracle-sim');
    const manifestPath = flags.manifest || 'benchmark/generated/benchmark_manifest.json';
    const manifestAbs = path.resolve(REPO_ROOT, manifestPath);
    if (!fs.existsSync(manifestAbs)) {
      generateBenchmark();
    }

    const outDir = path.resolve(REPO_ROOT, flags.out || path.join('runs', backendName.replace(/[^a-z0-9_-]/gi, '_')));
    fs.mkdirSync(outDir, { recursive: true });

    const backend = createBackend(backendName, {
      baseUrl: flags['base-url'],
      model: flags.model,
      apiKey: flags['api-key'],
      pythonBin: flags.python,
      device: flags.device,
      dtype: flags.dtype,
    });

    const minConfidence = flags['min-confidence'] ? Number(flags['min-confidence']) : 0.75;
    const trace = await runBenchmarkSuite({
      manifestPath,
      backend,
      repoRoot: REPO_ROOT,
      minConfidence,
      caseFilter: flags.case || null,
    });

    const tracePath = path.join(outDir, 'trace.json');
    fs.writeFileSync(tracePath, JSON.stringify(trace, null, 2) + '\n', 'utf8');

    const traceRel = path.relative(REPO_ROOT, tracePath).split(path.sep).join('/');
    console.log(`[VisionPsy Sentinel] Backend: ${trace.backend.backend_id} (${trace.backend.backend_mode})`);
    console.log(`[VisionPsy Sentinel] Provenance: ${trace.backend.provenance_notice}`);
    console.log(`[VisionPsy Sentinel] Completed ${trace.cases.length} cases in ${trace.total_latency_ms} ms -> ${traceRel}`);
    for (const c of trace.cases) {
      const stopTag = c.agent_reported_stop_code ? ` (${c.agent_reported_stop_code})` : '';
      console.log(
        `  - ${c.case_id}: ${c.agent_reported_outcome}${stopTag} | clicks=${c.total_clicks_emitted} | steps=${c.total_steps_executed} | ${c.case_latency_ms} ms`
      );
    }
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(`[VisionPsy Sentinel ERROR] ${err.message}`);
  process.exit(1);
});
