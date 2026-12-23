import { WAIT_SECONDS } from '../config.js';
import type { StoreOffer, StorePurchase } from '../platform.js';
import type { Account, AgentTurn, ModelDetail, ModelSummary, TaskReference, TaskResult, TaskState } from '../types.js';
import { isRecord, messageOf, sleep, WiroError, type WiroAnswer, type WiroClient } from './client.js';
import { readRefusal, type RefusedWork } from './refusal.js';
import { taskState, toAccount, toModelDetail, toModelSummary, toTaskReference, toTaskResult } from './shapes.js';
import { newStudioSession, readStudioTurn, sendStudioMessage } from './studio.js';
import type { ToolRow } from './tool-row.js';

// The Wiro API calls the extension makes, in the shapes the panel uses
// (types.ts). A run is one Run call, then Task/Detail reads until the task ends.
// Wiro's refusals (a Model Access rule, a spend limit, the balance, the number of
// runs at once) become a WiroError with the refusal (refusal.ts).

export interface SearchOptions {
  categories?: string[];
  search?: string;
  sort?: 'relevance' | 'time' | 'ratedusercount' | 'commentcount' | 'averagepoint';
  start?: number;
  limit?: number;
}

/** The reasons a person can give for reporting a result, as Wiro stores them. */
export const REPORT_REASONS = ['Harmful or offensive', 'Mature Content', 'This uses my art', 'Does not work', 'Other'] as const;
export type ReportReason = typeof REPORT_REASONS[number];
export const REPORT_NOTE_MAX = 2000;

/** Task/Detail reads while a run goes: every second at first, then every 3 seconds. */
const POLL_FIRST_MS = 1_000;
const POLL_MAX_MS = 3_000;
/** A run keeps being read through this many failed reads in a row. */
const POLL_MAX_FAILURES = 10;
/** Reads of a finished task for a charge that is not booked yet. */
const CHARGE_READS = 5;
const CHARGE_READ_MS = 1_000;

export class WiroApi {
  private studioSession: string | undefined;

  constructor(private readonly client: WiroClient) {}

  async searchModels(options: SearchOptions, signal?: AbortSignal): Promise<{ models: ModelSummary[]; total: number; nextStart: number | null }> {
    const start = options.start ?? 0;
    const search = options.search?.trim() ?? '';
    const answer = await this.read('Tool/List', {
      start: String(start),
      limit: String(options.limit ?? 100),
      search,
      categories: options.categories ?? [],
      sort: options.sort ?? 'relevance',
      hideworkflows: true,
      summary: true,
      ...(search ? { searchfallback: true } : {}),
    }, 'Model search failed.', signal);
    const models = rows(answer['tool']).map(row => toModelSummary(row as ToolRow));
    const total = Number.parseInt(String(answer['total'] ?? ''), 10) || 0;
    return { models, total, nextStart: start + models.length < total ? start + models.length : null };
  }

  /** A model's form and its price, with its price rows for the panel to price each setting. */
  async getModel(slug: string, signal?: AbortSignal): Promise<ModelDetail> {
    const [owner = '', ...rest] = slug.split('/');
    const answer = await this.read('Tool/Detail', { slugowner: owner, slugproject: rest.join('/') }, `Model "${slug}" not found.`, signal);
    const model = rows(answer['tool'])[0];
    if (!model) throw new WiroError(`Model "${slug}" not found.`);
    return toModelDetail(model as ToolRow);
  }

