import { WAIT_SECONDS } from '../config.js';
import type { AgentTurn, StudioRun } from '../types.js';
import { isRecord, messageOf, sleep, WiroError, type WiroAnswer, type WiroClient } from './client.js';
import { readRefusal } from './refusal.js';
import { nullableNumber, text } from './shapes.js';

// A turn with Wiro Studio, the way the Wiro MCP server's send_agent_message and
// get_agent_message read it: send the message once, then read it until Studio
// ends the turn, then the model runs Studio started for it (Studio/Tasks), which
// may go on after the reply. Every message is a new, billed turn: a message is
// never sent twice.

const TERMINAL_STATUSES = new Set(['agent_end', 'agent_error', 'agent_cancel', 'agent_done']);
const TERMINAL_RUN_STATUSES = new Set(['task_postprocess_end', 'task_cancel', 'task_kill', 'task_killed']);
/** Runs created this long before the message count as its runs, for a clock a little off. */
const WINDOW_SLACK_SECONDS = 5;
/** Runs created up to this long after the turn ends count too: Studio may start the last one as it answers. */
const AFTER_END_SECONDS = 30;
/** A turn that hands its work to the background starts its runs within this long. */
const BACKGROUND_SECONDS = 1800;
const RUN_PAGE = 30;
const RUN_PAGE_MAX = 100;
const MAX_RUN_OUTPUTS = 20;
const MAX_MEDIA_URLS = 20;
const MEDIA_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'm4a', 'pdf']);

