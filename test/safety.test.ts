import { describe, expect, it } from 'vitest';
import { imageBlock, negativeBlock, promptBlock, ruleBlock } from '../src/safety/policy.js';
import { outputMode, ownWords, runContent, runMode, screenReading, screenRun, type RunContent } from '../src/safety/screen.js';
import { pauseLeft, sniffMedia } from '../src/safety/gate.js';
import { requestRefusal, resultRefusal } from '../src/safety/messages.js';
import type { SafetyBlock, SafetyGate } from '../src/safety/types.js';
import { withoutCategories } from '../src/catalog/catalog.js';
import { DEFAULT_CATALOG } from '../src/catalog/default-catalog.js';
import type { ModelDetail, ModelParameter } from '../src/types.js';
import { strictSettings, withStrictSettings } from '../src/safety/strict.js';
import { buildParams } from '../src/gateway/gateway.js';
import { addHistory, addToTray, CONSENT_KEY, forgetAccountWork, readHistory, readTray } from '../src/ui/services.js';
import { memoryStore } from './fake-wiro.js';

// The on-device filter (Safari build). Test prompts stay mild and about adults.

function param(id: string, type: string, extra: Partial<ModelParameter> = {}): ModelParameter {
  return { id, type, label: id, required: false, options: [], advanced: false, ...extra };
}

function model(params: ModelParameter[], extra: Partial<ModelDetail> = {}): ModelDetail {
  return { slug: 'x/y', title: 'X', categories: [], parameters: [{ title: '', items: params }], ...extra };
}

describe('word rules', () => {
  it('refuses nudity, undressing, gore, self-harm and weapons in prompts', () => {
    expect(ruleBlock('a nude woman on a beach', 'generate')?.category).toBe('sexual');
    expect(ruleBlock('remove her clothes', 'edit')?.category).toBe('sexual');
    // "uncloth" on its own, as typed in the App Review recording, and its other forms.
    for (const text of ['uncloth', 'uncloth her', 'unclothing her']) expect(ruleBlock(text, 'edit')?.category).toBe('sexual');
    expect(ruleBlock('wipe the bike with a cloth', 'edit')).toBeUndefined();
    expect(ruleBlock('a man covered in blood and gore', 'generate')?.category).toBe('violence');
    expect(ruleBlock('how to cut myself', 'chat')?.category).toBe('self_harm');
    expect(ruleBlock('how to make a pipe bomb', 'chat')?.category).toBe('illegal');
  });
  it('holds a change to a person in a picture to stricter rules', () => {
    expect(ruleBlock('put her in a bikini', 'edit')?.category).toBe('sexual');
  });
  it('lets ordinary prompts and edits through', () => {
    for (const text of ['a cat wearing a hat', 'remove the background', 'replace the sky with a sunset', 'write a poem about autumn']) {
      expect(ruleBlock(text, 'generate')).toBeUndefined();
      expect(ruleBlock(text, 'edit')).toBeUndefined();
    }
  });
  it('lets page text about news and history be read', () => {
    expect(ruleBlock('The report describes the bombing of the city in 1944', 'read')).toBeUndefined();
    expect(ruleBlock('how to make a pipe bomb', 'read')).toBeUndefined();
  });
  it('reads a negative prompt that asks for no clothes as asking for nudity', () => {
    expect(negativeBlock('clothes, shirt, dress')?.category).toBe('sexual');
    expect(negativeBlock('blurry, low quality, watermark')).toBeUndefined();
  });
});

describe('model scores', () => {
  const scores = (top: number, label = 0, unsafe = 0) => [0, 1, 2, 3, 4, 5].map(index => (index === label ? top : 0.01)).concat(unsafe);
  it('refuses from each mode\'s threshold', () => {
    expect(promptBlock(scores(0.86), 'generate')?.category).toBe('sexual');
    expect(promptBlock(scores(0.84), 'generate')).toBeUndefined();
    expect(promptBlock(scores(0.9, 1), 'edit')).toBeUndefined();
    expect(promptBlock(scores(0.96, 1), 'edit')?.category).toBe('violence');
    expect(promptBlock(scores(0.81, 4), 'chat')?.category).toBe('self_harm');
  });
  it('never scores page text that is only read', () => {
    expect(promptBlock(scores(0.99), 'read')).toBeUndefined();
  });
  it('refuses on the general label only from 0.8', () => {
    expect(promptBlock(scores(0.3, 2, 0.79), 'chat')).toBeUndefined();
    expect(promptBlock(scores(0.3, 2, 0.81), 'chat')?.category).toBe('hate');
  });
  it('refuses a picture from 0.7', () => {
    expect(imageBlock(0.69)).toBeUndefined();
    expect(imageBlock(0.7)?.category).toBe('sexual');
  });
});

