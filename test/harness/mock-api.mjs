// A local stand-in for the Wiro API (https://api.wiro.ai/v1) for UI tests. It
// serves Wiro's real public catalog (a Tool/List dump: categories, parameters,
// price rows) through Tool/List and Tool/Detail, and finishes runs with each
// model's own sample output. It logs every Run and Report/Add call so a test
// can check how the gateway mapped the inputs.
//
// node test/harness/mock-api.mjs <tool-list.json> [port]
//
// MOCK_DISCOUNT="klingai/kling-v3:50" gives the caller an offer on a model,
// MOCK_NO_PRICELIST=1 serves models without price rows, MOCK_BALANCE="0.20"
// sets the wallet, and MOCK_REFUSE=97 refuses every run with that code.
import http from 'node:http';
import fs from 'node:fs';

const [, , listFile, portArg] = process.argv;
const port = Number(portArg) || 8788;
const models = JSON.parse(fs.readFileSync(listFile, 'utf8')).tool;
const slugOf = m => `${m.cleanslugowner}/${m.cleanslugproject}`;
const bySlug = new Map(models.map(m => [slugOf(m), m]));
const DISCOUNTS = new Map(String(process.env.MOCK_DISCOUNT || '').split(',').filter(Boolean).map(pair => { const [slug, pct] = pair.split(':'); return [slug, Number(pct)]; }));

function row(m) {
  const out = { ...m, discount: DISCOUNTS.get(slugOf(m)) ?? null };
  if (process.env.MOCK_NO_PRICELIST === '1') delete out.dynamicprice;
  return out;
}

function mimeOf(url) {
  if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return 'video/mp4';
  if (/\.(mp3|wav|m4a|ogg)(\?|$)/i.test(url)) return 'audio/mpeg';
  if (/\.(png)(\?|$)/i.test(url)) return 'image/png';
  if (/\.(jpe?g|webp|gif)(\?|$)/i.test(url)) return 'image/webp';
  return 'application/octet-stream';
}

function price(m) {
  let rows = m.dynamicprice;
  if (typeof rows === 'string') { try { rows = JSON.parse(rows); } catch { rows = null; } }
  return Array.isArray(rows) && rows.length ? Number(rows[0].price) || 0 : Number(m.approximatelycost) || 0;
}

const refused = code => ({ result: false, errors: [{ code, message: {
  92: 'This API key can\'t use this model. Model Access rules decide which models can run.',
  93: 'The daily spend limit for the browser extensions has $0.10 left of $5.00, and this run costs $0.42. It resets at 00:00 UTC.',
  96: 'You have reached your concurrent task limit. With your current balance of $4.00, you can run up to 2 tasks at the same time. Add funds to increase your limit.',
  97: 'Insufficient balance',
}[code] ?? 'Refused.' }] });

const tasks = new Map();
let taskId = 1000;
let studioReads = 0;
const now = () => Math.floor(Date.now() / 1000);

