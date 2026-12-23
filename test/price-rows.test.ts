import { afterEach, describe, expect, it } from 'vitest';
import { OAuth } from '../src/auth/oauth.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { buildParams, withDefaults } from '../src/gateway/gateway.js';
import { formatBalance, setMoneyUnit } from '../src/pricing/money.js';
import { quote, shortPricing } from '../src/pricing/price.js';
import type { ModelDetail, ModelParameter, PriceRow } from '../src/types.js';
import { WiroApi } from '../src/wiro/api.js';
import { WiroClient } from '../src/wiro/client.js';
import { fakeFetch, memoryStore, testPlatform, tokens } from './fake-wiro.js';

// Wiro's own rows for two live models (Tool/Detail dynamicprice, 2026-11-28).
const VEO_ROWS: PriceRow[] = [
  { inputs: { durationSeconds: '4', resolution: '720p' }, price: 1.6, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '6', resolution: '720p' }, price: 2.4, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '8', resolution: '720p' }, price: 3.2, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '4', resolution: '1080p' }, price: 1.6, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '6', resolution: '1080p' }, price: 2.4, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '8', resolution: '1080p' }, price: 3.2, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '4', resolution: '4k' }, price: 2.4, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '6', resolution: '4k' }, price: 3.6, priceMethod: 'per-run' },
  { inputs: { durationSeconds: '8', resolution: '4k' }, price: 4.8, priceMethod: 'per-run' },
];
const VSR_ROWS: PriceRow[] = [
  { inputs: { resolution: '720p' }, price: 0.015, priceMethod: 'per-input-video-second', maxSeconds: 60 },
  { inputs: { resolution: '1080p' }, price: 0.025, priceMethod: 'per-input-video-second', maxSeconds: 60 },
  { inputs: { resolution: '2160p' }, price: 0.1, priceMethod: 'per-input-video-second', maxSeconds: 20 },
];

function select(id: string, values: string[], extra: Partial<ModelParameter> = {}): ModelParameter {
  return { id, type: 'select', label: id, required: false, options: values.map(value => ({ label: value, value })), advanced: false, ...extra };
}

// The two models with a required select that has no catalog value yet, so it waits for a choice.
const veo: ModelDetail = {
  slug: 'google/veo3-1', title: 'Veo 3.1', categories: [], pricing: '$1.6 to $4.8 / per run',
  parameters: [{ title: '', items: [select('resolution', ['720p', '1080p', '4k'], { default: '720p' }), select('durationSeconds', ['4', '6', '8'], { required: true })] }],
};
const vsr: ModelDetail = {
  slug: 'kandinskylab/kandinsky-6-0-vsr-2-0', title: 'Kandinsky 6.0 VSR 2.0', categories: [],
  pricing: '$0.015 to $0.1 / per second of input video. Every video input counts for its length: `inputVideo`, `inputVideoUrl` and each file of `inputVideoMultiple` and `inputVideoUrlMultiple`. Each input counts at most 20 or 60 seconds, depending on the settings.',
  parameters: [{ title: '', items: [select('resolution', ['720p', '1080p', '2160p'], { required: true })] }],
};

function apiFor(row: Record<string, unknown>): WiroApi {
  const platform = testPlatform({ storage: memoryStore({ 'wiro.oauth.tokens': tokens() }) });
  const fetchImpl = fakeFetch({ 'Tool/Detail': () => ({ result: true, errors: [], tool: [row] }) });
  return new WiroApi(new WiroClient(DEFAULT_CONFIG, platform, new OAuth(platform, DEFAULT_CONFIG, fetchImpl), fetchImpl));
}

const options = (values: string[]) => values.map(value => ({ value, text: value }));