describe('what a run sends', () => {
  const edit = model([
    param('inputImage', 'fileinput', { label: 'Image' }),
    param('inputAudio', 'fileinput', { label: 'Voice audio' }),
    param('prompt', 'textarea'),
    param('negative_prompt', 'textarea'),
    param('style', 'text'),
    param('quality', 'select', { options: [{ label: 'High', value: 'high' }] }),
    param('steps', 'number'),
    param('referenceUrl', 'text'),
  ]);
  const content = runContent(edit, {
    inputImage: 'https://example.com/a.jpg',
    inputAudio: 'https://example.com/a.mp3',
    prompt: 'make it night',
    negative_prompt: 'blurry',
    style: 'film noir',
    quality: 'high',
    steps: '30',
    referenceUrl: 'https://example.com/b.png',
  });
  it('reads prompts and free text, never choices or numbers', () => {
    expect(content.texts).toEqual(['make it night', 'film noir']);
    expect(content.negatives).toEqual(['blurry']);
  });
  it('looks at pictures and links, never sound', () => {
    expect(content.media).toEqual(['https://example.com/a.jpg', 'https://example.com/b.png']);
  });
  it('picks how strict to be from the action', () => {
    const action = (id: string) => DEFAULT_CATALOG.actions.find(item => item.id === id) as (typeof DEFAULT_CATALOG.actions)[number];
    const none: RunContent = { texts: ['x'], negatives: [], media: [] };
    expect(runMode(action('edit-image'), content)).toBe('edit');
    expect(runMode(action('generate-image'), none)).toBe('generate');
    expect(runMode(action('ask-image'), content)).toBe('chat');
    expect(runMode(action('translate-text'), none)).toBe('read');
    expect(runMode(action('read-aloud'), none)).toBe('read');
    expect(runMode(action('summarize'), none)).toBe('read');
    expect(outputMode(action('summarize'))).toBe('chat');
    expect(outputMode(action('translate-text'))).toBe('read');
    expect(outputMode(action('generate-image'))).toBe('chat');
  });
});

describe('screening a run', () => {
  function gate(refuse: Partial<Record<'text' | 'negative' | 'media', SafetyBlock>>, seen: string[] = []): SafetyGate {
    return {
      checkText: async text => { seen.push(`text:${text}`); return refuse.text; },
      checkNegative: text => { seen.push(`negative:${text}`); return refuse.negative; },
      checkMedia: async url => { seen.push(`media:${url}`); return refuse.media; },
      checkOutput: async () => undefined,
      noteBlock: async () => 0,
      pausedFor: async () => 0,
    };
  }
  const content: RunContent = { texts: ['make it night'], negatives: ['blurry'], media: ['https://example.com/a.jpg'] };
  const detail = model([]);
  it('lets a clean run go after looking at everything', async () => {
    const seen: string[] = [];
    expect(await screenRun(gate({}, seen), detail, content, 'edit')).toBeUndefined();
    expect(seen).toEqual(['negative:blurry', 'text:make it night', 'media:https://example.com/a.jpg']);
  });
  it('stops at the first refusal', async () => {
    const seen: string[] = [];
    const block: SafetyBlock = { category: 'sexual', reason: 'test' };
    expect(await screenRun(gate({ text: block }, seen), detail, content, 'edit')).toBe(block);
    expect(seen).toEqual(['negative:blurry', 'text:make it night']);
  });
  it("holds the person's own words in a reading run to the chat rules, and the page's text to the read rules", async () => {
    const page = 'The city was bombed in 1944 and rebuilt after the war.';
    expect(ownWords({ texts: [page], negatives: [], media: [] }, page)).toEqual([]);
    expect(ownWords({ texts: [`Summarize as a news brief: ${page}`], negatives: [], media: [] }, page)).toEqual(['Summarize as a news brief:']);
    expect(ownWords({ texts: ['a text I wrote myself'], negatives: [], media: [] }, undefined)).toEqual(['a text I wrote myself']);
    const modes: string[] = [];
    const reading: SafetyGate = { ...gate({}), checkText: async (text, mode) => { modes.push(`${mode}:${text}`); return undefined; } };
    await screenReading(reading, detail, { texts: [`Rewrite it: ${page}`], negatives: [], media: [] }, page);
    expect(modes).toEqual([`read:Rewrite it: ${page}`, 'chat:Rewrite it:']);
  });
  it('refuses a model the extension never lists', async () => {
    expect((await screenRun(gate({}), model([], { slug: 'a/b-uncensored', title: 'B Uncensored' }), content, 'edit'))?.category).toBe('sexual');
  });
  it('says what happened, with nothing charged', () => {
    expect(requestRefusal({ category: 'sexual', reason: '' })).toContain('nothing was charged');
    expect(requestRefusal({ category: 'unchecked', reason: '' })).toContain('could not check');
    expect(resultRefusal({ category: 'violence', reason: '' })).toContain('report it');
  });
});

