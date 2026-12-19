// A stand-in for the Wiro API in tests: each route answers from a handler, and
// every call is kept, so a test can check what was sent and how often.
import { DEFAULT_CONFIG } from '../src/config.js';
import type { StoredTokens } from '../src/auth/oauth.js';
import type { KeyValueStore, Platform } from '../src/platform.js';

export function memoryStore(seed: Record<string, unknown> = {}): KeyValueStore {
  const data = new Map<string, unknown>(Object.entries(seed));
  const listeners = new Set<(changes: Record<string, unknown>) => void>();
  const tell = (changes: Record<string, unknown>) => listeners.forEach(listener => listener(changes));
  return {
    get: async <T>(key: string) => data.get(key) as T | undefined,
    set: async (key, value) => { data.set(key, value); tell({ [key]: value }); },
    remove: async key => { data.delete(key); tell({ [key]: undefined }); },
    onChanged: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export function testPlatform(extra: Partial<Platform> = {}): Platform {
  return {
    name: 'chrome',
    version: '0.2.0',
    clientId: 'wiro-extension-chrome',
    storage: memoryStore(),
    session: memoryStore(),
    redirectUri: () => 'https://cehkhdmppbnfeahegjjkdhangjelehab.chromiumapp.org/',
    launchAuth: async () => undefined,
    openTab: () => {},
    ...extra,
  };
}

/** Tokens as a sign-in at the Wiro API leaves them. */
export function tokens(extra: Partial<StoredTokens> = {}): StoredTokens {
  return {
    accessToken: 'wiro_at_1',
    refreshToken: 'wiro_rt_1',
    expiresAt: Date.now() + 3600_000,
    clientId: 'wiro-extension-chrome',
    issuer: DEFAULT_CONFIG.issuer,
    ...extra,
  };
}

export interface Call {
  url: string;
  /** The path after /v1/: "Run/google/veo3-1", "Apps/OAuth/Token". */
  route: string;
  headers: Record<string, string>;
  /** JSON calls: the object sent. Form posts: the fields. */
  body: Record<string, unknown>;
}

type Answer = Response | Record<string, unknown>;
export type Handler = (call: Call, count: number) => Answer | Promise<Answer>;

/** A fetch that answers each route (or full URL) from its handler; any other address is a 404. */
export function fakeFetch(handlers: Record<string, Handler>, calls: Call[] = []): typeof fetch {
  const counts = new Map<string, number>();
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const route = url.replace(/^https?:\/\/[^/]+\/v1\//, '');
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const raw = typeof init?.body === 'string' ? init.body : '';
    const body = headers['content-type']?.includes('x-www-form-urlencoded')
      ? Object.fromEntries(new URLSearchParams(raw))
      : raw ? JSON.parse(raw) as Record<string, unknown> : {};
    const call: Call = { url, route, headers, body };
    calls.push(call);
    const key = route in handlers ? route : url;
    const handler = handlers[key];
    if (!handler) return new Response('{"result":false,"errors":[{"code":0,"message":"Not found"}]}', { status: 404 });
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    const answer = await handler(call, count);
    return answer instanceof Response ? answer : json(answer);
  }) as typeof fetch;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Wiro's answer to an access token that has ended. */
export function endedToken(): Response {
  return json({ result: false, errors: [{ code: 99, message: 'Your sign-in has ended. Sign in again.' }] }, 401,
    { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
}
