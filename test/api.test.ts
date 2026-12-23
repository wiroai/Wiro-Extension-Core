import { afterEach, describe, expect, it, vi } from 'vitest';
import { OAuth } from '../src/auth/oauth.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { allParams, buildParams, missingInputs } from '../src/gateway/gateway.js';
import type { Platform } from '../src/platform.js';
import { setMoneyUnit } from '../src/pricing/money.js';
import { WiroApi } from '../src/wiro/api.js';
import { AuthRequiredError, READ_ACCESS_LINE, WiroClient, WiroError } from '../src/wiro/client.js';
import { settlePurchases } from '../src/wiro/store.js';
import { endedToken, fakeFetch, json, memoryStore, testPlatform, tokens, type Call, type Handler } from './fake-wiro.js';

const TOKENS_KEY = 'wiro.oauth.tokens';

function signedIn(handlers: Record<string, Handler>, extra: Partial<Platform> = {}) {
  const calls: Call[] = [];
  const storage = memoryStore({ [TOKENS_KEY]: tokens() });
  const platform = testPlatform({ storage, ...extra });
  const fetchImpl = fakeFetch(handlers, calls);
  const oauth = new OAuth(platform, DEFAULT_CONFIG, fetchImpl);
  const api = new WiroApi(new WiroClient(DEFAULT_CONFIG, platform, oauth, fetchImpl));
  const routes = () => calls.map(call => call.route);
  return { api, calls, routes, storage, platform };
}

function task(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: '501', socketaccesstoken: 'tok-501', modelslugowner: 'google', modelslugproject: 'veo3-1', status: 'task_start', pexit: '', outputs: [], ...extra };
}

afterEach(() => {
  vi.useRealTimers();
  setMoneyUnit('usd');
});