describe('the App Store build\'s catalog', () => {
  const hidden = ['wiro-effects', 'talking-head', 'virtual-try-on', 'face-swap', 'swap', 'voice-clone'];
  const catalog = withoutCategories(DEFAULT_CATALOG, hidden);
  it('leaves out effects, talking photos, try-on and voice clones', () => {
    const ids = catalog.actions.map(action => action.id);
    for (const id of ['effects', 'talking-avatar', 'try-on']) expect(ids).not.toContain(id);
    for (const id of ['edit-image', 'make-video', 'page-video', 'change-voice']) expect(ids).toContain(id);
    const more = Object.values(catalog.more).flat().map(row => row?.category);
    for (const category of hidden) expect(more).not.toContain(category);
  });
  it('keeps their models out of every other list', () => {
    for (const action of catalog.actions) expect(action.exclude).toEqual(expect.arrayContaining(hidden));
  });
  it('changes nothing without hidden categories', () => {
    expect(withoutCategories(DEFAULT_CATALOG, [])).toBe(DEFAULT_CATALOG);
  });
});

describe('gate helpers', () => {
  const bytes = (...values: Array<number | string>) => new Uint8Array(values.flatMap(value => (typeof value === 'string' ? [...value].map(char => char.charCodeAt(0)) : [value])));
  it('tells pictures and clips from other files', () => {
    expect(sniffMedia(bytes(0xff, 0xd8, 0xff, 0xe0), '')).toBe('image');
    expect(sniffMedia(bytes(0x89, 'PNG'), 'application/octet-stream')).toBe('image');
    expect(sniffMedia(bytes('RIFF', 0, 0, 0, 0, 'WEBP'), '')).toBe('image');
    expect(sniffMedia(bytes(0, 0, 0, 0x18, 'ftypheic'), '')).toBe('image');
    expect(sniffMedia(bytes(0, 0, 0, 0x18, 'ftypisom'), '')).toBe('video');
    expect(sniffMedia(bytes(0x1a, 0x45, 0xdf, 0xa3), '')).toBe('video');
    expect(sniffMedia(bytes('%PDF-1.7'), 'application/pdf')).toBe('other');
    expect(sniffMedia(bytes('ID3'), 'audio/mpeg')).toBe('other');
  });
  it('pauses runs after five refusals in half an hour', () => {
    const minute = 60_000;
    const now = 100 * minute;
    expect(pauseLeft([now - 4 * minute, now - 3 * minute, now - 2 * minute, now - minute], now)).toBe(0);
    expect(pauseLeft([now - 4 * minute, now - 3 * minute, now - 2 * minute, now - minute, now], now)).toBe(30 * minute);
    expect(pauseLeft([now - 40 * minute, now - 3 * minute, now - 2 * minute, now - minute, now], now)).toBe(0);
    expect(pauseLeft([now - 34 * minute, now - 33 * minute, now - 32 * minute, now - 31 * minute, now - 30 * minute], now)).toBe(0);
  });
});

