import type { Platform } from '../platform.js';
import type { WiroApi } from './api.js';
import { AuthRequiredError } from './client.js';

// Credits bought through an app store (Platform.store). The store holds each
// purchase open until Wiro has checked it with the store and added its credits;
// only then does the panel close it. A purchase Wiro did not take yet stays
// open and is tried again the next time the panel opens or comes back.

export type AppStore = NonNullable<Platform['store']>;

/** Opens the store's sheet with the products Wiro offers, then settles what was bought. */
export async function buyCredits(api: WiroApi, store: AppStore): Promise<{ added: number }> {
  const offer = await api.storeProducts();
  await store.openPaywall(offer);
  return settlePurchases(api, store);
}

/** Hands every open purchase to Wiro and closes the ones it took. */
export async function settlePurchases(api: WiroApi, store: AppStore): Promise<{ added: number }> {
  const purchases = await store.pending();
  const done: string[] = [];
  for (const purchase of purchases) {
    try {
      if ((await api.verifyPurchase(purchase)).finish) done.push(purchase.transactionId);
    } catch (error) {
      // Signed out: the purchases wait for the next sign-in. Anything else: the next settle tries again.
      if (error instanceof AuthRequiredError) throw error;
    }
  }
  if (done.length > 0) await store.finish(done);
  return { added: done.length };
}
