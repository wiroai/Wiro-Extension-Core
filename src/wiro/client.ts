import type { WiroConfig } from '../config.js';
import { clientBrowser, type Platform } from '../platform.js';
import type { Refusal } from './refusal.js';

// Every call to Wiro: one POST of JSON to the Wiro API with the access token
// from the sign-in. The answers the client acts on itself:
//   401 with error="invalid_token" (or Wiro's code 99): the token has ended.
//       Refresh once and repeat the call; if that fails too, sign out.
//   403  Wiro refused the request. The sign-in stays. A project whose API key
//        has Read access gets its own line, so the panel can offer another one.
//   429  Wiro is busy. A read waits for Retry-After and tries again; any other
//        call stops with a message, so a run is never sent twice.
//   503  Wiro is not available right now. The sign-in stays.
// Any other answer comes back as it is: `result: false` with Wiro's error items
// is a refusal, which the caller reads (refusal.ts).

export class AuthRequiredError extends Error {
  constructor(message = 'Sign in to Wiro to continue.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export interface WiroErrorDetails {
  status?: number;
  /** Seconds Wiro asked to wait before the next try. */
  retryAfterSeconds?: number;
  /** Worth trying again shortly: Wiro was busy or could not be reached. */
  transient?: boolean;
  /** The project's API key has Read access, so Wiro refused work that runs or pays. */
  readAccess?: boolean;
  /** Wiro refused the work before it started (refusal.ts). */
  refusal?: Refusal;
}

export class WiroError extends Error {
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly transient: boolean;
  readonly readAccess: boolean;
  readonly refusal?: Refusal;

  constructor(message: string, details: WiroErrorDetails = {}) {
    super(message);
    this.name = 'WiroError';
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
    this.transient = details.transient ?? false;
    this.readAccess = details.readAccess ?? false;
    this.refusal = details.refusal;
  }
}

/** The line for a project whose API key has Read access. */
export const READ_ACCESS_LINE = "This project's API key has Read access, so it can't run models.";

export interface TokenSource {
  /** A valid access token, refreshed when needed, or undefined when signed out. */
  accessToken(): Promise<string | undefined>;
  /** Called after a 401 for an ended token: refresh once and say whether the call may be repeated. */
  recoverFromUnauthorized(failedToken: string): Promise<boolean>;
  /** Signs out on this browser, after a refreshed token was refused too. */
  forget(): Promise<void>;
}

/** A Wiro answer: `result`, `errors` and the route's own fields. */
export interface WiroAnswer {
  result?: unknown;
  errors?: unknown;
  [key: string]: unknown;
}

export interface CallOptions {
  signal?: AbortSignal;
  /**
   * The call only reads, so repeating it changes nothing: on a 429 it waits for
   * Retry-After and tries again. Never set for a call that starts or pays for work.
   */
  read?: boolean;
}

/** Wiro's code for an access token that has ended. */
const ENDED_TOKEN_CODE = 99;
/** A 429 without a Retry-After the panel can read waits this long. */
const BUSY_WAIT_SECONDS = 5;
/** A read waits at most this long for a 429, and tries again this often. */
const BUSY_WAIT_MAX_SECONDS = 30;
const BUSY_RETRIES = 2;

export class WiroClient {
  constructor(
    private readonly config: WiroConfig,
    private readonly platform: Pick<Platform, 'clientId' | 'version'>,
    private readonly tokens: TokenSource,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  async post<T extends WiroAnswer = WiroAnswer>(route: string, body: Record<string, unknown>, options: CallOptions = {}): Promise<T> {
    let refreshed = false;
    let busy = 0;
    for (;;) {
      const token = await this.tokens.accessToken();
      if (!token) throw new AuthRequiredError();
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.config.apiUrl}/${route}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-wiro-client': `wiro-extension/${clientBrowser(this.platform)}/${this.platform.version}`,
          },
          body: JSON.stringify(body),
          signal: options.signal,
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new WiroError('Could not reach Wiro. Check the connection and try again.', { transient: true });
      }
      const answer = await readJson(response);

      if (response.status === 401) {
        if (!isEndedToken(response, answer)) throw new WiroError(messageOf(answer) ?? 'Wiro did not accept this request.', { status: 401 });
        if (!refreshed && await this.tokens.recoverFromUnauthorized(token)) {
          refreshed = true;
          continue;
        }
        await this.tokens.forget();
        throw new AuthRequiredError(messageOf(answer));
      }
      if (response.status === 403) {
        const message = messageOf(answer) ?? 'Wiro refused this request.';
        if (/\bhas Read access\b/i.test(message)) throw new WiroError(READ_ACCESS_LINE, { status: 403, readAccess: true });
        throw new WiroError(message, { status: 403 });
      }
      if (response.status === 429) {
        const wait = retryAfterSeconds(response) ?? BUSY_WAIT_SECONDS;
        if (options.read && busy < BUSY_RETRIES && wait <= BUSY_WAIT_MAX_SECONDS) {
          busy++;
          await sleep(wait * 1000, options.signal);
          continue;
        }
        throw new WiroError(`Wiro is busy. Wait ${wait} seconds and try again.`, { status: 429, retryAfterSeconds: wait, transient: true });
      }
      if (response.status >= 500) {
        throw new WiroError(messageOf(answer) ?? 'Wiro is not available right now. Try again in a moment.', {
          status: response.status,
          retryAfterSeconds: retryAfterSeconds(response),
          transient: true,
        });
      }
      if (!response.ok) throw new WiroError(messageOf(answer) ?? `Wiro answered ${response.status}.`, { status: response.status });
      if (!answer) throw new WiroError('Wiro sent an answer the extension could not read.', { status: response.status });
      return answer as T;
    }
  }
}

async function readJson(response: Response): Promise<WiroAnswer | undefined> {
  try {
    const parsed: unknown = JSON.parse(await response.text());
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isEndedToken(response: Response, answer: WiroAnswer | undefined): boolean {
  // The header is read when the API lets the extension see it; Wiro's code 99 says the same in the body.
  if (/\berror="?invalid_token"?/i.test(response.headers.get('WWW-Authenticate') ?? '')) return true;
  return errorCodes(answer).includes(ENDED_TOKEN_CODE);
}

/** Retry-After as seconds, from a number of seconds or a date; undefined when there is none. */
export function retryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get('Retry-After')?.trim();
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, seconds) : undefined;
}

/** Wiro's error items' sentences, joined; else an OAuth-style description. Undefined when there is none. */
export function messageOf(answer: WiroAnswer | undefined): string | undefined {
  if (!answer) return undefined;
  const texts = (Array.isArray(answer.errors) ? answer.errors : [])
    .map(item => (typeof item === 'string' ? item : isRecord(item) && typeof item['message'] === 'string' ? item['message'] : '').trim())
    .filter(Boolean);
  if (texts.length > 0) return texts.join(' ');
  for (const key of ['error_description', 'message']) {
    const text = answer[key];
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  return undefined;
}

/** The codes of Wiro's error items, which may come as numbers or as text. */
export function errorCodes(answer: WiroAnswer | undefined): number[] {
  return (Array.isArray(answer?.errors) ? answer.errors : []).flatMap(item => {
    if (!isRecord(item)) return [];
    const code = typeof item['code'] === 'number' ? item['code']
      : typeof item['code'] === 'string' && item['code'].trim() ? Number(item['code']) : Number.NaN;
    return Number.isFinite(code) ? [code] : [];
  });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Waits, and stops with an AbortError when the signal fires. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Stopped', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Stopped', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
