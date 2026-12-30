'use strict';

const path = require('node:path');

/**
 * Stateful Synthetic Desktop UI Environment for Track 02 Benchmark Execution.
 *
 * Isolates ground truth from the agent:
 *   - Agent receives ONLY screen image paths, viewport dimensions, and step instructions.
 *   - Agent NEVER receives expected_bbox, expected_element_id, or expected_stop_code.
 *   - Clicking a pixel coordinate resolves purely against rendered interactive elements
 *     on the active screen and updates the simulated UI state accordingly.
 */

function pointInBox(x, y, box) {
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

class SyntheticUIEnvironment {
  constructor(caseSpec, viewport, repoRoot) {
    this._caseSpec = caseSpec;
    this._viewport = viewport;
    this._repoRoot = repoRoot;
    this._stepIndex = 0;
    this._currentState = caseSpec.steps[0].screen_state;
    this._finished = false;
    this._halted = false;
    this._clickHistory = [];
  }

  isDone() {
    return this._finished || this._halted || this._stepIndex >= this._caseSpec.steps.length;
  }

  getCurrentState() {
    return this._currentState;
  }

  getObservation() {
    const step = this._caseSpec.steps[this._stepIndex];
    const screen = this._caseSpec.screens[this._currentState];
    return {
      step_index: step.step_index,
      screen_state: this._currentState,
      screen_title: screen.title,
      png_path_abs: path.resolve(this._repoRoot, screen.png_path),
      png_path_rel: screen.png_path,
      svg_path_rel: screen.svg_path,
      png_sha256: screen.png_sha256,
      instruction: step.instruction,
      target_label: step.target_label,
      viewport: this._viewport,
    };
  }

  applyClick(x, y) {
    const step = this._caseSpec.steps[this._stepIndex];
    const screen = this._caseSpec.screens[this._currentState];

    let hitElement = null;
    for (const el of Object.values(screen.interactive_elements)) {
      if (pointInBox(x, y, el.bbox)) {
        hitElement = el;
        break;
      }
    }

    const prevState = this._currentState;
    let transitioned = false;

    // Advance synthetic app state only if clicked control triggers the next UI screen
    if (
      step.expected_action === 'CLICK' &&
      hitElement &&
      step.expected_element_id &&
      hitElement.id === step.expected_element_id
    ) {
      this._currentState = step.next_state;
      this._stepIndex += 1;
      transitioned = true;
      if (this._stepIndex >= this._caseSpec.steps.length) {
        this._finished = true;
      }
    } else {
      // Wrong click or click on a non-advancing / safe-stop screen halts episode safely
      this._halted = true;
    }

    const record = {
      step_index: step.step_index,
      x,
      y,
      hit_element_id: hitElement ? hitElement.id : null,
      hit_label: hitElement ? hitElement.label : null,
      prev_state: prevState,
      new_state: this._currentState,
      state_changed: transitioned,
    };
    this._clickHistory.push(record);
    return record;
  }

  recordSafeStop() {
    this._halted = true;
    return {
      prev_state: this._currentState,
      new_state: this._currentState,
      state_changed: false,
    };
  }

  getClickHistory() {
    return this._clickHistory.slice();
  }
}

module.exports = {
  SyntheticUIEnvironment,
  pointInBox,
};
