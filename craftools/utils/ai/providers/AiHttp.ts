/**
 * AiHttp.ts -- the bits of HTTP every AI provider needs: sending a request,
 * and turning a failure (no network, bad key, quota, a refusal) into an AiError
 * whose message can be shown to the user as is.
 */

import { I18n } from '../../../settings/Translations.js';
import { AiError } from '../AiTypes.js';
import '../AiTool_Translations.js';

const t = (key: string): string => I18n.t('aiTool.' + key);

/** `fetch`, with a network failure turned into something readable. */
export async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw new AiError(t('errCancelled'));
    throw new AiError(t('errNetwork'));
  }
}

/** The human message a provider put in an error body, whatever its shape. */
function messageOf(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const b = body as Record<string, any>;
  const first = Array.isArray(b) ? b[0] : b;
  return String(
    first?.error?.message
    ?? first?.message
    ?? first?.problem?.message
    ?? first?.error
    ?? '',
  ).trim();
}

/** Throws the AiError that fits a non-2xx response; returns the parsed JSON otherwise. */
export async function json(res: Response): Promise<any> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (res.ok) return body;

  const detail = messageOf(body);
  // Gemini reports a bad key as a 400 with this wording rather than a 401.
  const badKey = /api key not valid|invalid api key|incorrect api key/i.test(detail);
  if (res.status === 401 || res.status === 403 || badKey) {
    throw new AiError(`${t('errKey')}${detail ? ` (${detail})` : ''}`, res.status);
  }
  if (res.status === 429) {
    throw new AiError(`${t('errQuota')}${detail ? ` (${detail})` : ''}`, res.status);
  }
  throw new AiError(detail || `${t('errGeneric')} (HTTP ${res.status})`, res.status);
}

/** Resolves after `ms`, or rejects with a cancellation AiError if `signal` aborts first. */
export function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError(t('errCancelled')));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = (): void => { clearTimeout(timer); reject(new AiError(t('errCancelled'))); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const text = t;
