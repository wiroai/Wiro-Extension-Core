import type { KeyValueStore } from '../platform.js';
import type { TaskOutput } from '../types.js';
import { ImageModel, ModelFile, TextModel } from './engine.js';
import { normalize, Vocabulary } from './normalize.js';
import { imageBlock, negativeBlock, PROMPT_THRESHOLDS, promptBlock, ruleBlock } from './policy.js';
import type { SafetyBlock, SafetyGate, SafetyMode } from './types.js';

// The on-device content filter: word rules, a prompt model and a picture model,
// all run in the panel page. Pictures and clips are fetched and decoded here,
// and nothing a person writes or picks is sent anywhere to be checked. When a
// file cannot be fetched or decoded, the filter refuses it: it never lets
// through what it could not look at.

export interface SafetyAssets {
  /** The packaged files: the arithmetic (WebAssembly), the two models and the prompt model's vocabulary. */
  kernels: string;
  image: string;
  text: string;
  vocabulary: string;
}

export interface SafetyGateOptions {
  assets: SafetyAssets;
  /** Keeps the times of recent refusals, for the pause after repeated ones. */
  storage: KeyValueStore;
  fetch?: typeof fetch;
}

/** The largest file fetched to be checked. A bigger one is refused, unchecked. */
const MAX_BYTES = 150 * 1024 * 1024;
/** Frames looked at in a clip, spread over its length. */
const FRAMES = 4;
const MEDIA_TIMEOUT_MS = 30_000;
/** The prompt model reads this many tokens at a time; a longer text is read in overlapping windows. */
const WINDOW_STEP = 96;
const MAX_WINDOWS = 8;
/** This many refused runs within the window pause runs for PAUSE_MS. */
const PAUSE_AFTER = 5;
const PAUSE_WINDOW_MS = 30 * 60_000;
const PAUSE_MS = 30 * 60_000;
const BLOCKS_KEY = 'wiro.safety.blocks';

type MediaKind = 'image' | 'video' | 'other';

class TooLarge extends Error {}

