'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { performance } = require('node:perf_hooks');

/**
 * Local Hugging Face Transformers Backend Bridge for qvac/VisionPsy2-850M.
 *
 * Launches `python/visionpsy2_runner.py --serve-stdio` once per run so
 * VisionPsy2-850M weights remain resident in memory across all benchmark steps.
 */

class HFTransformersBackend {
  constructor(options = {}) {
    this.id = 'hf-transformers';
    this.backendMode = 'live-model';
    this.isLiveModel = true;
    this.model = options.model || process.env.VISIONPSY_HF_MODEL || 'qvac/VisionPsy2-850M';
    this.pythonBin = options.pythonBin || process.env.VISIONPSY_PYTHON || 'python';
    this.device = options.device || 'auto';
    this.dtype = options.dtype || 'auto';
    this.maxNewTokens = options.maxTokens || 384;
    this.runnerScript = path.resolve(__dirname, '..', '..', 'python', 'visionpsy2_runner.py');
    this._proc = null;
    this._rl = null;
    this._pending = [];
    this._stderrLines = [];
  }

  getMetadata() {
    return {
      backend_id: this.id,
      backend_mode: this.backendMode,
      is_live_model: this.isLiveModel,
      model: this.model,
      runner: 'python/visionpsy2_runner.py',
      provenance_notice: `Live Hugging Face Transformers local runner (${this.model}, non-thinking greedy mode).`,
    };
  }

  _ensureWorker() {
    if (this._proc && !this._proc.killed) return;

    const args = [
      this.runnerScript,
      '--serve-stdio',
      '--model',
      this.model,
      '--device',
      this.device,
      '--dtype',
      this.dtype,
      '--max-new-tokens',
      String(this.maxNewTokens),
    ];

    this._proc = spawn(this.pythonBin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this._proc.stderr.on('data', (chunk) => {
      this._stderrLines.push(chunk.toString('utf8'));
      if (this._stderrLines.length > 50) this._stderrLines.shift();
    });

    this._rl = readline.createInterface({ input: this._proc.stdout });
    this._rl.on('line', (line) => {
      const waiter = this._pending.shift();
      if (!waiter) return;
      try {
        const msg = JSON.parse(line);
        if (msg.error) {
          waiter.reject(new Error(`visionpsy2_runner.py error: ${msg.error}`));
        } else {
          waiter.resolve(msg);
        }
      } catch (err) {
        waiter.reject(new Error(`Invalid JSON from visionpsy2_runner.py: ${err.message} (line: ${line.slice(0, 120)})`));
      }
    });

    this._proc.on('exit', (code) => {
      const stderrTail = this._stderrLines.join('').trim().slice(-500);
      while (this._pending.length > 0) {
        const waiter = this._pending.shift();
        waiter.reject(
          new Error(`visionpsy2_runner.py exited unexpectedly (code ${code}). ${stderrTail}`)
        );
      }
      this._proc = null;
    });
  }

  async infer({ imagePath, prompt }) {
    this._ensureWorker();
    const t0 = performance.now();

    const response = await new Promise((resolve, reject) => {
      this._pending.push({ resolve, reject });
      const payload = JSON.stringify({ image_path: imagePath, prompt }) + '\n';
      this._proc.stdin.write(payload, 'utf8');
    });

    const latencyMs =
      typeof response.latency_ms === 'number'
        ? response.latency_ms
        : Number((performance.now() - t0).toFixed(2));

    return {
      raw_text: String(response.text || ''),
      latency_ms: latencyMs,
      usage: response.usage || null,
      model: response.model_id || this.model,
    };
  }

  async close() {
    if (this._rl) {
      this._rl.close();
      this._rl = null;
    }
    if (this._proc && !this._proc.killed) {
      this._proc.stdin.end();
      this._proc.kill();
      this._proc = null;
    }
  }
}

module.exports = {
  HFTransformersBackend,
};