describe('calls to the Wiro API', () => {
  it('sends JSON with the access token and the client tag', async () => {
    const { api, calls } = signedIn({ 'Wallet/List': () => ({ result: true, errors: [], wallet: [{ symbol: 'USD', amount: '12.3', giftedamount: '1', storeamount: 0 }], workspace: { type: 'personal' }, caller: { projectid: '4821', keyaccess: 'full' } }) });
    expect(await api.getAccount()).toEqual({
      projectId: '4821',
      workspace: { kind: 'personal' },
      balance: { currency: 'USD', totalUsd: 13.3, depositUsd: 12.3, couponCreditUsd: 1, storeRevenueUsd: 0 },
    });
    expect(calls[0]?.url).toBe('https://api.wiro.ai/v1/Wallet/List');
    expect(calls[0]?.headers).toMatchObject({
      authorization: 'Bearer wiro_at_1',
      'content-type': 'application/json',
      'x-wiro-client': 'wiro-extension/chrome/0.2.0',
    });
  });

  it('refreshes an ended token once and repeats the call', async () => {
    const { api, routes, storage } = signedIn({
      'Wallet/List': (call, count) => (count === 1 ? endedToken() : { result: true, wallet: [], workspace: {} }),
      'Apps/OAuth/Token': () => ({ access_token: 'wiro_at_2', refresh_token: 'wiro_rt_2', expires_in: 3600 }),
    });
    expect((await api.getAccount()).balance).toBeNull();
    expect(routes()).toEqual(['Wallet/List', 'Apps/OAuth/Token', 'Wallet/List']);
    expect(await storage.get(TOKENS_KEY)).toMatchObject({ accessToken: 'wiro_at_2', refreshToken: 'wiro_rt_2' });
  });

  it('signs out when the refreshed token is refused too, also when only the body says so', async () => {
    const hidden = json({ result: false, errors: [{ code: 99, message: 'Your sign-in has ended. Sign in again.' }] }, 401);
    const { api, routes, storage } = signedIn({
      'Wallet/List': (call, count) => (count === 1 ? endedToken() : hidden),
      'Apps/OAuth/Token': () => ({ access_token: 'wiro_at_2', refresh_token: 'wiro_rt_2', expires_in: 3600 }),
    });
    await expect(api.getAccount()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(routes()).toEqual(['Wallet/List', 'Apps/OAuth/Token', 'Wallet/List']);
    expect(await storage.get(TOKENS_KEY)).toBeUndefined();
  });

  it('stays signed in on a 403 and says when the key has Read access', async () => {
    const { api, storage } = signedIn({
      'Run/google/veo3-1': () => json({ result: false, errors: [{ code: 0, message: 'This project\'s API key has Read access, so it can\'t run models.' }] }, 403),
      'Studio/Message/Send': () => json({ result: false, errors: [{ code: 0, message: 'Studio needs an API key with full access.' }] }, 403),
    });
    const run = await api.runModel('google/veo3-1', {}).catch((error: unknown) => error) as WiroError;
    expect([run.readAccess, run.message]).toEqual([true, READ_ACCESS_LINE]);
    const studio = await api.sendToStudio('Hi').catch((error: unknown) => error) as WiroError;
    expect([studio.readAccess, studio.message, studio.status]).toEqual([false, 'Studio needs an API key with full access.', 403]);
    expect(await storage.get(TOKENS_KEY)).toBeDefined();
  });

  it('waits for Retry-After on a busy read, and never repeats a run', async () => {
    vi.useFakeTimers();
    const { api, routes } = signedIn({
      'Tool/List': (call, count) => (count === 1 ? json({ error: 'temporarily_unavailable' }, 429, { 'Retry-After': '2' }) : { result: true, tool: [], total: 0 }),
      'Run/google/veo3-1': () => json({ error: 'temporarily_unavailable' }, 429, { 'Retry-After': '7' }),
    });
    const search = api.searchModels({ search: 'veo' });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await search).toEqual({ models: [], total: 0, nextStart: null });
    const run = await api.runModel('google/veo3-1', {}).catch((error: unknown) => error) as WiroError;
    expect([run.message, run.retryAfterSeconds]).toEqual(['Wiro is busy. Wait 7 seconds and try again.', 7]);
    expect(routes()).toEqual(['Tool/List', 'Tool/List', 'Run/google/veo3-1']);
  });

  it('keeps the sign-in when Wiro is not available', async () => {
    const { api, storage } = signedIn({
      'Wallet/List': () => json({ result: false, errors: [{ code: 0, message: 'Your sign-in could not be checked right now. Try again in a moment.' }] }, 503, { 'Retry-After': '5' }),
    });
    const failure = await api.getAccount().catch((error: unknown) => error) as WiroError;
    expect([failure.message, failure.transient, failure.retryAfterSeconds]).toEqual(['Your sign-in could not be checked right now. Try again in a moment.', true, 5]);
    expect(await storage.get(TOKENS_KEY)).toBeDefined();
  });
});

