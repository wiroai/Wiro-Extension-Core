import { describe, expect, it } from 'vitest';
import { challengeFor, randomString } from '../src/auth/pkce.js';
import { buildParams, fitValue, missingInputs, slotsFor, acceptsInput, inputFit, withDefaults } from '../src/gateway/gateway.js';
import { offerPricing, quote, shortPricing, priceSortKey, formatUsd } from '../src/pricing/price.js';
import { validCatalog } from '../src/catalog/catalog.js';
import { DEFAULT_CATALOG } from '../src/catalog/default-catalog.js';
import { buildMenus, jobFromClick, type MenuItem } from '../src/background/menus.js';
import { ModelDirectory } from '../src/catalog/models.js';
import type { WiroApi } from '../src/wiro/api.js';
import type { ModelDetail, ModelParameter } from '../src/types.js';

function param(id: string, type: string, extra: Partial<ModelParameter> = {}): ModelParameter {
  return { id, type, label: id, required: false, options: [], advanced: false, ...extra };
}

function model(params: ModelParameter[], extra: Partial<ModelDetail> = {}): ModelDetail {
  return { slug: 'x/y', title: 'X', categories: [], parameters: [{ title: '', items: params }], ...extra };
}

describe('pkce', () => {
  it('makes the RFC 7636 challenge', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('makes verifiers from the unreserved set', () => {
    expect(randomString(64)).toMatch(/^[A-Za-z0-9._~-]{64}$/);
  });
});

describe('model directory', () => {
  it('asks once while an account is signed in, and again for the next account', async () => {
    let discountPercent: number | undefined = 50;
    let asked = 0;
    const api = { getModel: async () => { asked += 1; return model([], { discountPercent }); } };
    const directory = new ModelDirectory(api as unknown as WiroApi);
    await directory.detail('x/y');
    expect((await directory.detail('x/y')).discountPercent).toBe(50);
    expect(asked).toBe(1);
    // Signed out, and another account signs in: the last account's own discount must be gone.
    discountPercent = undefined;
    directory.forget();
    expect((await directory.detail('x/y')).discountPercent).toBeUndefined();
    expect(asked).toBe(2);
  });

  it('keeps nothing from a list that was still loading at the sign-out', async () => {
    let answer: (page: { models: ModelDetail[]; nextStart: null }) => void = () => {};
    const api = { searchModels: () => new Promise(resolve => { answer = resolve; }) };
    const directory = new ModelDirectory(api as unknown as WiroApi);
    const last = directory.list(['upscale']);
    const answerLast = answer;
    directory.forget();
    answerLast({ models: [model([], { discountPercent: 50 })], nextStart: null });
    expect((await last)[0]?.discountPercent).toBe(50);
    const next = directory.list(['upscale']);
    answer({ models: [model([])], nextStart: null });
    expect((await next)[0]?.discountPercent).toBeUndefined();
  });

  it('puts the lowest price after the discount first', async () => {
    const models = [
      model([], { slug: 'a/dear', pricing: '$0.1 / per run' }),
      model([], { slug: 'a/offer', pricing: '$0.15 to $1.8 / per run', discountPercent: 60 }),
      model([], { slug: 'a/cheap', pricing: '$0.01 / per run' }),
      model([], { slug: 'a/free', pricing: 'Set when the run ends: $0.14 per 1M input tokens', discountPercent: 100 }),
    ];
    const api = { searchModels: async () => ({ models, nextStart: null }) };
    const list = await new ModelDirectory(api as unknown as WiroApi).list(['x'], 'price');
    expect(list.map(item => item.slug)).toEqual(['a/free', 'a/cheap', 'a/offer', 'a/dear']);
  });
});

describe('gateway', () => {
  // MiniMax H3 Lite: first and last frame, prompt, duration (4-15), resolution.
  const h3 = model([
    param('inputImage', 'combinefileinput', { label: 'First Frame Image' }),
    param('prompt', 'textarea', { required: true }),
    param('duration', 'number', { required: true, min: 4, max: 15, default: '5' }),
    param('resolution', 'select', { required: true, options: [{ label: '480P', value: '480P' }, { label: '768P', value: '768P' }] }),
    param('inputImageLast', 'combinefileinput', { label: 'Last Frame Image', advanced: true }),
    param('ratio', 'select', { advanced: true, options: [{ label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }] }),
  ]);
  // Hailuo-like: different names for the same ideas.
  const other = model([
    param('first_frame_image', 'fileinput', { required: true, label: 'Image' }),
    param('text', 'textarea'),
    param('durationSeconds', 'select', { options: [{ label: '6', value: '6' }, { label: '10', value: '10' }] }),
    param('quality', 'select', { options: [{ label: '768P', value: '768P' }, { label: '1080P', value: '1080P' }] }),
  ]);

  it('finds the common slots under different names', () => {
    const a = slotsFor(h3);
    expect(a.named.prompt?.id).toBe('prompt');
    expect(a.named.duration?.id).toBe('duration');
    expect(a.named.resolution?.id).toBe('resolution');
    expect(a.files.map(slot => [slot.param.id, slot.kind, slot.mode])).toEqual([['inputImage', 'image', 'list'], ['inputImageLast', 'image', 'list']]);
    const b = slotsFor(other);
    expect(b.named.prompt?.id).toBe('text');
    expect(b.named.duration?.id).toBe('durationSeconds');
    expect(b.named.resolution?.id).toBe('quality');
  });

  it('maps the same common values onto each model', () => {
    const common = { files: { image: ['https://cdn.example/dog.jpg'] }, prompt: 'the dog runs', duration: '5', resolution: '768P' };
    expect(buildParams(h3, common)).toEqual({ inputImage: ['https://cdn.example/dog.jpg'], prompt: 'the dog runs', duration: '5', resolution: '768P' });
    // 5 seconds snaps to 6, the nearest option; the last-frame field does not take the only image.
    expect(buildParams(other, common)).toEqual({ first_frame_image: 'https://cdn.example/dog.jpg', text: 'the dog runs', durationSeconds: '6', quality: '768P' });
  });

  it('fits values to ranges and options', () => {
    expect(fitValue(param('d', 'number', { min: 4, max: 15 }), '30')).toBe('15');
    expect(fitValue(param('r', 'select', { options: [{ label: '1K', value: '1K' }, { label: '2K', value: '2K' }] }), '1k')).toBe('1K');
  });

  it('puts multifileinput URLs in the paired UrlMultiple field', () => {
    const cv = model([param('inputDocumentMultiple', 'multifileinput', { required: true }), param('inputDocumentUrlMultiple', 'text')]);
    const params = buildParams(cv, { files: { file: ['https://a/1.pdf', 'https://a/2.pdf'] } });
    expect(params).toEqual({ inputDocumentUrlMultiple: 'https://a/1.pdf,https://a/2.pdf' });
    expect(missingInputs(cv, params)).toEqual([]);
  });

  it('sends a clicked image to a document field', () => {
    // dots.ocr takes images through a document list.
    const ocr = model([param('inputDocumentMultiple', 'multifileinput', { required: true }), param('inputDocumentUrlMultiple', 'text')]);
    expect(acceptsInput(ocr, 'image')).toBe(true);
    expect(inputFit(ocr, 'image')).toBe('full');
    expect(buildParams(ocr, { files: { image: ['https://a/scan.png'] } })).toEqual({ inputDocumentUrlMultiple: 'https://a/scan.png' });
  });

  it('knows what a model accepts', () => {
    expect(acceptsInput(h3, 'image')).toBe(true);
    expect(acceptsInput(h3, 'video')).toBe(false);
    expect(acceptsInput(other, 'text')).toBe(true);
  });

  it('tells a full fit from one that needs another file', () => {
    // A reference-to-video model: takes images, but a reference video is required too.
    const r2v = model([param('inputImageReference', 'combinefileinput'), param('inputVideo', 'combinefileinput', { required: true, label: 'reference_videos' })]);
    expect(inputFit(h3, 'image')).toBe('full');
    expect(inputFit(r2v, 'image')).toBe('partial');
    expect(inputFit(r2v, 'audio')).toBe('none');
  });

  it('sends a checkbox as the person left it', () => {
    const boxes = model([param('enhance', 'checkbox', { default: 'true' }), param('upscale', 'checkbox', { default: 'false' }), param('loop', 'checkbox', { default: 'false' })]);
    expect(buildParams(boxes, { files: {} }, { enhance: false, upscale: true })).toEqual({ enhance: 'false', upscale: 'true' });
    expect(buildParams(boxes, { files: {} })).toEqual({});
  });

  it('fills defaults for pricing', () => {
    const kling = model([param('mode', 'select', { default: 'std', options: [{ label: 'std', value: 'std' }] }), param('duration', 'select', { default: '5', options: [] })],
      { priceList: [{ inputs: { mode: 'std', duration: '5' }, price: 0.42, priceMethod: 'per-run' }, { inputs: { mode: 'pro', duration: '5' }, price: 0.56, priceMethod: 'per-run' }] });
    expect(quote(kling, withDefaults(kling, {})).label).toBe('$0.42');
  });
});

describe('price', () => {
  const h3Rows = model([], {
    priceList: [
      { inputs: { resolution: '480P', duration: '5' }, price: 0.125, priceMethod: 'per-run' },
      { inputs: { resolution: '768P', duration: '5' }, price: 0.2, priceMethod: 'per-run' },
    ],
  });
  it('picks the row for the chosen settings', () => {
    expect(quote(h3Rows, { resolution: '768P', duration: '5' }).label).toBe('$0.20');
    expect(quote(h3Rows, { resolution: '480P', duration: '5' }).amount).toBe(0.125);
  });
  it('prices per character', () => {
    const tts = model([], { priceList: [{ inputs: {}, price: 0.00004, priceMethod: 'per-input-character' }] });
    expect(quote(tts, {}, { promptChars: 66 }).label).toBe('$0.00264');
  });
  it('prices per output file', () => {
    const nb = model([], { priceList: [{ inputs: { resolution: '1K' }, price: 0.067, priceMethod: 'per-output-file' }] });
    expect(quote(nb, { resolution: '1K', n: '2' }).label).toBe('$0.134');
    expect(quote(nb, { resolution: '1K', n: '2' }).note).toBe('Your request will cost $0.067 per output file, $0.134 for 2 output files.');
    // `samples` counts before `n`, in whole files; with enableSequential on it is only the most the model may make.
    expect(quote(nb, { resolution: '1K', samples: '3', n: '2' }).label).toBe('$0.201');
    expect(quote(nb, { resolution: '1K', samples: '2.9' }).label).toBe('$0.134');
    expect(quote(nb, { resolution: '1K', samples: '3', enableSequential: 'false' }).label).toBe('$0.201');
    expect(quote(nb, { resolution: '1K', samples: '3', enableSequential: 'true' }).note).toBe('Your request will cost $0.067 per output file.');
  });
  it('adds the price per input image to every output file', () => {
    // Output files x (price + input images x priceInput), as Wiro bills it.
    const charge = (row: { price: number; priceInput?: number }, params: Record<string, unknown>) =>
      quote(model([], { priceList: [{ inputs: {}, priceMethod: 'per-output-file', ...row }] }), { prompt: 'a', ...params }).amount;
    expect(charge({ price: 0.006, priceInput: 0.01 }, { samples: '1' })).toBe(0.006);
    expect(charge({ price: 0.006, priceInput: 0.01 }, { inputImage: ['a.png'], samples: '1' })).toBe(0.016);
    expect(charge({ price: 0.006, priceInput: 0.01 }, { inputImage: ['a.png', 'b.png'], samples: 3 })).toBe(0.078);
    expect(charge({ price: 0.05, priceInput: 0.01 }, { inputImage: ['a.png'], n: '4' })).toBe(0.24);
    expect(charge({ price: 0.211, priceInput: 0.01 }, { inputImage: Array.from({ length: 16 }, (_, index) => `${index}.png`), samples: '10' })).toBe(3.71);
    // A mask and a markup are not counted, nor are blank entries. The same image twice is two.
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: ['a.png'], inputImageMask: ['m.png'], inputImageMarkup: ['k.png'], samples: '2' })).toBe(0.07);
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: ['', ' ', 'a.png'], samples: '1' })).toBe(0.035);
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: ['a.png', 'a.png'], samples: '1' })).toBe(0.045);
    // Outside a list: one address is one image, several with commas are that many, and an image drawn in the page is one.
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: 'https://x.test/1.png', samples: '2' })).toBe(0.07);
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: ['a.png'], inputImageUrl: 'https://x.test/1.png,https://x.test/2.png', samples: '1' })).toBe(0.055);
    expect(charge({ price: 0.025, priceInput: 0.01 }, { inputImage: 'data:image/png;base64,iVBORw0KGgo=', samples: '1' })).toBe(0.035);
    // Without a price per input image, the images cost nothing. A run the model may make up to 4 files in starts at one.
    expect(charge({ price: 0.03 }, { inputImage: ['a.png', 'b.png'], samples: '2' })).toBe(0.06);
    expect(charge({ price: 0.03, priceInput: 0.01 }, { inputImage: ['a.png'], maxImages: '4' })).toBe(0.04);
  });
  it('says what the input images add', () => {
    const rows = [
      { inputs: { quality: 'low' }, price: 0.006, priceInput: 0.01, priceMethod: 'per-output-file' },
      { inputs: { quality: 'high' }, price: 0.211, priceInput: 0.01, priceMethod: 'per-output-file' },
    ];
    const gptImage = model([], { priceList: rows });
    const note = (params: Record<string, unknown>) => quote(gptImage, { quality: 'low', ...params }).note;
    expect(note({})).toBe('Your request will cost $0.006 per output file. Each input image adds $0.01 to every output file.');
    expect(note({ inputImage: ['a.png'] })).toBe('Your request will cost $0.016 per output file. This includes $0.01 for 1 input image, which adds $0.01 to every output file.');
    expect(note({ inputImage: ['a.png', 'b.png'], samples: '3' })).toBe('Your request will cost $0.026 per output file, $0.078 for 3 output files. This includes $0.06 for 2 input images. Each adds $0.01 to every output file.');
    expect(quote(gptImage, { quality: 'low' }).options?.map(option => [option.price, option.note])).toEqual([
      ['$0.006 / output', 'Plus $0.01 per input image, on every output file'], ['$0.211 / output', 'Plus $0.01 per input image, on every output file'],
    ]);
    // A row's own note does not hide it, and an offer comes off it too.
    const noted = quote(model([], { priceList: [{ ...rows[0]!, note: 'One picture.' }] }), { quality: 'low' });
    expect(noted.note).toBe('One picture. Each input image adds $0.01 to every output file.');
    const offer = quote(model([], { discountPercent: 50, priceList: rows }), { quality: 'low', inputImage: ['a.png', 'b.png'], samples: '3' });
    expect([offer.listLabel, offer.amount, offer.note]).toEqual(['$0.078', 0.039, 'Your request will cost $0.013 per output file, $0.039 for 3 output files. This includes $0.03 for 2 input images. Each adds $0.005 to every output file.']);
    expect(offer.options?.[0]?.note).toBe('Plus $0.005 per input image, on every output file');
    // A price per output megapixel keeps its own words.
    const flux = quote(model([], { priceList: [{ inputs: { inputImage: 'QUANTITY:1' }, price: 0.03, priceExtra: 0.015, priceInput: 0.015, priceMethod: 'per-output-megapixel' }] }), { inputImage: ['a.png', 'b.png'] });
    expect([flux.label, flux.note]).toEqual(['from $0.03', '$0.03 for an output image up to 1024 x 1024 pixels, plus $0.015 for each further 1024 x 1024 block, plus $0.015 per 1024 x 1024 block of each input image, at most 4 blocks per image.']);
  });
  it('is free after a 100% discount, however the model is priced', () => {
    const reported = [{ inputs: {}, price: 0, priceMethod: 'reported-price', note: '$0.14 per 1M input tokens.' }];
    for (const priced of [{ priceList: reported }, { priceList: [{ inputs: {}, price: 0.15, priceMethod: 'per-run' }] }, { estimatedCostUsd: 0.0023 }]) {
      expect(quote(model([], { ...priced, discountPercent: 100 }), {})).toMatchObject({ amount: 0, approximate: false, label: 'Free', discountPercent: 100 });
    }
  });
  it('counts the output files a run makes', () => {
    const priceList = [{ inputs: {}, price: 0.059, priceMethod: 'per-output-file' }];
    const param = (id: string, type: string): ModelParameter => ({ id, type, label: id, required: false, options: [], advanced: false });
    const [image, prompt] = [param('inputImage', 'combinefileinput'), param('prompt', 'textarea')];
    const three = { inputImage: ['a.png', 'b.png', 'c.png'] };
    // One for each size.
    const resize = model([image, prompt, param('targetSizes', 'multi-input')], { priceList });
    expect(quote(resize, { ...three, targetSizes: '1024x1024;1920x1080;1080x1920' }).amount).toBe(0.177);
    expect(quote(resize, { targetSizes: '1200x628, 1080x1080,' }).amount).toBe(0.118);
    expect(quote(resize, { targetSizes: ['1200x628'] }).amount).toBe(0.059);
    // One for each input file on a model without a prompt, and one from all of them with a prompt.
    expect(quote(model([image], { priceList }), three).amount).toBe(0.177);
    expect(quote(model([image], { priceList }), {}).amount).toBe(0.059);
    expect(quote(model([image, prompt], { priceList }), three).amount).toBe(0.059);
    // Kandinsky ImageSR 2.0 takes 8 images at 8K, and Wan 2.7 Image makes at most 4 separate images.
    const ten = { inputImage: Array.from({ length: 10 }, (_, index) => `${index}.png`) };
    expect(quote(model([image], { priceList }), { ...ten, maxSize: '8K' }).amount).toBe(0.472);
    expect(quote(model([image], { priceList }), { ...ten, maxSize: '4K' }).amount).toBe(0.59);
    expect(quote(model([image, prompt], { priceList }), { samples: '6', enableSequential: 'false' }).amount).toBe(0.236);
  });
  it('prices per second of input audio or video for the clicked file, each input at most maxSeconds', () => {
    const vsr = model([], { priceList: [
      { inputs: { resolution: '720p' }, price: 0.015, priceMethod: 'per-input-video-second', maxSeconds: 60 },
      { inputs: { resolution: '1080p' }, price: 0.025, priceMethod: 'per-input-video-second', maxSeconds: 60 },
    ] });
    const short = quote(vsr, { resolution: '1080p' }, { mediaSeconds: 12 });
    expect([short.label, short.note]).toEqual(['about $0.30', 'Your request will cost $0.30 for 12 seconds of input video.']);
    expect(short.amount).toBeCloseTo(0.3, 10);
    const long = quote(vsr, { resolution: '720p' }, { mediaSeconds: 75 });
    expect([long.label, long.note]).toEqual(['about $0.90', 'Your request will cost $0.90 for 60 seconds of input video. Only the first 60 seconds of each input are processed and billed.']);
    expect(long.amount).toBeCloseTo(0.9, 10);
    const unknown = quote(vsr, { resolution: '720p' });
    expect([unknown.label, unknown.note]).toEqual(['$0.015 / video second', 'Your request will cost $0.015 per second of input video. Each input counts at most 60 seconds.']);
    expect(unknown.options?.map(option => option.price)).toEqual(['$0.015 / video second, each input at most 60 seconds', '$0.025 / video second, each input at most 60 seconds']);

    const music = model([], { priceList: [{ inputs: {}, price: 0.008, priceMethod: 'per-input-audio-second' }] });
    expect(quote(music, {}, { mediaSeconds: 30 }).note).toBe('Your request will cost $0.24 for 30 seconds of input audio.');
    expect(quote(music, {}).label).toBe('$0.008 / audio second');
    // maxSeconds counts only on the input-length methods.
    const avatar = model([], { priceList: [{ inputs: {}, price: 0.025, priceMethod: 'per-output-video-second', maxSeconds: 5 }] });
    expect(quote(avatar, { duration: 10 }).amount).toBeCloseTo(0.25, 10);
  });
  it('knows only the price methods Wiro bills by: an old id is billed by run time', () => {
    for (const old of ['cpr', 'cps', 'cpo', 'cpt', 'cp-pixel', 'cp-promptlength', 'cp-audiosecondslength', 'cp-outputVideoLength', 'cp-realtimeturn', 'cp-readoutput', 'cp', 'cp-request', 'cp-image', 'cp-frame', 'cp-byte']) {
      const result = quote(model([], { priceList: [{ inputs: {}, price: 0.5, priceMethod: old }] }), {});
      expect([result.label, result.note], old).toEqual(['by run time', 'No fixed price for these settings. The charge follows the run time.']);
    }
  });
  it('falls back to the summary', () => {
    expect(quote(model([], { pricing: '$0.01 / per run' }), {}).label).toBe('$0.01');
    expect(quote(model([], { pricing: '~$0.022195 per run (estimated)', estimatedCostUsd: 0.022195 }), {}).label).toBe('about $0.022');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.1 to $0.6 / per run' })).toBe('from $0.10 / run');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.14 to $0.24 / per output file' })).toBe('from $0.14 / output');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.015 to $0.025 / per second of input video' })).toBe('from $0.015 / video second');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.008 / per second of input audio' })).toBe('$0.008 / audio second');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0 / per run' })).toBe('free');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: 'Set when the run ends (listed estimate $0.02): $1 per 1M input tokens' })).toBe('about $0.02');
    expect(priceSortKey({ slug: 'a', title: 'a', categories: [], pricing: 'Set when the run ends: $0.0021 per 1000 tokens' })).toBe(Number.POSITIVE_INFINITY);
    expect(priceSortKey({ slug: 'a', title: 'a', categories: [], pricing: '$0.00004 / per prompt character' })).toBe(0.00004);
  });
  it('takes the discount off the price in a list row', () => {
    const short = (pricing: string | undefined, discountPercent: number, estimatedCostUsd?: number) =>
      shortPricing({ slug: 'a', title: 'a', categories: [], pricing, discountPercent, estimatedCostUsd });
    expect(short('$0.15 to $1.8 / per run', 60)).toBe('from $0.06 / run');
    expect(short('$0.003 to $0.03 / per run', 50)).toBe('from $0.0015 / run');
    expect(short('$0.0004 / per second of input video', 50)).toBe('$0.0002 / video second');
    expect(short('$0.04 / per output file, plus $0.01 per input image, on every output file', 50)).toBe('from $0.02 / output');
    expect(short('Set when the run ends (listed estimate $0.02): $1 per 1M input tokens', 50)).toBe('about $0.01');
    expect(short('~$0.02 per run (estimated)', 25)).toBe('about $0.015');
    expect(short(undefined, 50, 0.02)).toBe('about $0.01');
    // At 100% a run is free, however the model is priced.
    for (const pricing of ['$0.15 / per run', 'Set when the run ends: $0.14 per 1M input tokens', '~$0.02 per run (estimated)', undefined]) {
      expect(short(pricing, 100), pricing).toBe('free');
    }
    // The full line, shown on hover.
    expect(offerPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.15 to $10 / per run', discountPercent: 10 })).toBe('$0.135 to $9 / per run');
    expect(offerPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.15 / per run' })).toBe('$0.15 / per run');
  });
  it('formats dollars', () => {
    expect(formatUsd(0.2)).toBe('$0.20');
    expect(formatUsd(1.5)).toBe('$1.50');
    expect(formatUsd(0.01)).toBe('$0.01');
  });
  it('picks the row Wiro bills: the valid row with the highest file count', () => {
    const edit = model([], { priceList: [
      { inputs: { inputImage: 'QUANTITY:0' }, price: 0.03, priceMethod: 'per-run' },
      { inputs: { inputImage: 'QUANTITY:1' }, price: 0.04, priceMethod: 'per-run' },
      { inputs: { inputImage: 'QUANTITY:3' }, price: 0.05, priceMethod: 'per-run' },
    ] });
    expect(quote(edit, {}).amount).toBe(0.03);
    expect(quote(edit, { inputImage: ['a', 'b'] }).amount).toBe(0.04);
    expect(quote(edit, { inputImage: ['a', 'b', 'c', 'd'] }).amount).toBe(0.05);
    expect(quote(edit, { inputImage: ['a'] }).options?.map(option => [option.conditions[0], option.current])).toEqual([
      ['Input Image: No', false], ['Input Image: 1', true], ['Input Image: 3 or more', false],
    ]);
  });
  it('takes the first row whose values all match, like Wiro', () => {
    const rows = model([], { priceList: [
      { inputs: { quality: 'high' }, price: 0.78, priceMethod: 'per-run' },
      { inputs: {}, price: 0.52, priceMethod: 'per-run' },
    ] });
    expect(quote(rows, { quality: 'high' }).amount).toBe(0.78);
    expect(quote(rows, { quality: 'standard' }).amount).toBe(0.52);
  });
  it('shows a row note instead of the sentence', () => {
    const sulphur = model([], { priceList: [{ inputs: { resolution: '1080P' }, price: 0.06, priceMethod: 'per-output-video-second', note: 'Per second $0.06 for 1080P' }] });
    const result = quote(sulphur, { resolution: '1080P', duration: '5' });
    expect([result.label, result.note]).toEqual(['$0.30', 'Per second $0.06 for 1080P']);
    const free = model([], { priceList: [{ inputs: {}, price: 0, priceMethod: 'per-run', note: 'Free for now.' }] });
    expect([quote(free, {}).label, quote(free, {}).note]).toEqual(['Free', 'Free for now.']);
  });
  it('bills by run time when no row matches', () => {
    const rows = model([], { estimatedCostUsd: 0.05, priceList: [{ inputs: { resolution: '1K' }, price: 0.1, priceMethod: 'per-run' }] });
    expect(quote(rows, { resolution: '4K' }).label).toBe('about $0.05');
  });
  it('shows the offer price beside the list price', () => {
    const offer = model([], { discountPercent: 50, priceList: [{ inputs: {}, price: 0.52, priceMethod: 'per-run' }] });
    const result = quote(offer, {});
    expect([result.listLabel, result.label, result.amount, result.note]).toEqual(['$0.52', '$0.26', 0.26, 'Running this model on Wiro costs $0.26 in total.']);
    // Without rows the summary's amounts are scaled the same way.
    const summary = quote(model([], { discountPercent: 50, pricing: '$0.42 to $6.3 / per run' }), {});
    expect([summary.listLabel, summary.label, summary.note]).toEqual(['from $0.42', 'from $0.21', 'From $0.21 to $3.15 per run, depending on the settings.']);
  });
  it('reads the summary when there are no rows', () => {
    expect(quote(model([], { pricing: '$0.00004 / per prompt character. Every character of the `prompt` value counts.' }), {}, { promptChars: 66 }).label).toBe('$0.00264');
    expect(quote(model([], { pricing: '$0.0012 per second of run time', estimatedCostUsd: 0.03 }), {}).label).toBe('about $0.03');
    expect(quote(model([], { pricing: 'Set when the run ends (listed estimate $0.02): $1 per 1M input tokens' }), {}).note).toBe('$1 per 1M input tokens');
    const video = quote(model([], { pricing: '$0.06 / per second of output video', pricingNotes: ['Per second $0.06 for 1080P'] }), { duration: 10 });
    expect([video.label, video.note]).toEqual(['$0.60', 'Per second $0.06 for 1080P']);
    // The price line of a model with one price per second of input video, with its cap.
    const vsr = model([], { pricing: '$0.015 / per second of input video. Every video input counts for its length: `inputVideo`, `inputVideoUrl` and each file of `inputVideoMultiple` and `inputVideoUrlMultiple`. Each input counts at most 60 seconds.' });
    expect(quote(vsr, {}, { mediaSeconds: 90 }).amount).toBeCloseTo(0.9, 10);
    expect(quote(vsr, {}, { mediaSeconds: 10 }).amount).toBeCloseTo(0.15, 10);
    const range = quote(model([], { pricing: '$0.015 to $0.025 / per second of input video' }), {});
    expect([range.label, range.note]).toEqual(['from $0.015 / video second', 'From $0.015 to $0.025 per second of input video, depending on the settings.']);
    expect(quote(model([], { pricing: '$0.14 / per output file' }), { n: 3 }).label).toBe('$0.42');
  });
  it('reads the price per input image from the summary', () => {
    const one = model([], { pricing: '$0.04 / per output file, plus $0.01 per input image, on every output file' });
    const result = quote(one, { inputImage: ['a.png'], samples: '2' });
    expect([result.label, result.note]).toEqual(['$0.10', 'Your request will cost $0.05 per output file, $0.10 for 2 output files. This includes $0.02 for 1 input image, which adds $0.01 to every output file.']);
    const range = model([], { pricing: '$0.013 to $0.712 / per output file, plus $0.01 per input image, on every output file' });
    expect([quote(range, {}).label, quote(range, {}).note]).toEqual(['from $0.013', 'From $0.013 to $0.712 per output file, depending on the settings. Each input image adds $0.01 to every output file.']);
    const from = quote(range, { inputImage: ['a.png', 'b.png'] });
    expect([from.label, from.note]).toEqual(['from $0.033', 'From $0.033 to $0.732 per output file, depending on the settings. This includes $0.02 for 2 input images. Each adds $0.01 to every output file.']);
    // A list row stays short: the price without input images, as where it starts.
    expect([one, range].map(shortPricing)).toEqual(['from $0.04 / output', 'from $0.013 / output']);
  });
  it('turns a per-second range into totals when every setting counts the same seconds', () => {
    // The price line of kandinskylab/kandinsky-6-0-vsr-2-0: three rates, caps of 60 and 20 seconds.
    const vsr = model([], { pricing: '$0.015 to $0.1 / per second of input video. Every video input counts for its length: `inputVideo`, `inputVideoUrl` and each file of `inputVideoMultiple` and `inputVideoUrlMultiple`. Each input counts at most 20 or 60 seconds, depending on the settings.' });
    const short = quote(vsr, { resolution: '1080p' }, { mediaSeconds: 12 });
    expect([short.label, short.note]).toEqual(['from $0.18', 'From $0.18 to $1.20 for this 12-second video, depending on the settings.']);
    expect(short.amount).toBeCloseTo(0.18, 10);
    // Past the 20-second cap the seconds counted depend on the setting, so the rate stays per second.
    const long = quote(vsr, { resolution: '1080p' }, { mediaSeconds: 75 });
    expect([long.label, long.note]).toEqual(['from $0.015 / video second', 'From $0.015 to $0.10 per second of input video, depending on the settings. Each input counts at most 20 or 60 seconds, depending on the settings. This video is 75 seconds long.']);
    expect(long.amount).toBeCloseTo(0.3, 10);
    const unknown = quote(vsr, {});
    expect([unknown.label, unknown.amount]).toEqual(['from $0.015 / video second', undefined]);

    const audio = quote(model([], { pricing: '$0.006 to $0.01 / per second of input audio. Every audio input counts for its length: `inputAudio`, `inputAudioUrl` and each file of `inputAudioUrlMultiple`.' }), {}, { mediaSeconds: 30 });
    expect([audio.label, audio.note]).toEqual(['from $0.18', 'From $0.18 to $0.30 for this 30-second audio clip, depending on the settings.']);
    const someCapped = quote(model([], { pricing: '$0.006 to $0.01 / per second of input audio. With some settings each input counts at most 20 seconds.' }), {}, { mediaSeconds: 30 });
    expect(someCapped.label).toBe('from $0.006 / audio second');

    const output = model([], { pricing: '$0.07 to $0.14 / per second of output video' });
    expect([quote(output, { duration: '10' }).label, quote(output, { duration: '10' }).note]).toEqual(['from $0.70', 'From $0.70 to $1.40 for 10 seconds of output video, depending on the settings.']);
    expect(quote(output, {}).label).toBe('from $0.07 / video second');

    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.006 to $0.01 / per second of input audio' })).toBe('from $0.006 / audio second');
    // A range per run is unchanged.
    expect(quote(model([], { pricing: '$1.6 to $4.8 / per run' }), { resolution: '4k' }).label).toBe('from $1.60');
  });
});