/** A new chat with Studio: the session key every message of the chat carries. */
export function newStudioSession(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `extension-${[...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Sends one message. Wiro answers at once with its id; the turn runs on. */
export async function sendStudioMessage(client: WiroClient, message: string, session: string, signal?: AbortSignal): Promise<AgentTurn> {
  let answer: WiroAnswer;
  try {
    answer = await client.post('Studio/Message/Send', { message, sessionkey: session }, { signal });
  } catch (error) {
    if (error instanceof WiroError && error.transient && error.status !== 429 && error.status !== 503) {
      throw new WiroError('Wiro did not answer, so the message may have reached Studio anyway. Look in Wiro Studio before you send it again.');
    }
    throw error;
  }
  if (answer.result !== true) throw sendRefusal(answer);
  const messageId = text(answer['messageguid']);
  if (!messageId) throw new WiroError('Studio took the message but did not send its id. The chat is in Wiro Studio on wiro.ai.');
  const status = text(answer['status']) ?? 'agent_queue';
  return { agent: 'studio', session, done: false, message: { messageId, state: messageState(status), status, mediaUrls: [] }, modelRuns: [] };
}

function sendRefusal(answer: WiroAnswer): WiroError {
  const refusal = readRefusal(answer, 'studio');
  if (refusal) return new WiroError(`${refusal.message} ${refusal.help}`, { refusal });
  const message = messageOf(answer) ?? 'Studio did not take the message.';
  if (/temporarily unavailable/i.test(message)) {
    // Wiro's bare answer leaves open whether the turn was queued.
    const queued = answer['agentstatus'] === undefined && answer['agentbalance'] === undefined && answer['agentusage'] === undefined;
    return new WiroError(queued
      ? 'Studio is temporarily unavailable. The message may still have been queued, so look in Wiro Studio before you send it again.'
      : 'Studio is temporarily unavailable. Please try again shortly.');
  }
  return new WiroError(message);
}

/**
 * Reads a turn for up to WAIT_SECONDS: the message until Studio ends it, then
 * the runs it started. `done` says the reply is final; `modelRunsPending`, that
 * runs are still going or have yet to start.
 */
export async function readStudioTurn(client: WiroClient, messageId: string, session: string, signal?: AbortSignal): Promise<AgentTurn> {
  const deadline = Date.now() + WAIT_SECONDS * 1000;
  // Just after Send, Wiro may not show the message yet.
  let row = await readMessage(client, messageId, session, deadline, signal);
  while ((!row || !TERMINAL_STATUSES.has(String(row['status']))) && Date.now() < deadline) {
    await sleep(Math.min(pollInterval(deadline), Math.max(0, deadline - Date.now())), signal);
    row = await readMessage(client, messageId, session, deadline, signal) ?? row;
  }
  if (!row) throw new WiroError('Studio has not shown this message yet. The chat is in Wiro Studio on wiro.ai.');

  const status = text(row['status']) ?? 'agent_queue';
  const done = TERMINAL_STATUSES.has(status);
  const reply = replyOf(row);
  const tokens = nullableNumber(row['tokencost']);
  const turn: AgentTurn = {
    agent: 'studio',
    session,
    done,
    message: {
      messageId,
      state: messageState(status),
      status,
      ...(done && reply ? { reply } : {}),
      mediaUrls: done ? mediaUrls(reply) : [],
      ...(tokens === undefined ? {} : { creditsUsed: tokens }),
    },
    // Wiro records a turn's cost in hundredths of a dollar.
    ...(typeof tokens === 'number' ? { llmCostUsd: Math.round(tokens * 100) / 10_000 } : {}),
  };
  if (!done) return { ...turn, modelRuns: await readRuns(client, runWindow(row, false), signal).then(page => page.runs).catch(() => []) };

  // After the reply: the runs, until they end or the wait is up.
  const background = isBackgroundHandOff(reply, row['timeline']);
  for (;;) {
    const window = runWindow(row, background);
    const { runs } = await readRuns(client, window, signal);
    const running = runs.some(run => run.state === 'running');
    const waitingForStart = background && runs.length === 0 && Date.now() / 1000 < window.to;
    if ((!running && !waitingForStart) || Date.now() >= deadline) {
      return { ...turn, modelRuns: runs, modelRunsPending: running || waitingForStart };
    }
    await sleep(Math.min(waitingForStart ? 15_000 : pollInterval(deadline), Math.max(0, deadline - Date.now())), signal);
  }
}

/** The message row, or undefined while Wiro does not show it yet (just after Send). */
async function readMessage(client: WiroClient, messageId: string, session: string, deadline: number, signal?: AbortSignal): Promise<Record<string, unknown> | undefined> {
  try {
    const answer = await client.post('Studio/Message/Detail', { messageguid: messageId, sessionkey: session }, { signal, read: true });
    if (answer.result === true && isRecord(answer['data'])) return answer['data'];
    const message = messageOf(answer) ?? 'Studio could not read this message.';
    if (/not found/i.test(message)) return undefined;
    throw new WiroError(message);
  } catch (error) {
    // A busy or unreachable Wiro does not end the turn: the next read tries again.
    if (error instanceof WiroError && error.transient && Date.now() < deadline) return undefined;
    throw error;
  }
}

function pollInterval(deadline: number): number {
  const left = deadline - Date.now();
  return left < 15_000 ? 2_000 : 5_000;
}

function messageState(status: string): string {
  if (status === 'agent_queue') return 'submitted';
  if (status === 'agent_end' || status === 'agent_done') return 'completed';
  if (status === 'agent_error') return 'failed';
  if (status === 'agent_cancel') return 'cancelled';
  return 'running';
}

/** The reply: Studio's response, else its answer blocks, else its debug output. */
function replyOf(row: Record<string, unknown>): string {
  const response = typeof row['response'] === 'string' ? row['response'].trim() : '';
  if (response) return response;
  const answer = blocks(row['timeline'])
    .filter(block => block['type'] === 'answer' && typeof block['text'] === 'string')
    .map(block => block['text'] as string)
    .join('')
    .trim();
  if (answer) return answer;
  return typeof row['debugoutput'] === 'string' ? row['debugoutput'].trim() : '';
}

function blocks(timeline: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(timeline) ? timeline.filter(isRecord) : [];
  const order = (block: Record<string, unknown>) => [block['callindex'], block['contentindex'], block['index']].map(value => Number(value) || 0);
  return [...list].sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  });
}

/** Studio said it goes on in the background, or handed the work to a session of its own. */
function isBackgroundHandOff(reply: string, timeline: unknown): boolean {
  if (/working on it in the background/i.test(reply)) return true;
  // A hand-off tool that failed handed nothing over.
  return blocks(timeline).some(block => block['type'] === 'tool'
    && (block['toollabel'] === 'sessions_spawn' || block['toollabel'] === 'sessions_yield')
    && block['toolstatus'] !== 'error');
}

/** Wiro-hosted files the reply links, each once. */
function mediaUrls(reply: string): string[] {
  const found = new Set<string>();
  const plain = reply.replace(/<[^>]*>/g, ' ');
  for (const match of plain.matchAll(/https?:\/\/[^\s<>()[\]{}"'`|\\^]+/gi)) {
    const href = match[0].replace(/[.,;:!?*_~]{1,16}$/, '');
    if (href.length > 2048 || found.size >= MAX_MEDIA_URLS) continue;
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (host !== 'wiro.ai' && !host.endsWith('.wiro.ai')) continue;
    const extension = /\.([A-Za-z0-9]{1,16})$/.exec(url.pathname)?.[1]?.toLowerCase();
    if (!extension || /^\d+$/.test(extension)) continue;
    if (host === 'wiro.ai' && !MEDIA_EXTENSIONS.has(extension)) continue;
    found.add(href);
  }
  return [...found];
}

