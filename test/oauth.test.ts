import { describe, expect, it } from 'vitest';
import { OAuth, webLocks, type StoredTokens } from '../src/auth/oauth.js';
import { DEFAULT_CONFIG, OLD_ISSUER } from '../src/config.js';
import { WiroError } from '../src/wiro/client.js';
import { addHistory, addToTray, claimWork, CONSENT_KEY, forgetAccountWork, readHistory, readTray } from '../src/ui/services.js';
import type { Platform } from '../src/platform.js';
import type { HistoryEntry } from '../src/types.js';
import { fakeFetch, json, memoryStore, testPlatform, tokens, type Call } from './fake-wiro.js';

const TOKENS_KEY = 'wiro.oauth.tokens';

describe('sign-in', () => {
  it('finishes a sign-in in another page, once', async () => {
    let opened = '';
    const platform = testPlatform({
      name: 'safari',
      clientId: 'wiro-extension-safari',
      redirectUri: () => 'https://wiro.ai/extension/callback',
      launchAuth: async url => { opened = url; return undefined; },
    });
    const calls: Call[] = [];
    const fetchImpl = fakeFetch({
      'Apps/OAuth/Token': call => (call.body['code'] === 'abc' && call.body['code_verifier']
        ? { access_token: 'wiro_at_x', refresh_token: 'wiro_rt_y', expires_in: 3600, token_type: 'Bearer', scope: 'apps' }
        : json({ error: 'invalid_grant' }, 400)),
    }, calls);

    const panel = new OAuth(platform, DEFAULT_CONFIG, fetchImpl);
    const seen: boolean[] = [];
    panel.onSignInChanged(value => seen.push(value));
    expect(await panel.signIn()).toBe('pending');
    const authorize = new URL(opened);
    expect(`${authorize.origin}${authorize.pathname}`).toBe('https://api.wiro.ai/v1/Apps/OAuth/Authorize');
    expect(Object.fromEntries([...authorize.searchParams].filter(([key]) => !['state', 'code_challenge'].includes(key)))).toEqual({
      response_type: 'code',
      client_id: 'wiro-extension-safari',
      redirect_uri: 'https://wiro.ai/extension/callback',
      code_challenge_method: 'S256',
      scope: 'apps',
      resource: 'https://api.wiro.ai/v1',
    });

    // The background has its own OAuth object; only storage is shared.
    const background = new OAuth(platform, DEFAULT_CONFIG, fetchImpl);
    const state = authorize.searchParams.get('state') ?? '';
    await expect(background.completeSignIn('https://wiro.ai/extension/callback?code=abc&state=wrong')).rejects.toThrow('did not match');
    const callback = `https://wiro.ai/extension/callback?code=abc&state=${state}&iss=${encodeURIComponent('https://api.wiro.ai')}`;
    await background.completeSignIn(callback);
    expect(await panel.isSignedIn()).toBe(true);
    expect(seen).toEqual([true]);
    expect(calls.map(call => call.route)).toEqual(['Apps/OAuth/Token']);
    expect(calls[0]?.body).toMatchObject({
      grant_type: 'authorization_code', code: 'abc', client_id: 'wiro-extension-safari',
      redirect_uri: 'https://wiro.ai/extension/callback', resource: 'https://api.wiro.ai/v1',
    });
    expect(await platform.storage.get<StoredTokens>(TOKENS_KEY)).toMatchObject({
      accessToken: 'wiro_at_x', refreshToken: 'wiro_rt_y', clientId: 'wiro-extension-safari', issuer: 'https://api.wiro.ai',
    });
    await expect(background.completeSignIn(callback)).rejects.toThrow('expired');
  });

  it('refuses an answer from another server, a refusal on wiro.ai and a build Wiro does not know', async () => {
    const answers = [
      { query: 'iss=https%3A%2F%2Fmcp.wiro.ai&code=abc', error: 'unexpected server' },
      { query: 'error=access_denied', error: 'Sign-in was cancelled on wiro.ai.' },
      { query: 'code=abc', error: 'Sign-in failed: Wiro does not know this version of the extension. Update it and try again.' },
    ];
    for (const answer of answers) {
      let opened = '';
      const platform = testPlatform({ launchAuth: async url => { opened = url; return undefined; } });
      const oauth = new OAuth(platform, DEFAULT_CONFIG, fakeFetch({ 'Apps/OAuth/Token': () => json({ error: 'invalid_client' }, 401) }));
      await oauth.signIn();
      const state = new URL(opened).searchParams.get('state');
      await expect(oauth.completeSignIn(`https://x.chromiumapp.org/?state=${state}&${answer.query}`)).rejects.toThrow(answer.error);
      expect(await oauth.isSignedIn()).toBe(false);
    }
  });
});

