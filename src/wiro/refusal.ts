import { credits } from '../pricing/money.js';
import { errorCodes, isRecord, messageOf, type WiroAnswer } from './client.js';

// Wiro refuses work before anything runs, with `result: false` and error items
// whose code says why:
//   code 92  a Model Access rule blocks the model
//   code 93  a spend limit has no room for the work
//   code 96  the account already runs as many tasks at once as its balance allows
//   code 97  the balance is too low to start
// Wiro's own sentence names the rule or the limit (and when a limit resets). The
// panel shows it with the extension's own line for people: who can change it,
// and where. A build sold through an app store shows its own words for the
// balance refusals, in credits (`store`).

export const MODEL_ACCESS_CODE = 92;
export const SPEND_LIMIT_CODE = 93;
export const CONCURRENCY_CODE = 96;
export const BALANCE_CODE = 97;

export const MODEL_ACCESS_PATH = '/panel/controls/model-access';
export const SPEND_LIMITS_PATH = '/panel/controls/spend-limits';
export const ADD_FUNDS_PATH = '/panel/wallet/deposit/credit-card';

export type RefusalCode = typeof MODEL_ACCESS_CODE | typeof SPEND_LIMIT_CODE | typeof CONCURRENCY_CODE | typeof BALANCE_CODE;

export interface Refusal {
  code: RefusalCode;
  /** Wiro's own sentence: the rule or the limit that stopped the work. */
  message: string;
  /** The extension's line for people: who can change it, and where. */
  help: string;
  /**
   * What the panel offers: the wiro.ai page that shows the rule or the limit, or
   * adding funds (Get credits in a store build).
   */
  action: { kind: 'page'; path: string; label: string } | { kind: 'funds' };
  /** The words a store build shows instead, in credits. */
  store?: { message: string; help: string };
}

/** What the refused work was, for the words of a balance refusal. */
export type RefusedWork = 'run' | 'studio' | 'other';

// Work with a known price that does not fit what is left: "has $3.10 left of $5.00, and this run costs $4.00."
// Wiro calls the work a run, a purchase or a workflow, so the match stops before that word.
const LEFT_OF = /\bhas \$\d[\d,]*(?:\.\d+)? left of\b/;

const CHANGERS = 'The account owner, a team admin or the organization owner';
const NOTHING_CHARGED = 'Nothing was charged.';

/** The refusal in a Wiro answer, or undefined when its codes name none. */
export function readRefusal(answer: WiroAnswer, work: RefusedWork = 'other'): Refusal | undefined {
  const items = Array.isArray(answer.errors) ? answer.errors : [];
  for (const code of errorCodes(answer)) {
    if (!isRefusalCode(code)) continue;
    // Wiro's sentence for this code, else every sentence of the answer.
    const own = items.find(item => isRecord(item) && Number(item['code']) === code);
    const text = (isRecord(own) && typeof own['message'] === 'string' ? own['message'] : messageOf(answer) ?? '').trim();
    return refusal(code, text, work, answer);
  }
  return undefined;
}

function refusal(code: RefusalCode, wiroText: string, work: RefusedWork, answer: WiroAnswer): Refusal {
  if (code === BALANCE_CODE || code === CONCURRENCY_CODE) return fundsRefusal(code, wiroText, work, answer);
  const rule = code === MODEL_ACCESS_CODE;
  const message = wiroText || (rule ? 'A Model Access rule blocks this model.' : 'A spend limit has no room for this.');
  const lines: string[] = [];
  // The panel signs in without an API key, but its runs use the key of the project picked at sign-in.
  if (/\bAPI key\b/.test(message)) lines.push('This extension runs with the API key of the project you chose when you signed in.');
  lines.push(NOTHING_CHARGED);
  if (rule) lines.push(`${CHANGERS} can change this rule on the Model Access page.`);
  else if (LEFT_OF.test(message)) lines.push(`A cheaper setting may fit what is left, or ${CHANGERS.toLowerCase()} can raise this limit on the Spend Limits page.`);
  else lines.push(`${CHANGERS} can raise this limit on the Spend Limits page.`);
  return {
    code,
    message,
    help: lines.join(' '),
    action: rule
      ? { kind: 'page', path: MODEL_ACCESS_PATH, label: 'Open Model Access' }
      : { kind: 'page', path: SPEND_LIMITS_PATH, label: 'Open Spend Limits' },
  };
}

function fundsRefusal(code: RefusalCode, wiroText: string, work: RefusedWork, answer: WiroAnswer): Refusal {
  if (code === CONCURRENCY_CODE) {
    return {
      code,
      message: wiroText || 'You have reached your concurrent task limit.',
      help: `${NOTHING_CHARGED} A run that ends frees a place.`,
      action: { kind: 'funds' },
      store: {
        message: 'You already have as many runs going as your credit balance allows.',
        help: `${NOTHING_CHARGED} A run that ends frees a place, and more credits let more runs go at once.`,
      },
    };
  }
  if (work === 'studio') {
    // Studio needs a minimum in the wallet to start a turn; Wiro says how much and what the wallet has.
    const minimum = amount(answer['minTopup']) ?? 10;
    const wallet = amount(answer['walletUsd']);
    return {
      code,
      message: `Studio needs at least $${minimum.toFixed(2)} in your Wiro wallet to start a turn${wallet === undefined ? '' : `; the wallet has $${wallet.toFixed(2)}`}.`,
      help: `${NOTHING_CHARGED} The $${minimum.toFixed(2)} is a minimum to start, not a spending cap.`,
      action: { kind: 'funds' },
      store: {
        message: `Studio needs at least ${credits(minimum, 'down')} to start a turn${wallet === undefined ? '' : `; you have ${credits(wallet, 'down')}`}.`,
        help: `${NOTHING_CHARGED} The ${credits(minimum, 'down')} are a minimum to start, not a spending cap.`,
      },
    };
  }
  const what = work === 'run' ? 'this run' : 'this';
  return {
    code,
    // Wiro says only "Insufficient balance" here.
    message: `Your Wiro wallet balance is too low to start ${what}.`,
    help: NOTHING_CHARGED,
    action: { kind: 'funds' },
    store: { message: `Your credit balance is too low to start ${what}.`, help: NOTHING_CHARGED },
  };
}

function isRefusalCode(code: number): code is RefusalCode {
  return code === MODEL_ACCESS_CODE || code === SPEND_LIMIT_CODE || code === CONCURRENCY_CODE || code === BALANCE_CODE;
}

function amount(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
