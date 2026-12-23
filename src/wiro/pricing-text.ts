import type { PriceRow } from '../types.js';
import { isRecord } from './client.js';
import { settingItems, toParameterOption, type ToolParameterItem, type ToolRow } from './tool-row.js';

// A model's price in words, from its Tool/List or Tool/Detail row, the way the
// Wiro MCP server (@wiro-ai/wiro-mcp) words it for search_models and
// get_model_schema: the panel shows these lines and reads its quotes from them
// when a model has no price rows (pricing/price.ts). Its price rows
// (dynamicprice) go to the panel as they are (priceList).

// The eleven price methods Wiro bills by, each with the words shown after its
// price. A row with any other method has no fixed price: its run is charged
// for the time it takes, and its method is never shown. A live model's price is
// its rates (see livePrice), so its unit is never shown either.
const PRICE_METHOD_LABELS: Record<string, string> = {
  'per-run': 'per run',
  'per-run-second': 'per second of run time',
  'per-output-file': 'per output file',
  'per-total-token': 'per input and output token',
  'per-output-megapixel': 'per output megapixel',
  'per-input-character': 'per prompt character',
  'per-input-audio-second': 'per second of input audio',
  'per-input-video-second': 'per second of input video',
  'per-output-video-second': 'per second of output video',
  'per-realtime-turn': 'per conversation turn',
  'reported-price': 'set when the run ends',
};

// What a unit price counts, where its unit alone leaves it open.
const PRICE_METHOD_RULES: Record<string, string> = {
  'per-total-token': 'Input and output tokens count together, and generated audio counts as output tokens, so the total is known only when the run ends.',
  'per-input-character': 'Every character of the `prompt` value counts, including the brackets, keys and quotes of a JSON prompt.',
  'per-input-audio-second': 'Every audio input counts for its length: `inputAudio`, `inputAudioUrl` and each file of `inputAudioUrlMultiple`.',
  'per-input-video-second': 'Every video input counts for its length: `inputVideo`, `inputVideoUrl` and each file of `inputVideoMultiple` and `inputVideoUrlMultiple`.',
};

const NO_FIXED_PRICE = 'No fixed price: the charge follows the time the run takes and is set when it ends';

/** One option of a model's `dynamicprice` list, as Wiro stores it. */
interface DynamicPriceRow {
  price: number;
  priceMethod: string;
  // A value is a string, such as 'QUANTITY:1', or a number, such as a duration of 10.
  inputs?: Record<string, unknown>;
  note?: string;
  priceExtra?: number;
  // On a price per output file: what each input image adds to every output file. On a megapixel price: see pixelPrice.
  priceInput?: number;
  // On a price per second of input audio or video: each input counts at most this many seconds.
  maxSeconds?: number;
}

function parseDynamicPrice(dynamicprice: unknown): DynamicPriceRow[] | null {
  if (!dynamicprice) return null;
  try {
    const parsed: unknown = typeof dynamicprice === 'string' ? JSON.parse(dynamicprice) : dynamicprice;
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(isRecord) ? parsed as unknown as DynamicPriceRow[] : null;
  } catch {
    return null;
  }
}

/** Whether a price list is empty, which Wiro bills by run time like a model without one. */
function hasEmptyPriceList(dynamicprice: unknown): boolean {
  if (Array.isArray(dynamicprice)) return dynamicprice.length === 0;
  if (typeof dynamicprice !== 'string') return false;
  try {
    const parsed: unknown = JSON.parse(dynamicprice);
    return Array.isArray(parsed) && parsed.length === 0;
  } catch {
    return false;
  }
}

/** A price row's note on one line, or undefined when it has none. */
function priceNote(row: DynamicPriceRow): string | undefined {
  const note = typeof row.note === 'string' ? row.note.replace(/\s+/g, ' ').trim() : '';
  return note || undefined;
}

function isBilledMethod(row: DynamicPriceRow): boolean {
  return Object.prototype.hasOwnProperty.call(PRICE_METHOD_LABELS, row.priceMethod);
}

const isLive = (row: DynamicPriceRow): boolean => row.priceMethod === 'per-realtime-turn';
const isMetered = (row: DynamicPriceRow): boolean => row.priceMethod === 'reported-price';
const isPixel = (row: DynamicPriceRow): boolean => row.priceMethod === 'per-output-megapixel';
const isInputLength = (row: DynamicPriceRow): boolean =>
  row.priceMethod === 'per-input-audio-second' || row.priceMethod === 'per-input-video-second';