interface RunWindow {
  /** Unix seconds. */
  from: number;
  to: number;
}

function runWindow(row: Record<string, unknown>, background: boolean): RunWindow {
  const now = Math.floor(Date.now() / 1000);
  const created = Number(row['createdat']) || now;
  const ended = Number(row['endedat']) || 0;
  const from = created - WINDOW_SLACK_SECONDS;
  if (background) return { from, to: (ended || now) + BACKGROUND_SECONDS };
  if (ended) return { from, to: ended + AFTER_END_SECONDS };
  return { from, to: Number.POSITIVE_INFINITY };
}

/** Studio's runs created in the window, oldest first. */
async function readRuns(client: WiroClient, window: RunWindow, signal?: AbortSignal): Promise<{ runs: StudioRun[] }> {
  let limit = RUN_PAGE;
  for (;;) {
    const answer = await client.post('Studio/Tasks', { limit }, { signal, read: true });
    if (answer.result !== true) throw new WiroError(messageOf(answer) ?? 'Wiro could not list the runs of this turn.');
    const rows = (Array.isArray(answer['tasks']) ? answer['tasks'] : []).filter(isRecord);
    const times = rows.map(row => Number(row['createtime']) || 0);
    // The page is full and its oldest run is still in the window: older runs may be cut off.
    const mayMissOlder = rows.length >= limit && Math.min(...times) > window.from;
    if (mayMissOlder && limit < RUN_PAGE_MAX) {
      limit = RUN_PAGE_MAX;
      continue;
    }
    const runs = rows
      .filter(row => {
        const created = Number(row['createtime']) || 0;
        return created >= window.from && created <= window.to;
      })
      .map(toStudioRun)
      .reverse();
    return { runs };
  }
}

function toStudioRun(row: Record<string, unknown>): StudioRun {
  const model = isRecord(row['model']) ? row['model'] : {};
  const owner = text(model['slugowner']);
  const project = text(model['slugproject']);
  const answer = runAnswer(row['outputs']);
  return {
    id: text(row['id']) ?? '',
    ...(owner && project ? { model: `${owner}/${project}` } : {}),
    ...(text(model['title']) ? { modelTitle: text(model['title']) } : {}),
    status: text(row['status']) ?? 'unknown',
    state: runState(row),
    outputs: runFiles(row['outputs']),
    ...(answer ? { text: answer } : {}),
    costUsd: nullableNumber(row['totalcost']) ?? null,
  };
}

function runState(row: Record<string, unknown>): StudioRun['state'] {
  const status = text(row['status']) ?? '';
  const terminal = typeof row['terminal'] === 'boolean' ? row['terminal'] : TERMINAL_RUN_STATUSES.has(status);
  if (!terminal) return 'running';
  const success = typeof row['success'] === 'boolean' ? row['success'] : status === 'task_postprocess_end' && Number(row['exitCode']) === 0;
  if (success) return 'completed';
  return /cancel|kill/i.test(status) ? 'cancelled' : 'failed';
}

/** A run's files, the ones in its folders too. */
function runFiles(outputs: unknown): StudioRun['outputs'] {
  const files: StudioRun['outputs'] = [];
  const visit = (item: unknown): void => {
    if (!isRecord(item) || files.length >= MAX_RUN_OUTPUTS) return;
    if (item['contenttype'] === 'folder' && Array.isArray(item['children'])) {
      item['children'].forEach(visit);
      return;
    }
    const url = item['url'];
    if (item['contenttype'] === 'raw' || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
    files.push({
      url,
      ...(text(item['name']) ? { name: text(item['name']) } : {}),
      ...(text(item['contenttype']) ? { mimeType: text(item['contenttype']) } : {}),
      sizeBytes: nullableNumber(item['size']) ?? null,
    });
  };
  if (Array.isArray(outputs)) outputs.forEach(visit);
  return files;
}

/** The text answer of an LLM run. */
function runAnswer(outputs: unknown): string {
  for (const output of Array.isArray(outputs) ? outputs : []) {
    if (!isRecord(output) || output['contenttype'] !== 'raw' || !isRecord(output['content'])) continue;
    const { answer, segments } = output['content'];
    if (typeof answer === 'string' && answer.trim()) return answer.trim();
    if (Array.isArray(answer)) {
      const joined = answer.filter(part => typeof part === 'string').join('').trim();
      if (joined) return joined;
    }
    if (Array.isArray(segments)) {
      const joined = segments.filter(isRecord)
        .filter(segment => segment['type'] === 'answer' && typeof segment['text'] === 'string')
        .map(segment => segment['text'] as string)
        .join('')
        .trim();
      if (joined) return joined;
    }
  }
  return '';
}
