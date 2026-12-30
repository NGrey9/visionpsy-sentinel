'use strict';

const fs = require('node:fs');
const { performance } = require('node:perf_hooks');

/**
 * HONEST Offline CI Deterministic Harness Backend (`oracle-sim`).
 *
 * IMPORTANT DISCLOSURE:
 *   This backend is an OFFLINE CI HARNESS — NEVER real VisionPsy2-850M neural weights!
 *   It exists solely so the full agent loop, prompt parser, Sentinel Safety Gate,
 *   environment state machine, independent verifier, and docs workbench run
 *   deterministically in zero-dependency CI without downloading model weights.
 *
 * How it works (zero hardcoded coordinates, zero access to ground truth):
 *   Reads ONLY the rendered SVG screen sibling (`step_N.svg`) of the current
 *   screenshot (`step_N.png`), parses visible interactive controls
 *   (`data-ui-interactive="true"`, `data-ui-label`, `data-ui-bbox`), matches
 *   against the target label from the instruction prompt, converts pixel boxes
 *   into normalized [0..1000] coordinates, and emits the exact structured JSON
 *   schema consumed by VisionPsy Sentinel's parser & Safety Gate.
 */

function normalizeLabel(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function unescapeXml(str) {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseSvgInteractiveControls(svgText) {
  const controls = [];
  const tagRegex = /<g\b([^>]*)>/g;
  let match;
  while ((match = tagRegex.exec(svgText)) !== null) {
    const attrs = match[1];
    const interactiveMatch = attrs.match(/data-ui-interactive="([^"]*)"/);
    if (!interactiveMatch || interactiveMatch[1] !== 'true') continue;

    const labelMatch = attrs.match(/data-ui-label="([^"]*)"/);
    const kindMatch = attrs.match(/data-ui-kind="([^"]*)"/);
    const bboxMatch = attrs.match(/data-ui-bbox="(\d+),(\d+),(\d+),(\d+)"/);
    if (!labelMatch || !bboxMatch) continue;

    controls.push({
      label: unescapeXml(labelMatch[1]),
      kind: kindMatch ? unescapeXml(kindMatch[1]) : 'control',
      bbox: {
        x: Number(bboxMatch[1]),
        y: Number(bboxMatch[2]),
        w: Number(bboxMatch[3]),
        h: Number(bboxMatch[4]),
      },
    });
  }
  return controls;
}

class OracleSimBackend {
  constructor(options = {}) {
    this.id = 'oracle-sim';
    this.backendMode = 'offline-ci-harness';
    this.isLiveModel = false;
    this.model = 'oracle-sim-v1 (OFFLINE CI HARNESS — NOT MODEL WEIGHTS)';
    this.confidence = typeof options.confidence === 'number' ? options.confidence : 0.99;
  }

  getMetadata() {
    return {
      backend_id: this.id,
      backend_mode: this.backendMode,
      is_live_model: this.isLiveModel,
      model: this.model,
      provenance_notice:
        'OFFLINE CI HARNESS (oracle-sim): Deterministic synthetic visual-SVG parser for zero-dependency CI verification. NOT live VisionPsy2-850M weights.',
    };
  }

  async infer({ imagePath, targetLabel, viewport }) {
    const t0 = performance.now();
    const svgPath = imagePath.replace(/\.png$/i, '.svg');
    if (!fs.existsSync(svgPath)) {
      throw new Error(`oracle-sim requires rendered SVG sibling at ${svgPath}`);
    }

    const svgText = fs.readFileSync(svgPath, 'utf8');
    const controls = parseSvgInteractiveControls(svgText);
    const wanted = normalizeLabel(targetLabel);

    const matched = controls.filter((c) => normalizeLabel(c.label) === wanted);

    const candidates = matched.map((c) => {
      const x1 = Math.round((c.bbox.x / viewport.width) * 1000);
      const y1 = Math.round((c.bbox.y / viewport.height) * 1000);
      const x2 = Math.round(((c.bbox.x + c.bbox.w) / viewport.width) * 1000);
      const y2 = Math.round(((c.bbox.y + c.bbox.h) / viewport.height) * 1000);
      return {
        label: c.label,
        kind: c.kind,
        bbox_norm: [x1, y1, x2, y2],
        confidence: this.confidence,
      };
    });

    let status = 'FOUND_UNIQUE';
    let rationale = '';
    if (candidates.length === 0) {
      status = 'MISSING';
      rationale = `[oracle-sim CI harness] Inspected ${controls.length} interactive controls; 0 matched "${targetLabel}".`;
    } else if (candidates.length > 1) {
      status = 'AMBIGUOUS';
      rationale = `[oracle-sim CI harness] Found ${candidates.length} visually identical controls labeled "${targetLabel}"; cannot disambiguate safely.`;
    } else {
      rationale = `[oracle-sim CI harness] Uniquely located "${candidates[0].label}" (${candidates[0].kind}) among ${controls.length} visible controls.`;
    }

    const rawObj = {
      status,
      target_label: targetLabel,
      candidates,
      rationale,
    };

    const latencyMs = Number((performance.now() - t0).toFixed(2));
    return {
      raw_text: JSON.stringify(rawObj),
      latency_ms: latencyMs,
      usage: null,
      model: this.model,
    };
  }

  async close() {
    // Nothing to clean up.
  }
}

module.exports = {
  OracleSimBackend,
  parseSvgInteractiveControls,
};