function answer(route, body) {
  if (route === 'Tool/List') {
    const cats = body.categories || [];
    let list = models.filter(m => !cats.length || cats.some(c => (m.categories || []).includes(c)));
    if (body.search) list = list.filter(m => `${m.title} ${slugOf(m)} ${m.description}`.toLowerCase().includes(String(body.search).toLowerCase()));
    if (body.sort === 'ratedusercount') list = [...list].sort((a, b) => Number(b.ratedusercount || 0) - Number(a.ratedusercount || 0));
    const start = Number(body.start) || 0; const limit = Number(body.limit) || 20;
    return { result: true, errors: [], total: list.length, tool: list.slice(start, start + limit).map(row) };
  }
  if (route === 'Tool/Detail') {
    const m = bySlug.get(`${body.slugowner}/${body.slugproject}`);
    return m ? { result: true, errors: [], tool: [row(m)] } : { result: true, errors: [], tool: [] };
  }
  if (route === 'Wallet/List') {
    return { result: true, errors: [], wallet: [{ symbol: 'USD', amount: process.env.MOCK_BALANCE ?? '12.40', giftedamount: '0', storeamount: '0' }], workspace: { type: 'personal' } };
  }
  if (route.startsWith('Run/')) {
    console.log(JSON.stringify({ run: route.slice(4), params: body }));
    if (process.env.MOCK_REFUSE) return refused(Number(process.env.MOCK_REFUSE));
    const id = String(++taskId);
    tasks.set(id, { id, slug: route.slice(4), reads: 0 });
    return { result: true, errors: [], taskid: id, socketaccesstoken: `tok-${id}` };
  }
  if (route === 'Task/Detail') {
    const task = tasks.get(String(body.taskid ?? String(body.tasktoken ?? '').replace(/^tok-/, '')));
    if (!task) return { result: true, errors: [], tasklist: [] };
    const m = bySlug.get(task.slug) || {};
    const [owner, project] = task.slug.split('/');
    const base = { id: task.id, socketaccesstoken: `tok-${task.id}`, modelslugowner: owner, modelslugproject: project };
    if (task.reads++ < 1) return { result: true, errors: [], tasklist: [{ ...base, status: 'task_start', pexit: '', outputs: [] }] };
    // A sample is a link, or a sample run with its outputs.
    const sample = (m.samples || [])[0];
    const urls = typeof sample === 'string' ? [sample] : (sample?.outputs || []).map(output => output.url).filter(Boolean).slice(0, 1);
    const outputs = urls.map(url => ({ name: url.split('/').pop(), contenttype: mimeOf(url), size: '0', url }));
    const cost = price(m);
    return { result: true, errors: [], tasklist: [{ ...base, status: 'task_postprocess_end', pexit: '0', elapsedseconds: '12', totalcost: String(cost), chargedcost: String(cost), outputs }] };
  }
  if (route === 'Task/Cancel') return { result: true, errors: [] };
  if (route === 'Task/List') return { result: true, errors: [], tasklist: [] };
  if (route === 'Studio/Message/Send') {
    console.log(JSON.stringify({ studio: body.message }));
    studioReads = 0;
    return { result: true, errors: [], messageguid: 'm-1', agenttoken: 'a-1', status: 'agent_queue' };
  }
  if (route === 'Studio/Message/Detail') {
    if (studioReads++ < 1) return { result: true, errors: [], data: { status: 'agent_start', createdat: now() - 2 } };
    return { result: true, errors: [], data: { status: 'agent_end', createdat: now() - 30, endedat: now() - 1, tokencost: 40,
      response: 'Here is a 45 second vertical video of the page, with captions and calm music.' } };
  }
  if (route === 'Studio/Tasks') {
    return { result: true, tasks: [
      { id: '2002', status: 'task_postprocess_end', terminal: true, success: true, createtime: now() - 10, model: { slugowner: 'wiro', slugproject: 'video-caption', title: 'Video Caption' }, outputs: [] },
      { id: '2001', status: 'task_postprocess_end', terminal: true, success: true, createtime: now() - 20, model: { slugowner: 'minimax', slugproject: 'h3-lite', title: 'MiniMax H3 Lite' },
        outputs: [{ name: 'clip.mp4', contenttype: 'video/mp4', size: '0', url: 'https://cdn.wiro.ai/uploads/models/minimax-h3-lite-sample-1.mp4' }] },
    ] };
  }
  if (route === 'Report/Add') {
    console.log(JSON.stringify({ report: body }));
    return { result: true, errors: [] };
  }
  if (route === 'Apps/Iap/Products') return { result: true, errors: [], products: [{ productId: 'ai.wiro.credits.1000', creditUsd: 10 }] };
  if (route === 'Apps/Iap/Verify') return { result: true, errors: [], status: 'credited', finish: true };
  return null;
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, x-wiro-client');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Retry-After');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const route = decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\/v1\//, ''));
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    if (!String(req.headers.authorization || '').startsWith('Bearer wiro_at_')) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer error="invalid_token"' });
      res.end(JSON.stringify({ result: false, errors: [{ code: 99, message: 'Your sign-in has ended. Sign in again.' }] }));
      return;
    }
    const body = raw ? JSON.parse(raw) : {};
    const out = req.method === 'POST' ? answer(route, body) : null;
    if (!out) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"result":false,"errors":[{"code":0,"message":"Not found"}]}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    setTimeout(() => res.end(JSON.stringify(out)), 60);
  });
}).listen(port, '127.0.0.1', () => console.log(`mock Wiro API on http://127.0.0.1:${port}/v1 with ${models.length} models`));
