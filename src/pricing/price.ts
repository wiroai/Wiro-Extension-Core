import type { ModelDetail, ModelParameter, ModelSummary, PriceRow } from '../types.js';
import { formatRate, formatUsd, inUnit } from './money.js';

export { formatUsd } from './money.js';

// The price shown before a run, worked out the way Wiro bills it and worded the
// way wiro.ai shows it.
//
// - The row: Wiro bills with the first row whose values all match the run's
//   settings. When any row counts files (QUANTITY:n), it bills with the valid
//   row that has the highest total count at or below what the run sends.
// - The charge per method: per-run is the price, per-output-file the price per
//   output file, with the row's priceInput added for each input image,
//   per-input-character per prompt character,
//   per-input-audio-second and per-input-video-second per second of input audio
//   or video (each input at most the row's maxSeconds), per-output-video-second
//   per second of output video, per-output-megapixel per 1024 x 1024 block, and
//   a run that matches no row, or a row whose method Wiro does not bill by, is
//   billed for its run time.
// - The sentence follows the model page on wiro.ai: a row's note, when it has
//   one, is shown instead of the sentence, and a discount shows the list price
//   struck through beside the new one.
//
// For a model without price rows, the quote reads the price summary
// (wiro/pricing-text.ts). A build sold through an app store shows every amount
// in credits (money.ts), Wiro's own notes too.

export interface PriceOption {
  /** "Resolution: 768P", "Input Image: Yes"; empty for a row that always applies. */
  conditions: string[];
  /** "$0.20 / run". */
  price: string;
  note?: string;
  /** The option these settings use. */
  current: boolean;
}

export interface PriceQuote {
  /** The price for these settings after any discount, when it is known up front. */
  amount?: number;
  /** True when the amount is an estimate or a starting price. */
  approximate: boolean;
  /** Short text for the button: "$0.20", "about $0.02", "from $0.10", "Free". */
  label: string;
  /** The line under the price: the row's note, or the model page's sentence. */
  note?: string;
  /** The caller's discount on this model, in percent. */
  discountPercent?: number;
  /** The list price before the discount, shown struck through. */
  listAmount?: number;
  listLabel?: string;
  /** Every price option, when the price depends on the settings. */
  options?: PriceOption[];
}

export interface QuoteContext {
  /** Characters of the prompt, for per-character prices. */
  promptChars?: number;
  /** Seconds of the input audio or video, when known. */
  mediaSeconds?: number;
}

const RUN_TIME = 'No fixed price for these settings. The charge follows the run time.';
const VARIES = 'Total cost varies with the run time.';
const PIXEL_BLOCK = '1024 x 1024';

