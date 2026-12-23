import type { KeyValueStore } from '../platform.js';
import type { HistoryEntry, TrayItem } from '../types.js';

// The history, the tray and the agreement to the photo rules belong to the
// project the person signed in with. The panel learns which project that is
// from Wallet/List, a moment after the sign-in. So when a sign-in ends, its work
// is set aside with its project, and it comes back only when that project signs
// in again; any other sign-in drops it. Work whose project is not known is
// dropped.

export const HISTORY_KEY = 'wiro.history';
export const TRAY_KEY = 'wiro.tray';
/** Set once the person agreed to the photo rules (Safari), before the first run with a picture or clip. */
export const CONSENT_KEY = 'wiro.safety.consent';
/** The project the history and the tray belong to, once Wiro named it. */
const PROJECT_KEY = 'wiro.work.project';
/** The work of the last sign-in, until the next one is known. */
const ASIDE_KEY = 'wiro.work.aside';

export const TRAY_MAX = 20;
export const HISTORY_MAX = 50;

interface WorkAside {
  project: string;
  history?: HistoryEntry[];
  tray?: TrayItem[];
  consent?: unknown;
}

/** A sign-in ended: nothing of it stays in sight. */
export async function setWorkAside(storage: KeyValueStore): Promise<void> {
  const project = await storage.get<string>(PROJECT_KEY);
  if (project) {
    const aside: WorkAside = {
      project,
      history: await storage.get<HistoryEntry[]>(HISTORY_KEY),
      tray: await storage.get<TrayItem[]>(TRAY_KEY),
      consent: await storage.get(CONSENT_KEY),
    };
    await storage.set(ASIDE_KEY, aside);
  }
  await Promise.all([PROJECT_KEY, HISTORY_KEY, TRAY_KEY, CONSENT_KEY].map(key => storage.remove(key)));
}

/**
 * Wiro answered which project this sign-in is for: brings back the work set
 * aside when it is that project's, and drops it otherwise.
 */
export async function claimWork(storage: KeyValueStore, project: string | undefined): Promise<void> {
  const aside = await storage.get<WorkAside>(ASIDE_KEY);
  if (aside) {
    if (aside.project === project) {
      await putBack(storage, HISTORY_KEY, aside.history, HISTORY_MAX);
      await putBack(storage, TRAY_KEY, aside.tray, TRAY_MAX);
      if (aside.consent) await storage.set(CONSENT_KEY, aside.consent);
    }
    await storage.remove(ASIDE_KEY);
  }
  if (project && (await storage.get(PROJECT_KEY)) !== project) await storage.set(PROJECT_KEY, project);
}

/** Adds the items set aside after the ones that came since, each once. */
async function putBack<T extends { id: string }>(storage: KeyValueStore, key: string, items: T[] = [], max: number): Promise<void> {
  const since = (await storage.get<T[]>(key)) ?? [];
  const back = items.filter(item => !since.some(other => other.id === item.id));
  if (back.length > 0) await storage.set(key, [...since, ...back].slice(0, max));
}

/** Drops all of it, also what was set aside. */
export async function dropWork(storage: KeyValueStore): Promise<void> {
  await Promise.all([HISTORY_KEY, TRAY_KEY, CONSENT_KEY, PROJECT_KEY, ASIDE_KEY].map(key => storage.remove(key)));
}
