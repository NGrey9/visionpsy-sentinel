'use strict';

const fs = require('node:fs');
const { performance } = require('node:perf_hooks');

/**
 * Real OpenAI-Compatible Vision Backend for QVAC VisionPsy2-850M.
 *
 * Compatible with BOTH:
 *   - llama.cpp (`llama-server --jinja --chat-template-kwargs '{"enable_thinking":false}' --port 8080`)
 *   - vLLM (`vllm serve qvac/VisionPsy2-850M --port 8000`)
 *
 * Follows Tether's official VisionPsy2 wire protocol:
 *   1. Image URL (base64 PNG data URI) placed BEFORE text in user message content.
 *   2. Non-thinking mode explicitly requested via `chat_template_kwargs: { enable_thinking: false }`.
 *   3. Greedy deterministic decoding (`temperature: 0`).
 */

class OpenAIVisionBackend {
  constructor(options = {}) {
    this.id = 'openai-vision';
    this.backendMode = 'live-model';
    this.isLiveModel = true;
    this.baseUrl = (options.baseUrl || process.env.VISIONPSY_BASE_URL || 'http://127.0.0.1:8080/v1').replace(/\/+$/, '');
    this.model = options.model || process.env.VISIONPSY_MODEL || 'visionpsy2-850m';
    this.apiKey = options.apiKey || process.env.VISIONPSY_API_KEY || process.env.OPENAI_API_KEY || 'EMPTY';
    this.maxTokens = options.maxTokens || 384;
    this.timeoutMs = options.timeoutMs || 60000;
  }

  getMetadata() {
    return {
      backend_id: this.id,
      backend_mode: this.backendMode,
      is_live_model: this.isLiveModel,
      model: this.model,
      endpoint: `${this.baseUrl}/chat/completions`,
      provenance_notice: `Live OpenAI-compatible VisionPsy2 endpoint (${this.model} @ ${this.baseUrl}).`,
    };
  }

  buildRequestBody(imagePath, prompt) {
    const imgBuf = fs.readFileSync(imagePath);
    const dataUri = `data:image/png;base64,${imgBuf.toString('base64')}`;

    return {
      model: this.model,
      messages: [
        {
          role: 'user',
          content: [
            // VisionPsy2 requires image BEFORE text in the user turn
            { type: 'image_url', image_url: { url: dataUri } },
            { type: 'text', text: prompt },
          ],
        },
      ],
      temperature: 0,
      max_tokens: this.maxTokens,
      chat_template_kwargs: { enable_thinking: false },
    };
  }

  async infer({ imagePath, prompt }) {
    const t0 = performance.now();
    const url = `${this.baseUrl}/chat/completions`;
    const body = this.buildRequestBody(imagePath, prompt);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response;
    let payload;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawBody = await response.text();
      if (!response.ok) {
        throw new Error(`OpenAI-vision endpoint HTTP ${response.status}: ${rawBody.slice(0, 300)}`);
      }
      payload = JSON.parse(rawBody);
    } finally {
      clearTimeout(timer);
    }

    const choice = payload && Array.isArray(payload.choices) ? payload.choices[0] : null;
    const message = choice && choice.message ? choice.message : null;
    const content = message && typeof message.content === 'string' ? message.content : '';
    const reasoningContent = message && typeof message.reasoning_content === 'string' ? message.reasoning_content : '';

    if (!content.trim() && reasoningContent.trim()) {
      throw new Error(
        'VisionPsy2 server returned empty content with non-empty reasoning_content. ' +
          'Start llama-server with --jinja --chat-template-kwargs \'{"enable_thinking":false}\' to disable thinking mode.'
      );
    }

    const latencyMs = Number((performance.now() - t0).toFixed(2));
    return {
      raw_text: content,
      latency_ms: latencyMs,
      usage: payload.usage || null,
      model: payload.model || this.model,
    };
  }

  async close() {
    // Stateless HTTP client; nothing to dispose.
  }
}

module.exports = {
  OpenAIVisionBackend,
};
