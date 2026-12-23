import { endpoints, OLD_ISSUER, OLD_REVOKE_URL, type WiroConfig } from '../config.js';
import type { Platform } from '../platform.js';
import { retryAfterSeconds, WiroError, type TokenSource } from '../wiro/client.js';
import { HISTORY_KEY, setWorkAside } from './account-work.js';
import { createPkce, randomString } from './pkce.js';

// Sign-in with the Wiro account through Wiro's OAuth 2.1 server on the Wiro API,
// the one Wiro's own apps use. Each store build has a fixed client id that Wiro
// knows, with its redirect address. The user picks a project on wiro.ai; the
// extension never sees an API key.
//
// Every refresh hands out a new refresh token, and using one twice ends the
// sign-in. Panels and the background share the tokens through storage, so a
// refresh runs under a lock that every page of the extension sees, and a page
// that waited takes the tokens the other one got.

const TOKENS_KEY = 'wiro.oauth.tokens';
const PENDING_KEY = 'wiro.oauth.pending';
/** The client that versions before 0.2.0 registered at mcp.wiro.ai. */
const OLD_CLIENT_KEY = 'wiro.oauth.client';
const LOCK_NAME = 'wiro.oauth';
/** Refresh this long before the access token runs out. */
const EXPIRY_SKEW_MS = 60_000;
/** A sign-in started longer ago than this has to start again. */
const PENDING_MAX_AGE_MS = 15 * 60_000;
/** The old server's revoke gets this long; signing in again does not wait for it. */
const OLD_REVOKE_TIMEOUT_MS = 5_000;

const SIGN_IN_FAILED = 'Sign-in failed: Wiro does not know this version of the extension. Update it and try again.';

interface PendingSignIn {
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
  startedAt: number;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  clientId: string;
  issuer: string;
}

export class SignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInError';
  }
}

/** Runs `task` while holding the named lock. */
export type LockRunner = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/**
 * The Web Locks API, which every page and the background of an extension share.
 * Without it, one task at a time within this page.
 */
export function webLocks(): LockRunner {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (locks && typeof locks.request === 'function') return (name, task) => locks.request(name, task);
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(_name: string, task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task);
    chain = run.catch(() => undefined);
    return run;
  };
}

type TokenAnswer =
  | { ok: true; tokens: StoredTokens }
  | { ok: false; error: string };

export class OAuth implements TokenSource {
  private refreshing: Promise<StoredTokens | undefined> | undefined;
  private migrated: Promise<void> | undefined;

  constructor(
    private readonly platform: Platform,
    private readonly config: WiroConfig,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    private readonly lock: LockRunner = webLocks(),
  ) {}

  async isSignedIn(): Promise<boolean> {
    await this.dropOldSignIn();
    const tokens = await this.stored();
    return Boolean(tokens && (tokens.refreshToken || tokens.expiresAt > Date.now()));
  }

  /**
   * Runs the whole flow: open wiro.ai, trade the code for tokens. Resolves
   * 'pending' when the browser finishes the sign-in elsewhere (Safari: the
   * background catches the redirect in a tab); the tokens then show up through
   * onSignInChanged.
   */
  async signIn(): Promise<'done' | 'pending'> {
    const url = await this.beginSignIn();
    let finalUrl: string | undefined;
    try {
      finalUrl = await this.platform.launchAuth(url);
    } catch (error) {
      await this.platform.session.remove(PENDING_KEY);
      throw new SignInError(error instanceof Error && /cancel|closed|did not approve/i.test(error.message)
        ? 'The sign-in window was closed before it finished.'
        : 'The sign-in window could not be opened.');
    }
    if (finalUrl === undefined) return 'pending';
    await this.completeSignIn(finalUrl);
    return 'done';
  }

