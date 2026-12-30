'use strict';

/**
 * Independent Verifier Schema Validation Utilities.
 * Zero imports from agent runtime (`src/`) or benchmark generator (`benchmark/`).
 */

function assertObject(val, name) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`Invalid ${name}: expected JSON object`);
  }
}

function validateManifest(manifest) {
  assertObject(manifest, 'manifest');
  if (!manifest.viewport || typeof manifest.viewport.width !== 'number' || typeof manifest.viewport.height !== 'number') {
    throw new Error('Invalid manifest: missing numeric viewport.width / viewport.height');
  }
  if (!Array.isArray(manifest.cases) || manifest.cases.length === 0) {
    throw new Error('Invalid manifest: cases must be a non-empty array');
  }
  for (const c of manifest.cases) {
    assertObject(c, 'manifest.case');
    if (!c.case_id || !c.category || !Array.isArray(c.steps) || !c.screens) {
      throw new Error(`Invalid manifest case: ${c.case_id || 'unknown'}`);
    }
  }
}

function validateTrace(trace) {
  assertObject(trace, 'trace');
  if (!trace.backend || typeof trace.backend.backend_id !== 'string' || typeof trace.backend.is_live_model !== 'boolean') {
    throw new Error('Invalid trace: missing backend provenance metadata (backend_id, is_live_model)');
  }
  if (!Array.isArray(trace.cases)) {
    throw new Error('Invalid trace: cases must be an array');
  }
  for (const c of trace.cases) {
    assertObject(c, 'trace.case');
    if (!c.case_id || !Array.isArray(c.steps)) {
      throw new Error(`Invalid trace case: ${c.case_id || 'unknown'}`);
    }
  }
}

function pointInsideBox(x, y, box) {
  if (typeof x !== 'number' || typeof y !== 'number' || !box) return false;
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

function boxCenter(box) {
  return {
    x: box.x + box.w / 2,
    y: box.y + box.h / 2,
  };
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  const ax1 = a.x;
  const ay1 = a.y;
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx1 = b.x;
  const by1 = b.y;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  return ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1;
}

module.exports = {
  validateManifest,
  validateTrace,
  pointInsideBox,
  boxCenter,
  boxesOverlap,
};