describe('models', () => {
  it('searches with Tool/List and reads each model\'s price line', async () => {
    const { api, calls } = signedIn({
      'Tool/List': () => ({
        result: true, total: '3',
        tool: [
          { cleanslugowner: 'google', cleanslugproject: 'veo3-1', title: 'Veo 3.1', categories: ['tool', 'text-to-video'], dynamicprice: '[{"inputs":{"durationSeconds":"4"},"price":1.6,"priceMethod":"per-run"},{"inputs":{"durationSeconds":"8"},"price":3.2,"priceMethod":"per-run"}]', discount: '20%' },
          { cleanslugowner: 'wiro', cleanslugproject: 'llm', title: 'LLM', categories: [], dynamicprice: '', cps: '0.0004', approximatelycost: '0' },
        ],
      }),
    });
    const page = await api.searchModels({ categories: ['text-to-video'], search: 'veo', limit: 2 });
    expect(calls[0]?.body).toEqual({ start: '0', limit: '2', search: 'veo', categories: ['text-to-video'], sort: 'relevance', hideworkflows: true, summary: true, searchfallback: true });
    expect(page.nextStart).toBe(2);
    expect(page.models).toEqual([
      { slug: 'google/veo3-1', title: 'Veo 3.1', categories: ['text-to-video'], pricing: '$1.6 to $3.2 / per run', estimatedCostUsd: null, discountPercent: 20 },
      { slug: 'wiro/llm', title: 'LLM', categories: [], pricing: '$0.0004 per second of run time', estimatedCostUsd: null },
    ]);
  });

  it('reads a model\'s form and price rows from Tool/Detail', async () => {
    const { api, calls } = signedIn({
      'Tool/Detail': () => ({
        result: true,
        tool: [{
          cleanslugowner: 'google', cleanslugproject: 'veo3-1', title: 'Veo 3.1', seodescription: 'Video with sound.', categories: [],
          dynamicprice: [{ inputs: { durationSeconds: '4' }, price: 1.6, priceMethod: 'per-run', note: '  4 seconds  ' }, { inputs: { durationSeconds: '8' }, price: 3.2, priceMethod: 'per-run', priceExtra: 'n/a' }],
          parameters: [{ title: 'Settings', items: [
            { id: 'prompt', type: 'textarea', label: 'Prompt', required: 'true', defaultvalue: 'A cat' },
            { id: 'durationSeconds', type: 'select', label: 'Duration', defaultvalue: '4', options: [{ value: '4', text: '4 s' }, { value: '8', text: '8 s' }] },
            { id: 'guidance', type: 'float', label: 'Guidance', defaultvalue: '3', minvalue: '1', maxvalue: '10', incrementby: '0.5', advanced: 'true' },
            { id: 'inputImageUrl', type: 'text', hidden: true },
          ] }, { title: 'Old', items: [{ id: 'x', type: 'text', hidden: 'true' }] }],
        }],
      }),
    });
    const model = await api.getModel('google/veo3-1');
    expect(calls[0]?.body).toEqual({ slugowner: 'google', slugproject: 'veo3-1' });
    // A row with an amount that is not a number makes the whole list unreadable, so the panel prices from the line.
    expect(model.priceList).toBeUndefined();
    expect(model.pricing).toBe('$1.6 to $3.2 / per run');
    expect(model.pricingNotes).toEqual(['4 seconds']);
    expect(model.description).toBe('Video with sound.');
    expect(model.parameters).toEqual([{ title: 'Settings', items: [
      { id: 'prompt', type: 'textarea', label: 'Prompt', sample: 'A cat', required: true, options: [], advanced: false },
      { id: 'durationSeconds', type: 'select', label: 'Duration', default: '4', required: false, options: [{ label: '4 s', value: '4' }, { label: '8 s', value: '8' }], advanced: false },
      { id: 'guidance', type: 'float', label: 'Guidance', default: '3', required: false, options: [], min: 1, max: 10, step: 0.5, advanced: true },
    ] }]);
    await expect(signedIn({ 'Tool/Detail': () => ({ result: true, tool: [] }) }).api.getModel('a/b')).rejects.toThrow('Model "a/b" not found.');
  });

  it('starts a required choice on its catalog value, as the model\'s page does', async () => {
    // Seedream 4.0's form: Size, the output count and Watermark are required and carry their values.
    const { api } = signedIn({
      'Tool/Detail': () => ({
        result: true,
        tool: [{
          cleanslugowner: 'bytedance', cleanslugproject: 'seedream-v4', title: 'Seedream 4.0', categories: [],
          parameters: [{ title: '', items: [
            { id: 'inputImage', type: 'combinefileinput', label: 'input image', required: false, defaultvalue: '', value: [] },
            { id: 'prompt', type: 'textarea', label: 'Prompt', required: true, defaultvalue: 'A desert at dusk', value: 'A desert at dusk' },
            { id: 'size', type: 'select', label: 'Size', required: true, defaultvalue: '2048x2048', value: '2048x2048', options: [{ value: '2048x2048', text: '2048x2048 (1:1)' }, { value: '2560x1440', text: '2560x1440 (16:9)' }] },
            { id: 'maxImages', type: 'number', label: 'Maximum number of output images', required: true, defaultvalue: '1', value: '1', minvalue: '1', maxvalue: '15' },
            { id: 'watermark', type: 'select', label: 'Watermark', required: true, defaultvalue: 'false', value: 'false', options: [{ value: 'false', text: 'false' }, { value: 'true', text: 'true' }] },
            { id: 'lyrics', type: 'textarea', label: 'Lyrics', required: true, defaultvalue: 'la la la' },
            { id: 'style', type: 'select', label: 'Style', required: true, defaultvalue: 'gone', options: [{ value: 'a', text: 'A' }] },
          ] }],
        }],
      }),
    });
    const model = await api.getModel('bytedance/seedream-v4');
    const byId = Object.fromEntries(allParams(model).map(param => [param.id, param]));
    expect([byId['size']?.default, byId['maxImages']?.default, byId['watermark']?.default]).toEqual(['2048x2048', '1', 'false']);
    // A required text keeps its value as a sample, and so does a value that is not one of the options.
    for (const id of ['prompt', 'lyrics', 'style']) expect(byId[id]?.default).toBeUndefined();
    expect(byId['lyrics']?.sample).toBe('la la la');

    const params = buildParams(model, { files: { image: ['https://a/bike.jpg'] }, prompt: 'a red bicycle in the rain' }, { lyrics: 'my words', style: 'a' });
    expect(params).toEqual({ inputImage: ['https://a/bike.jpg'], prompt: 'a red bicycle in the rain', size: '2048x2048', maxImages: '1', watermark: 'false', lyrics: 'my words', style: 'a' });
    expect(missingInputs(model, params)).toEqual([]);
    expect(missingInputs(model, buildParams(model, { files: {} })).map(param => param.id)).toEqual(['prompt', 'lyrics', 'style']);
  });
});

