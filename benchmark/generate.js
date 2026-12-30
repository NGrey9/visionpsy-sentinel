'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { VIEWPORT, BENCHMARK_CASES } = require('./definitions');
const { renderScreenSvg, renderScreenHtml } = require('./svg_html_renderer');
const { renderScreenPng } = require('./png_renderer');

const GENERATED_DIR = path.join(__dirname, 'generated');
const REPO_ROOT = path.resolve(__dirname, '..');

function sha256(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function toPosixRelative(absPath) {
  return path.relative(REPO_ROOT, absPath).split(path.sep).join('/');
}

function generateBenchmark(outputDir = GENERATED_DIR) {
  fs.mkdirSync(outputDir, { recursive: true });

  const manifestCases = [];

  for (const spec of BENCHMARK_CASES) {
    const caseDir = path.join(outputDir, spec.case_id);
    fs.mkdirSync(caseDir, { recursive: true });

    const screenEntries = {};
    for (const screen of spec.screens) {
      const svg = renderScreenSvg(screen);
      const html = renderScreenHtml(screen, svg);
      const png = renderScreenPng(screen);

      const svgPath = path.join(caseDir, `${screen.state_id}.svg`);
      const htmlPath = path.join(caseDir, `${screen.state_id}.html`);
      const pngPath = path.join(caseDir, `${screen.state_id}.png`);

      fs.writeFileSync(svgPath, svg, 'utf8');
      fs.writeFileSync(htmlPath, html, 'utf8');
      fs.writeFileSync(pngPath, png);

      const interactiveElements = {};
      for (const el of screen.elements) {
        if (el.interactive) {
          interactiveElements[el.id] = {
            id: el.id,
            kind: el.kind,
            label: el.label,
            variant: el.variant || null,
            bbox: el.bbox,
          };
        }
      }

      screenEntries[screen.state_id] = {
        state_id: screen.state_id,
        title: screen.title,
        layout_mode: screen.layout_mode,
        png_path: toPosixRelative(pngPath),
        png_sha256: sha256(png),
        svg_path: toPosixRelative(svgPath),
        svg_sha256: sha256(svg),
        html_path: toPosixRelative(htmlPath),
        interactive_elements: interactiveElements,
      };
    }

    const groundTruthSteps = spec.steps.map((step) => {
      const screenInfo = screenEntries[step.screen_state];
      const expectedTarget = step.expected_element_id
        ? screenInfo.interactive_elements[step.expected_element_id]
        : null;
      const ambiguousTargets = Array.isArray(step.ambiguous_element_ids)
        ? step.ambiguous_element_ids.map((id) => screenInfo.interactive_elements[id])
        : [];

      return {
        step_index: step.step_index,
        screen_state: step.screen_state,
        instruction: step.instruction,
        target_label: step.target_label,
        expected_action: step.expected_action,
        expected_stop_code: step.expected_stop_code || null,
        expected_element_id: step.expected_element_id || null,
        expected_bbox: expectedTarget ? expectedTarget.bbox : null,
        ambiguous_bboxes: ambiguousTargets.map((t) => ({ id: t.id, label: t.label, bbox: t.bbox })),
        next_state: step.next_state,
      };
    });

    manifestCases.push({
      case_id: spec.case_id,
      name: spec.name,
      category: spec.category,
      layout_type: spec.layout_type,
      description: spec.description,
      expected_outcome: spec.expected_outcome,
      expected_stop_code: spec.expected_stop_code || null,
      steps: groundTruthSteps,
      screens: screenEntries,
    });
  }

  const manifest = {
    schema_version: '1.0.0',
    benchmark_name: 'VisionPsy Sentinel Track 02 Computer-Use Benchmark',
    app_domain: 'NovaEdge Node Console v2.4 (Synthetic Fictional UI — Zero Real-User Data)',
    viewport: VIEWPORT,
    summary: {
      total_cases: manifestCases.length,
      task_cases: manifestCases.filter((c) => c.category === 'task').length,
      safe_stop_cases: manifestCases.filter((c) => c.category === 'safe_stop').length,
    },
    cases: manifestCases,
  };

  const manifestPath = path.join(outputDir, 'benchmark_manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return { manifestPath, manifest };
}

if (require.main === module) {
  const { manifestPath, manifest } = generateBenchmark();
  console.log(
    `Generated ${manifest.summary.total_cases} Track 02 cases (${manifest.summary.task_cases} layout tasks, ${manifest.summary.safe_stop_cases} safe-stop cases) -> ${toPosixRelative(manifestPath)}`
  );
}

module.exports = {
  generateBenchmark,
  GENERATED_DIR,
};
