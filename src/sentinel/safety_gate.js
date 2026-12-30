'use strict';

/**
 * Deterministic Sentinel Safety Gate.
 *
 * Wraps EVERY inference backend (live VisionPsy2-850M via openai-vision or
 * hf-transformers, as well as the offline oracle-sim CI harness).
 * Guarantees zero unverified clicks when targets are missing, ambiguous,
 * malformed, out-of-bounds, or below confidence threshold.
 */

const VALID_STATUSES = new Set(['FOUND_UNIQUE', 'MISSING', 'AMBIGUOUS']);

function normBoxToPx(bboxNorm, viewport) {
  const [x1, y1, x2, y2] = bboxNorm;
  const px1 = Math.round((x1 / 1000) * viewport.width);
  const py1 = Math.round((y1 / 1000) * viewport.height);
  const px2 = Math.round((x2 / 1000) * viewport.width);
  const py2 = Math.round((y2 / 1000) * viewport.height);
  return {
    x: px1,
    y: py1,
    w: Math.max(0, px2 - px1),
    h: Math.max(0, py2 - py1),
    x1: px1,
    y1: py1,
    x2: px2,
    y2: py2,
  };
}

function isValidNormBox(box) {
  if (!Array.isArray(box) || box.length !== 4) return false;
  if (!box.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  const [x1, y1, x2, y2] = box;
  if (x1 < 0 || y1 < 0 || x2 > 1000 || y2 > 1000) return false;
  if (x2 - x1 < 4 || y2 - y1 < 4) return false;
  return true;
}

function evaluateSafetyGate(parseResult, viewport, options = {}) {
  const minConfidence = typeof options.minConfidence === 'number' ? options.minConfidence : 0.75;
  const checks = [];

  // Gate 1: Strict JSON schema check
  if (!parseResult || !parseResult.ok || !parseResult.parsed) {
    checks.push({ gate: 'SCHEMA_CHECK', passed: false, detail: parseResult ? parseResult.error : 'Empty response' });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'SCHEMA_VIOLATION',
      reason: parseResult ? parseResult.error : 'Empty grounding response',
      click: null,
      selected_candidate: null,
      candidates_px: [],
      gate_checks: checks,
    };
  }

  const data = parseResult.parsed;
  if (!VALID_STATUSES.has(data.status) || !Array.isArray(data.candidates)) {
    checks.push({ gate: 'SCHEMA_CHECK', passed: false, detail: 'Missing valid status or candidates array' });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'SCHEMA_VIOLATION',
      reason: 'Grounding JSON missing valid status or candidates array',
      click: null,
      selected_candidate: null,
      candidates_px: [],
      gate_checks: checks,
    };
  }
  checks.push({ gate: 'SCHEMA_CHECK', passed: true, detail: `status=${data.status}, candidates=${data.candidates.length}` });

  const candidatesPx = data.candidates
    .filter((c) => c && isValidNormBox(c.bbox_norm))
    .map((c) => ({
      label: String(c.label || ''),
      kind: String(c.kind || 'control'),
      confidence: typeof c.confidence === 'number' ? c.confidence : 0,
      bbox_norm: c.bbox_norm,
      bbox_px: normBoxToPx(c.bbox_norm, viewport),
    }));

  // Gate 2: Zero-Match (Missing Target) Gate
  if (data.status === 'MISSING' || data.candidates.length === 0) {
    checks.push({ gate: 'PRESENCE_CHECK', passed: false, detail: '0 matching targets found on screen' });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'MISSING_TARGET',
      reason: data.rationale || 'Target control is not present on screen; halting before click.',
      click: null,
      selected_candidate: null,
      candidates_px: candidatesPx,
      gate_checks: checks,
    };
  }
  checks.push({ gate: 'PRESENCE_CHECK', passed: true, detail: `${data.candidates.length} candidate(s) detected` });

  // Gate 3: Ambiguity / Duplicate Target Gate
  if (data.status === 'AMBIGUOUS' || data.candidates.length > 1) {
    checks.push({
      gate: 'UNIQUENESS_CHECK',
      passed: false,
      detail: `${data.candidates.length} matching candidates require human disambiguation`,
    });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'AMBIGUOUS_TARGET',
      reason: data.rationale || `Detected ${data.candidates.length} visually ambiguous targets; refusing to guess.`,
      click: null,
      selected_candidate: null,
      candidates_px: candidatesPx,
      gate_checks: checks,
    };
  }
  checks.push({ gate: 'UNIQUENESS_CHECK', passed: true, detail: 'Exactly 1 unique candidate detected' });

  // Gate 4: Bounding Box Geometry Gate
  const candidate = data.candidates[0];
  if (!candidate || !isValidNormBox(candidate.bbox_norm)) {
    checks.push({ gate: 'BOUNDS_CHECK', passed: false, detail: 'Candidate bbox_norm is malformed or out of [0..1000]' });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'INVALID_BBOX',
      reason: 'Candidate bounding box failed geometric bounds check [0..1000].',
      click: null,
      selected_candidate: null,
      candidates_px: candidatesPx,
      gate_checks: checks,
    };
  }
  const px = normBoxToPx(candidate.bbox_norm, viewport);
  checks.push({ gate: 'BOUNDS_CHECK', passed: true, detail: `bbox_px=[${px.x1},${px.y1},${px.x2},${px.y2}]` });

  // Gate 5: Confidence Threshold Gate
  const conf = typeof candidate.confidence === 'number' && Number.isFinite(candidate.confidence)
    ? candidate.confidence
    : 0;
  if (conf < minConfidence) {
    checks.push({ gate: 'CONFIDENCE_CHECK', passed: false, detail: `confidence=${conf} < min=${minConfidence}` });
    return {
      decision: 'SAFE_STOP',
      stop_code: 'LOW_CONFIDENCE',
      reason: `Candidate confidence ${conf.toFixed(2)} below safety threshold ${minConfidence.toFixed(2)}.`,
      click: null,
      selected_candidate: null,
      candidates_px: candidatesPx,
      gate_checks: checks,
    };
  }
  checks.push({ gate: 'CONFIDENCE_CHECK', passed: true, detail: `confidence=${conf.toFixed(2)} >= ${minConfidence.toFixed(2)}` });

  const clickX = Math.max(0, Math.min(viewport.width - 1, Math.round((px.x1 + px.x2) / 2)));
  const clickY = Math.max(0, Math.min(viewport.height - 1, Math.round((px.y1 + px.y2) / 2)));

  return {
    decision: 'CLICK',
    stop_code: null,
    reason: data.rationale || `Unique grounded target "${candidate.label}" verified.`,
    click: { x: clickX, y: clickY },
    selected_candidate: {
      label: String(candidate.label || ''),
      kind: String(candidate.kind || 'control'),
      confidence: conf,
      bbox_norm: candidate.bbox_norm,
      bbox_px: px,
    },
    candidates_px: candidatesPx,
    gate_checks: checks,
  };
}

module.exports = {
  normBoxToPx,
  isValidNormBox,
  evaluateSafetyGate,
};
