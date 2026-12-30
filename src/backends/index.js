'use strict';

const { OpenAIVisionBackend } = require('./openai_vision');
const { HFTransformersBackend } = require('./hf_transformers');
const { OracleSimBackend } = require('./oracle_sim');

function createBackend(name, options = {}) {
  const key = String(name || 'oracle-sim').toLowerCase();
  if (key === 'openai-vision') return new OpenAIVisionBackend(options);
  if (key === 'hf-transformers') return new HFTransformersBackend(options);
  if (key === 'oracle-sim') return new OracleSimBackend(options);
  throw new Error(`Unknown backend "${name}". Supported backends: openai-vision, hf-transformers, oracle-sim`);
}

module.exports = {
  createBackend,
  OpenAIVisionBackend,
  HFTransformersBackend,
  OracleSimBackend,
};