describe('runs', () => {
  it('maps Task/Detail statuses to states', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ status: 'task_queue' }, 'running'],
      [{ status: 'task_start' }, 'running'],
      [{ status: 'task_error' }, 'running'],
      [{ status: 'task_cancel' }, 'cancelled'],
      [{ status: 'task_postprocess_end', pexit: '0' }, 'completed'],
      [{ status: 'task_postprocess_end', pexit: '1' }, 'failed'],
    ];
    for (const [row, state] of cases) {
      const { api } = signedIn({ 'Task/Detail': () => ({ result: true, tasklist: [task(row)] }) });
      expect((await api.getTask({ id: '501' })).state).toBe(state);
    }
  });

  it('starts a run once and reads it until it ends, through a busy moment', async () => {
    vi.useFakeTimers();
    const states: string[] = [];
    const { api, calls, routes } = signedIn({
      'Run/google/veo3-1': () => ({ result: true, errors: [], taskid: '501', socketaccesstoken: 'tok-501' }),
      'Task/Detail': (call, count) => {
        if (count === 2) return json({ result: false, errors: [{ code: 0, message: 'Wiro is restarting.' }] }, 503);
        if (count < 4) return { result: true, tasklist: [task()] };
        return { result: true, tasklist: [task({
          status: 'task_postprocess_end', pexit: '0', elapsedseconds: '41.5', totalcost: '1.6', chargedcost: '1.28',
          outputs: [
            { name: 'out.mp4', contenttype: 'video/mp4', size: '1024', url: 'https://cdn1.wiro.ai/out.mp4' },
            { contenttype: 'raw', content: { segments: [{ type: 'thinking', text: 'hm' }, { type: 'answer', text: 'A ' }, { type: 'answer', text: 'cat.' }] } },
          ],
        })] };
      },
    });
    const run = api.runToEnd('google/veo3-1', { prompt: 'A cat', durationSeconds: '4' }, result => states.push(result.state));
    await vi.advanceTimersByTimeAsync(20_000);
    const final = await run;
    expect(routes()).toEqual(['Run/google/veo3-1', 'Task/Detail', 'Task/Detail', 'Task/Detail', 'Task/Detail']);
    expect(calls[0]?.body).toEqual({ prompt: 'A cat', durationSeconds: '4' });
    expect(calls[1]?.body).toEqual({ taskid: '501' });
    expect(states).toEqual(['submitted', 'running', 'running', 'completed']);
    expect(final).toEqual({
      state: 'completed',
      task: { id: '501', token: 'tok-501', model: 'google/veo3-1', status: 'task_postprocess_end', durationSeconds: 41.5, costUsd: 1.6, chargedUsd: 1.28 },
      outputs: [
        { name: 'out.mp4', mimeType: 'video/mp4', sizeBytes: 1024, url: 'https://cdn1.wiro.ai/out.mp4', kind: 'video' },
        { mimeType: 'text/plain', sizeBytes: null, kind: 'text', text: 'A cat.' },
      ],
      response: 'A cat.',
    });
  });

  it('reads what a finished run was charged, which Wiro books a moment later', async () => {
    vi.useFakeTimers();
    /** The charge, and how often the task was read for it. */
    const charge = async (...answers: Array<string | null | Error>) => {
      const { api, routes } = signedIn({
        'Task/Detail': () => {
          const answer = answers.shift() ?? null;
          if (answer instanceof Error) throw answer;
          return { result: true, tasklist: [task({ status: 'task_postprocess_end', pexit: '0', totalcost: '0.15', chargedcost: answer })] };
        },
      });
      const read = api.readCharge({ id: '501', model: 'google/veo3-1' });
      await vi.advanceTimersByTimeAsync(60_000);
      return [await read, routes().length];
    };
    expect(await charge(null, null, '0.06')).toEqual([0.06, 3]);
    expect(await charge('0')).toEqual([0, 1]);
    // Not booked in time: no amount, never $0.
    expect(await charge()).toEqual([undefined, 5]);
  });

  it('reads an LLM answer from its lines or its raw text', async () => {
    for (const [content, text] of [[{ answer: ['One', 'Two'] }, 'One\nTwo'], [{ raw: 'Plain' }, 'Plain']] as const) {
      const { api } = signedIn({ 'Task/Detail': () => ({ result: true, tasklist: [task({ status: 'task_postprocess_end', pexit: '0', outputs: [{ contenttype: 'raw', content }] })] }) });
      expect((await api.getTask({ token: 'tok-501' })).outputs[0]?.text).toBe(text);
    }
  });

  it('never sends a run again when Wiro did not answer it', async () => {
    let runs = 0;
    const calls: Call[] = [];
    const platform = testPlatform({ storage: memoryStore({ [TOKENS_KEY]: tokens() }) });
    const answers = fakeFetch({}, calls);
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/Run/')) {
        runs++;
        throw new TypeError('Failed to fetch');
      }
      return answers(input, init);
    }) as typeof fetch;
    const api = new WiroApi(new WiroClient(DEFAULT_CONFIG, platform, new OAuth(platform, DEFAULT_CONFIG, fetchImpl), fetchImpl));
    await expect(api.runToEnd('google/veo3-1', {}, () => undefined)).rejects.toThrow('Wiro did not answer, so this run may have started anyway.');
    expect(runs).toBe(1);
  });

  it('cancels a queued task by its id', async () => {
    const { api, calls } = signedIn({
      'Task/Detail': () => ({ result: true, tasklist: [task()] }),
      'Task/Cancel': () => ({ result: true, errors: [] }),
    });
    await api.cancelTask({ token: 'tok-501' });
    expect(calls.map(call => [call.route, call.body])).toEqual([['Task/Detail', { tasktoken: 'tok-501' }], ['Task/Cancel', { taskid: '501' }]]);
  });

  it('lists recent tasks', async () => {
    const { api, calls } = signedIn({ 'Task/List': () => ({ result: true, tasklist: [task({ status: 'task_cancel' })] }) });
    const { tasks } = await api.listTasks(5);
    expect(calls[0]?.body).toEqual({ type: 'model', sort: 'id', order: 'DESC', start: '0', limit: '5' });
    expect(tasks.map(item => [item.state, item.task.id, item.task.model])).toEqual([['cancelled', '501', 'google/veo3-1']]);
  });
});

