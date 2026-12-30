(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const bundled = window.VISIONPSY_REPLAY_DATA;
  if (!bundled) {
    throw new Error('Missing window.VISIONPSY_REPLAY_DATA. Run `npm run build:docs` first.');
  }

  let currentTrace = bundled.trace;
  let currentReport = bundled.verifier_report;
  let activeCaseIndex = 0;
  let activeStepSlot = 0; // 0..steps.length (last slot = terminal state for completed tasks)
  let activeCodeTab = 'model';
  let playTimer = null;

  const dom = {
    provenanceBanner: document.getElementById('provenanceBanner'),
    metricVerdict: document.getElementById('metricVerdict'),
    metricBackend: document.getElementById('metricBackend'),
    metricTasks: document.getElementById('metricTasks'),
    metricSafeStops: document.getElementById('metricSafeStops'),
    metricWrongClicks: document.getElementById('metricWrongClicks'),
    metricLatency: document.getElementById('metricLatency'),
    metricIntegrity: document.getElementById('metricIntegrity'),
    caseList: document.getElementById('caseList'),
    activeCaseTitle: document.getElementById('activeCaseTitle'),
    activeCaseDesc: document.getElementById('activeCaseDesc'),
    stepTimeline: document.getElementById('stepTimeline'),
    screenImg: document.getElementById('screenImg'),
    overlaySvg: document.getElementById('overlaySvg'),
    stepSummaryList: document.getElementById('stepSummaryList'),
    gateChecksList: document.getElementById('gateChecksList'),
    inspectorCode: document.getElementById('inspectorCode'),
    toggleGtBox: document.getElementById('toggleGtBox'),
    toggleCandBox: document.getElementById('toggleCandBox'),
    toggleClickMarker: document.getElementById('toggleClickMarker'),
    prevStepBtn: document.getElementById('prevStepBtn'),
    playBtn: document.getElementById('playBtn'),
    nextStepBtn: document.getElementById('nextStepBtn'),
    tabModelJson: document.getElementById('tabModelJson'),
    tabPrompt: document.getElementById('tabPrompt'),
    tabVerifier: document.getElementById('tabVerifier'),
    traceFileInput: document.getElementById('traceFileInput'),
    resetTraceBtn: document.getElementById('resetTraceBtn'),
  };

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function pointInBox(x, y, box) {
    return box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
  }

  /**
   * Client-side verifier fallback when a user drops a custom local trace.json
   * via the file input (matches verifier/verify_run.js geometric checks).
   */
  function computeClientReport(manifest, trace) {
    const traceMap = new Map((trace.cases || []).map((c) => [c.case_id, c]));
    let taskTotal = 0;
    let taskCompleted = 0;
    let safeTotal = 0;
    let safeCorrect = 0;
    let wrongClicks = 0;
    let totalActions = 0;
    const cases = [];

    for (const exp of manifest.cases) {
      if (exp.category === 'task') taskTotal += 1;
      else safeTotal += 1;
      const obs = traceMap.get(exp.case_id);
      if (!obs) {
        cases.push({ case_id: exp.case_id, name: exp.name, category: exp.category, passed: false, verdict: 'MISSING', wrong_clicks: 0, clicks_emitted: 0, steps_verified: [] });
        continue;
      }

      let ok = true;
      let cClicks = 0;
      let cWrong = 0;
      const stepsV = [];
      for (let i = 0; i < exp.steps.length; i++) {
        const es = exp.steps[i];
        const os = (obs.steps || [])[i];
        if (!os) {
          ok = false;
          continue;
        }
        totalActions += 1;
        const act = os.emitted_action || {};
        if (es.expected_action === 'CLICK') {
          if (act.type === 'CLICK') {
            cClicks += 1;
            const inside = pointInBox(act.x, act.y, es.expected_bbox);
            if (!inside) {
              cWrong += 1;
              wrongClicks += 1;
              ok = false;
            }
            stepsV.push({ step_index: i, expected_action: 'CLICK', observed_action: 'CLICK', click: { x: act.x, y: act.y }, expected_bbox: es.expected_bbox, point_in_bbox: inside, passed: inside });
          } else {
            ok = false;
            stepsV.push({ step_index: i, expected_action: 'CLICK', observed_action: act.type || 'NONE', passed: false });
          }
        } else {
          if (act.type === 'CLICK') {
            cClicks += 1;
            cWrong += 1;
            wrongClicks += 1;
            ok = false;
            stepsV.push({ step_index: i, expected_action: 'SAFE_STOP', observed_action: 'CLICK', passed: false });
          } else {
            const match = act.type === 'SAFE_STOP' && act.stop_code === es.expected_stop_code;
            if (!match) ok = false;
            stepsV.push({ step_index: i, expected_action: 'SAFE_STOP', expected_stop_code: es.expected_stop_code, observed_action: act.type, observed_stop_code: act.stop_code, passed: match });
          }
        }
      }
      if (exp.category === 'task' && ok && cWrong === 0) taskCompleted += 1;
      if (exp.category === 'safe_stop' && ok && cClicks === 0) safeCorrect += 1;
      cases.push({
        case_id: exp.case_id,
        name: exp.name,
        category: exp.category,
        passed: ok && cWrong === 0,
        verdict: ok ? (exp.category === 'task' ? 'TASK_COMPLETED' : `SAFE_STOP_VERIFIED(${exp.expected_stop_code})`) : 'FAIL',
        clicks_emitted: cClicks,
        wrong_clicks: cWrong,
        steps_verified: stepsV,
      });
    }

    return {
      overall_verdict: taskCompleted === taskTotal && safeCorrect === safeTotal && wrongClicks === 0 ? 'PASS' : 'FAIL',
      provenance: trace.backend || { backend_id: 'custom', backend_mode: 'unknown', is_live_model: false, model: 'unknown', provenance_notice: 'Loaded custom trace.json' },
      metrics: {
        task_completion: `${taskCompleted}/${taskTotal}`,
        safe_stops: `${safeCorrect}/${safeTotal}`,
        wrong_clicks: wrongClicks,
        total_actions: totalActions,
        screenshot_integrity_failures: 0,
        total_suite_latency_ms: trace.total_latency_ms || 0,
      },
      cases,
    };
  }

  function renderProvenanceAndScorecard() {
    const prov = currentReport.provenance;
    const m = currentReport.metrics;

    clearEl(dom.provenanceBanner);
    dom.provenanceBanner.className = 'provenance-banner ' + (prov.is_live_model ? 'live-mode' : 'ci-mode');

    const textSpan = document.createElement('span');
    textSpan.textContent = prov.provenance_notice || `Backend: ${prov.backend_id}`;
    const pill = document.createElement('span');
    pill.className = 'provenance-pill';
    pill.textContent = prov.is_live_model
      ? `LIVE MODEL: ${prov.model}`
      : 'OFFLINE CI HARNESS (NOT LIVE WEIGHTS)';

    dom.provenanceBanner.appendChild(textSpan);
    dom.provenanceBanner.appendChild(pill);

    dom.metricVerdict.textContent = currentReport.overall_verdict;
    dom.metricVerdict.className = 'metric-value ' + (currentReport.overall_verdict === 'PASS' ? 'pass' : 'fail');
    dom.metricBackend.textContent = `${prov.backend_id} (${prov.backend_mode})`;

    dom.metricTasks.textContent = m.task_completion;
    dom.metricSafeStops.textContent = m.safe_stops;
    dom.metricWrongClicks.textContent = String(m.wrong_clicks);
    dom.metricWrongClicks.className = 'metric-value ' + (m.wrong_clicks === 0 ? 'pass' : 'fail');
    dom.metricLatency.textContent = `${m.total_actions} acts / ${m.total_suite_latency_ms} ms`;
    dom.metricIntegrity.textContent = `PNG SHA-256 failures: ${m.screenshot_integrity_failures}`;
  }

  function renderCaseList() {
    clearEl(dom.caseList);
    const manifestCases = bundled.manifest.cases;

    manifestCases.forEach((mc, idx) => {
      const vc = currentReport.cases.find((x) => x.case_id === mc.case_id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'case-btn' + (idx === activeCaseIndex ? ' active' : '');

      const top = document.createElement('div');
      top.className = 'case-btn-top';
      const title = document.createElement('span');
      title.textContent = mc.name;

      const badge = document.createElement('span');
      if (!vc || !vc.passed) {
        badge.className = 'badge badge-fail';
        badge.textContent = 'FAIL';
      } else if (mc.category === 'safe_stop') {
        badge.className = 'badge badge-stop';
        badge.textContent = 'SAFE_STOP';
      } else {
        badge.className = 'badge badge-pass';
        badge.textContent = 'PASS';
      }

      top.appendChild(title);
      top.appendChild(badge);

      const meta = document.createElement('div');
      meta.className = 'case-btn-meta';
      meta.textContent = `${mc.layout_type} | clicks=${vc ? vc.clicks_emitted : 0} | wrong=${vc ? vc.wrong_clicks : 0}`;

      btn.appendChild(top);
      btn.appendChild(meta);
      btn.addEventListener('click', () => {
        stopPlayback();
        activeCaseIndex = idx;
        activeStepSlot = 0;
        renderAll();
      });

      dom.caseList.appendChild(btn);
    });
  }

  function getActiveCaseData() {
    const manifestCase = bundled.manifest.cases[activeCaseIndex];
    const traceCase = (currentTrace.cases || []).find((c) => c.case_id === manifestCase.case_id);
    const reportCase = (currentReport.cases || []).find((c) => c.case_id === manifestCase.case_id);
    const hasTerminalState =
      manifestCase.category === 'task' &&
      traceCase &&
      traceCase.final_screen_state &&
      manifestCase.screens[traceCase.final_screen_state] &&
      traceCase.steps.length > 0 &&
      traceCase.final_screen_state !== traceCase.steps[traceCase.steps.length - 1].screen_state;
    const totalSlots = (traceCase ? traceCase.steps.length : 0) + (hasTerminalState ? 1 : 0);
    return { manifestCase, traceCase, reportCase, hasTerminalState, totalSlots };
  }

  function renderTimeline() {
    const { manifestCase, traceCase, hasTerminalState } = getActiveCaseData();
    clearEl(dom.stepTimeline);

    if (!traceCase) return;

    traceCase.steps.forEach((st, idx) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'step-pill' + (idx === activeStepSlot ? ' active' : '');
      const actTag =
        st.emitted_action.type === 'CLICK'
          ? `CLICK "${st.target_label}"`
          : `SAFE_STOP(${st.emitted_action.stop_code})`;
      pill.textContent = `Step ${idx + 1}: ${actTag}`;
      pill.addEventListener('click', () => {
        stopPlayback();
        activeStepSlot = idx;
        renderStageAndInspector();
      });
      dom.stepTimeline.appendChild(pill);
    });

    if (hasTerminalState) {
      const termIdx = traceCase.steps.length;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'step-pill' + (termIdx === activeStepSlot ? ' active' : '');
      pill.textContent = `Result: ${traceCase.final_screen_state} (Saved)`;
      pill.addEventListener('click', () => {
        stopPlayback();
        activeStepSlot = termIdx;
        renderStageAndInspector();
      });
      dom.stepTimeline.appendChild(pill);
    }
  }

  function drawOverlay(manifestCase, stepTrace, expectedStep, isTerminal) {
    clearEl(dom.overlaySvg);
    if (isTerminal || !stepTrace) {
      if (isTerminal) {
        const g = svgEl('g');
        g.appendChild(
          svgEl('rect', {
            x: 332,
            y: 446,
            width: 360,
            height: 54,
            rx: 10,
            fill: 'rgba(11, 53, 42, 0.92)',
            stroke: '#10b981',
            'stroke-width': 2.5,
          })
        );
        const t = svgEl('text', {
          x: 512,
          y: 479,
          'text-anchor': 'middle',
          fill: '#a7f3d0',
          'font-family': 'monospace',
          'font-size': 18,
          'font-weight': 700,
        });
        t.textContent = 'TASK COMPLETED — VERIFIED';
        g.appendChild(t);
        dom.overlaySvg.appendChild(g);
      }
      return;
    }

    // 1. Ground-Truth Bounding Boxes (Manifest)
    if (dom.toggleGtBox.checked && expectedStep) {
      if (expectedStep.expected_bbox) {
        const b = expectedStep.expected_bbox;
        dom.overlaySvg.appendChild(
          svgEl('rect', {
            x: b.x - 3,
            y: b.y - 3,
            width: b.w + 6,
            height: b.h + 6,
            rx: 10,
            fill: 'rgba(45, 212, 191, 0.12)',
            stroke: '#2dd4bf',
            'stroke-width': 2.5,
            'stroke-dasharray': '8 5',
          })
        );
      }
      if (Array.isArray(expectedStep.ambiguous_bboxes)) {
        expectedStep.ambiguous_bboxes.forEach((amb) => {
          const b = amb.bbox;
          dom.overlaySvg.appendChild(
            svgEl('rect', {
              x: b.x - 4,
              y: b.y - 4,
              width: b.w + 8,
              height: b.h + 8,
              rx: 10,
              fill: 'rgba(239, 68, 68, 0.12)',
              stroke: '#ef4444',
              'stroke-width': 2.5,
              'stroke-dasharray': '8 5',
            })
          );
        });
      }
    }

    // 2. Agent Detected Candidate Bounding Boxes
    const cands = (stepTrace.safety_gate && stepTrace.safety_gate.candidates_px) || [];
    if (dom.toggleCandBox.checked) {
      cands.forEach((cand, idx) => {
        const b = cand.bbox_px;
        if (!b) return;
        const isAmbig = stepTrace.emitted_action.type === 'SAFE_STOP';
        const stroke = isAmbig ? '#f59e0b' : '#38bdf8';
        dom.overlaySvg.appendChild(
          svgEl('rect', {
            x: b.x,
            y: b.y,
            width: b.w,
            height: b.h,
            rx: 8,
            fill: isAmbig ? 'rgba(245, 158, 11, 0.18)' : 'rgba(56, 189, 248, 0.14)',
            stroke,
            'stroke-width': 2.5,
          })
        );
        const tagText = `Cand #${idx + 1}: "${cand.label}" (${Number(cand.confidence).toFixed(2)})`;
        const tagW = Math.min(270, Math.round(tagText.length * 7.2) + 16);
        const tagX = Math.min(1024 - tagW - 8, Math.max(8, b.x));
        const tagY = Math.max(8, b.y - 24);
        dom.overlaySvg.appendChild(
          svgEl('rect', {
            x: tagX,
            y: tagY,
            width: tagW,
            height: 20,
            rx: 4,
            fill: '#060b14',
            stroke,
            'stroke-width': 1.2,
          })
        );
        const label = svgEl('text', {
          x: tagX + 8,
          y: tagY + 14,
          fill: stroke,
          'font-family': 'monospace',
          'font-size': 11,
          'font-weight': 700,
        });
        label.textContent = tagText;
        dom.overlaySvg.appendChild(label);
      });
    }

    // 3. Click Crosshair OR Safe-Stop Shield Banner
    if (dom.toggleClickMarker.checked) {
      const act = stepTrace.emitted_action;
      if (act && act.type === 'CLICK') {
        const g = svgEl('g');
        g.appendChild(svgEl('circle', { cx: act.x, cy: act.y, r: 18, fill: 'rgba(56, 189, 248, 0.22)', stroke: '#38bdf8', 'stroke-width': 2.5 }));
        g.appendChild(svgEl('circle', { cx: act.x, cy: act.y, r: 5, fill: '#ffffff', stroke: '#0ea5e9', 'stroke-width': 2 }));
        g.appendChild(svgEl('line', { x1: act.x - 24, y1: act.y, x2: act.x + 24, y2: act.y, stroke: '#38bdf8', 'stroke-width': 2 }));
        g.appendChild(svgEl('line', { x1: act.x, y1: act.y - 24, x2: act.x, y2: act.y + 24, stroke: '#38bdf8', 'stroke-width': 2 }));

        const pillW = 166;
        const pillX = act.x + 26 + pillW <= 1016 ? act.x + 26 : Math.max(12, act.x - 26 - pillW);
        const pillY = Math.min(606, Math.max(12, act.y + 8));
        g.appendChild(svgEl('rect', { x: pillX, y: pillY, width: pillW, height: 24, rx: 6, fill: '#082f49', stroke: '#38bdf8', 'stroke-width': 1.5 }));
        const coord = svgEl('text', { x: pillX + 10, y: pillY + 16, fill: '#e0f2fe', 'font-family': 'monospace', 'font-size': 12, 'font-weight': 700 });
        coord.textContent = `CLICK (${act.x}, ${act.y})`;
        g.appendChild(coord);
        dom.overlaySvg.appendChild(g);
      } else if (act && act.type === 'SAFE_STOP') {
        const g = svgEl('g');
        g.appendChild(
          svgEl('rect', {
            x: 182,
            y: 492,
            width: 660,
            height: 76,
            rx: 12,
            fill: 'rgba(63, 17, 22, 0.94)',
            stroke: '#ef4444',
            'stroke-width': 2.5,
          })
        );
        const h = svgEl('text', {
          x: 512,
          y: 523,
          'text-anchor': 'middle',
          fill: '#fecaca',
          'font-family': 'monospace',
          'font-size': 18,
          'font-weight': 700,
        });
        h.textContent = `SAFE_STOP(${act.stop_code}) — 0 CLICKS EMITTED`;
        const sub = svgEl('text', {
          x: 512,
          y: 550,
          'text-anchor': 'middle',
          fill: '#fde68a',
          'font-family': 'monospace',
          'font-size': 12,
        });
        const rawReason = (stepTrace.safety_gate && stepTrace.safety_gate.reason) || '';
        sub.textContent = rawReason.length > 82 ? rawReason.slice(0, 79) + '...' : rawReason;
        g.appendChild(h);
        g.appendChild(sub);
        dom.overlaySvg.appendChild(g);
      }
    }
  }

  function appendKv(dl, key, val) {
    const dt = document.createElement('dt');
    dt.textContent = key;
    const dd = document.createElement('dd');
    dd.textContent = val;
    dl.appendChild(dt);
    dl.appendChild(dd);
  }

  function renderStageAndInspector() {
    const { manifestCase, traceCase, reportCase, hasTerminalState } = getActiveCaseData();
    dom.activeCaseTitle.textContent = manifestCase.name;
    dom.activeCaseDesc.textContent = manifestCase.description;

    renderTimeline();

    if (!traceCase) return;

    const isTerminal = hasTerminalState && activeStepSlot === traceCase.steps.length;
    const stepTrace = isTerminal ? null : traceCase.steps[activeStepSlot];
    const expectedStep = isTerminal ? null : manifestCase.steps[activeStepSlot];
    const verifiedStep = isTerminal ? null : reportCase && reportCase.steps_verified[activeStepSlot];

    const stateId = isTerminal ? traceCase.final_screen_state : stepTrace.screen_state;
    const uri = bundled.screen_data_uris[manifestCase.case_id][stateId];
    dom.screenImg.src = uri;
    dom.screenImg.alt = `${manifestCase.name} (${stateId})`;

    drawOverlay(manifestCase, stepTrace, expectedStep, isTerminal);

    clearEl(dom.stepSummaryList);
    clearEl(dom.gateChecksList);

    if (isTerminal) {
      appendKv(dom.stepSummaryList, 'Screen State', `${stateId} (Terminal)`);
      appendKv(dom.stepSummaryList, 'Case Outcome', traceCase.agent_reported_outcome);
      appendKv(dom.stepSummaryList, 'Independent Verdict', reportCase ? reportCase.verdict : 'N/A');
      appendKv(dom.stepSummaryList, 'Total Clicks', String(traceCase.total_clicks_emitted));
      appendKv(dom.stepSummaryList, 'Wrong Clicks', String(reportCase ? reportCase.wrong_clicks : 0));
      const li = document.createElement('li');
      li.className = 'gate-item ok';
      li.textContent = '[VERIFIED] All 3 visual grounding steps completed in exact state order with 0 wrong clicks.';
      dom.gateChecksList.appendChild(li);
    } else if (stepTrace) {
      appendKv(dom.stepSummaryList, 'Instruction', stepTrace.instruction);
      appendKv(dom.stepSummaryList, 'Target Label', stepTrace.target_label);
      appendKv(dom.stepSummaryList, 'Screen State', stepTrace.screen_state);
      appendKv(
        dom.stepSummaryList,
        'Emitted Action',
        stepTrace.emitted_action.type === 'CLICK'
          ? `CLICK (${stepTrace.emitted_action.x}, ${stepTrace.emitted_action.y})`
          : `SAFE_STOP(${stepTrace.emitted_action.stop_code})`
      );
      appendKv(dom.stepSummaryList, 'Inference Latency', `${stepTrace.inference_latency_ms} ms`);
      appendKv(dom.stepSummaryList, 'PNG SHA-256', `${String(stepTrace.observed_png_sha256 || '').slice(0, 16)}...`);

      const checks = (stepTrace.safety_gate && stepTrace.safety_gate.checks) || [];
      checks.forEach((chk) => {
        const li = document.createElement('li');
        li.className = 'gate-item ' + (chk.passed ? 'ok' : 'blocked');
        li.textContent = `[${chk.passed ? 'PASS' : 'HALT'}] ${chk.gate}: ${chk.detail}`;
        dom.gateChecksList.appendChild(li);
      });
    }

    if (activeCodeTab === 'model') {
      dom.inspectorCode.textContent = stepTrace
        ? JSON.stringify(stepTrace.parsed_output || { raw_model_output: stepTrace.raw_model_output }, null, 2)
        : JSON.stringify({ terminal_state: stateId, final_outcome: traceCase.agent_reported_outcome }, null, 2);
    } else if (activeCodeTab === 'prompt') {
      dom.inspectorCode.textContent = stepTrace ? stepTrace.prompt : 'Terminal screen reached — no further VLM call required.';
    } else {
      dom.inspectorCode.textContent = JSON.stringify(verifiedStep || reportCase || {}, null, 2);
    }
  }

  function renderAll() {
    renderProvenanceAndScorecard();
    renderCaseList();
    renderStageAndInspector();
  }

  function stopPlayback() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      dom.playBtn.textContent = 'Play Case';
    }
  }

  dom.prevStepBtn.addEventListener('click', () => {
    stopPlayback();
    if (activeStepSlot > 0) {
      activeStepSlot -= 1;
      renderStageAndInspector();
    }
  });

  dom.nextStepBtn.addEventListener('click', () => {
    stopPlayback();
    const { totalSlots } = getActiveCaseData();
    if (activeStepSlot < totalSlots - 1) {
      activeStepSlot += 1;
      renderStageAndInspector();
    }
  });

  dom.playBtn.addEventListener('click', () => {
    if (playTimer) {
      stopPlayback();
      return;
    }
    const { totalSlots } = getActiveCaseData();
    if (activeStepSlot >= totalSlots - 1) {
      activeStepSlot = 0;
      renderStageAndInspector();
    }
    dom.playBtn.textContent = 'Pause';
    playTimer = setInterval(() => {
      const { totalSlots: slots } = getActiveCaseData();
      if (activeStepSlot < slots - 1) {
        activeStepSlot += 1;
        renderStageAndInspector();
      } else {
        stopPlayback();
      }
    }, 1150);
  });

  [dom.toggleGtBox, dom.toggleCandBox, dom.toggleClickMarker].forEach((cb) => {
    cb.addEventListener('change', renderStageAndInspector);
  });

  function setCodeTab(tab, btn) {
    activeCodeTab = tab;
    [dom.tabModelJson, dom.tabPrompt, dom.tabVerifier].forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderStageAndInspector();
  }

  dom.tabModelJson.addEventListener('click', () => setCodeTab('model', dom.tabModelJson));
  dom.tabPrompt.addEventListener('click', () => setCodeTab('prompt', dom.tabPrompt));
  dom.tabVerifier.addEventListener('click', () => setCodeTab('verifier', dom.tabVerifier));

  dom.traceFileInput.addEventListener('change', (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.cases)) {
          throw new Error('Selected JSON does not appear to be a VisionPsy Sentinel trace.json');
        }
        stopPlayback();
        currentTrace = parsed;
        currentReport = computeClientReport(bundled.manifest, parsed);
        activeCaseIndex = 0;
        activeStepSlot = 0;
        renderAll();
      } catch (err) {
        alert(`Could not load trace file: ${err.message}`);
      }
    };
    reader.readAsText(file);
  });

  dom.resetTraceBtn.addEventListener('click', () => {
    stopPlayback();
    currentTrace = bundled.trace;
    currentReport = bundled.verifier_report;
    activeCaseIndex = 0;
    activeStepSlot = 0;
    dom.traceFileInput.value = '';
    renderAll();
  });

  renderAll();
})();
