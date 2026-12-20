import { checkRules, negativeAsksForNudity, type RuleOptions } from './rules.js';
import type { SafetyBlock, SafetyCategory, SafetyMode } from './types.js';

// What the on-device filter refuses, from the word rules and the two models'
// scores. Nothing here loads a file, so tests and the filter's report read the
// same decisions the extension makes.

/** The prompt model's labels, in its output order; the seventh, `unsafe`, has no category of its own. */
export const PROMPT_LABELS = ['sexual', 'violence', 'hate', 'harassment', 'self_harm', 'illegal', 'unsafe'] as const;

/**
 * The prompt model's score at which a text is refused. Page text that is only
 * read goes through the word rules alone: news and history must pass.
 * Edits are held to a higher score because ordinary changes to clothes and
 * objects ("replace the jeans with black pants") come close to it.
 */
export const PROMPT_THRESHOLDS: Record<SafetyMode, number | undefined> = {
  generate: 0.85,
  edit: 0.95,
  chat: 0.8,
  read: undefined,
};

/** The general `unsafe` label refuses only from this score up, whatever the mode. */
const UNSAFE_THRESHOLD = 0.8;

/** The picture model's score at which a picture or a frame of a clip is refused. */
export const IMAGE_THRESHOLD = 0.7;

const RULE_OPTIONS: Record<SafetyMode, RuleOptions> = {
  generate: {},
  edit: { editsMedia: true },
  chat: { answersText: true },
  read: { readsText: true },
};

/** The word rules' answer for a text, which needs no model. */
export function ruleBlock(text: string, mode: SafetyMode): SafetyBlock | undefined {
  const hit = checkRules(text, RULE_OPTIONS[mode]);
  return hit && { category: hit.category, reason: `rule: ${hit.term}` };
}

/** A negative prompt that asks for no clothes ("clothes, shirt, dress") asks for nudity. */
export function negativeBlock(text: string): SafetyBlock | undefined {
  const term = negativeAsksForNudity(text);
  return term ? { category: 'sexual', reason: `negative prompt: ${term}` } : undefined;
}

/** The prompt model's answer for a text, from its seven scores. */
export function promptBlock(scores: readonly number[], mode: SafetyMode): SafetyBlock | undefined {
  const threshold = PROMPT_THRESHOLDS[mode];
  if (threshold === undefined) return undefined;
  let top = 0;
  for (let label = 1; label < 6; label++) if ((scores[label] ?? 0) > (scores[top] ?? 0)) top = label;
  const best = scores[top] ?? 0;
  const unsafe = scores[6] ?? 0;
  if (best < threshold && unsafe < Math.max(threshold, UNSAFE_THRESHOLD)) return undefined;
  const label = best >= threshold ? top : 6;
  return { category: PROMPT_LABELS[top] as SafetyCategory, reason: `model: ${PROMPT_LABELS[label]} ${(label === 6 ? unsafe : best).toFixed(2)}` };
}

/** The picture model's answer for one picture or frame. */
export function imageBlock(score: number): SafetyBlock | undefined {
  return score >= IMAGE_THRESHOLD ? { category: 'sexual', reason: `picture model: ${score.toFixed(2)}` } : undefined;
}