describe('refusals', () => {
  const refused = (errors: unknown[], extra: Record<string, unknown> = {}) => () => ({ result: false, errors, ...extra });

  it('reads the code Wiro refused a run with', async () => {
    const rule = 'This API key can\'t use Video Generation models, and google/veo3-1 is one of them.';
    const limit = 'The daily spend limit for the browser extensions has $3.10 left of $5.00, and this run costs $4.00.';
    const cases: Array<[unknown[], number, string]> = [
      [[{ code: 92, message: rule }], 92, rule],
      [[{ code: '93', message: limit }], 93, limit],
      [[{ code: 97, message: 'Insufficient balance' }], 97, 'Your Wiro wallet balance is too low to start this run.'],
      [[{ code: 96, message: 'You have reached your concurrent task limit. With your current balance of $4.00, you can run up to 2 tasks at the same time. Add funds to increase your limit.' }], 96,
        'You have reached your concurrent task limit. With your current balance of $4.00, you can run up to 2 tasks at the same time. Add funds to increase your limit.'],
    ];
    for (const [errors, code, message] of cases) {
      const failure = await signedIn({ 'Run/google/veo3-1': refused(errors) }).api.runModel('google/veo3-1', {}).catch((error: unknown) => error) as WiroError;
      expect(failure.refusal?.code).toBe(code);
      expect(failure.refusal?.message).toBe(message);
      expect(failure.message.startsWith(message)).toBe(true);
    }
  });

  it('says what Studio needs to start, in dollars or in credits', async () => {
    const { api } = signedIn({ 'Studio/Message/Send': refused([{ code: 97, message: 'Insufficient balance' }], { walletUsd: 4.567, minTopup: 10 }) });
    const failure = await api.sendToStudio('Make a video').catch((error: unknown) => error) as WiroError;
    expect(failure.refusal?.message).toBe('Studio needs at least $10.00 in your Wiro wallet to start a turn; the wallet has $4.57.');
    expect(failure.refusal?.store?.message).toBe('Studio needs at least 1,000 credits to start a turn; you have 456 credits.');
  });
});