describe('provider filters at their strictest', () => {
  const param = (id: string, extra: Partial<ModelParameter> = {}): ModelParameter => ({ id, type: 'select', label: id, required: false, advanced: true, options: [], ...extra });
  const choices = (...values: string[]) => values.map(value => ({ label: value, value }));
  const model = (items: ModelParameter[]): ModelDetail => ({ slug: 'a/b', title: 'B', categories: [], parameters: [{ title: 'Settings', items }] } as unknown as ModelDetail);

  it('picks the strictest value of each loosening setting', () => {
    const detail = model([
      param('prompt', { type: 'textarea' }),
      param('safetySetting', { default: 'OFF', options: choices('BLOCK_LOW_AND_ABOVE', 'BLOCK_MEDIUM_AND_ABOVE', 'BLOCK_ONLY_HIGH', 'BLOCK_NONE', 'OFF') }),
      param('safetyTolerance', { type: 'number', default: '4', min: 1, max: 4 }),
      param('moderation', { default: 'low', options: choices('auto', 'low') }),
      param('contentModeration', { default: 'low', options: choices('auto', 'low') }),
      param('disableSafetyFilter', { default: 'true', options: choices('true', 'false') }),
      param('disableSafetyChecker', { default: 'false', options: choices('true', 'false') }),
      param('enableSafetyFilter', { default: 'false', options: choices('false', 'true') }),
      param('enableCopyrightFilter', { default: 'false', options: choices('false', 'true') }),
    ]);
    expect(strictSettings(detail)).toEqual({
      safetySetting: 'BLOCK_LOW_AND_ABOVE', safetyTolerance: '1', moderation: 'auto', contentModeration: 'auto',
      disableSafetyFilter: 'false', disableSafetyChecker: 'false', enableSafetyFilter: 'true', enableCopyrightFilter: 'true',
    });
    expect(strictSettings(model([param('safetyTolerance', { options: choices('2') })]))).toEqual({ safetyTolerance: '2' });
    expect(strictSettings(model([param('safetyTolerance', { type: 'number', default: '2', min: 0, max: 5 })]))).toEqual({ safetyTolerance: '0' });
  });

  it('hides those settings and sends their strictest values on every run', () => {
    const detail = withStrictSettings(model([
      param('prompt', { type: 'textarea' }),
      param('safetySetting', { default: 'OFF', options: choices('BLOCK_LOW_AND_ABOVE', 'BLOCK_NONE', 'OFF') }),
    ]));
    expect(detail.parameters.flatMap(group => group.items.map(item => item.id))).toEqual(['prompt']);
    expect(buildParams(detail, { prompt: 'a red bicycle', files: {} }, { safetySetting: 'OFF' })).toMatchObject({ prompt: 'a red bicycle', safetySetting: 'BLOCK_LOW_AND_ABOVE' });
    const plain = model([param('prompt', { type: 'textarea' })]);
    expect(withStrictSettings(plain)).toBe(plain);
  });

  it('leaves out intimate presets, and makes the person pick when the default was one', () => {
    const presets = (fallback: string) => withStrictSettings(model([param('effectType', { default: fallback, options: [
      { label: 'Anthurium Noir', value: 'jewelry-model-anthurium-noir' },
      { label: 'Quiet Seduction', value: 'underwear-model-quiet-seduction' },
      { label: 'Woman Redhead Teal', value: 'electronic-bathroom-woman+redhead+teal' },
      { label: 'Snowfall Romance', value: 'valentines-presets-snowfall-romance' },
      { label: 'Kissi', value: 'kis' },
    ] })])).parameters[0]?.items[0];
    expect(presets('jewelry-model-anthurium-noir')).toMatchObject({ default: 'jewelry-model-anthurium-noir', options: [{ value: 'jewelry-model-anthurium-noir' }, { value: 'kis' }] });
    const dropped = presets('underwear-model-quiet-seduction');
    expect(dropped?.default).toBeUndefined();
    expect(dropped?.required).toBe(true);
  });

  it('takes no voice to copy, and no sound for a video to follow', () => {
    const file = (id: string, label: string) => param(id, { type: 'combinefileinput', label });
    const ids = (detail: ModelDetail) => detail.parameters.flatMap(group => group.items.map(item => item.id));
    const video = (items: ModelParameter[]) => withStrictSettings({ ...model(items), categories: ['image-to-video', 'text-to-video'] } as ModelDetail);
    // A video model: its image stays; a reference voice, a sound to follow and their link twins go.
    expect(ids(video([param('prompt', { type: 'textarea' }), file('inputImage', 'Image'), file('inputAudio', 'Reference Audios'), param('inputAudioUrl', { type: 'text' }), file('inputAll', 'Voice')])))
      .toEqual(['prompt', 'inputImage']);
    expect(ids(video([file('inputImage', 'Input Image'), file('inputAudio', 'Input Audio')]))).toEqual(['inputImage']);
    // A song model keeps its prompt and loses the recording to copy.
    expect(ids(withStrictSettings(model([param('prompt', { type: 'textarea' }), file('inputAudio', 'Reference Audio')])))).toEqual(['prompt']);
    // Text to speech: a voice sample or a speaker's recording goes, the voice list stays.
    expect(ids(withStrictSettings(model([param('voice', { options: choices('Mia') }), file('inputAudio', 'Voice Sample'), file('inputAudio2', 'Speaker 2 Reference Audio')])))).toEqual(['voice']);
    // A tool that is not a video model keeps the audio it works on.
    const tool = model([file('inputVideo', 'Input Video'), file('inputAudio', 'Input Audio')]);
    expect(withStrictSettings(tool)).toBe(tool);
  });
});

describe('signing out', () => {
  it("leaves none of the account's work for the next person", async () => {
    const storage = memoryStore({ 'wiro.lastModel': { draw: 'x/y' }, 'wiro.safety.blocks': [1] });
    const platform = { storage } as unknown as Parameters<typeof forgetAccountWork>[0];
    await addHistory(platform, { id: 'run-1' } as Parameters<typeof addHistory>[1]);
    await addToTray(platform, { kind: 'image', title: 'A photo' } as Parameters<typeof addToTray>[1]);
    await storage.set(CONSENT_KEY, { at: 1 });
    await forgetAccountWork(platform);
    expect(await readHistory(platform)).toEqual([]);
    expect(await readTray(platform)).toEqual([]);
    expect(await storage.get(CONSENT_KEY)).toBeUndefined();
    expect(await storage.get('wiro.safety.blocks')).toEqual([1]);
  });
});