describe('tokens', () => {
  it('refreshes once for every page at a time and keeps the new refresh token', async () => {
    const storage = memoryStore({ [TOKENS_KEY]: tokens({ expiresAt: Date.now() - 1000 }) });
    const platform = testPlatform({ storage });
    const calls: Call[] = [];
    const fetchImpl = fakeFetch({
      'Apps/OAuth/Token': async (call, count) => {
        await new Promise(resolve => setTimeout(resolve, 5));
        // Every refresh hands out a new refresh token; Wiro ends the sign-in when an old one comes back.
        if (call.body['refresh_token'] !== `wiro_rt_${count}`) return json({ error: 'invalid_grant' }, 400);
        return { access_token: `wiro_at_${count + 1}`, refresh_token: `wiro_rt_${count + 1}`, expires_in: 3600 };
      },
    }, calls);
    // The panel and the background share storage and the lock, as Web Locks are shared across an extension.
    const lock = webLocks();
    const panel = new OAuth(platform, DEFAULT_CONFIG, fetchImpl, lock);
    const background = new OAuth(platform, DEFAULT_CONFIG, fetchImpl, lock);
    expect(await Promise.all([panel.accessToken(), background.accessToken(), panel.accessToken()])).toEqual(['wiro_at_2', 'wiro_at_2', 'wiro_at_2']);
    expect(calls.map(call => [call.body['grant_type'], call.body['refresh_token'], call.body['client_id'], call.body['resource']]))
      .toEqual([['refresh_token', 'wiro_rt_1', 'wiro-extension-chrome', 'https://api.wiro.ai/v1']]);
    expect(await storage.get<StoredTokens>(TOKENS_KEY)).toMatchObject({ accessToken: 'wiro_at_2', refreshToken: 'wiro_rt_2' });

    // A token Wiro says has ended is refreshed even before it expires, once.
    expect(await Promise.all([panel.recoverFromUnauthorized('wiro_at_2'), background.recoverFromUnauthorized('wiro_at_2')])).toEqual([true, true]);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body['refresh_token']).toBe('wiro_rt_2');
  });

  it('signs out when Wiro ends the grant, and keeps the sign-in while Wiro is busy', async () => {
    const storage = memoryStore({ [TOKENS_KEY]: tokens({ expiresAt: Date.now() - 1000 }) });
    let answer: Response = json({ error: 'temporarily_unavailable', error_description: 'sign-in is not available right now' }, 503);
    const oauth = new OAuth(testPlatform({ storage }), DEFAULT_CONFIG, fakeFetch({ 'Apps/OAuth/Token': () => answer }));
    const busy = await oauth.accessToken().catch((error: unknown) => error);
    expect(busy).toBeInstanceOf(WiroError);
    expect((busy as WiroError).transient).toBe(true);
    expect(await storage.get(TOKENS_KEY)).toBeDefined();

    answer = json({ error: 'temporarily_unavailable' }, 429, { 'Retry-After': '42' });
    const many = await oauth.accessToken().catch((error: unknown) => error);
    expect((many as WiroError).retryAfterSeconds).toBe(42);
    expect(await storage.get(TOKENS_KEY)).toBeDefined();

    answer = json({ error: 'invalid_grant' }, 400);
    expect(await oauth.accessToken()).toBeUndefined();
    expect(await storage.get(TOKENS_KEY)).toBeUndefined();
    expect(await oauth.isSignedIn()).toBe(false);
  });

  it('ends the sign-in at Wiro on sign-out: the refresh token, then the access token', async () => {
    const storage = memoryStore({ [TOKENS_KEY]: tokens() });
    const calls: Call[] = [];
    const oauth = new OAuth(testPlatform({ storage }), DEFAULT_CONFIG, fakeFetch({ 'Apps/OAuth/Revoke': () => ({}) }, calls));
    await oauth.signOut();
    expect(await storage.get(TOKENS_KEY)).toBeUndefined();
    expect(calls.map(call => [call.route, call.body])).toEqual([
      ['Apps/OAuth/Revoke', { token: 'wiro_rt_1', token_type_hint: 'refresh_token', client_id: 'wiro-extension-chrome' }],
      ['Apps/OAuth/Revoke', { token: 'wiro_at_1', token_type_hint: 'access_token', client_id: 'wiro-extension-chrome' }],
    ]);
  });

  it("tells a store build's app when the sign-in ends, and a failing app stops nothing", async () => {
    let told = 0;
    const store = {
      openPaywall: async () => {},
      pending: async () => [],
      finish: async () => {},
      signedOut: async () => { told += 1; throw new Error('UNKNOWN_MESSAGE'); },
    };
    const storage = memoryStore({ [TOKENS_KEY]: tokens() });
    const calls: Call[] = [];
    const oauth = new OAuth(testPlatform({ storage, store }), DEFAULT_CONFIG, fakeFetch({ 'Apps/OAuth/Revoke': () => ({}) }, calls));
    await oauth.signOut();
    expect(told).toBe(1);
    expect(await storage.get(TOKENS_KEY)).toBeUndefined();
    expect(calls).toHaveLength(2);

    // Signing out again with nothing stored tells nobody.
    await oauth.signOut();
    expect(told).toBe(1);

    // Wiro ended the grant: the app is told too.
    await storage.set(TOKENS_KEY, tokens({ expiresAt: Date.now() - 1000 }));
    const ended = new OAuth(testPlatform({ storage, store }), DEFAULT_CONFIG, fakeFetch({ 'Apps/OAuth/Token': () => json({ error: 'invalid_grant' }, 400) }));
    expect(await ended.accessToken()).toBeUndefined();
    expect(told).toBe(2);
  });
});

