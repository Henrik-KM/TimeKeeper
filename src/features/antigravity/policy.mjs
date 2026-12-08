import {
  DEFAULT_CLAUDE_POLICY,
  getClaudeModelFamily
} from '../claude/policy.mjs';
import { DEFAULT_CODEX_FOCUS_POLICY } from '../codex/policy.mjs';

const codex = DEFAULT_CODEX_FOCUS_POLICY.modelBaseFactors;
const claude = DEFAULT_CLAUDE_POLICY.modelFactors;

const models = {
  'gemini-4-carbon': ['Gemini 4 Carbon', codex.astra],
  'gemini-4-neon': ['Gemini 4 Neon', codex.sol],
  'gemini-4-argon': ['Gemini 4 Argon', codex.terra],
  'gemini-4-hydrogen': ['Gemini 4 Hydrogen', codex.luna],
  'gemini-pro': ['Gemini Pro', codex.sol],
  'gemini-flash': ['Gemini Flash', codex.terra],
  'gemini-flash-lite': ['Gemini Flash-Lite', codex.luna],
  'claude-fable': ['Claude Fable', claude.fable],
  'claude-opus': ['Claude Opus', claude.opus],
  'claude-sonnet': ['Claude Sonnet', claude.sonnet],
  'claude-haiku': ['Claude Haiku', claude.haiku],
  claude: ['Claude', claude.unknown],
  'gpt-astra': ['GPT Astra', codex.astra],
  'gpt-sol': ['GPT Sol', codex.sol],
  'gpt-terra': ['GPT Terra', codex.terra],
  'gpt-luna': ['GPT Luna', codex.luna],
  gpt: ['GPT', DEFAULT_CODEX_FOCUS_POLICY.defaultFactor],
  unknown: ['Unknown model', DEFAULT_CODEX_FOCUS_POLICY.defaultFactor]
};

export const ANTIGRAVITY_FOCUS_POLICY = Object.freeze({
  version: 2,
  modelFactors: Object.freeze(
    Object.fromEntries(
      Object.entries(models).map(([key, [, factor]]) => [key, Number(factor)])
    )
  )
});

export function getAntigravityModelLabel(model) {
  return Object.hasOwn(models, model) ? models[model][0] : models.unknown[0];
}

export function normalizeAntigravityModel(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const parts = name.split(/[^a-z0-9.]+/);
  if (parts.includes('gemini')) {
    if (parts.includes('orchestrator')) return '';
    for (const tier of ['carbon', 'neon', 'argon', 'hydrogen']) {
      if (parts.includes(tier)) return 'gemini-4-' + tier;
    }
    if (parts.includes('flash')) {
      return parts.includes('lite') ? 'gemini-flash-lite' : 'gemini-flash';
    }
    if (parts.includes('pro')) return 'gemini-pro';
  }
  if (parts.includes('claude')) {
    const family = getClaudeModelFamily(name);
    return family === 'unknown' ? 'claude' : 'claude-' + family;
  }
  if (parts.includes('gpt')) {
    const family = Object.keys(codex).find((key) => parts.includes(key));
    return family ? 'gpt-' + family : 'gpt';
  }
  return '';
}

/** @param {{ model: string, wallMs: number }[]} modelBreakdown */
export function summarizeAntigravityFocus(modelBreakdown) {
  let wallMs = 0;
  let weighted = 0;
  for (const row of modelBreakdown) {
    const factor = ANTIGRAVITY_FOCUS_POLICY.modelFactors[row.model];
    wallMs += row.wallMs;
    weighted += row.wallMs * Math.round(factor * 10000);
  }
  return {
    wallSeconds: Math.floor(wallMs / 1000),
    effectiveSeconds: Math.floor(weighted / 10000000)
  };
}
