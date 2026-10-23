/**
 * AiLibrary.ts -- where the AI-generated images and the spend history live:
 * this browser's IndexedDB (database `craftools-ai`).
 *
 *  - `images`: every generated image (the Blob itself, plus a small thumbnail),
 *    so one that was not applied -- or was replaced later -- is never lost.
 *  - `ledger`: one line per generation (tokens + estimated cost). Kept
 *    separately on purpose: deleting an image to free space must not erase
 *    what it cost.
 *
 * Both stay on this device/browser; clearing the browser's site data clears
 * them.
 */

import type { AiCurrency, AiImageRecord, AiLedgerEntry, AiProviderId } from './AiTypes.js';

const DB_NAME = 'craftools-ai';
const DB_VERSION = 1;
const IMAGES = 'images';
const LEDGER = 'ledger';

export const AI_LIBRARY_EVENT = 'craftools-ai-library-change';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IMAGES)) {
          db.createObjectStore(IMAGES, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains(LEDGER)) {
          db.createObjectStore(LEDGER, { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { dbPromise = null; reject(request.error); };
    });
  }
  return dbPromise;
}

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function changed(): void {
  document.dispatchEvent(new CustomEvent(AI_LIBRARY_EVENT));
}

// ── Stats ─────────────────────────────────────────────────────────────────────

export interface AiPeriodStats {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Estimated spend, per currency. */
  cost: Partial<Record<AiCurrency, number>>;
}

export interface AiStats {
  today: AiPeriodStats;
  month: AiPeriodStats;
  all: AiPeriodStats;
  byProvider: Record<AiProviderId, AiPeriodStats>;
}

const emptyPeriod = (): AiPeriodStats => ({ calls: 0, inputTokens: 0, outputTokens: 0, cost: {} });

function add(into: AiPeriodStats, entry: AiLedgerEntry): void {
  into.calls++;
  into.inputTokens += entry.usage.inputTokens ?? 0;
  into.outputTokens += entry.usage.outputTokens ?? 0;
  into.cost[entry.cost.currency] = (into.cost[entry.cost.currency] ?? 0) + entry.cost.amount;
}

export function summarize(entries: AiLedgerEntry[], now = new Date()): AiStats {
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  const stats: AiStats = {
    today: emptyPeriod(),
    month: emptyPeriod(),
    all: emptyPeriod(),
    byProvider: { gemini: emptyPeriod(), openai: emptyPeriod(), magnific: emptyPeriod() },
  };

  for (const entry of entries) {
    add(stats.all, entry);
    add(stats.byProvider[entry.provider] ?? (stats.byProvider[entry.provider] = emptyPeriod()), entry);
    if (entry.createdAt >= startOfMonth) add(stats.month, entry);
    if (entry.createdAt >= startOfDay) add(stats.today, entry);
  }

  return stats;
}

// ── API ───────────────────────────────────────────────────────────────────────

export const AiLibrary = {

  /** Whether this browser can store anything at all (private windows sometimes cannot). */
  available(): boolean {
    return typeof indexedDB !== 'undefined';
  },

  /** Saves a generated image and its ledger line together. */
  async add(record: AiImageRecord): Promise<void> {
    const db = await open();
    const tx = db.transaction([IMAGES, LEDGER], 'readwrite');
    tx.objectStore(IMAGES).put(record);
    const entry: AiLedgerEntry = {
      id: record.id,
      createdAt: record.createdAt,
      provider: record.provider,
      model: record.model,
      action: record.action,
      usage: record.usage,
      cost: record.cost,
      imageId: record.id,
    };
    tx.objectStore(LEDGER).put(entry);
    await done(tx);
    changed();
  },

  /** Newest first. */
  async images(): Promise<AiImageRecord[]> {
    const db = await open();
    const all = await wrap(db.transaction(IMAGES).objectStore(IMAGES).getAll() as IDBRequest<AiImageRecord[]>);
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },

  async image(id: string): Promise<AiImageRecord | undefined> {
    const db = await open();
    return wrap(db.transaction(IMAGES).objectStore(IMAGES).get(id) as IDBRequest<AiImageRecord | undefined>);
  },

  async removeImage(id: string): Promise<void> {
    const db = await open();
    const tx = db.transaction(IMAGES, 'readwrite');
    tx.objectStore(IMAGES).delete(id);
    await done(tx);
    changed();
  },

  /** Deletes every stored image; the spend history stays. */
  async clearImages(): Promise<void> {
    const db = await open();
    const tx = db.transaction(IMAGES, 'readwrite');
    tx.objectStore(IMAGES).clear();
    await done(tx);
    changed();
  },

  async ledger(): Promise<AiLedgerEntry[]> {
    const db = await open();
    return wrap(db.transaction(LEDGER).objectStore(LEDGER).getAll() as IDBRequest<AiLedgerEntry[]>);
  },

  async clearLedger(): Promise<void> {
    const db = await open();
    const tx = db.transaction(LEDGER, 'readwrite');
    tx.objectStore(LEDGER).clear();
    await done(tx);
    changed();
  },

  async stats(): Promise<AiStats> {
    return summarize(await AiLibrary.ledger());
  },
};