describe('price rows from Tool/Detail', () => {
  it('reads the rows and words the price line from them', async () => {
    const veoRow = {
      cleanslugowner: 'google', cleanslugproject: 'veo3-1', title: 'Veo 3.1', dynamicprice: JSON.stringify(VEO_ROWS),
      parameters: [{ title: '', items: [
        { id: 'resolution', type: 'select', defaultvalue: '720p', options: options(['720p', '1080p', '4k']) },
        { id: 'durationSeconds', type: 'select', required: true, defaultvalue: '4', options: options(['4', '6', '8']) },
      ] }],
    };
    const model = await apiFor(veoRow).getModel('google/veo3-1');
    expect(model.priceList).toEqual(VEO_ROWS);
    expect(model.pricing).toBe(veo.pricing);
    // The required select starts on its catalog value, as on the model's page, so the first price is that row's.
    expect(model.parameters).toEqual([{ title: '', items: [select('resolution', ['720p', '1080p', '4k'], { default: '720p' }), select('durationSeconds', ['4', '6', '8'], { required: true, default: '4' })] }]);
    expect(quote(model, withDefaults(model, {})).label).toBe('$1.60');

    const vsrRow = {
      cleanslugowner: 'kandinskylab', cleanslugproject: 'kandinsky-6-0-vsr-2-0', title: 'Kandinsky 6.0 VSR 2.0', dynamicprice: VSR_ROWS,
      parameters: [{ title: '', items: [{ id: 'resolution', type: 'select', required: 'true', defaultvalue: '1080p', options: options(['720p', '1080p', '2160p']) }] }],
    };
    const upscaler = await apiFor(vsrRow).getModel('kandinskylab/kandinsky-6-0-vsr-2-0');
    expect(upscaler.priceList).toEqual(VSR_ROWS);
    expect(upscaler.pricing).toBe(vsr.pricing);

    // Settings that no row prices are named, and a model without rows has none.
    const partial = await apiFor({ ...veoRow, dynamicprice: JSON.stringify(VEO_ROWS.filter(row => row.inputs?.['resolution'] !== '4k')) }).getModel('google/veo3-1');
    expect(partial.pricing).toBe('$1.6 to $3.2 / per run. Other values of `resolution` (`4k`): no fixed price; the charge follows the time the run takes.');
    const plain = await apiFor({ cleanslugowner: 'a', cleanslugproject: 'b', cps: '0', quegroupcps: '0.0005' }).getModel('a/b');
    expect([plain.priceList, plain.pricing]).toEqual([undefined, '$0.0005 per second of run time']);
  });

  it('prices the chosen settings, and shows the range until a required one is chosen', () => {
    const model = { ...veo, priceList: VEO_ROWS };
    const before = quote(model, withDefaults(model, {}));
    expect([before.label, before.note]).toEqual(['from $1.60', 'From $1.60 to $4.80 per run, depending on the settings.']);
    expect(before.options?.length).toBe(9);
    expect(quote(model, withDefaults(model, { durationSeconds: '4' })).label).toBe('$1.60');
    expect(quote(model, withDefaults(model, { resolution: '4k', durationSeconds: '8' })).label).toBe('$4.80');
    expect(quote(model, withDefaults(model, { resolution: '1080p', durationSeconds: '8' })).label).toBe('$3.20');
  });

  it('prices input video by the clicked file, each input at most the row maxSeconds', () => {
    const model = { ...vsr, priceList: VSR_ROWS };
    const unchosen = quote(model, withDefaults(model, {}), { mediaSeconds: 12 });
    expect([unchosen.label, unchosen.note]).toEqual(['from $0.18', 'From $0.18 to $1.20 for this 12-second video, depending on the settings.']);
    const hd = quote(model, { resolution: '1080p' }, { mediaSeconds: 12 });
    expect([hd.label, hd.note]).toEqual(['about $0.30', 'Your request will cost $0.30 for 12 seconds of input video.']);
    const long = quote(model, { resolution: '1080p' }, { mediaSeconds: 75 });
    expect([long.label, long.note]).toEqual(['about $1.50', 'Your request will cost $1.50 for 60 seconds of input video. Only the first 60 seconds of each input are processed and billed.']);
    expect(quote(model, { resolution: '2160p' }, { mediaSeconds: 75 }).label).toBe('about $2.00');
  });

  it('prices the image taken from the page as one input image on every image made', async () => {
    // The image fields and the count of openai/gpt-image-2-6-flare, with a price per input image.
    const rows: PriceRow[] = [
      { inputs: { quality: 'low' }, price: 0.013, priceInput: 0.01, priceMethod: 'per-output-file' },
      { inputs: { quality: 'high' }, price: 0.028, priceInput: 0.01, priceMethod: 'per-output-file' },
    ];
    const model = await apiFor({
      cleanslugowner: 'openai', cleanslugproject: 'gpt-image-2-6-flare', title: 'GPT Image 2.6 Flare', dynamicprice: JSON.stringify(rows),
      parameters: [{ title: '', items: [
        { id: 'inputImage', type: 'combinefileinput', label: 'Input Images', defaultvalue: 'https://x.test/sample.webp' },
        { id: 'prompt', type: 'textarea', required: true, defaultvalue: 'A sample prompt' },
        { id: 'quality', type: 'select', required: true, defaultvalue: 'low', options: options(['low', 'high']) },
        { id: 'samples', type: 'number', required: true, defaultvalue: '1', minvalue: '1', maxvalue: '10' },
        { id: 'inputImageMask', type: 'combinefileinput', label: 'Mask Image (Edit)' },
      ] }],
    }).getModel('openai/gpt-image-2-6-flare');
    expect(model.priceList).toEqual(rows);
    expect(model.pricing).toBe('$0.013 to $0.028 / per output file, plus $0.01 per input image, on every output file');

    const shown = (files: string[], specific = {}) => {
      const result = quote(model, withDefaults(model, buildParams(model, { prompt: 'a', files: { image: files } }, specific)));
      return [result.label, result.note];
    };
    // The catalog's sample image is not sent, so it is not counted.
    expect(shown([])).toEqual(['$0.013', 'Your request will cost $0.013 per output file. Each input image adds $0.01 to every output file.']);
    expect(shown(['https://x.test/page.png'])).toEqual(['$0.023', 'Your request will cost $0.023 per output file. This includes $0.01 for 1 input image, which adds $0.01 to every output file.']);
    // The second address is the mask.
    expect(shown(['https://x.test/page.png', 'https://x.test/mask.png'], { samples: '3' })).toEqual(['$0.069', 'Your request will cost $0.023 per output file, $0.069 for 3 output files. This includes $0.03 for 1 input image, which adds $0.01 to every output file.']);
  });
});