describe('whose history and tray they are', () => {
  /** A browser with one way to sign in, and the runs and tray items its panel shows. */
  function browser(extra: Partial<Platform> = {}) {
    let opened = '';
    const platform = testPlatform({ launchAuth: async url => { opened = url; return undefined; }, ...extra });
    let refreshes = true;
    const oauth = new OAuth(platform, DEFAULT_CONFIG, fakeFetch({
      'Apps/OAuth/Token': call => (call.body['grant_type'] === 'refresh_token' && !refreshes
        ? json({ error: 'invalid_grant' }, 400)
        : { access_token: 'wiro_at_1', refresh_token: 'wiro_rt_1', expires_in: 3600 }),
      'Apps/OAuth/Revoke': () => ({}),
    }));
    return {
      platform,
      oauth,
      signIn: async () => {
        await oauth.signIn();
        await oauth.completeSignIn(`https://x.chromiumapp.org/?code=abc&state=${new URL(opened).searchParams.get('state') ?? ''}`);
      },
      /** Wiro ended the sign-in: the next refresh is refused. */
      runOut: async () => {
        refreshes = false;
        expect(await oauth.recoverFromUnauthorized('wiro_at_1')).toBe(false);
        refreshes = true;
      },
      work: async () => ({ runs: (await readHistory(platform)).map(entry => entry.id), tray: (await readTray(platform)).map(item => item.title) }),
    };
  }
  const run = (id: string): HistoryEntry => ({ id, model: 'x/y', outputs: [], chargedUsd: 0.1, at: 1 });
  const nothing = { runs: [], tray: [] };

  async function signedInTo(project: string) {
    const page = browser();
    await page.signIn();
    await claimWork(page.platform.storage, project);
    await addHistory(page.platform, run('run-1'));
    await addToTray(page.platform, { kind: 'text', text: 'a', title: 'first' });
    await page.platform.storage.set(CONSENT_KEY, { at: 1 });
    return page;
  }

  it('drops them when another project signs in, after a switch and after a sign-in that ran out', async () => {
    for (const end of ['signOut', 'runOut'] as const) {
      const page = await signedInTo('1');
      await (end === 'signOut' ? page.oauth.signOut() : page.runOut());
      expect(await page.work(), end).toEqual(nothing);
      await page.signIn();
      // Not shown while the new project is not known yet, and gone once it is.
      expect(await page.work(), end).toEqual(nothing);
      await claimWork(page.platform.storage, '2');
      expect(await page.work(), end).toEqual(nothing);
      expect(await page.platform.storage.get(CONSENT_KEY), end).toBeUndefined();
      await page.runOut();
      await page.signIn();
      await claimWork(page.platform.storage, '1');
      expect(await page.work(), end).toEqual(nothing);
    }
  });

  it('keeps them when the same project signs in again, with what was added since', async () => {
    const page = await signedInTo('1');
    await page.runOut();
    await addToTray(page.platform, { kind: 'text', text: 'b', title: 'while signed out' });
    await page.signIn();
    await addHistory(page.platform, run('run-2'));
    await claimWork(page.platform.storage, '1');
    // A second panel gets the same answer.
    await claimWork(page.platform.storage, '1');
    expect(await page.work()).toEqual({ runs: ['run-2', 'run-1'], tray: ['while signed out', 'first'] });
    expect(await page.platform.storage.get(CONSENT_KEY)).toEqual({ at: 1 });
  });

  it('keeps them through a sign-in that ended before Wiro named its project', async () => {
    const page = await signedInTo('1');
    await page.runOut();
    await page.signIn();
    await addHistory(page.platform, run('unknown'));
    await page.runOut();
    await page.signIn();
    await claimWork(page.platform.storage, '1');
    expect(await page.work()).toEqual({ runs: ['run-1'], tray: ['first'] });
  });

  it('drops them when it cannot tell whose they are', async () => {
    // Wiro's answer names no project.
    const page = await signedInTo('1');
    await page.runOut();
    await page.signIn();
    await claimWork(page.platform.storage, undefined);
    await claimWork(page.platform.storage, '1');
    expect(await page.work()).toEqual(nothing);

    // Runs of an older version, which kept no project, found signed out.
    const older = browser();
    await addHistory(older.platform, run('old'));
    await addToTray(older.platform, { kind: 'text', text: 'a', title: 'old' });
    await older.signIn();
    expect(await older.work()).toEqual(nothing);
  });

  it('leaves nothing set aside after Sign out in the menu', async () => {
    const page = await signedInTo('1');
    await page.oauth.signOut();
    await forgetAccountWork(page.platform);
    await page.signIn();
    await claimWork(page.platform.storage, '1');
    expect(await page.work()).toEqual(nothing);
  });
});

