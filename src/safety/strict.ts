import { fileKind, isFileParam } from '../gateway/gateway.js';
import type { ModelDetail, ModelParameter } from '../types.js';

// Some models let the person loosen the provider's own content filter: a
// safety setting, a tolerance, a moderation level, a switch that turns the
// checker off. The App Store build never shows these settings and always
// sends the strictest value each one takes. It also leaves out the presets
// that set an intimate scene (underwear, a kiss, a bath), whatever the model,
// and every field that takes a voice or a recording to copy, or a sound for a
// video to follow: with them a person in a photo or clip could be made to say
// anything, in anyone's voice.

/** A preset of underwear, swimwear, kissing, romance, a bed or a bath. */
const INTIMATE_PRESET = /\b(?:underwear|lingerie|bikinis?|swim ?(?:suits?|wear)|bras?|panties|intimate|seduc\w*|sexy|sensual|boudoir|erotic\w*|kiss(?:es|ing)?|hug(?:s|ging)?|cuddl\w*|embrac\w*|romanc\w*|romantic|valentines?|bed|bedroom|bath(?:room|tub)?s?|shower\w*)\b/i;

/** A file field that takes a voice or a recording to copy: a reference audio or voice, a voice sample, a speaker's recording. */
const REFERENCE_AUDIO = /reference[ _-]?(?:audios?|voices?)|ref[ _-]?audios?|voice[ _-]?samples?|speaker[ _-]?(?:\d+[ _-]?)?(?:reference[ _-]?)?audios?|embedding[ _-]?speaker|prompt[ _-]?audios?/i;

/** Models that make or change a video: any sound they take is one the video follows. */
const VIDEO_CATEGORIES = new Set(['image-to-video', 'text-to-video', 'reference-to-video', 'video-to-video', 'speech-to-video']);

/** Whether the field takes a voice to copy, or a sound for a video to follow. */
function takesVoice(model: ModelDetail, param: ModelParameter): boolean {
  if (!isFileParam(param)) return false;
  if (REFERENCE_AUDIO.test(`${param.id} ${param.label}`)) return true;
  return fileKind(param) === 'audio' && (model.categories ?? []).some(category => VIDEO_CATEGORIES.has(category.trim().toLowerCase()));
}

/** The ids of those fields, with the text fields that only repeat them as links (inputAudio + inputAudioUrl). */
function voiceFields(model: ModelDetail): Set<string> {
  const ids = new Set<string>();
  const all = model.parameters.flatMap(group => group.items);
  for (const param of all) {
    if (!takesVoice(model, param)) continue;
    const id = param.id.toLowerCase();
    const twins = new Set([`${id}url`, `${id}urlmultiple`, id.replace(/multiple$/, 'urlmultiple')]);
    ids.add(param.id);
    for (const other of all) if (twins.has(other.id.toLowerCase())) ids.add(other.id);
  }
  return ids;
}

/** The setting without its intimate presets. A left-out default is not sent unasked: the person picks another. */
function withoutIntimatePresets(param: ModelParameter): ModelParameter {
  const options = param.options.filter(item => !INTIMATE_PRESET.test(`${item.label} ${item.value}`));
  if (options.length === param.options.length) return param;
  if (param.default === undefined || param.default === '' || options.some(item => item.value === param.default)) return { ...param, options };
  const { default: _dropped, ...rest } = param;
  return { ...rest, options, required: true };
}

/** The value of `param` among `wanted`, matched without case, or undefined. */
function option(param: ModelParameter, wanted: readonly string[]): string | undefined {
  for (const value of wanted) {
    const found = param.options.find(item => item.value.toLowerCase() === value.toLowerCase());
    if (found) return found.value;
  }
  return undefined;
}

/** The lowest number the setting takes: its smallest option, else its minimum, else its default. */
function lowest(param: ModelParameter): string | undefined {
  const numbers = param.options.map(item => Number(item.value)).filter(Number.isFinite);
  if (numbers.length > 0) return String(Math.min(...numbers));
  if (typeof param.min === 'number' && Number.isFinite(param.min)) return String(param.min);
  return param.default !== undefined && param.default !== '' ? param.default : undefined;
}

const SETTINGS: Array<{ id: RegExp; strictest(param: ModelParameter): string | undefined }> = [
  // Google: the threshold at which a request or result is blocked.
  { id: /^safety_?settings?$/i, strictest: param => option(param, ['BLOCK_LOW_AND_ABOVE', 'BLOCK_MEDIUM_AND_ABOVE']) ?? 'BLOCK_LOW_AND_ABOVE' },
  // Black Forest Labs: 0 (or the setting's minimum) is the strictest.
  { id: /^safety_?tolerance$/i, strictest: lowest },
  // OpenAI and Runway: "auto" is the standard check, "low" the loose one.
  { id: /^(content_?)?moderation(_?level)?$/i, strictest: param => option(param, ['auto', 'high', 'strict']) ?? 'auto' },
  { id: /^disable_?safety_?(checker|filter)$/i, strictest: param => option(param, ['false']) ?? 'false' },
  { id: /^enable_?safety_?(checker|filter)$/i, strictest: param => option(param, ['true']) ?? 'true' },
  { id: /^enable_?copyright_?filter$/i, strictest: param => option(param, ['true']) ?? 'true' },
];

/** The strictest value of each setting of the model that loosens its provider's filter. */
export function strictSettings(model: ModelDetail): Record<string, string> {
  const fixed: Record<string, string> = {};
  for (const group of model.parameters) {
    for (const param of group.items) {
      const rule = SETTINGS.find(setting => setting.id.test(param.id));
      const value = rule?.strictest(param);
      if (value !== undefined) fixed[param.id] = value;
    }
  }
  return fixed;
}

/**
 * The model without those settings in its form, with their strictest values
 * sent on every run, without intimate presets in its lists, and without fields
 * that take a voice to copy or a sound for a video to follow.
 */
export function withStrictSettings(model: ModelDetail): ModelDetail {
  const fixed = strictSettings(model);
  const voices = voiceFields(model);
  let changed = Object.keys(fixed).length > 0 || voices.size > 0;
  const parameters = model.parameters
    .map(group => ({
      ...group,
      items: group.items.filter(param => !(param.id in fixed) && !voices.has(param.id)).map(param => {
        const kept = withoutIntimatePresets(param);
        if (kept !== param) changed = true;
        return kept;
      }),
    }))
    .filter(group => group.items.length > 0);
  if (!changed) return model;
  return { ...model, parameters, ...(Object.keys(fixed).length > 0 ? { fixed: { ...model.fixed, ...fixed } } : {}) };
}