describe('prices in credits', () => {
  afterEach(() => setMoneyUnit('usd'));

  it('shows a store build its amounts in credits: prices up, balances down, rates with their decimals', () => {
    setMoneyUnit('credits');
    const model = { ...veo, priceList: VEO_ROWS };
    const before = quote(model, withDefaults(model, {}));
    expect([before.label, before.note]).toEqual(['from 160 credits', 'From 160 credits to 480 credits per run, depending on the settings.']);
    expect(quote(model, withDefaults(model, { durationSeconds: '4' })).label).toBe('160 credits');
    const upscaler = { ...vsr, priceList: VSR_ROWS };
    const unknown = quote(upscaler, { resolution: '720p' });
    expect([unknown.label, unknown.note]).toEqual(['1.5 credits / video second', 'Your request will cost 1.5 credits per second of input video. Each input counts at most 60 seconds.']);
    expect(quote(upscaler, { resolution: '1080p' }, { mediaSeconds: 12 }).label).toBe('about 30 credits');
    // Wiro's own note too.
    const noted = quote({ ...veo, priceList: [{ inputs: {}, price: 0.123, priceMethod: 'per-run', note: 'Each run is $0.123, billed once.' }] }, {});
    expect([noted.label, noted.note]).toEqual(['13 credits', 'Each run is 12.3 credits, billed once.']);
    const images = quote({ ...veo, priceList: [{ inputs: {}, price: 0.013, priceInput: 0.01, priceMethod: 'per-output-file' }] }, { inputImage: ['a.png', 'b.png'], samples: '3' });
    expect([images.label, images.note]).toEqual(['10 credits', 'Your request will cost 3.3 credits per output file, 10 credits for 3 output files. This includes 6 credits for 2 input images. Each adds 1 credit to every output file.']);
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.015 to $0.025 / per second of input video' })).toBe('from 1.5 credits / video second');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.1 to $0.6 / per run' })).toBe('from 10 credits / run');
    expect(shortPricing({ slug: 'a', title: 'a', categories: [], pricing: '$0.15 to $1.8 / per run', discountPercent: 60 })).toBe('from 6 credits / run');
    expect([formatBalance(12.349), formatBalance(0.29), formatBalance(0.01)]).toEqual(['1,234 credits', '29 credits', '1 credit']);
  });
});