function positive(value: unknown): number | undefined {
  const amount = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

/** What is left of the list price after the caller's discount: 1 without one, 0 when the model is free. */
function offerScale(model: ModelSummary): number {
  const percent = positive(model.discountPercent);
  return percent === undefined || percent > 100 ? 1 : 1 - percent / 100;
}

/** The price line of a model with the caller's discount taken off every amount in it. */
export function offerPricing(model: ModelSummary): string | undefined {
  const scale = offerScale(model);
  if (scale === 1) return model.pricing;
  return model.pricing?.replace(/\$\s?(\d[\d,]*(?:\.\d+)?(?:e-?\d+)?)/gi, (_, value: string) =>
    `$${(Number(value.replace(/,/g, '')) * scale).toFixed(12).replace(/\.?0+$/, '')}`);
}

/**
 * A sortable price for list ordering, after the caller's discount. Fixed prices
 * sort by their first amount; prices set when the run ends or billed by run time
 * sort by their estimate, or last when they have none (the rates in their notes
 * are not run prices).
 */
export function priceSortKey(model: ModelSummary): number {
  const scale = offerScale(model);
  return scale === 0 ? 0 : listSortKey(model) * scale;
}

function listSortKey(model: ModelSummary): number {
  const text = model.pricing ?? '';
  const estimate = typeof model.estimatedCostUsd === 'number' ? model.estimatedCostUsd : undefined;
  if (/^set when the run ends|^per second of run time|turn by turn|live session|^no fixed price/i.test(text)) {
    const listed = /listed estimate \$([0-9.]+)/i.exec(text);
    return listed ? Number(listed[1]) : (estimate ?? Number.POSITIVE_INFINITY);
  }
  const match = /\$\s*([0-9]*\.?[0-9]+(?:e-?\d+)?)/i.exec(text);
  if (match) return Number(match[1]);
  return estimate ?? Number.POSITIVE_INFINITY;
}

export function isLiveModel(model: ModelSummary): boolean {
  return /turn by turn|live session/i.test(model.pricing ?? '');
}

/** The price line of a model after the caller's discount, made short for list rows. */
export function shortPricing(model: ModelSummary): string {
  const scale = offerScale(model);
  if (scale === 0) return 'free';
  const estimate = model.estimatedCostUsd;
  return inUnit(shortLine({ ...model, pricing: offerPricing(model), estimatedCostUsd: typeof estimate === 'number' ? estimate * scale : estimate }));
}

function shortLine(model: ModelSummary): string {
  const text = (model.pricing ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return typeof model.estimatedCostUsd === 'number' ? `about ${formatUsd(model.estimatedCostUsd)}` : 'price on Wiro';
  const withImages = /^\$([0-9.]+(?:e-?\d+)?) \/ per output file, plus \$/i.exec(text);
  if (withImages) return `from ${formatUsd(Number(withImages[1]))} / output`;
  if (/^\$0 \/ per (run|output file)\b/i.test(text)) return 'free';
  if (/^per second of run time|^no fixed price/i.test(text)) return 'by run time';
  if (/^set when the run ends/i.test(text)) {
    const estimate = /listed estimate \$([0-9.]+)/i.exec(text);
    return estimate ? `about ${formatUsd(Number(estimate[1]))}` : 'set when it ends';
  }
  if (isLiveModel(model)) return 'live, per turn';
  const estimated = /^~\$([0-9.]+) per run/i.exec(text);
  if (estimated) return `about ${formatUsd(Number(estimated[1]))}`;
  const rate = /^\$([0-9.]+(?:e-?\d+)?) per second of run time/i.exec(text);
  if (rate) return `${formatRate(Number(rate[1]))} / second`;
  const range = RANGE.exec(text);
  if (range) {
    const unit = SHORT_UNITS[(range[3] ?? '').toLowerCase()] ?? 'run';
    return `from ${unit === 'run' || unit === 'output' ? formatUsd(Number(range[1])) : formatRate(Number(range[1]))} / ${unit}`;
  }
  const pixel = /^\$([0-9.]+(?:e-?\d+)?)(?: to \$[0-9.]+)? per run for an output image/i.exec(text);
  if (pixel) return `from ${formatUsd(Number(pixel[1]))} / image`;
  return text
    .replace(/ \/ per run\b/i, ' / run')
    .replace(/ \/ per output file/i, ' / output')
    .replace(/ \/ per prompt character.*/i, ' / character')
    .replace(/ \/ per second of output video/i, ' / video second')
    .replace(/ \/ per second of input video.*/i, ' / video second')
    .replace(/ \/ per second of input audio.*/i, ' / audio second')
    .replace(/ \/ per input and output token.*/i, ' / token')
    .replace(/\. Every character.*$/i, '');
}

// A price that depends on the settings, as the price line writes it: "$0.015 to
// $0.1 / per second of input video".
const RANGE = /^\$([0-9.]+(?:e-?\d+)?) to \$([0-9.]+(?:e-?\d+)?) \/ per (run|output file|second of output video|second of input video|second of input audio)\b/i;

// A list row's short unit, by the words the price line writes after a price range.
const SHORT_UNITS: Record<string, string> = {
  run: 'run',
  'output file': 'output',
  'second of output video': 'video second',
  'second of input video': 'video second',
  'second of input audio': 'audio second',
};

// ---------------------------------------------------------------------------
// Matching a row, the way Wiro bills a run.

function quantityOf(value: unknown): number | null {
  const match = /^QUANTITY:(\d+)$/.exec(String(value));
  return match ? Number(match[1]) : null;
}

/** How many items a setting sends: list entries, or 1 for any other value. */
function countOf(value: unknown): number {
  if (value === undefined || value === null || value === '') return 0;
  if (Array.isArray(value)) return value.filter(item => item !== undefined && item !== null && item !== '').length;
  return 1;
}

// Wiro compares loosely: 5 matches "5".
function sameValue(expected: unknown, actual: unknown): boolean {
  if (actual === undefined || actual === null) return false;
  if (typeof expected === 'number') return Number(actual) === expected;
  return String(actual) === String(expected);
}

const hasQuantity = (row: PriceRow): boolean => Object.values(row.inputs ?? {}).some(value => quantityOf(value) !== null);

/** A setting with no value: not sent, so no row that names it can match. */
const isUnset = (value: unknown): boolean => value === undefined || value === null || value === '';

/** The row Wiro bills these settings with, or undefined when none applies. */
export function matchingRow(rows: PriceRow[], params: Record<string, unknown>): PriceRow | undefined {
  if (!rows.some(hasQuantity)) {
    return rows.find(row => Object.entries(row.inputs ?? {}).every(([key, expected]) => sameValue(expected, params[key])));
  }
  let best: PriceRow | undefined;
  let bestScore = -1;
  for (const row of rows) {
    let score = 0;
    let valid = true;
    for (const [key, expected] of Object.entries(row.inputs ?? {})) {
      const quantity = quantityOf(expected);
      if (quantity === null ? !sameValue(expected, params[key]) : quantity > countOf(params[key])) {
        valid = false;
        break;
      }
      score += quantity ?? 0;
    }
    if (valid && score > bestScore) {
      best = row;
      bestScore = score;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// One row's price and sentence.

/** A model as a price needs it: its settings are there once Tool/Detail has loaded. */
type PricedModel = ModelSummary & { parameters?: ModelDetail['parameters'] };

// What two models leave out of a run. Kandinsky ImageSR 2.0 takes this many
// images at each maximum size, and Wan 2.7 Image makes at most 4 images while
// enableSequential is off.
const IMAGES_TAKEN: Record<string, number> = { '2K': 100, '4K': 40, '8K': 8 };
const SEPARATE_IMAGES = 4;

/**
 * How many output files a run makes: its count setting, else one for each size
 * in targetSizes, else one for each input file on a model without a prompt,
 * such as a converter, else one.
 */
function outputCount(model: PricedModel, params: Record<string, unknown>): number {
  // With enableSequential on, the count is only the most files the model may make.
  if (String(params['enableSequential']) === 'true') return 1;
  for (const key of ['samples', 'n', 'numberOfImages', 'numImages', 'numOutputs', 'numberOfOutputs', 'count', 'batchSize', 'numberOfVideos']) {
    const value = Number(params[key]);
    if (Number.isFinite(value) && value > 0) return Math.max(1, Math.min(Math.floor(value), params['enableSequential'] === undefined ? value : SEPARATE_IMAGES));
  }
  const sizes = Array.isArray(params['targetSizes']) ? params['targetSizes'] : String(params['targetSizes'] ?? '').split(/[;,]/);
  const listed = sizes.filter(size => String(size).trim() !== '').length;
  if (listed > 0) return listed;
  const items = (model.parameters ?? []).flatMap(group => group.items);
  if (items.some(item => item.id === 'prompt')) return 1;
  const files = items.filter(item => FILE_TYPES.has(item.type)).reduce((total, item) => total + filesIn(params[item.id]), 0);
  return Math.max(1, Math.min(files, IMAGES_TAKEN[String(params['maxSize'])] ?? files));
}

const FILE_TYPES = new Set(['fileinput', 'multifileinput', 'multifileinputdrop', 'combinefileinput']);

// The fields a run's input images go in. A mask and a markup (inputImageMask,
// inputImageMarkup) say where to change an image and are not counted.
const INPUT_IMAGE_FIELDS = ['inputImage', 'inputImageUrl', 'inputImageMultiple', 'inputImageUrlMultiple'];

/** How many files a field sends: each entry of a list, each address in a text of addresses with commas, or one. */
function filesIn(value: unknown): number {
  if (Array.isArray(value)) return value.filter(item => String(item ?? '').trim() !== '').length;
  const parts = String(value ?? '').split(',').filter(part => part.trim() !== '');
  return parts.every(part => /^\s*https?:\/\//i.test(part)) ? parts.length : 1;
}

/** What each input image adds to every output file, on a price per output file that sets it (priceInput). */
function inputImageRate(row: PriceRow): number {
  return row.priceMethod === 'per-output-file' ? positive(row.priceInput) ?? 0 : 0;
}

/** What a run's input images add to each of its output files, and the sentence that says so. */
function inputImagePart(rate: number, params: Record<string, unknown>, files = 1): { each: number; sentence: string } {
  if (rate === 0) return { each: 0, sentence: '' };
  const images = INPUT_IMAGE_FIELDS.reduce((total, field) => total + filesIn(params[field]), 0);
  const each = rate * images;
  if (images === 0) return { each, sentence: ` Each input image adds ${formatRate(rate)} to every output file.` };
  const part = formatRate(each * files);
  return {
    each,
    sentence: images === 1
      ? ` This includes ${part} for 1 input image, which adds ${formatRate(rate)} to every output file.`
      : ` This includes ${part} for ${images} input images. Each adds ${formatRate(rate)} to every output file.`,
  };
}

function durationParam(params: Record<string, unknown>): number | undefined {
  for (const key of ['duration', 'durationSeconds', 'length', 'seconds', 'videoLength', 'videoDuration']) {
    const value = Number(params[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return undefined;
}

function rowNote(row: PriceRow): string | undefined {
  const note = typeof row.note === 'string' ? row.note.replace(/\s+/g, ' ').trim() : '';
  return note || undefined;
}

function seconds(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function pixelSentence(row: PriceRow): string {
  const extra = positive(row.priceExtra);
  const input = hasQuantity(row) && Object.values(row.inputs ?? {}).some(value => (quantityOf(value) ?? 0) >= 1) ? positive(row.priceInput) : undefined;
  let text = `${formatUsd(Number(row.price) || 0)} for an output image up to ${PIXEL_BLOCK} pixels`;
  if (extra) text += `, plus ${formatRate(extra)} for each further ${PIXEL_BLOCK} block`;
  if (input) text += `, plus ${formatRate(input)} per ${PIXEL_BLOCK} block of each input image, at most 4 blocks per image`;
  return `${text}.`;
}

function runTimeQuote(model: ModelSummary, sentence: string, scale = 1): PriceQuote {
  const listed = positive(model.estimatedCostUsd);
  const estimate = listed === undefined ? undefined : listed * scale;
  return estimate !== undefined
    ? { amount: estimate, approximate: true, label: `about ${formatUsd(estimate)}`, note: `${sentence} Past runs averaged ${formatUsd(estimate)}.` }
    : { approximate: true, label: 'by run time', note: sentence };
}

function rowQuote(row: PriceRow, model: PricedModel, params: Record<string, unknown>, context: QuoteContext): PriceQuote {
  const price = Number(row.price) || 0;
  const note = rowNote(row);
  const say = (sentence: string): string => note ?? sentence;

  switch (row.priceMethod) {
    case 'per-run':
      if (price === 0) return { amount: 0, approximate: false, label: 'Free', note: say('Free to run right now.') };
      return { amount: price, approximate: false, label: formatUsd(price), note: say(`Running this model on Wiro costs ${formatUsd(price)} in total.`) };
    case 'per-output-file': {
      const rate = inputImageRate(row);
      if (price === 0 && rate === 0) return { amount: 0, approximate: false, label: 'Free', note: say('Free to run right now.') };
      const count = outputCount(model, params);
      const images = inputImagePart(rate, params, count);
      const each = price + images.each;
      // To 12 decimals, as Wiro bills it: float noise must not fail the balance check.
      const amount = Number((each * count).toFixed(12));
      return {
        amount,
        approximate: false,
        label: formatUsd(amount),
        note: `${say(count > 1
          ? `Your request will cost ${formatRate(each)} per output file, ${formatUsd(amount)} for ${count} output files.`
          : `Your request will cost ${formatUsd(each)} per output file.`)}${images.sentence}`,
      };
    }
    case 'per-input-character': {
      const chars = context.promptChars ?? 0;
      if (chars === 0) return { approximate: true, label: `${formatRate(price)} / character`, note: say(`Your request will cost ${formatRate(price)} per prompt character.`) };
      const amount = price * chars;
      return { amount, approximate: false, label: formatUsd(amount), note: say(`Your request will cost ${formatUsd(amount)} for ${chars.toLocaleString('en-US')} prompt characters.`) };
    }
    case 'per-input-audio-second':
    case 'per-input-video-second':
      return inputLengthQuote(row, context, say);
    case 'per-output-video-second': {
      const length = durationParam(params);
      if (length === undefined) return { approximate: true, label: `${formatRate(price)} / video second`, note: say(`Your request will cost ${formatRate(price)} per second of output video.`) };
      const amount = price * length;
      return { amount, approximate: false, label: formatUsd(amount), note: say(`Your request will cost ${formatUsd(amount)} for ${seconds(length)} seconds of output video, ${formatRate(price)} per second.`) };
    }
    case 'per-output-megapixel':
      return { amount: price, approximate: true, label: `from ${formatUsd(price)}`, note: say(pixelSentence(row)) };
    case 'per-run-second':
      return { approximate: true, label: `${formatRate(price)} / second`, note: say(`Your request will cost ${formatRate(price)} per second of run time. ${VARIES}`) };
    case 'per-total-token':
      return { approximate: true, label: 'by tokens', note: say(`${formatRate(price)} per input and output token. The total is known when the run ends.`) };
    case 'reported-price':
      return price > 0
        ? { amount: price, approximate: true, label: `about ${formatUsd(price)}`, note: say('The price is set when the run ends.') }
        : { approximate: true, label: 'set when it ends', note: say('The price is set when the run ends.') };
    case 'per-realtime-turn':
      return { approximate: true, label: 'live, per turn', note: note ? `Billed turn by turn during a live session. ${note}` : 'Billed turn by turn during a live session.' };
    default:
      return runTimeQuote(model, RUN_TIME);
  }
}

const INPUT_LENGTH_METHODS = new Set(['per-input-audio-second', 'per-input-video-second']);

/** The seconds each input counts at most on a price per second of input audio or video, when the row sets them. */
function maxSecondsOf(row: PriceRow): number | undefined {
  return INPUT_LENGTH_METHODS.has(row.priceMethod) ? positive(row.maxSeconds) : undefined;
}

// A price per second of input audio or video, for the length of the clicked
// file. A row's maxSeconds caps each input: its runner keeps only that much of
// a longer one, so Wiro bills only that much.
function inputLengthQuote(row: PriceRow, context: QuoteContext, say: (sentence: string) => string): PriceQuote {
  const price = Number(row.price) || 0;
  const media = row.priceMethod === 'per-input-video-second' ? 'video' : 'audio';
  const cap = maxSecondsOf(row);
  const length = context.mediaSeconds;
  if (length === undefined) {
    const most = cap === undefined ? '' : ` Each input counts at most ${seconds(cap)} seconds.`;
    return { approximate: true, label: `${formatRate(price)} / ${media} second`, note: `${say(`Your request will cost ${formatRate(price)} per second of input ${media}.`)}${most}` };
  }
  const counted = cap === undefined ? length : Math.min(length, cap);
  const amount = price * counted;
  const cut = cap !== undefined && length > cap ? ` Only the first ${seconds(cap)} seconds of each input are processed and billed.` : '';
  return { amount, approximate: true, label: `about ${formatUsd(amount)}`, note: `${say(`Your request will cost ${formatUsd(amount)} for ${seconds(counted)} seconds of input ${media}.`)}${cut}` };
}

// ---------------------------------------------------------------------------
// The "All prices" list, like the model page's pricing options.

const UNITS: Record<string, string> = {
  'per-run': 'run',
  'per-output-file': 'output',
  'per-run-second': 'second',
  'per-total-token': 'token',
  'per-input-character': 'character',
  'per-input-audio-second': 'audio second',
  'per-input-video-second': 'video second',
  'per-output-video-second': 'video second',
};

function rowPriceText(row: PriceRow): string {
  const price = Number(row.price) || 0;
  if (row.priceMethod === 'per-realtime-turn') return 'per conversation turn';
  if (row.priceMethod === 'reported-price') return price > 0 ? `about ${formatUsd(price)}` : 'set when it ends';
  if (row.priceMethod === 'per-output-megapixel') return `from ${formatUsd(price)} / image`;
  const unit = UNITS[row.priceMethod];
  if (!unit) return 'by run time';
  if (price === 0 && inputImageRate(row) === 0 && (row.priceMethod === 'per-run' || row.priceMethod === 'per-output-file')) return 'Free';
  const cap = maxSecondsOf(row);
  const amount = unit === 'run' || unit === 'output' ? formatUsd(price) : formatRate(price);
  return `${amount} / ${unit}${cap === undefined ? '' : `, each input at most ${seconds(cap)} seconds`}`;
}

/** The small line under an option: the row's note, and what each input image adds. */
function optionNote(row: PriceRow): string | undefined {
  const rate = inputImageRate(row);
  const images = rate > 0 ? `Plus ${formatRate(rate)} per input image, on every output file` : undefined;
  return [rowNote(row), images].filter(Boolean).join(' ') || undefined;
}

function paramIndex(model: ModelDetail): Map<string, ModelParameter> {
  const items = new Map<string, ModelParameter>();
  for (const group of model.parameters ?? []) for (const item of group.items ?? []) items.set(item.id, item);
  return items;
}

function keyLabel(key: string, param?: ModelParameter): string {
  if (param?.label && param.label !== key) return param.label;
  return key.replace(/([A-Z])/g, ' $1').replace(/[_-]+/g, ' ').replace(/^./, s => s.toUpperCase()).trim();
}

function priceOptions(model: ModelDetail, rows: PriceRow[], current: PriceRow | undefined): PriceOption[] | undefined {
  if (rows.length < 2) return undefined;
  const params = paramIndex(model);
  const quantities = new Map<string, number[]>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.inputs ?? {})) {
      const count = quantityOf(value);
      if (count !== null) quantities.set(key, [...(quantities.get(key) ?? []), count]);
    }
  }
  const valueLabel = (key: string, value: unknown): string => {
    const count = quantityOf(value);
    if (count === null) {
      const option = params.get(key)?.options.find(item => sameValue(value, item.value));
      return option?.label || String(value);
    }
    const known = [...new Set(quantities.get(key) ?? [])].sort((a, b) => a - b);
    if (count === 0) return 'No';
    if (known.length === 2 && known[0] === 0 && known[1] === 1) return 'Yes';
    return count === known[known.length - 1] ? `${count} or more` : String(count);
  };
  return rows.map(row => ({
    conditions: Object.entries(row.inputs ?? {}).map(([key, value]) => `${keyLabel(key, params.get(key))}: ${valueLabel(key, value)}`),
    price: rowPriceText(row),
    note: optionNote(row),
    current: row === current,
  }));
}

// ---------------------------------------------------------------------------

// A discount scales every price of the model, as the model page shows it: the
// sentence, the button and the "All prices" list carry the new amounts, and the
// list price is shown struck through beside the new one.
function scaleRow(row: PriceRow, scale: number): PriceRow {
  if (scale === 1) return row;
  const times = (value: unknown): number | undefined => (value === undefined || value === null ? undefined : Number(value) * scale);
  return { ...row, price: Number(row.price) * scale, priceExtra: times(row.priceExtra), priceInput: times(row.priceInput) };
}

function quoteAt(model: ModelDetail, params: Record<string, unknown>, context: QuoteContext, scale: number): PriceQuote {
  const rows = (model.priceList ?? []).filter(row => row && typeof row === 'object');
  if (rows.length === 0) return summaryQuote(model, params, context, scale);

  if (rows.some(row => row.priceMethod === 'per-realtime-turn')) {
    const live = rows.find(row => row.priceMethod === 'per-realtime-turn') as PriceRow;
    return rowQuote({ ...live, note: rows.map(rowNote).find(Boolean) }, model, params, context);
  }
  const row = matchingRow(rows, params);
  const scaled = rows.map(item => scaleRow(item, scale));
  const current = row ? scaled[rows.indexOf(row)] : undefined;
  // A setting the rows are priced by has no value yet (a required select without
  // a default): the summary's "from" price until it is chosen, not the run time.
  if (!current && rows.some(item => Object.entries(item.inputs ?? {}).some(([key, expected]) => quantityOf(expected) === null && isUnset(params[key])))) {
    return { ...summaryQuote(model, params, context, scale), options: priceOptions(model, scaled, undefined) };
  }
  const result = current ? rowQuote(current, model, params, context) : runTimeQuote(model, RUN_TIME, scale);
  return { ...result, options: priceOptions(model, scaled, current) };
}

export function quote(model: ModelDetail, params: Record<string, unknown>, context: QuoteContext = {}): PriceQuote {
  const percent = positive(model.discountPercent);
  const list = quoteAt(model, params, context, 1);
  if (percent === undefined || percent > 100) return inUnitQuote(list);
  const scaled = quoteAt(model, params, context, 1 - percent / 100);
  // At 100% a run is free, also on a price that is set when the run ends.
  const offer = percent === 100 ? { ...scaled, amount: 0, approximate: false, label: 'Free' } : scaled;
  if (list.amount === undefined || list.amount === 0 || offer.amount === undefined) return inUnitQuote({ ...offer, discountPercent: percent });
  return inUnitQuote({ ...offer, discountPercent: percent, listAmount: list.amount, listLabel: list.label });
}

/** Wiro's own notes, with their dollar amounts in the panel's unit. */
function inUnitQuote(result: PriceQuote): PriceQuote {
  return {
    ...result,
    note: inUnit(result.note),
    ...(result.options ? { options: result.options.map(option => ({ ...option, note: inUnit(option.note) })) } : {}),
  };
}

// The words the price line writes after a price, and the method they stand for.
const SUMMARY_METHODS: Array<[RegExp, string]> = [
  [/^per run\b/i, 'per-run'],
  [/^per output file\b/i, 'per-output-file'],
  [/^per prompt character\b/i, 'per-input-character'],
  [/^per second of output video\b/i, 'per-output-video-second'],
  [/^per second of input audio\b/i, 'per-input-audio-second'],
  [/^per second of input video\b/i, 'per-input-video-second'],
];

// What each input image adds to every output file, as the price line writes it
// after a price per output file.
const INPUT_IMAGE_PRICE = /, plus \$([0-9.]+(?:e-?\d+)?)(?: to \$[0-9.]+(?:e-?\d+)?)? per input image\b/i;

/**
 * Without price rows: the model's price line (wiro/pricing-text.ts
 * formatPricing), and the notes of the model's rows.
 */
export function summaryQuote(model: ModelSummary & { pricingNotes?: string[] }, params: Record<string, unknown> = {}, context: QuoteContext = {}, scale = 1): PriceQuote {
  const text = (model.pricing ?? '').replace(/\s+/g, ' ').trim();
  const notes = model.pricingNotes ?? [];
  const onlyNote = notes.length === 1 ? notes[0] : undefined;
  const estimateListed = positive(model.estimatedCostUsd);
  const estimate = estimateListed === undefined ? undefined : estimateListed * scale;
  const usd = (value: string | undefined): number => Number(value) * scale;
  const imageRate = usd(INPUT_IMAGE_PRICE.exec(text)?.[1] ?? '0');

  // "$0.2 / per run", "$0.00004 / per prompt character. Every character…",
  // "$0.015 / per second of input video. Every video input… Each input counts at most 60 seconds."
  const single = /^\$([0-9.]+(?:e-?\d+)?) \/ (per [a-z ]+)/i.exec(text);
  if (single) {
    const unit = single[2] ?? '';
    const method = SUMMARY_METHODS.find(([pattern]) => pattern.test(unit))?.[1];
    const cap = /\bEach input counts at most ([0-9.]+) seconds\./i.exec(text)?.[1];
    if (method) return rowQuote({ price: usd(single[1]), priceMethod: method, note: onlyNote, priceInput: imageRate, ...(cap ? { maxSeconds: Number(cap) } : {}) }, model, params, context);
  }
  const range = RANGE.exec(text);
  if (range) {
    const unit = (range[3] ?? '').toLowerCase();
    const images = inputImagePart(unit === 'output file' ? imageRate : 0, params);
    const low = usd(range[1]) + images.each;
    const high = usd(range[2]) + images.each;
    if (unit.startsWith('second of ')) return perSecondRange(low, high, unit, text, params, context, onlyNote);
    return { amount: low, approximate: true, label: `from ${formatUsd(low)}`, note: `${onlyNote ?? `From ${formatUsd(low)} to ${formatUsd(high)} per ${unit}, depending on the settings.`}${images.sentence}` };
  }
  const estimated = /^~\$([0-9.]+(?:e-?\d+)?) per run/i.exec(text);
  if (estimated) {
    const amount = usd(estimated[1]);
    return { amount, approximate: true, label: `about ${formatUsd(amount)}`, note: `Running this model on Wiro costs approximately ${formatUsd(amount)} in total. ${VARIES}` };
  }
  const rate = /^\$([0-9.]+(?:e-?\d+)?) per second of run time/i.exec(text);
  if (rate) {
    const perSecond = formatRate(usd(rate[1]));
    return estimate !== undefined
      ? { amount: estimate, approximate: true, label: `about ${formatUsd(estimate)}`, note: `Your request will cost ${perSecond} per second, about ${formatUsd(estimate)} in total. ${VARIES}` }
      : { approximate: true, label: `${perSecond} / second`, note: `Your request will cost ${perSecond} per second. ${VARIES}` };
  }
  if (/^per second of run time|^no fixed price/i.test(text)) return runTimeQuote(model, RUN_TIME, scale);
  if (/^set when the run ends/i.test(text)) {
    const listed = /listed estimate \$([0-9.]+)/i.exec(text);
    const amount = listed ? usd(listed[1]) : estimate;
    const rates = /^set when the run ends(?: \([^)]*\))?: (.+)$/i.exec(text)?.[1];
    const note = rates ?? onlyNote ?? 'The price is set when the run ends.';
    return amount !== undefined
      ? { amount, approximate: true, label: `about ${formatUsd(amount)}`, note }
      : { approximate: true, label: 'set when it ends', note };
  }
  if (isLiveModel(model)) return { approximate: true, label: 'live, per turn', note: text };
  const pixel = /^\$([0-9.]+(?:e-?\d+)?)(?: to \$[0-9.]+(?:e-?\d+)?)? per run for an output image/i.exec(text);
  if (pixel) {
    const amount = usd(pixel[1]);
    return { amount, approximate: true, label: `from ${formatUsd(amount)}`, note: onlyNote ?? `${(text.split(/\. Pixels are counted/i)[0] ?? text).replace(/\.$/, '')}.` };
  }
  if (estimate !== undefined) {
    return { amount: estimate, approximate: true, label: `about ${formatUsd(estimate)}`, note: `Running this model on Wiro costs approximately ${formatUsd(estimate)} in total. ${VARIES}` };
  }
  return { approximate: true, label: shortPricing(model), note: onlyNote ?? (text || undefined) };
}

// A price per second whose rate depends on the settings ("$0.015 to $0.1 / per
// second of input video"). The line does not say which rate goes with which
// setting, so the panel turns it into totals only when every setting counts the
// same seconds: the clicked file's length, or the duration the form sets, within
// every cap the line names ("Each input counts at most 20 or 60 seconds"). A
// longer file keeps the lowest rate per second, with its length and the caps.
function perSecondRange(low: number, high: number, unit: string, text: string, params: Record<string, unknown>, context: QuoteContext, onlyNote?: string): PriceQuote {
  const input = unit.startsWith('second of input ');
  const media = unit.endsWith('audio') ? 'audio' : 'video';
  const item = media === 'audio' ? 'audio clip' : 'video';
  const length = input ? context.mediaSeconds : durationParam(params);
  const caps = input ? inputCaps(text) : { seconds: [] };
  const rates = `From ${formatRate(low)} to ${formatRate(high)} per ${unit}, depending on the settings.${caps.sentence ? ` ${caps.sentence}` : ''}`;
  const perSecond = `from ${formatRate(low)} / ${media} second`;
  if (length === undefined) return { approximate: true, label: perSecond, note: onlyNote ?? rates };
  if (caps.seconds.some(cap => length > cap)) {
    // The amount is the least the run can cost, for the balance check.
    return { amount: low * Math.min(length, ...caps.seconds), approximate: true, label: perSecond, note: onlyNote ?? `${rates} This ${item} is ${seconds(length)} seconds long.` };
  }
  const from = low * length;
  const what = input ? `this ${seconds(length)}-second ${item}` : `${seconds(length)} seconds of output video`;
  return { amount: from, approximate: true, label: `from ${formatUsd(from)}`, note: onlyNote ?? `From ${formatUsd(from)} to ${formatUsd(high * length)} for ${what}, depending on the settings.` };
}

/** The caps on each input that the price line names after a price per second of input audio or video. */
function inputCaps(text: string): { seconds: number[]; sentence?: string } {
  const match = /\b(?:Each input|With some settings each input) counts at most ([0-9.]+(?: or [0-9.]+)*) seconds(?:, depending on the settings)?\./i.exec(text);
  if (!match) return { seconds: [] };
  const seconds = (match[1] ?? '').split(' or ').map(Number).filter(value => Number.isFinite(value) && value > 0);
  return { seconds, sentence: match[0] };
}