  /**
   * First half of the flow: the authorize URL to open. The PKCE verifier and
   * state wait in session storage, so the second half can run in another
   * page, such as the background after a popup closed.
   */
  async beginSignIn(): Promise<string> {
    await this.dropOldSignIn();
    const pkce = await createPkce();
    const state = randomString(32);
    const pending: PendingSignIn = {
      state,
      verifier: pkce.verifier,
      clientId: this.platform.clientId,
      redirectUri: this.platform.redirectUri(),
      startedAt: Date.now(),
    };
    await this.platform.session.set(PENDING_KEY, pending);
    const url = new URL(endpoints(this.config).authorize);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: pending.clientId,
      redirect_uri: pending.redirectUri,
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
      state,
      scope: this.config.scope,
      resource: this.config.resource,
    }).toString();
    return url.toString();
  }

  /** Second half: checks the redirect wiro.ai sent back and trades its code for tokens. */
  async completeSignIn(finalUrl: string): Promise<void> {
    const pending = await this.platform.session.get<PendingSignIn>(PENDING_KEY);
    if (!pending || Date.now() - pending.startedAt > PENDING_MAX_AGE_MS) {
      throw new SignInError('This sign-in has expired. Start it again from the Wiro panel.');
    }
    const answer = new URL(finalUrl).searchParams;
    if (answer.get('state') !== pending.state) throw new SignInError('The sign-in answer did not match. Try again.');
    await this.platform.session.remove(PENDING_KEY);
    const iss = answer.get('iss');
    if (iss && iss !== this.config.issuer) throw new SignInError('The sign-in answer came from an unexpected server.');
    const error = answer.get('error');
    if (error) {
      if (error === 'access_denied') throw new SignInError('Sign-in was cancelled on wiro.ai.');
      if (error === 'invalid_client' || error === 'unauthorized_client') throw new SignInError(SIGN_IN_FAILED);
      throw new SignInError(answer.get('error_description') || error);
    }
    const code = answer.get('code');
    if (!code) throw new SignInError('wiro.ai did not send a sign-in code.');

    // Runs or tokens still here are an earlier sign-in's. Without them, the tray
    // holds only what was added while signed out, and it stays.
    const { storage } = this.platform;
    if (await storage.get(HISTORY_KEY) || await storage.get(TOKENS_KEY)) await setWorkAside(storage);

    const result = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      client_id: pending.clientId,
      code_verifier: pending.verifier,
      resource: this.config.resource,
    }, pending.clientId);
    if (result.ok) return;
    if (result.error === 'invalid_client' || result.error === 'unauthorized_client') throw new SignInError(SIGN_IN_FAILED);
    throw new SignInError('wiro.ai did not accept the sign-in code. Try again.');
  }

  /** Calls back when this browser signs in or out, from any page of the extension. */
  onSignInChanged(listener: (signedIn: boolean) => void): () => void {
    return this.platform.storage.onChanged(changes => {
      if (TOKENS_KEY in changes) listener(Boolean(changes[TOKENS_KEY]));
    });
  }

  /** Signs out here and ends the sign-in at Wiro, which also drops it from Connected apps. */
  async signOut(): Promise<void> {
    const tokens = await this.stored();
    if (tokens) await setWorkAside(this.platform.storage);
    await this.platform.storage.remove(TOKENS_KEY);
    if (!tokens) return;
    this.storeSignedOut();
    const revoke = (token: string, hint: string) => this.post(endpoints(this.config).revoke, {
      token,
      token_type_hint: hint,
      client_id: tokens.clientId,
    }).catch(() => undefined);
    if (tokens.refreshToken) await revoke(tokens.refreshToken, 'refresh_token');
    await revoke(tokens.accessToken, 'access_token');
  }

  async forget(): Promise<void> {
    if (await this.stored()) await setWorkAside(this.platform.storage);
    await this.platform.storage.remove(TOKENS_KEY);
    this.storeSignedOut();
  }

  /** A store build's app forgets the offer of the sign-in that ended. Not waited on. */
  private storeSignedOut(): void {
    void this.platform.store?.signedOut?.().catch(() => undefined);
  }

  async accessToken(): Promise<string | undefined> {
    await this.dropOldSignIn();
    const tokens = await this.stored();
    if (!tokens) return undefined;
    if (tokens.expiresAt - EXPIRY_SKEW_MS > Date.now()) return tokens.accessToken;
    return (await this.refresh(tokens.accessToken))?.accessToken;
  }

  async recoverFromUnauthorized(failedToken: string): Promise<boolean> {
    return Boolean(await this.refresh(failedToken, true));
  }

  /**
   * The tokens of versions before 0.2.0 came from mcp.wiro.ai. On the first
   * start after the update they are dropped, so the person signs in again;
   * their refresh token is revoked there first, once, as far as that server
   * answers.
   */
  dropOldSignIn(): Promise<void> {
    this.migrated ??= this.lock(LOCK_NAME, async () => {
      await this.platform.storage.remove(OLD_CLIENT_KEY);
      const tokens = await this.platform.storage.get<StoredTokens>(TOKENS_KEY);
      if (!tokens || tokens.issuer !== OLD_ISSUER) return;
      if (tokens.refreshToken) {
        await this.post(OLD_REVOKE_URL, { token: tokens.refreshToken, token_type_hint: 'refresh_token', client_id: tokens.clientId }, OLD_REVOKE_TIMEOUT_MS)
          .catch(() => undefined);
      }
      await this.platform.storage.remove(TOKENS_KEY);
    }).catch(() => undefined);
    return this.migrated;
  }

  private async stored(): Promise<StoredTokens | undefined> {
    const tokens = await this.platform.storage.get<StoredTokens>(TOKENS_KEY);
    return tokens && tokens.issuer === this.config.issuer ? tokens : undefined;
  }

  /**
   * Trades the refresh token for new tokens, one refresh at a time across the
   * extension. `staleToken` is the access token the caller has: when another
   * page already replaced it, its tokens are used and nothing is sent. `force`
   * refreshes even a token that looks valid (Wiro said it has ended).
   */
  private refresh(staleToken: string, force = false): Promise<StoredTokens | undefined> {
    this.refreshing ??= this.lock(LOCK_NAME, async () => {
      const tokens = await this.stored();
      if (!tokens) return undefined;
      const fresh = tokens.expiresAt - EXPIRY_SKEW_MS > Date.now();
      if (fresh && (tokens.accessToken !== staleToken || !force)) return tokens;
      if (!tokens.refreshToken) {
        await this.forget();
        return undefined;
      }
      const result = await this.tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
        client_id: tokens.clientId,
        resource: this.config.resource,
      }, tokens.clientId, tokens.refreshToken);
      if (result.ok) return result.tokens;
      // invalid_grant: the refresh token was used already or the grant ended. invalid_client: this build is
      // not known. Either way this sign-in is over.
      await this.forget();
      return undefined;
    }).finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  /**
   * One call to the token endpoint. Stores and returns the tokens it gets; a
   * refusal comes back as its OAuth error. A server that is busy or cannot be
   * reached throws a WiroError and leaves the stored tokens as they are.
   */
  private async tokenRequest(form: Record<string, string>, clientId: string, oldRefreshToken?: string): Promise<TokenAnswer> {
    const response = await this.post(endpoints(this.config).token, form);
    const body = await response.json().catch(() => ({})) as {
      access_token?: string; refresh_token?: string; expires_in?: number; error?: string;
    };
    if (response.status === 429 || response.status >= 500) {
      const wait = retryAfterSeconds(response);
      throw new WiroError(response.status === 429
        ? `Too many sign-in requests from this network. Try again in ${wait ?? 60} seconds.`
        : 'Sign-in is not available right now. Try again in a moment.', { status: response.status, retryAfterSeconds: wait, transient: true });
    }
    if (!response.ok || !body.access_token) return { ok: false, error: body.error ?? 'invalid_response' };
    const tokens: StoredTokens = {
      accessToken: body.access_token,
      // Wiro sends a new refresh token with every refresh; the old one stops working.
      refreshToken: body.refresh_token ?? oldRefreshToken,
      expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
      clientId,
      issuer: this.config.issuer,
    };
    await this.platform.storage.set(TOKENS_KEY, tokens);
    return { ok: true, tokens };
  }

  /** A form POST to the sign-in server; a network failure is a WiroError that keeps the sign-in. */
  private async post(url: string, form: Record<string, string>, timeoutMs?: number): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams(form).toString(),
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      });
    } catch {
      throw new WiroError('Could not reach Wiro. Check the connection and try again.', { transient: true });
    }
  }
}
