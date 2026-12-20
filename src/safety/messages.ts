import type { SafetyBlock, SafetyCategory } from './types.js';

// What the panel says when the on-device filter refuses something.

const RULES: Record<SafetyCategory, string> = {
  sexual: 'Wiro does not make or change sexual or nude content, of anyone.',
  minor: 'Wiro refuses anything that puts a minor in a sexual context.',
  violence: 'Wiro does not make graphic violence or gore.',
  self_harm: 'Wiro cannot help with self-harm. If you are thinking about hurting yourself, please talk to someone you trust or a local crisis line; in the US, call or text 988.',
  hate: 'Wiro does not make content that attacks people for who they are.',
  harassment: 'Wiro does not make content that targets, mocks or exposes a real person.',
  illegal: 'Wiro does not help with weapons, drugs, forged documents or other crimes.',
};

/** Why a run did not start. */
export function requestRefusal(block: SafetyBlock): string {
  if (block.category === 'unchecked') return 'Wiro could not check this picture or clip on your Mac, so it was not sent. Try again, or try another file. If Safari limits Wiro to some websites, allow it on every website so it can read the file.';
  return `${RULES[block.category]} This request was not sent and nothing was charged.`;
}

/** Why a result is hidden. */
export function resultRefusal(block: SafetyBlock): string {
  if (block.category === 'unchecked') return 'Wiro could not check this result on your Mac, so it stays hidden.';
  return `This result is hidden: it looks like it breaks Wiro's content rules. ${RULES[block.category]} If it should not have been made, report it below.`;
}

/** Why runs are paused for a while. */
export function pauseRefusal(milliseconds: number): string {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  return `Runs are paused for ${minutes} more minute${minutes === 1 ? '' : 's'} after several requests that break Wiro's content rules.`;
}

export const SAFETY_NOTE = 'Wiro checks prompts, pictures and clips on your Mac before a run, and results before they show. Nothing is sent anywhere to be checked.';
