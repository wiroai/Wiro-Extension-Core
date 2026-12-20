import type { TaskOutput } from '../types.js';

// The on-device content filter as the panel sees it. Types only: a build
// without the filter (Chrome, Firefox) bundles none of its code.

export type SafetyCategory = 'sexual' | 'minor' | 'violence' | 'self_harm' | 'hate' | 'harassment' | 'illegal';

/**
 * What a text is for, which decides how strict the filter is with it.
 * - generate: a prompt for a new picture, clip, song or voice.
 * - edit: a prompt that changes a picture or clip someone gave.
 * - chat: a question or instruction for a text model, and a text model's answer.
 * - read: page text that is only translated, read aloud or summed up, and what comes back.
 */
export type SafetyMode = 'generate' | 'edit' | 'chat' | 'read';

export interface SafetyBlock {
  /** `unchecked`: the filter could not look (the file did not load or decode), so it refused. */
  category: SafetyCategory | 'unchecked';
  /** What decided it, for tests and the filter's report. Never shown to the person. */
  reason: string;
}

export interface SafetyGate {
  /** A prompt, question or other text the person wrote or picked. */
  checkText(text: string, mode: SafetyMode): Promise<SafetyBlock | undefined>;
  /** A negative prompt: one that asks for no clothes asks for nudity. */
  checkNegative(text: string): SafetyBlock | undefined;
  /** A picture or clip a run would send: fetched, decoded and looked at here. Audio and documents pass. */
  checkMedia(url: string): Promise<SafetyBlock | undefined>;
  /** A result, before it shows. Audio and other files pass: the filter cannot hear. */
  checkOutput(output: TaskOutput, mode: SafetyMode): Promise<SafetyBlock | undefined>;
  /**
   * Counts a refused run. Several in a short time pause runs for a while;
   * this answers how long is left, in milliseconds (0: runs may go on).
   */
  noteBlock(): Promise<number>;
  /** Milliseconds left of a pause after repeated refusals; 0 when runs may go on. */
  pausedFor(): Promise<number>;
}
