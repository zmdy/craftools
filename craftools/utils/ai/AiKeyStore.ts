/**
 * AiKeyStore.ts -- the user's API keys (Gemini / OpenAI / Freepik-Magnific).
 *
 * Kept in this browser's localStorage under their OWN key (not inside
 * AppSettings, so "restore defaults" in Settings can never silently wipe them
 * and they are not mixed into anything that gets exported). They are NOT
 * encrypted: anything that can run JavaScript on this page can read them,
 * which is the trade-off of calling the providers straight from the browser.
 */

import type { AiProviderId } from './AiTypes.js';

const STORAGE_KEY = 'craftools-ai-keys';

type KeyMap = Partial<Record<AiProviderId, string>>;

function read(): KeyMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as KeyMap : {};
  } catch {
    return {};
  }
}

function write(keys: KeyMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch (err) {
    console.error('[AiKeyStore] could not save the key:', err);
  }
}

export const AiKeyStore = {
  get(provider: AiProviderId): string {
    return (read()[provider] ?? '').trim();
  },

  has(provider: AiProviderId): boolean {
    return AiKeyStore.get(provider) !== '';
  },

  set(provider: AiProviderId, key: string): void {
    const keys = read();
    const trimmed = key.trim();
    if (trimmed) keys[provider] = trimmed; else delete keys[provider];
    write(keys);
    document.dispatchEvent(new CustomEvent('craftools-ai-keys-change'));
  },

  remove(provider: AiProviderId): void {
    AiKeyStore.set(provider, '');
  },

  /** `••••abcd` -- enough to recognize a key without showing it. */
  mask(provider: AiProviderId): string {
    const key = AiKeyStore.get(provider);
    return key ? `••••${key.slice(-4)}` : '';
  },

  /** Providers that have a key, in a stable order. */
  configured(): AiProviderId[] {
    return (['gemini', 'openai', 'magnific'] as AiProviderId[]).filter(p => AiKeyStore.has(p));
  },
};
