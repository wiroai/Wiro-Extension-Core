import type { CatalogAction } from '../catalog/catalog.js';
import { isHiddenFromExtension } from '../catalog/models.js';
import { allParams, isFileParam, slotsFor } from '../gateway/gateway.js';
import type { ModelDetail } from '../types.js';
import type { SafetyBlock, SafetyGate, SafetyMode } from './types.js';

// What a run would send, as the on-device filter reads it: the texts a person
// wrote or picked, negative prompts, and the pictures and clips. Imports no
// part of the filter itself, so builds without it stay small.

export interface RunContent {
  texts: string[];
  negatives: string[];
  /** Picture, clip and other file addresses; the filter looks at the pictures and clips among them. */
  media: string[];
}

/** Parameter types that hold a number, a switch or one of the model's own choices, never free text. */
const NOT_TEXT = /^(number|integer|int|float|range|slider|checkbox|toggle|switch|boolean|bool|select|radio|color|colour|seed)$/i;
const LINK = /^(https?|data|blob):/i;

function links(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return items.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(item => LINK.test(item));
}

export function runContent(model: ModelDetail, params: Record<string, unknown>): RunContent {
  const slots = slotsFor(model);
  const media = new Set<string>();
  const skip = new Set<string>();
  for (const slot of slots.files) {
    skip.add(slot.param.id);
    if (slot.urlParam) skip.add(slot.urlParam.id);
    // Sound passes: the filter cannot hear.
    if (slot.kind === 'audio') continue;
    for (const url of [...links(params[slot.param.id]), ...(slot.urlParam ? links(params[slot.urlParam.id]) : [])]) media.add(url);
  }
  const { named } = slots;
  for (const name of ['duration', 'resolution', 'ratio', 'count', 'voice', 'language', 'sourceLanguage', 'url'] as const) {
    const param = named[name];
    if (param) skip.add(param.id);
  }
  const texts: string[] = [];
  const negatives: string[] = [];
  for (const param of allParams(model)) {
    const value = params[param.id];
    if (skip.has(param.id) || typeof value !== 'string' || !value.trim()) continue;
    if (param.id === named.negativePrompt?.id) negatives.push(value);
    else if (param.id === named.prompt?.id) texts.push(value);
    else if (isFileParam(param) || param.options.length > 0 || NOT_TEXT.test(param.type)) continue;
    // A field that holds only a link is a file the model fetches.
    else if (!/\s/.test(value.trim()) && links(value).length > 0) links(value).forEach(url => media.add(url));
    else texts.push(value);
  }
  return { texts, negatives, media: [...media] };
}

const READ_CATEGORIES = new Set(['translate', 'text-to-speech', 'ocr', 'speech-to-text']);
const CHAT_CATEGORIES = new Set(['chat', 'partner-llm', 'llm', 'rag', 'image-to-text', 'video-to-text']);

type ActionLike = Pick<CatalogAction, 'categories' | 'safety'>;

/** How the filter reads a run's texts: page text that is only read, a question for a text model, or a prompt. */
export function runMode(action: ActionLike, content: RunContent): SafetyMode {
  if (action.safety === 'read') return 'read';
  if (action.categories.length > 0 && action.categories.every(category => READ_CATEGORIES.has(category))) return 'read';
  if (action.categories.some(category => CHAT_CATEGORIES.has(category))) return 'chat';
  return content.media.length > 0 ? 'edit' : 'generate';
}

/**
 * The words a person wrote themselves in a run that only reads page text: an
 * instruction added to the selection, or a text of their own to translate or
 * read aloud. They are held to the chat rules; the page's own text keeps the
 * read rules, so news and history still pass.
 */
export function ownWords(content: RunContent, pageText: string | undefined): string[] {
  const page = pageText?.trim();
  return content.texts
    .map(text => (page && text.includes(page) ? text.split(page).join(' ') : text).trim())
    .filter(text => /[\p{L}\p{N}]/u.test(text));
}

/** How the filter reads a run's text results: a text model's answer is held to the chat rules. */
export function outputMode(action: ActionLike): SafetyMode {
  if (action.categories.some(category => CHAT_CATEGORIES.has(category))) return 'chat';
  return runMode(action, { texts: [], negatives: [], media: [] }) === 'read' ? 'read' : 'chat';
}

/** The first reason to refuse this run, or undefined when it may go. */
export async function screenRun(gate: SafetyGate, model: ModelDetail, content: RunContent, mode: SafetyMode): Promise<SafetyBlock | undefined> {
  if (isHiddenFromExtension(model)) return { category: 'sexual', reason: 'a model the extension never lists' };
  for (const text of content.negatives) {
    const block = gate.checkNegative(text);
    if (block) return block;
  }
  for (const text of content.texts) {
    const block = await gate.checkText(text, mode);
    if (block) return block;
  }
  for (const url of content.media) {
    const block = await gate.checkMedia(url);
    if (block) return block;
  }
  return undefined;
}

/** A run that only reads page text, with the person's own words checked as a chat. */
export async function screenReading(gate: SafetyGate, model: ModelDetail, content: RunContent, pageText: string | undefined): Promise<SafetyBlock | undefined> {
  const block = await screenRun(gate, model, content, 'read');
  if (block) return block;
  for (const text of ownWords(content, pageText)) {
    const own = await gate.checkText(text, 'chat');
    if (own) return own;
  }
  return undefined;
}
