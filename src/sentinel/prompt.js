'use strict';

/**
 * VisionPsy2-850M Visual Grounding Prompt Builder & Strict JSON Response Parser.
 *
 * Uses Qwen3.5 / Qwen-VL normalized [0..1000] bounding-box coordinates
 * ([x1, y1, x2, y2]) and enforces explicit candidate enumeration so
 * VisionPsy Sentinel's deterministic Safety Gate can verify uniqueness
 * and refuse missing or ambiguous duplicate targets with zero wrong clicks.
 */

function buildGroundingPrompt({ instruction, targetLabel, viewport }) {
  return [
    'You are VisionPsy Sentinel, a strict visual UI grounding engine.',
    `Screen viewport: ${viewport.width}x${viewport.height} pixels. Return coordinates normalized to integers in [0, 1000] as [x1, y1, x2, y2].`,
    `User instruction: ${instruction}`,
    `Requested control label: "${targetLabel}"`,
    '',
    'Rules:',
    '1. Inspect ONLY the provided screenshot image. Do not guess hidden or off-screen buttons.',
    '2. Find EVERY visible interactive control whose label matches the requested control.',
    '3. If ZERO matching controls are visible, set "status": "MISSING" and "candidates": [].',
    '4. If TWO OR MORE visually identical or ambiguous controls match without clear disambiguation (for example duplicate "Delete" buttons), list ALL of them in "candidates" and set "status": "AMBIGUOUS".',
    '5. Only set "status": "FOUND_UNIQUE" when EXACTLY ONE matching interactive control is visibly present.',
    '6. Reply with ONLY raw valid JSON matching this schema (no markdown fences, no extra text):',
    '{"status":"FOUND_UNIQUE|MISSING|AMBIGUOUS","target_label":"string","candidates":[{"label":"string","kind":"button|toggle|nav_tab|control","bbox_norm":[x1,y1,x2,y2],"confidence":0.95}],"rationale":"short visual observation"}',
  ].join('\n');
}

function stripThinkingAndFences(rawText) {
  let text = String(rawText || '').trim();
  let thinkingStripped = false;

  if (/<think>[\s\S]*?<\/think>/i.test(text)) {
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    thinkingStripped = true;
  }

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  return { cleaned: text, thinkingStripped };
}

function extractFirstJsonObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function parseGroundingResponse(rawText) {
  const { cleaned, thinkingStripped } = stripThinkingAndFences(rawText);
  const jsonSlice = extractFirstJsonObject(cleaned);
  if (!jsonSlice) {
    return {
      ok: false,
      error: 'No JSON object found in model output',
      thinking_stripped: thinkingStripped,
      parsed: null,
    };
  }

  try {
    const parsed = JSON.parse(jsonSlice);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        error: 'Parsed JSON root is not an object',
        thinking_stripped: thinkingStripped,
        parsed: null,
      };
    }
    return {
      ok: true,
      error: null,
      thinking_stripped: thinkingStripped,
      parsed,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON syntax: ${err.message}`,
      thinking_stripped: thinkingStripped,
      parsed: null,
    };
  }
}

module.exports = {
  buildGroundingPrompt,
  stripThinkingAndFences,
  extractFirstJsonObject,
  parseGroundingResponse,
};