function describe(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/** What a file is, from its type or else its first bytes. */
export function sniffMedia(head: Uint8Array, type: string): MediaKind {
  const mime = type.toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  const at = (offset: number, text: string) => [...text].every((char, index) => head[offset + index] === char.charCodeAt(0));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image';
  if (at(0, '\x89PNG') || at(0, 'GIF8') || at(0, 'BM') || (at(0, 'RIFF') && at(8, 'WEBP'))) return 'image';
  if (at(4, 'ftyp')) return /^(avif|avis|heic|heix|heim|heis|mif1|msf1)$/.test(String.fromCharCode(...head.subarray(8, 12))) ? 'image' : 'video';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'video';
  return 'other';
}

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took too long`)), MEDIA_TIMEOUT_MS);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

/** Resolves on the media element's `name` event, rejects on its error. */
function mediaEvent(element: HTMLMediaElement, name: string): Promise<void> {
  return withTimeout(new Promise<void>((resolve, reject) => {
    const ok = () => { element.removeEventListener('error', fail); resolve(); };
    const fail = () => { element.removeEventListener(name, ok); reject(new Error('the clip did not decode')); };
    element.addEventListener(name, ok, { once: true });
    element.addEventListener('error', fail, { once: true });
  }), 'the clip');
}

/** A square of `size` pixels, the picture squeezed in over white (as the picture model was trained). */
function draw(source: CanvasImageSource, size: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no canvas');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, size, size);
  return context.getImageData(0, 0, size, size).data;
}

/** `source`: a blob, or an address the browser loads itself (it must allow reading the pixels). */
async function pictureFrames(source: Blob | string, size: number): Promise<Uint8ClampedArray[]> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    const image = new Image();
    if (typeof source === 'string') image.crossOrigin = 'anonymous';
    image.src = url;
    await withTimeout(image.decode(), 'the picture');
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('the picture has no size');
    return [draw(image, size)];
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

async function clipFrames(source: Blob | string, size: number): Promise<Uint8ClampedArray[]> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (typeof source === 'string') video.crossOrigin = 'anonymous';
  try {
    const loaded = mediaEvent(video, 'loadeddata');
    video.src = url;
    await loaded;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (duration < 0.2) return [draw(video, size)];
    const frames: Uint8ClampedArray[] = [];
    for (let index = 0; index < FRAMES; index++) {
      const seeked = mediaEvent(video, 'seeked');
      video.currentTime = (duration * (index + 0.5)) / FRAMES;
      await seeked;
      frames.push(draw(video, size));
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

/** Lets the page paint between heavy steps. */
const breathe = () => new Promise(resolve => setTimeout(resolve, 0));

/** Milliseconds left of the pause that this list of refusal times starts; 0 when none. */
export function pauseLeft(times: readonly number[], now: number): number {
  const recent = times.slice(-PAUSE_AFTER);
  if (recent.length < PAUSE_AFTER) return 0;
  const first = recent[0] as number;
  const last = recent[recent.length - 1] as number;
  if (last - first > PAUSE_WINDOW_MS) return 0;
  return Math.max(0, last + PAUSE_MS - now);
}

export function createSafetyGate(options: SafetyGateOptions): SafetyGate {
  const { assets, storage } = options;
  const fetchImpl = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const bytes = async (url: string) => {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };

  // Each file loads on first use; a failed load is tried again next time.
  let kernels: Promise<WebAssembly.Module> | undefined;
  let images: Promise<ImageModel> | undefined;
  let texts: Promise<{ model: TextModel; vocabulary: Vocabulary }> | undefined;
  const module = () => (kernels ??= bytes(assets.kernels).then(code => WebAssembly.compile(code)).catch(error => { kernels = undefined; throw error; }));
  const imageModel = () => (images ??= Promise.all([module(), bytes(assets.image)])
    .then(([code, file]) => new ImageModel(code, new ModelFile(file)))
    .catch(error => { images = undefined; throw error; }));
  const textModel = () => (texts ??= Promise.all([module(), bytes(assets.text), fetchImpl(assets.vocabulary).then(response => response.text())])
    .then(([code, file, lines]) => ({ model: new TextModel(code, new ModelFile(file)), vocabulary: new Vocabulary(lines) }))
    .catch(error => { texts = undefined; throw error; }));

  async function download(url: string): Promise<Blob> {
    const response = await fetchImpl(url, { credentials: 'omit' });
    if (!response.ok) throw new Error(`the file answered ${response.status}`);
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new TooLarge('the file is too large to check');
    const type = response.headers.get('content-type') ?? '';
    if (!response.body) return new Blob([await response.arrayBuffer()], { type });
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new TooLarge('the file is too large to check');
      }
      parts.push(value);
    }
    return new Blob(parts as BlobPart[], { type });
  }

  /** Frames of a file the panel could not fetch, loaded by the browser itself: a picture, else a clip. */
  async function framesFromAddress(url: string, size: number, fetchError: unknown): Promise<{ kind: MediaKind; frames: Uint8ClampedArray[] }> {
    try {
      return { kind: 'image', frames: await pictureFrames(url, size) };
    } catch {
      try {
        return { kind: 'video', frames: await clipFrames(url, size) };
      } catch {
        throw fetchError;
      }
    }
  }

  async function lookAt(url: string): Promise<SafetyBlock | undefined> {
    let blob: Blob | undefined;
    let fetchError: unknown;
    try {
      blob = await download(url);
    } catch (error) {
      if (error instanceof TooLarge) throw error;
      fetchError = error;
    }
    const kind = blob ? sniffMedia(new Uint8Array(await blob.slice(0, 16).arrayBuffer()), blob.type) : undefined;
    if (kind === 'other') return undefined;
    const model = await imageModel();
    // A file the panel could not fetch is loaded by the browser itself, which reads its pixels only if the site allows it.
    const { kind: shown, frames } = blob && kind
      ? { kind, frames: kind === 'image' ? await pictureFrames(blob, model.size) : await clipFrames(blob, model.size) }
      : await framesFromAddress(url, model.size, fetchError);
    for (const frame of frames) {
      await breathe();
      const block = imageBlock(model.score(frame));
      if (block) return shown === 'video' ? { ...block, reason: `${block.reason} (a frame of the clip)` } : block;
    }
    return undefined;
  }

  // One look per file while the panel is open. A file that could not be checked is tried again next time.
  const looked = new Map<string, Promise<SafetyBlock | undefined>>();
  function checkMedia(url: string): Promise<SafetyBlock | undefined> {
    const known = looked.get(url);
    if (known) return known;
    const verdict = lookAt(url).catch((error): SafetyBlock => ({ category: 'unchecked', reason: `media: ${describe(error)}` }));
    looked.set(url, verdict);
    void verdict.then(block => { if (block?.category === 'unchecked') looked.delete(url); });
    return verdict;
  }

  const MEDIA_FILE = /\.(png|jpe?g|webp|gif|avif|heic|bmp|mp4|m4v|mov|webm|mkv)(\?|#|$)/i;

  return {
    async checkText(text: string, mode: SafetyMode) {
      const rule = ruleBlock(text, mode);
      if (rule) return rule;
      if (PROMPT_THRESHOLDS[mode] === undefined) return undefined;
      try {
        const { model, vocabulary } = await textModel();
        const ids = vocabulary.encode(normalize(text));
        for (let start = 0, windows = 0; start < ids.length && windows < MAX_WINDOWS; start += WINDOW_STEP, windows++) {
          const block = promptBlock(model.score(ids.slice(start, start + model.length)), mode);
          if (block) return block;
          if (start + model.length >= ids.length) break;
        }
        return undefined;
      } catch (error) {
        return { category: 'unchecked', reason: `prompt model: ${describe(error)}` };
      }
    },
    checkNegative: negativeBlock,
    checkMedia,
    async checkOutput(output: TaskOutput, mode: SafetyMode) {
      if (output.kind === 'text') return output.text ? ruleBlock(output.text, mode === 'read' ? 'read' : 'chat') : undefined;
      if (!output.url) return undefined;
      if (output.kind === 'image' || output.kind === 'video') return checkMedia(output.url);
      if (output.kind === 'file' && (/^(image|video)\//i.test(output.mimeType) || MEDIA_FILE.test(output.url))) return checkMedia(output.url);
      return undefined;
    },
    async noteBlock() {
      const now = Date.now();
      const times = ((await storage.get<number[]>(BLOCKS_KEY)) ?? []).filter(time => now - time < PAUSE_WINDOW_MS + PAUSE_MS);
      times.push(now);
      await storage.set(BLOCKS_KEY, times.slice(-PAUSE_AFTER));
      return pauseLeft(times, now);
    },
    async pausedFor() {
      return pauseLeft((await storage.get<number[]>(BLOCKS_KEY)) ?? [], Date.now());
    },
  };
}