describe('the sign-in of versions before 0.2.0', () => {
  it('drops tokens from mcp.wiro.ai after revoking the old refresh token there, once', async () => {
    const storage = memoryStore({
      'wiro.oauth.client': { clientId: 'wiro_mc_old', redirectUri: 'https://x.chromiumapp.org/' },
      [TOKENS_KEY]: tokens({ accessToken: 'wiro_at_old', refreshToken: 'wiro_rt_old', clientId: 'wiro_mc_old', issuer: OLD_ISSUER }),
    });
    const platform = testPlatform({ storage });
    const calls: Call[] = [];
    const fetchImpl = fakeFetch({ 'https://mcp.wiro.ai/revoke': () => ({}) }, calls);
    const lock = webLocks();
    const panel = new OAuth(platform, DEFAULT_CONFIG, fetchImpl, lock);
    const background = new OAuth(platform, DEFAULT_CONFIG, fetchImpl, lock);
    expect(await Promise.all([panel.isSignedIn(), background.isSignedIn(), panel.accessToken()])).toEqual([false, false, undefined]);
    expect(calls.map(call => [call.url, call.body])).toEqual([
      ['https://mcp.wiro.ai/revoke', { token: 'wiro_rt_old', token_type_hint: 'refresh_token', client_id: 'wiro_mc_old' }],
    ]);
    expect(await storage.get(TOKENS_KEY)).toBeUndefined();
    expect(await storage.get('wiro.oauth.client')).toBeUndefined();

    // A later start finds nothing to drop.
    await new OAuth(platform, DEFAULT_CONFIG, fetchImpl, lock).dropOldSignIn();
    expect(calls).toHaveLength(1);
  });

  it('drops them even when mcp.wiro.ai does not answer, and keeps a sign-in at the Wiro API', async () => {
    const old = memoryStore({ [TOKENS_KEY]: tokens({ refreshToken: 'wiro_rt_old', clientId: 'wiro_mc_old', issuer: OLD_ISSUER }) });
    const offline = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    await new OAuth(testPlatform({ storage: old }), DEFAULT_CONFIG, offline).dropOldSignIn();
    expect(await old.get(TOKENS_KEY)).toBeUndefined();

    const current = memoryStore({ [TOKENS_KEY]: tokens() });
    const calls: Call[] = [];
    const oauth = new OAuth(testPlatform({ storage: current }), DEFAULT_CONFIG, fakeFetch({}, calls));
    expect(await oauth.isSignedIn()).toBe(true);
    expect(await oauth.accessToken()).toBe('wiro_at_1');
    expect(calls).toHaveLength(0);
  });
});
