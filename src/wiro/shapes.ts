import type { Account, ModelDetail, ModelParameter, ModelSummary, TaskOutput, TaskReference, TaskResult, TaskState } from '../types.js';
import { isRecord, type WiroAnswer } from './client.js';
import { discountPercent, formatPricing, listedEstimate, priceList, pricingNotes } from './pricing-text.js';
import { isTrue, parameterFallback, parameterRange, shownParameterGroups, toParameterOption, type ToolRow } from './tool-row.js';

// Wiro's answers in the shapes the panel uses (types.ts): a model from Tool/List
// or Tool/Detail, a task from Task/Detail, the balance from Wallet/List.

/** "owner/model" of a Tool/List or Tool/Detail row. */
export function slugOf(model: ToolRow): string {
  return `${model.cleanslugowner || model.slugowner || ''}/${model.cleanslugproject || model.slugproject || ''}`;
}

export function toModelSummary(model: ToolRow): ModelSummary {
  // estimatedCostUsd is a positive estimate of one run, or null when there is
  // none. A price list gives its own (see listedEstimate); otherwise
  // approximatelycost averages past runs, and 0 there means no estimate.
  const listed = listedEstimate(model);
  const estimate = listed === undefined ? nullableNumber(model.approximatelycost) : listed;
  const slug = slugOf(model);
  return compact({
    slug,
    title: model.title || slug,
    description: model.seodescription || model.description || undefined,
    categories: (Array.isArray(model.categories) ? model.categories : []).filter(category => category !== 'tool'),
    pricing: formatPricing(model) || undefined,
    estimatedCostUsd: typeof estimate === 'number' && estimate <= 0 ? null : estimate,
    discountPercent: discountPercent(model),
  });
}

/** A model's form and its price: the line checked against its settings, the notes and the rows. */
export function toModelDetail(model: ToolRow): ModelDetail {
  const pricing = formatPricing(model, true);
  const notes = pricingNotes(model);
  const rows = priceList(model);
  return {
    ...toModelSummary(model),
    ...(pricing ? { pricing } : {}),
    ...(notes.length > 0 ? { pricingNotes: notes } : {}),
    parameters: shownParameterGroups(model.parameters).map(group => ({
      title: group.title,
      items: group.items.map(item => compact<ModelParameter>({
        id: String(item.id),
        type: String(item.type),
        label: item.label ? String(item.label) : String(item.id),
        description: item.description || undefined,
        ...parameterFallback(item),
        required: isTrue(item.required),
        placeholder: item.placeholder == null ? undefined : String(item.placeholder),
        note: item.note == null ? undefined : String(item.note),
        options: (Array.isArray(item.options) ? item.options : []).map(toParameterOption),
        ...parameterRange(item),
        advanced: isTrue(item.advanced),
      })),
    })),
    ...(rows && rows.length > 0 ? { priceList: rows } : {}),
  };
}

/**
 * Where a task is, from its status: task_cancel is cancelled, task_postprocess_end
 * is completed when the process exited with "0" and failed otherwise. Every other
 * status is still running, task_error too: Wiro may still finish it.
 */
export function taskState(task: Record<string, unknown>): TaskState {
  if (task['status'] === 'task_cancel') return 'cancelled';
  if (task['status'] === 'task_postprocess_end') return String(task['pexit']) === '0' ? 'completed' : 'failed';
  return 'running';
}

export function toTaskReference(task: Record<string, unknown>, fallback: { id?: string; token?: string; model?: string } = {}): TaskReference {
  const owner = text(task['modelslugowner']);
  const project = text(task['modelslugproject']);
  const charged = task['chargedcost'];
  return compact({
    id: text(task['id']) ?? fallback.id,
    token: text(task['socketaccesstoken']) ?? fallback.token,
    model: owner && project ? `${owner}/${project}` : fallback.model,
    status: text(task['status']),
    durationSeconds: nullableNumber(task['elapsedseconds']),
    costUsd: nullableNumber(task['totalcost']),
    // What the payer was charged after any discount; absent until Wiro bills it.
    chargedUsd: charged === null || charged === undefined ? undefined : nullableNumber(charged),
  });
}