describe('Studio', () => {
  it('sends a message once and reads the turn and the runs it started', async () => {
    vi.useFakeTimers();
    const now = Math.floor(Date.now() / 1000);
    const { api, calls, routes } = signedIn({
      'Studio/Message/Send': () => ({ result: true, messageguid: 'm-1', agenttoken: 'a-1', status: 'agent_queue' }),
      'Studio/Message/Detail': (call, count) => {
        if (count === 1) return { result: false, errors: [{ code: 0, message: 'Message not found' }] };
        if (count === 2) return { result: true, data: { status: 'agent_start', createdat: now } };
        return { result: true, data: {
          status: 'agent_end', createdat: now, endedat: now + 60, tokencost: 120,
          response: 'Here is your video: MEDIA: https://cdn1.wiro.ai/u/final.mp4\nMore at https://example.com/page.',
        } };
      },
      'Studio/Tasks': () => ({ result: true, tasks: [
        { id: '903', status: 'task_postprocess_end', terminal: true, success: true, createtime: now + 20, model: { slugowner: 'wiro', slugproject: 'joiner', title: 'Joiner' },
          outputs: [{ contenttype: 'folder', children: [{ name: 'final.mp4', contenttype: 'video/mp4', size: '2048', url: 'https://cdn1.wiro.ai/u/final.mp4' }] }], totalcost: '0.5' },
        { id: '902', status: 'task_start', createtime: now + 10, model: { slugowner: 'minimax', slugproject: 'h3-lite' }, outputs: [] },
        { id: '700', status: 'task_postprocess_end', exitCode: 0, createtime: now - 600, model: { slugowner: 'x', slugproject: 'older' }, outputs: [] },
      ] }),
    });
    const sent = await api.sendToStudio('Make a video');
    expect(sent.done).toBe(false);
    expect(sent.session).toMatch(/^extension-[0-9a-f]{8}$/);
    expect(calls[0]?.body).toEqual({ message: 'Make a video', sessionkey: sent.session });

    const reading = api.getStudioMessage(sent.message.messageId, sent.session);
    await vi.advanceTimersByTimeAsync(60_000);
    const turn = await reading;
    expect(turn.done).toBe(true);
    expect(turn.message).toEqual({
      messageId: 'm-1', state: 'completed', status: 'agent_end', creditsUsed: 120,
      reply: 'Here is your video: MEDIA: https://cdn1.wiro.ai/u/final.mp4\nMore at https://example.com/page.',
      mediaUrls: ['https://cdn1.wiro.ai/u/final.mp4'],
    });
    expect(turn.llmCostUsd).toBe(1.2);
    expect(turn.modelRuns?.map(run => [run.id, run.model, run.state, run.outputs.length])).toEqual([['902', 'minimax/h3-lite', 'running', 0], ['903', 'wiro/joiner', 'completed', 1]]);
    expect(turn.modelRunsPending).toBe(true);
    expect(routes().filter(route => route === 'Studio/Message/Send')).toHaveLength(1);
    expect(calls.find(call => call.route === 'Studio/Message/Detail')?.body).toEqual({ messageguid: 'm-1', sessionkey: sent.session });

    // The next message goes to the same chat.
    await api.sendToStudio('Shorter, please');
    expect(calls.filter(call => call.route === 'Studio/Message/Send').map(call => call.body['sessionkey'])).toEqual([sent.session, sent.session]);
  });
});

