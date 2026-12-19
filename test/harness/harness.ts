// The panel in a plain web page, with an in-memory platform and the local mock
// Wiro API, for UI tests without a browser extension runtime. ?store=1 shows a
// build sold through an app store: credits, and a store that sells them.
import '../../src/ui/styles.css';
import { mountPanel } from '../../src/ui/app.js';
import { DEFAULT_CONFIG } from '../../src/config.js';
import type { KeyValueStore, Platform, StorePurchase } from '../../src/platform.js';
import { JOB_KEY } from '../../src/background/menus.js';
import type { Job } from '../../src/types.js';

function memory(seed: Record<string, unknown> = {}): KeyValueStore {
  const values = new Map<string, unknown>(Object.entries(seed));
  const listeners = new Set<(changes: Record<string, unknown>) => void>();
  return {
    get: async <T,>(key: string) => values.get(key) as T | undefined,
    async set(key, value) { values.set(key, value); listeners.forEach(listener => listener({ [key]: value })); },
    async remove(key) { values.delete(key); listeners.forEach(listener => listener({ [key]: undefined })); },
    onChanged(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

const params = new URLSearchParams(location.search);
const signedIn = params.get('signedin') !== '0';
const config = { ...DEFAULT_CONFIG, apiUrl: params.get('api') ?? 'http://127.0.0.1:8788/v1', catalogUrl: 'http://127.0.0.1:8788/none.json' };
const opened: string[] = [];
const purchases: StorePurchase[] = [];

const platform: Platform = {
  name: 'chrome',
  version: '0.2.0',
  clientId: 'wiro-extension-chrome',
  storage: memory(signedIn ? {
    'wiro.oauth.tokens': { accessToken: 'wiro_at_harness', refreshToken: 'wiro_rt_harness', expiresAt: Date.now() + 3600_000, clientId: 'wiro-extension-chrome', issuer: config.issuer },
  } : {}),
  session: memory(),
  redirectUri: () => 'https://harness.chromiumapp.org/',
  launchAuth: async () => { throw new Error('closed'); },
  openTab: url => { opened.push(url); },
  ...(params.get('store') === '1' ? {
    store: {
      // The app's purchase sheet: one purchase of the first product.
      openPaywall: async offer => {
        opened.push(`paywall ${JSON.stringify(offer)}`);
        purchases.push({ transactionId: `t-${purchases.length + 1}`, productId: 'ai.wiro.credits.1000', signedTransaction: 'jws' });
      },
      pending: async () => [...purchases],
      finish: async ids => { opened.push(`finish ${ids.join(',')}`); purchases.splice(0, purchases.length, ...purchases.filter(item => !ids.includes(item.transactionId))); },
    },
  } : {}),
};

Object.assign(window, {
  wiroJob: (job: Partial<Job>) => platform.session.set(JOB_KEY, { id: String(Date.now()), createdAt: Date.now(), ...job }),
  wiroOpened: opened,
});

mountPanel(document.getElementById('app') as HTMLElement, platform, config);