describe('catalog and menus', () => {
  it('validates the bundled catalog and uses categories only', () => {
    const catalog = validCatalog(DEFAULT_CATALOG);
    expect(catalog?.actions.length).toBe(DEFAULT_CATALOG.actions.length);
    for (const action of DEFAULT_CATALOG.actions) {
      expect(action.categories.length > 0 || action.agent === 'studio').toBe(true);
    }
  });
  it('builds one Wiro parent per kind and parses clicks', async () => {
    const items: MenuItem[] = [];
    await buildMenus({ removeAll: async () => { items.length = 0; }, create: item => { items.push(item); } }, DEFAULT_CATALOG);
    // A selected text item and a media item can show together, so their titles differ.
    expect(items.filter(item => !item.parentId).map(item => [item.contexts?.[0], item.title])).toEqual([
      ['image', 'Wiro'],
      ['video', 'Wiro'],
      ['audio', 'Wiro'],
      ['selection', 'Wiro: selected text'],
      ['page', 'Wiro'],
    ]);
    const job = jobFromClick({ menuItemId: 'wiro:image:make-video', srcUrl: 'https://cdn.example/a.jpg', pageUrl: 'https://site.example/' });
    expect(job).toMatchObject({ kind: 'image', actionId: 'make-video', url: 'https://cdn.example/a.jpg' });
    expect(jobFromClick({ menuItemId: 'other' })).toBeUndefined();
  });
});