/** The seconds each input of a price per input length counts at most, or null when the row sets no cap. */
function maxSecondsOf(row: DynamicPriceRow): number | null {
  const seconds = isInputLength(row) ? Number(row.maxSeconds) : Number.NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** The caps on each input of the rows priced by input length in a sentence, or undefined when none sets one. */
function maxSecondsRule(rows: DynamicPriceRow[]): string | undefined {
  const caps = rows.filter(isInputLength).map(maxSecondsOf);
  const distinct = [...new Set(caps.filter((cap): cap is number => cap !== null))].sort((a, b) => a - b);
  if (distinct.length === 0) return undefined;
  const seconds = `${distinct.join(' or ')} seconds`;
  if (caps.includes(null)) return `With some settings each input counts at most ${seconds}.`;
  return distinct.length === 1 ? `Each input counts at most ${seconds}.` : `Each input counts at most ${seconds}, depending on the settings.`;
}

// A live model is charged turn by turn while its session runs, at the rates in
// its note, so a row price is not what a session costs. One per-turn row makes
// the whole list live.
function livePrice(rows: DynamicPriceRow[]): string | null {
  if (!rows.some(isLive)) return null;
  const note = rows.map(row => priceNote(row)).find(Boolean);
  return note
    ? `Billed turn by turn during the live session. Rates: ${note}`
    : 'Billed turn by turn during the live session. No fixed price per run.';
}

// A reported-price run reports what it cost when it ends, from what it used,
// such as tokens. The row's note gives the rates, and a price above 0 is a
// listed estimate.
function meteredEstimate(row: DynamicPriceRow): number | undefined {
  const price = usdAmount(row.price);
  return price !== null && price > 0 ? price : undefined;
}

function meteredPrice(row: DynamicPriceRow): string {
  const estimate = meteredEstimate(row);
  const head = estimate === undefined
    ? 'Set when the run ends'
    : `Set when the run ends (listed estimate $${formatPrice(estimate)})`;
  const note = priceNote(row);
  return note ? `${head}: ${note}` : `${head}. The finished task shows the cost.`;
}

/**
 * The estimated cost of one run that a price list gives: the listed estimate of
 * a price set when the run ends, else null, since the price is in `pricing`.
 * Undefined for a model without a price list.
 */
export function listedEstimate(model: ToolRow): number | null | undefined {
  const rows = parseDynamicPrice(model.dynamicprice);
  if (!rows) return undefined;
  if (!rows.every(isMetered)) return null;
  return rows.map(meteredEstimate).find(estimate => estimate !== undefined) ?? null;
}

/** "$a", or "$a to $b" from the lowest amount to the highest; undefined when there is none. */
function amountRange(amounts: number[]): string | undefined {
  if (amounts.length === 0) return undefined;
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  return low === high ? `$${formatPrice(low)}` : `$${formatPrice(low)} to $${formatPrice(high)}`;
}

/** What each input image adds, after a price per output file; empty when no row sets it. */
function inputImagePrice(rows: DynamicPriceRow[]): string {
  const range = amountRange(rows.map(row => positiveAmount(row.priceInput)).filter(amount => amount > 0));
  return range ? `, plus ${range} per input image, on every output file` : '';
}

function positiveAmount(value: unknown): number {
  const amount = usdAmount(value);
  return amount !== null && amount > 0 ? amount : 0;
}

function usdAmount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A finite number, from a number or its text; null otherwise. */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function quantityOf(value: unknown): number | null {
  const match = /^QUANTITY:(\d+)$/.exec(String(value));
  return match ? Number(match[1]) : null;
}

// per-output-megapixel counts pixels in blocks of 1024 x 1024, and part of a
// block counts as a whole one. `price` covers the first block of the first
// output image and `priceExtra` each further block of it. On a row that needs
// input images (QUANTITY:1 or more), each input image adds `priceInput` per
// block, up to 4.
const PIXEL_BLOCK = '1024 x 1024';
const PIXEL_INPUT_BLOCKS_MAX = 4;
const PIXEL_RULES = `Pixels are counted in blocks of ${PIXEL_BLOCK} (1,048,576 pixels), and part of a block `
  + 'counts as a whole one: 1000 x 1050 is 2 blocks. Only the first output image is measured.';

function pixelInputRate(row: DynamicPriceRow): number {
  const needsInput = Object.values(row.inputs ?? {}).some(value => (quantityOf(value) ?? 0) >= 1);
  return needsInput ? positiveAmount(row.priceInput) : 0;
}

/** The search line: the first block of output, then each extra that a row sets. */
function pixelPrice(rows: DynamicPriceRow[]): string {
  const extra = amountRange(rows.map(row => positiveAmount(row.priceExtra)).filter(amount => amount > 0));
  const input = amountRange(rows.map(pixelInputRate).filter(amount => amount > 0));
  let text = `${amountRange(rows.map(row => Number(row.price)))} per run for an output image up to ${PIXEL_BLOCK} pixels`;
  if (extra) text += `, plus ${extra} per further ${PIXEL_BLOCK} block`;
  if (input) text += `, plus ${input} per ${PIXEL_BLOCK} block of each input image (at most ${PIXEL_INPUT_BLOCKS_MAX} blocks per image)`;
  return text;
}

// The values a setting accepts, or null when they are not all known: no option
// list, or options loaded from a list.
function acceptedValues(item: ToolParameterItem): string[] | null {
  const loaded = item.optionsLoad;
  if (!item.options?.length || (Array.isArray(loaded) ? loaded.length > 0 : Boolean(loaded))) return null;
  const values = item.options.map(option => toParameterOption(option).value).filter(value => value.trim() !== '');
  return values.length > 0 ? values : null;
}

// A row value matches a setting value the way Wiro compares them: 5 matches "5".
function samePriceValue(priceValue: unknown, value: string): boolean {
  return typeof priceValue === 'number' ? Number(value) === priceValue : String(priceValue) === value;
}

// A count (QUANTITY:n) needs the setting unless n is 0.
function priceRowCanApply(row: DynamicPriceRow, items: Map<string, ToolParameterItem>): boolean {
  return Object.entries(row.inputs ?? {}).every(([key, value]) => {
    const quantity = quantityOf(value);
    if (quantity !== null) return quantity === 0 || items.has(key);
    const item = items.get(key);
    if (!item) return false;
    const accepted = acceptedValues(item);
    return accepted === null || accepted.some(option => samePriceValue(value, option));
  });
}

/** Whether a run can get a row Wiro bills by its method; without settings, every row counts. */
function fixedPriceApplies(rows: DynamicPriceRow[], items: Map<string, ToolParameterItem>): boolean {
  return rows.some(row => isBilledMethod(row) && (items.size === 0 || priceRowCanApply(row, items)));
}

// The offered values of a priced setting that no row prices.
function unpricedOptionLines(rows: DynamicPriceRow[], items: Map<string, ToolParameterItem>): string[] {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row.inputs ?? {})))];
  const lines: string[] = [];
  for (const key of keys) {
    const item = items.get(key);
    const accepted = item ? acceptedValues(item) : null;
    if (!accepted) continue;
    // A row that leaves the key out matches every value of it.
    if (fixedPriceApplies(rows.filter(row => row.inputs?.[key] === undefined), items)) continue;
    const priced = rows.map(row => row.inputs?.[key]).filter(value => value !== undefined);
    if (priced.some(value => quantityOf(value) !== null)) continue;
    const missing = [...new Set(accepted.filter(option => !priced.some(value => samePriceValue(value, option))))];
    if (missing.length > 0) {
      lines.push(`Other values of \`${key}\` (${missing.map(value => `\`${value}\``).join(', ')}): no fixed price; the charge follows the time the run takes.`);
    }
  }
  return lines;
}

/**
 * The notes of a model's price rows, each once, in row order, as its page shows
 * them. Rows without a fixed price leave theirs out.
 */
export function pricingNotes(model: ToolRow): string[] {
  const rows = parseDynamicPrice(model.dynamicprice);
  if (!rows) return [];
  const live = rows.some(isLive);
  if (!live && !fixedPriceApplies(rows, settingItems(model.parameters))) return [];
  const notes = rows.filter(row => live || isBilledMethod(row)).map(row => priceNote(row));
  return [...new Set(notes.filter((note): note is string => note !== undefined))];
}

/**
 * The model's price rows as Wiro bills them, for the panel to price each
 * setting itself: in Wiro's order, at list price, since the caller's discount
 * is `discountPercent`. Undefined when the model has no rows, or when a row
 * cannot be read the way Wiro bills it, so the panel never prices from part of
 * the list; the `pricing` line still gives the price then.
 */
export function priceList(model: ToolRow): PriceRow[] | undefined {
  const rows = parseDynamicPrice(model.dynamicprice);
  if (!rows) return undefined;
  const list: PriceRow[] = [];
  for (const row of rows) {
    const item = priceListRow(row);
    if (!item) return undefined;
    list.push(item);
  }
  return list;
}

function priceListRow(row: DynamicPriceRow): PriceRow | null {
  const { price, priceMethod } = row;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  if (typeof priceMethod !== 'string' || priceMethod === '') return null;
  // A row without inputs prices every run.
  const inputs = row.inputs ?? {};
  if (!isRecord(inputs)) return null;
  const readable = Object.values(inputs).every(value => typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)));
  if (!readable) return null;
  // The other amounts may be numbers or their text; an empty one is left out.
  const extras: Partial<Record<'priceExtra' | 'priceInput' | 'maxSeconds', number>> = {};
  for (const key of ['priceExtra', 'priceInput', 'maxSeconds'] as const) {
    const value: unknown = row[key];
    if (value === undefined || value === null || value === '') continue;
    const amount = toNumber(value);
    if (amount === null) return null;
    extras[key] = amount;
  }
  const note = priceNote(row);
  return { inputs, price, priceMethod, ...(note ? { note } : {}), ...extras };
}

// A model without a price list is billed for its run time: at its own rate,
// or at quegroupcps when its own rate is 0.
function runTimeRate(model: ToolRow): number {
  const own = positiveAmount(model.cps);
  return own > 0 ? own : positiveAmount(model.quegroupcps);
}

/**
 * The model's price on one line. `detailed`, for a model's own page in the
 * panel, also checks the rows against the model's settings and adds the rules
 * a quote needs, such as how pixels are counted.
 */
export function formatPricing(model: ToolRow, detailed = false): string | null {
  const rows = parseDynamicPrice(model.dynamicprice);
  const dynamicResult = rows ? formatDynamicPrice(rows, detailed, settingItems(detailed ? model.parameters : null)) : null;
  if (dynamicResult) return dynamicResult;

  const approx = parseFloat(String(model.approximatelycost ?? '0'));
  if (approx > 0) {
    return `~$${formatPrice(approx)} per run (estimated)`;
  }
  const rate = runTimeRate(model);
  if (rate > 0) {
    return `$${formatPrice(rate)} per second of run time`;
  }
  if (hasEmptyPriceList(model.dynamicprice)) {
    return 'per second of run time';
  }
  return null;
}

function formatDynamicPrice(rows: DynamicPriceRow[], detailed: boolean, items: Map<string, ToolParameterItem>): string | null {
  try {
    const live = livePrice(rows);
    if (live) return live;
    if (!fixedPriceApplies(rows, items)) return NO_FIXED_PRICE;

    const unit = rows.filter(row => isBilledMethod(row) && !isMetered(row) && !isPixel(row));
    const pixel = rows.filter(isPixel);
    const parts: string[] = [];
    // One range per method, in the order of the rows: a price per second of
    // input audio and a price per run are not on one scale, so no range spans two.
    for (const method of new Set(unit.map(row => row.priceMethod))) {
      const priced = unit.filter(row => row.priceMethod === method);
      const prices = [...new Set(priced.map(row => row.price))].sort((a, b) => a - b);
      const low = prices[0] ?? 0;
      const high = prices[prices.length - 1] ?? low;
      const label = `${PRICE_METHOD_LABELS[method]}${method === 'per-output-file' ? inputImagePrice(priced) : ''}`;
      parts.push(low === high
        ? `$${formatPrice(low)} / ${label}`
        : `$${formatPrice(low)} to $${formatPrice(high)} / ${label}`);
    }
    if (pixel.length > 0) parts.push(pixelPrice(pixel));
    parts.push(...new Set(rows.filter(isMetered).map(meteredPrice)));

    const line = `${parts.join('; ')}${rows.some(row => !isBilledMethod(row)) ? ', other settings have no fixed price' : ''}`;
    // Without settings (search rows), unpricedOptionLines finds nothing.
    const capRule = maxSecondsRule(rows);
    const rules = [...new Set([
      ...unpricedOptionLines(rows, items),
      ...(pixel.length > 0 ? [PIXEL_RULES] : []),
      ...unit.map(row => PRICE_METHOD_RULES[row.priceMethod]).filter((rule): rule is string => Boolean(rule)),
      ...(capRule ? [capRule] : []),
    ])];
    if (!detailed || rules.length === 0) return line;
    return `${line.endsWith('.') ? line : `${line}.`} ${rules.join(' ')}`;
  } catch {
    return null;
  }
}

/**
 * The caller's discount on a model in percent, or undefined when there is none.
 * Below 100, Wiro takes it off the part of a charge paid from deposits; coupon
 * credit and store revenue pay first, at the list price. At 100 a run is free.
 */
export function discountPercent(model: Pick<ToolRow, 'discount'>): number | undefined {
  const { discount } = model;
  const value = typeof discount === 'number'
    ? discount
    : typeof discount === 'string' ? Number(discount.trim().replace(/%$/, '')) : Number.NaN;
  return Number.isFinite(value) && value > 0 && value <= 100 ? Math.round(value * 100) / 100 : undefined;
}

/** A USD amount with up to 6 decimals and no trailing zeros. */
export function formatPrice(price: number): string {
  return parseFloat(price.toFixed(6)).toString();
}
