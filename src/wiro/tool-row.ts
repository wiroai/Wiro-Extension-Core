// A model as Tool/List and Tool/Detail send it, and the reading of its
// parameters that the panel's gateway and form need. The rules follow the run
// form on wiro.ai and the Wiro MCP server's get_model_schema.

export interface ToolParameterOption {
  value?: string | number;
  label?: string;
  text?: string;
  id?: string | number;
  name?: string;
  slugowner?: string;
  slugproject?: string;
}

export interface ToolParameterItem {
  id: string;
  type: string;
  label?: string;
  description?: string;
  default?: unknown;
  /** The catalog default. For some models it is a sample from the model's page. */
  defaultvalue?: unknown;
  /** The form's current value; a checkbox's default. */
  value?: unknown;
  required?: boolean | string;
  placeholder?: unknown;
  note?: unknown;
  options?: ToolParameterOption[];
  /** Set when the options are loaded from a list, so `options` may not hold them all. */
  optionsLoad?: unknown;
  min?: unknown;
  max?: unknown;
  step?: unknown;
  /** The range as Tool/Detail sends it, as text; empty when there is none. */
  minvalue?: unknown;
  maxvalue?: unknown;
  incrementby?: unknown;
  advanced?: boolean | string;
  /** Kept for callers that already send it, not offered (a file input's former `{id}Url` field). */
  hidden?: boolean | string;
}

export interface ToolParameterGroup {
  title?: string;
  items?: ToolParameterItem[];
}

export interface ToolRow {
  id?: string | number;
  title?: string;
  cleanslugowner?: string;
  cleanslugproject?: string;
  slugowner?: string;
  slugproject?: string;
  description?: string;
  seodescription?: string;
  categories?: string[];
  parameters?: ToolParameterGroup[] | null;
  /** The price rows, as JSON text or as a list. */
  dynamicprice?: unknown;
  cps?: unknown;
  /** The rate per second of run time a run is billed at when cps is 0 and there is no price list. */
  quegroupcps?: unknown;
  approximatelycost?: unknown;
  /** The caller's own discount on this model, in percent; null when there is none. */
  discount?: number | string | null;
}

export function toParameterOption(option: ToolParameterOption): { label: string; value: string } {
  const value = String(option.value ?? option.id ?? '');
  const modelSlug = option.slugowner && option.slugproject ? `${option.slugowner}/${option.slugproject}` : undefined;
  return { label: String(option.label ?? option.text ?? option.name ?? modelSlug ?? value), value };
}

/** Every setting of a model by its id. */
export function settingItems(parameters?: ToolParameterGroup[] | null): Map<string, ToolParameterItem> {
  const items = new Map<string, ToolParameterItem>();
  for (const group of Array.isArray(parameters) ? parameters : []) {
    for (const item of Array.isArray(group?.items) ? group.items : []) items.set(String(item.id), item);
  }
  return items;
}

/** A flag Wiro sends as true or as the text "true". */
export const isTrue = (value: unknown): boolean => value === true || String(value) === 'true';

/** A number from Tool/Detail's text fields, where "" means none. */
function rangeNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

// A checkbox's catalog value means on or off. true, 1, yes, on and any other
// non-empty text are on (some models keep a command-line flag such as
// "--do_sample" there); "", false, 0, no, off, null and undefined are off.
const CHECKBOX_OFF_VALUES = new Set(['', 'false', '0', 'no', 'off', 'null', 'undefined']);

function checkboxIsOn(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value !== 'string') return false;
  return !CHECKBOX_OFF_VALUES.has(value.trim().toLowerCase());
}

/**
 * The catalog value of a parameter: a checkbox's state as "true" or "false"
 * (from `value`, else `defaultvalue`), otherwise `defaultvalue`, then `value`.
 * Arrays are JSON text; empty means none.
 */
function parameterDefault(item: ToolParameterItem): string | undefined {
  if (item.type === 'checkbox') {
    const initial = Object.prototype.hasOwnProperty.call(item, 'value') ? item.value : item.defaultvalue;
    return checkboxIsOn(initial) ? 'true' : 'false';
  }
  const raw = item.defaultvalue ?? item.value ?? item.default;
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (Array.isArray(raw)) return raw.length > 0 ? JSON.stringify(raw) : undefined;
  return typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
}

// A run fills an optional parameter left out of its request with the catalog
// value, except these, whose catalog value is a sample shown on the model's page:
// file inputs, ids containing "input", the prompt and the structured LLM fields.
// A required parameter starts on its catalog value when it is a choice, as on the
// model's page: one of its options, a number or a checkbox. A required text
// field's value is a sample (lyrics, a script) and stays one.
// Two ids follow their own rule: a run picks a random seed when `seed` is left
// out or 0, and `parallel_tool_calls` is true whenever `tools` are sent.
const SAMPLE_TYPES = new Set(['fileinput', 'multifileinput', 'multifileinputdrop', 'combinefileinput', 'fileexplorer']);
const SAMPLE_IDS = new Set(['prompt', 'messages', 'tools', 'tool_choice', 'previousTaskToken', 'toolOutputs', 'response_format']);

function isSampleParameter(item: ToolParameterItem): boolean {
  const id = String(item.id);
  return SAMPLE_TYPES.has(String(item.type)) || id.includes('input') || SAMPLE_IDS.has(id);
}

/**
 * The parameter groups a model shows. A hidden item is not offered, and a group
 * that only held hidden items goes too.
 */
export function shownParameterGroups(groups: ToolParameterGroup[] | null | undefined): Array<{ title: string; items: ToolParameterItem[] }> {
  return (Array.isArray(groups) ? groups : []).flatMap(group => {
    const items = Array.isArray(group?.items) ? group.items : [];
    const shown = items.filter(item => !isTrue(item.hidden));
    return items.length > 0 && shown.length === 0 ? [] : [{ title: group?.title || '', items: shown }];
  });
}

/** What a left-out parameter gets: `default` in a run, `sample` for a value shown on the model's page. */
export function parameterFallback(item: ToolParameterItem): { default?: string; sample?: string } {
  const id = String(item.id);
  if (id === 'parallel_tool_calls') return { default: 'true' };
  const value = parameterDefault(item);
  if (value === undefined) return {};
  if (id === 'seed') return Number(value) === 0 ? {} : { sample: value };
  if (isSampleParameter(item)) return { sample: value };
  return !isTrue(item.required) || startsOnCatalogValue(item, value) ? { default: value } : { sample: value };
}

/** A required parameter whose catalog value is where its control starts: one of its options, a number or a checkbox. */
function startsOnCatalogValue(item: ToolParameterItem, value: string): boolean {
  const type = String(item.type).toLowerCase();
  if (type === 'checkbox' || RANGE_TYPES.has(type)) return true;
  if (type === 'multiselect' || !Array.isArray(item.options)) return false;
  return item.options.some(option => toParameterOption(option).value === value);
}

// Only number and float parameters get a range, as in the run form, which
// draws a slider only for those.
const RANGE_TYPES = new Set(['number', 'float', 'range']);

export function parameterRange(item: ToolParameterItem): { min?: number; max?: number; step?: number } {
  if (!RANGE_TYPES.has(String(item.type))) return {};
  return {
    min: rangeNumber(item.minvalue) ?? rangeNumber(item.min),
    max: rangeNumber(item.maxvalue) ?? rangeNumber(item.max),
    step: rangeNumber(item.incrementby) ?? rangeNumber(item.step),
  };
}