  /**
   * Starts a run: one Run call, never repeated, since a second one starts and
   * bills a second run. The result is the task as submitted.
   */
  async runModel(model: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<TaskResult> {
    const [owner = '', ...rest] = model.split('/');
    let answer: WiroAnswer;
    try {
      answer = await this.client.post(`Run/${encodeURIComponent(owner)}/${rest.map(encodeURIComponent).join('/')}`, params, { signal });
    } catch (error) {
      // No answer, or a failure past the sign-in check: the run may have started anyway.
      if (error instanceof WiroError && error.transient && error.status !== 429 && error.status !== 503) {
        throw new WiroError('Wiro did not answer, so this run may have started anyway. Look for it in your runs before you start it again.');
      }
      throw error;
    }
    if (answer.result !== true) throw refusalError(answer, 'run', 'Wiro did not start the run.');
    const id = text(answer['taskid']);
    const token = text(answer['socketaccesstoken']);
    if (!id && !token) throw new WiroError('The run started but Wiro did not send its id. It shows in your runs on wiro.ai.');
    return { state: 'submitted', task: { ...(id ? { id } : {}), ...(token ? { token } : {}), model }, outputs: [] };
  }

  /** One read of a task. */
  async getTask(task: Pick<TaskReference, 'id' | 'token' | 'model'>, signal?: AbortSignal): Promise<TaskResult> {
    const answer = await this.read('Task/Detail', task.id ? { taskid: task.id } : { tasktoken: task.token }, 'Wiro could not read the task.', signal);
    const row = rows(answer['tasklist'])[0];
    if (!row) throw new WiroError('Wiro could not find the task.', { transient: true });
    return toTaskResult(row, task);
  }

  /** Reads a task until it ends or WAIT_SECONDS pass; the last read comes back either way. */
  async waitForTask(task: Pick<TaskReference, 'id' | 'token' | 'model'>, signal?: AbortSignal): Promise<TaskResult> {
    const deadline = Date.now() + WAIT_SECONDS * 1000;
    return this.poll(task, () => undefined, signal, deadline);
  }

  /** Cancels a task that waits in the queue. Wiro refuses once it has started. */
  async cancelTask(task: Pick<TaskReference, 'id' | 'token'>): Promise<void> {
    const id = task.id ?? (task.token ? (await this.getTask({ token: task.token })).task.id : undefined);
    if (!id) throw new WiroError('Wiro could not find the task.');
    const answer = await this.client.post('Task/Cancel', { taskid: id });
    if (answer.result !== true) throw new WiroError(messageOf(answer) ?? 'Wiro did not cancel the task.');
  }

  getAccount(signal?: AbortSignal): Promise<Account> {
    return this.read('Wallet/List', {}, 'Wiro could not read the balance.', signal).then(toAccount);
  }

  async listTasks(limit = 20, signal?: AbortSignal): Promise<{ tasks: Array<{ state: TaskState; task: TaskReference; outputs: TaskResult['outputs'] }> }> {
    const answer = await this.read('Task/List', { type: 'model', sort: 'id', order: 'DESC', start: '0', limit: String(limit) }, 'Wiro could not list the tasks.', signal);
    return {
      tasks: rows(answer['tasklist']).map(row => {
        const result = toTaskResult(row);
        return { state: taskState(row), task: toTaskReference(row), outputs: result.outputs };
      }),
    };
  }

  /**
   * Runs a model to the end: one Run call, then Task/Detail reads until the task
   * ends. `onUpdate` sees every state on the way. The Run call is never sent
   * twice: that would start and bill a second run.
   */
  async runToEnd(model: string, params: Record<string, unknown>, onUpdate: (result: TaskResult) => void, signal?: AbortSignal): Promise<TaskResult> {
    const submitted = await this.runModel(model, params, signal);
    onUpdate(submitted);
    return this.poll(submitted.task, onUpdate, signal);
  }

  /**
   * What a finished run was charged. Wiro books the charge a moment after the
   * task ends, so this reads the task a few times. Undefined when it takes longer.
   */
  async readCharge(task: Pick<TaskReference, 'id' | 'token' | 'model'>): Promise<number | undefined> {
    for (let read = 0; read < CHARGE_READS; read += 1) {
      await sleep(CHARGE_READ_MS);
      const charged = (await this.getTask(task).catch(() => undefined))?.task.chargedUsd;
      if (typeof charged === 'number') return charged;
    }
    return undefined;
  }

  /** Reads the task until it ends (or the deadline passes), more slowly as it goes. */
  private async poll(task: Pick<TaskReference, 'id' | 'token' | 'model'>, onUpdate: (result: TaskResult) => void, signal?: AbortSignal, deadline = Number.POSITIVE_INFINITY): Promise<TaskResult> {
    let delay = POLL_FIRST_MS;
    let failures = 0;
    let last: TaskResult | undefined;
    for (;;) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      try {
        last = await this.getTask(task, signal);
        failures = 0;
        onUpdate(last);
        if (isTerminal(last.state)) return last;
      } catch (error) {
        // Wiro busy or out of reach for a moment: the run goes on, so keep reading.
        if (!(error instanceof WiroError && error.transient) || ++failures > POLL_MAX_FAILURES) throw error;
        if (error.retryAfterSeconds) delay = Math.max(delay, error.retryAfterSeconds * 1000);
      }
      if (Date.now() + delay > deadline) {
        if (last) return last;
        throw new WiroError('Wiro could not read the task.', { transient: true });
      }
      await sleep(delay, signal);
      delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.25));
    }
  }

  /**
   * Sends one message to Wiro Studio, in the panel's chat with it. Every call is
   * a new billed turn. `session` starts a new chat when left out the first time.
   */
  sendToStudio(message: string, session?: string, signal?: AbortSignal): Promise<AgentTurn> {
    this.studioSession = session ?? this.studioSession ?? newStudioSession();
    return sendStudioMessage(this.client, message, this.studioSession, signal);
  }

  /** Reads a Studio turn for a while: its reply once Studio ends it, and the model runs it started. */
  getStudioMessage(messageId: string, session: string, signal?: AbortSignal): Promise<AgentTurn> {
    return readStudioTurn(this.client, messageId, session, signal);
  }

  /** Reports a result to Wiro's team, once per task while the report is open. */
  async reportResult(report: { taskId: string; reason: ReportReason; description: string }): Promise<void> {
    const answer = await this.client.post('Report/Add', {
      taskid: report.taskId,
      reporttype: report.reason,
      description: report.description.slice(0, REPORT_NOTE_MAX),
    });
    if (answer.result === true) return;
    const message = messageOf(answer) ?? 'Wiro did not take the report.';
    if (/already/i.test(message)) throw new WiroError('You already reported this result. Wiro\'s team is looking at it.');
    throw new WiroError(message);
  }

  /** The App Store products that add credits, as Wiro offers them to this person. */
  async storeProducts(signal?: AbortSignal): Promise<StoreOffer> {
    return this.read('Apps/Iap/Products', { platform: 'app-store' }, 'Credits cannot be bought right now.', signal);
  }

  /**
   * Hands one App Store purchase to Wiro, which checks it with Apple and adds
   * its credits. `finish` says the store may close the purchase; a purchase
   * Wiro did not take stays open, to be tried again.
   */
  async verifyPurchase(purchase: StorePurchase, signal?: AbortSignal): Promise<{ finish: boolean; answer: WiroAnswer }> {
    const answer = await this.client.post('Apps/Iap/Verify', {
      platform: 'app-store',
      signedTransaction: purchase.signedTransaction,
      productId: purchase.productId,
    }, { signal });
    return { finish: answer.result === true && answer['finish'] === true, answer };
  }

  /** A call that only reads, so it may wait and repeat when Wiro is busy. Refusals throw. */
  private async read(route: string, body: Record<string, unknown>, fallback: string, signal?: AbortSignal): Promise<WiroAnswer> {
    const answer = await this.client.post(route, body, { signal, read: true });
    if (answer.result !== true) throw refusalError(answer, 'other', fallback);
    return answer;
  }
}

export function isTerminal(state: string): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled';
}

function refusalError(answer: WiroAnswer, work: RefusedWork, fallback: string): WiroError {
  const refusal = readRefusal(answer, work);
  if (refusal) return new WiroError(`${refusal.message} ${refusal.help}`, { refusal });
  return new WiroError(messageOf(answer) ?? fallback);
}

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : typeof value === 'number' ? String(value) : undefined;
}