/** A Task/Detail row as the panel shows it: state, outputs, and the text answer of a model that writes one. */
export function toTaskResult(task: Record<string, unknown>, fallback: { id?: string; token?: string; model?: string } = {}): TaskResult {
  const outputs = (Array.isArray(task['outputs']) ? task['outputs'] : []).filter(isRecord);
  const result: TaskResult = {
    state: taskState(task),
    task: toTaskReference(task, fallback),
    outputs: outputs.map(toTaskOutput),
  };
  const answer = outputs.map(output => (output['contenttype'] === 'raw' ? segmentAnswer(output['content']) : '')).find(Boolean);
  const response = answer || text(task['debugoutput']);
  if (response) result.response = response;
  const error = text(task['debugerror']);
  if (error) result.error = error;
  return result;
}

function toTaskOutput(output: Record<string, unknown>): TaskOutput {
  const raw = output['contenttype'] === 'raw';
  const mimeType = raw ? 'text/plain' : text(output['contenttype']) ?? 'application/octet-stream';
  const content = raw ? rawText(output['content']) : undefined;
  return compact<TaskOutput>({
    name: text(output['name']),
    mimeType,
    sizeBytes: sizeOf(output['size']),
    url: text(output['url']),
    kind: outputKind(mimeType, content),
    text: content,
  });
}

/** The text of a raw output: its answer segments, then its answer lines, then its raw text. */
function rawText(content: unknown): string | undefined {
  if (!isRecord(content)) return undefined;
  const segments = segmentAnswer(content);
  if (segments) return segments;
  const answer = content['answer'];
  if (Array.isArray(answer) && answer.every(part => typeof part === 'string')) {
    const joined = answer.join('\n');
    if (joined) return joined;
  }
  if (typeof answer === 'string' && answer) return answer;
  return text(content['raw']);
}

function segmentAnswer(content: unknown): string {
  if (!isRecord(content) || !Array.isArray(content['segments'])) return '';
  return content['segments']
    .filter(isRecord)
    .filter(segment => segment['type'] === 'answer' && typeof segment['text'] === 'string')
    .map(segment => segment['text'] as string)
    .join('');
}

function outputKind(mimeType: string, content?: string): TaskOutput['kind'] {
  if (content || mimeType.startsWith('text/')) return 'text';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

/** The project, the workspace and the balance from Wallet/List: the USD wallet, else the first one. */
export function toAccount(answer: WiroAnswer): Account {
  const wallets = (Array.isArray(answer['wallet']) ? answer['wallet'] : []).filter(isRecord);
  const wallet = wallets.find(row => row['symbol'] === 'USD') ?? wallets[0];
  const workspace = isRecord(answer['workspace']) ? answer['workspace'] : {};
  const role = workspace['role'];
  const projectId = isRecord(answer['caller']) ? text(answer['caller']['projectid']) : undefined;
  return {
    ...(projectId ? { projectId } : {}),
    workspace: compact<Account['workspace']>({
      kind: workspace['type'] === 'team' ? 'team' : workspace['type'] === 'personal' ? 'personal' : 'unknown',
      teamName: text(workspace['teamname']),
      organizationName: text(workspace['organizationname']),
      role: role === 'admin' || role === 'member' ? role : undefined,
    }),
    balance: wallet ? walletBalance(wallet) : null,
  };
}

function walletBalance(wallet: Record<string, unknown>): NonNullable<Account['balance']> {
  const depositUsd = money(wallet['amount']);
  const couponCreditUsd = money(wallet['giftedamount']);
  const storeRevenueUsd = money(wallet['storeamount']);
  return {
    currency: 'USD',
    totalUsd: Math.round((depositUsd + couponCreditUsd + storeRevenueUsd) * 100) / 100,
    depositUsd,
    couponCreditUsd,
    storeRevenueUsd,
  };
}

function money(value: unknown): number {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

/** Text from a field, or undefined when it is empty. */
export function text(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

/** A number from a field: undefined when empty, null when it is not a number. */
export function nullableNumber(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sizeOf(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** The object without its undefined fields. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}
