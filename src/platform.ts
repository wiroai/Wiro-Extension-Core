// What the core needs from the browser. Each browser repo implements it once:
// chrome.* for Chrome, browser.* for Firefox and Safari.

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  /** Calls back with the keys that changed and their new values (undefined when removed). */
  onChanged(listener: (changes: Record<string, unknown>) => void): () => void;
}

import type { SafetyGate } from './safety/types.js';

export type BrowserName = 'chrome' | 'firefox' | 'safari';

/** The answer of Apps/Iap/Products, passed to the app as it came. */
export interface StoreOffer {
  [key: string]: unknown;
}

/** A purchase the app made in the App Store that Wiro has not confirmed yet. */
export interface StorePurchase {
  transactionId: string;
  productId: string;
  signedTransaction: string;
  purchaseDate?: number;
}

export interface Platform {
  name: BrowserName;
  /** The extension version from the manifest. */
  version: string;
  /** Survives browser restarts: sign-in, settings, history cache, tray. */
  storage: KeyValueStore;
  /** Lives while the browser runs: the item the user just right-clicked. */
  session: KeyValueStore;
  /**
   * This build's OAuth client at Wiro, fixed per store build:
   * wiro-extension-chrome, -edge, -opera, -whale, -firefox or -safari. Wiro
   * knows each one's redirect address and the name on its consent page.
   */
  clientId: string;
  /** The OAuth redirect URI this browser can catch. */
  redirectUri(): string;
  /**
   * Opens the sign-in window at `url` and resolves with the URL the
   * authorization server redirected to (it carries the code). Resolves with
   * undefined when the browser finishes the sign-in elsewhere: Safari has no
   * identity API, so it opens a tab and its background catches the redirect.
   */
  launchAuth(url: string): Promise<string | undefined>;
  /** Opens a link in a new tab. */
  openTab(url: string): void;
  /**
   * Browsers that show an extension's right-click items only on websites the
   * user lets it use (Safari). Whether every website is allowed, and a request
   * for that, which must run inside a click. The browser may not ask anything,
   * so the request resolves with whether every website is allowed after it.
   */
  siteAccess?: {
    granted(): Promise<boolean>;
    request(): Promise<boolean>;
  };
  /**
   * The on-device content filter (Safari). Prompts, pictures and clips are
   * checked before a run and results before they show; a refused run is never
   * sent. With it, every model's own filter also runs at its strictest, and the
   * settings that loosen it are not shown. Builds without it run as before.
   */
  safety?: SafetyGate;
  /**
   * Model categories this build never shows: their actions, "More actions"
   * rows and models. The App Store build leaves out templates that change real
   * people (effects, talking photos, try-on, face swap, voice clones).
   */
  hiddenCategories?: string[];
  /** Models this build never lists, by a pattern on the slug, title and description (the App Store build: face swaps, lip sync and dubbing, motion transfer). */
  hiddenModels?: RegExp;
  /**
   * A build sold through an app store (Safari, through the Wiro AI app on the
   * Mac App Store). The panel then shows Wiro credit as credits, sells it
   * through the app, and links to no page on wiro.ai where it could be bought.
   */
  store?: {
    /** Opens the Wiro AI app's purchase window with this offer. */
    openPaywall(offer: StoreOffer): Promise<void>;
    /** Purchases the app made that Wiro has not confirmed yet. */
    pending(): Promise<StorePurchase[]>;
    /** Tells the app Wiro answered finish: true for these, so it finishes them. */
    finish(transactionIds: string[]): Promise<void>;
    /**
     * The sign-in ended (sign-out, or Wiro ended it): the app forgets the offer
     * it saved, so its window no longer sells for that account. Never waited
     * on; a failure is ignored.
     */
    signedOut?(): Promise<void>;
  };
}

/** The browser part of `x-wiro-client`: the client id without its prefix ("chrome", "edge", "safari"). */
export function clientBrowser(platform: Pick<Platform, 'clientId'>): string {
  return platform.clientId.replace(/^wiro-extension-/, '');
}