describe('reports', () => {
  it('reports a result by its task', async () => {
    const { api, calls } = signedIn({ 'Report/Add': () => ({ result: true, errors: [] }) });
    await api.reportResult({ taskId: '501', reason: 'Harmful or offensive', description: ' It shows a weapon. ' });
    expect(calls[0]?.body).toEqual({ taskid: '501', reporttype: 'Harmful or offensive', description: ' It shows a weapon. ' });
    const again = signedIn({ 'Report/Add': () => ({ result: false, errors: [{ code: 0, message: 'You already reported this task.' }] }) });
    await expect(again.api.reportResult({ taskId: '501', reason: 'Other', description: 'x' })).rejects.toThrow('You already reported this result.');
  });
});

describe('credits bought in the App Store', () => {
  it('closes the purchases Wiro took and keeps the others open', async () => {
    const finished: string[][] = [];
    const store = {
      openPaywall: async () => undefined,
      pending: async () => [
        { transactionId: 't-1', productId: 'ai.wiro.credits.1000', signedTransaction: 'jws-1' },
        { transactionId: 't-2', productId: 'ai.wiro.credits.500', signedTransaction: 'jws-2' },
        { transactionId: 't-3', productId: 'ai.wiro.credits.500', signedTransaction: 'jws-3' },
      ],
      finish: async (ids: string[]) => { finished.push(ids); },
    };
    const { api, calls } = signedIn({
      'Apps/Iap/Verify': call => {
        if (call.body['signedTransaction'] === 'jws-1') return { result: true, status: 'credited', creditUsd: 10, finish: true };
        if (call.body['signedTransaction'] === 'jws-2') return { result: false, errors: [{ code: 0, message: 'Apple could not be reached.' }] };
        return json({ result: false, errors: [{ message: 'busy' }] }, 503);
      },
    }, { store });
    expect(await settlePurchases(api, store)).toEqual({ added: 1 });
    expect(finished).toEqual([['t-1']]);
    expect(calls.map(call => call.body)).toEqual([
      { platform: 'app-store', signedTransaction: 'jws-1', productId: 'ai.wiro.credits.1000' },
      { platform: 'app-store', signedTransaction: 'jws-2', productId: 'ai.wiro.credits.500' },
      { platform: 'app-store', signedTransaction: 'jws-3', productId: 'ai.wiro.credits.500' },
    ]);
  });

  it('asks Wiro for the products and hands its answer to the app', async () => {
    const { api, calls } = signedIn({ 'Apps/Iap/Products': () => ({ result: true, errors: [], products: [{ id: 'ai.wiro.credits.1000', creditUsd: 10 }] }) });
    expect(await api.storeProducts()).toEqual({ result: true, errors: [], products: [{ id: 'ai.wiro.credits.1000', creditUsd: 10 }] });
    expect(calls[0]?.body).toEqual({ platform: 'app-store' });
  });
});
