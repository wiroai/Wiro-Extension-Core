// Where the extension talks to Wiro. Sign-in and every call go to the Wiro API:
// it accepts the OAuth access token and answers CORS for the extensions, so the
// extension needs no host permissions.

export interface WiroConfig {
  /** The Wiro API. Every call is a POST of JSON to `${apiUrl}/<route>`. */
  apiUrl: string;
  /** The OAuth 2.1 authorization server (issuer): the API's origin. */
  issuer: string;
  /** The resource the access token is for (RFC 8707): the API. */
  resource: string;
  scope: string;
  /** The Wiro website, for links. */
  site: string;
  /** Remote action catalog. It overrides the bundled one when it loads. */
  catalogUrl: string;
}

export const DEFAULT_CONFIG: WiroConfig = {
  apiUrl: 'https://api.wiro.ai/v1',
  issuer: 'https://api.wiro.ai',
  resource: 'https://api.wiro.ai/v1',
  scope: 'apps',
  site: 'https://wiro.ai',
  catalogUrl: 'https://wiro.ai/extension/actions.json',
};

/** Wiro's development API, for testing a build against it. */
export const DEV_CONFIG: WiroConfig = {
  ...DEFAULT_CONFIG,
  apiUrl: 'https://dev.wiro.ai/v1',
  issuer: 'https://dev.wiro.ai',
  resource: 'https://dev.wiro.ai/v1',
};

/** How long one call for a Studio turn waits for it before it hands back what it has, in seconds. */
export const WAIT_SECONDS = 45;

export function endpoints(config: WiroConfig) {
  return {
    authorize: `${config.apiUrl}/Apps/OAuth/Authorize`,
    token: `${config.apiUrl}/Apps/OAuth/Token`,
    revoke: `${config.apiUrl}/Apps/OAuth/Revoke`,
  };
}

/**
 * The sign-in server of versions before 0.2.0. Its tokens are dropped on the
 * first start after the update, so the person signs in again (auth/oauth.ts).
 */
export const OLD_ISSUER = 'https://mcp.wiro.ai';
export const OLD_REVOKE_URL = 'https://mcp.wiro.ai/revoke';
