/**
 * AiService.ts -- runs one AI image job end to end: finds the user's key,
 * hands the photo to the chosen provider, prices the result from the usage the
 * API reported, and files the image + its cost in the library.
 */

import { AiError, type AiAction, type AiAnchor, type AiImageRecord, type AiProvider, type AiProviderId } from './AiTypes.js';
import { AiKeyStore } from './AiKeyStore.js';
import { AiPricing } from './AiPricing.js';
import { AiLibrary } from './AiLibrary.js';
import { loadImage, makeThumb } from './AiCanvas.js';
import { GeminiProvider } from './providers/GeminiProvider.js';
import { OpenAiProvider } from './providers/OpenAiProvider.js';
import { MagnificProvider } from './providers/MagnificProvider.js';
import { text } from './providers/AiHttp.js';

export interface AiRunOptions {
  action: AiAction;
  provider: AiProviderId;
  /** The photo to work on (data URL / URL). */
  src: string;
  prompt: string;
  /** expand: width / height the photo should grow into. */
  targetAspect: number;
  /** expand: where the original sits in the bigger canvas. */
  anchor: AiAnchor;
  /** enhance: 2x or 4x. */
  scale: 2 | 4;
  /** Gemini: output resolution. */
  imageSize: '1K' | '2K' | '4K';
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
}

export interface AiRunResult {
  record: AiImageRecord;
  /** False if the image could not be written to this browser's storage (it is still returned, so it can be applied). */
  saved: boolean;
}

const PROVIDERS: Record<AiProviderId, AiProvider> = {
  gemini: new GeminiProvider(),
  openai: new OpenAiProvider(),
  magnific: new MagnificProvider(),
};

export const AiService = {

  provider(id: AiProviderId): AiProvider {
    return PROVIDERS[id];
  },

  async run(opts: AiRunOptions): Promise<AiRunResult> {
    const provider = PROVIDERS[opts.provider];
    const apiKey = AiKeyStore.get(opts.provider);
    if (!apiKey) throw new AiError(text('errNoKey'));

    const model = AiPricing.model(opts.provider);
    const ctx = { apiKey, model, signal: opts.signal, onStatus: opts.onStatus };

    let image: HTMLImageElement;
    try {
      image = await loadImage(opts.src);
    } catch {
      throw new AiError(text('errLoadPhoto'));
    }

    const raw = opts.action === 'expand'
      ? await provider.expand(ctx, { image, targetAspect: opts.targetAspect, anchor: opts.anchor, prompt: opts.prompt, imageSize: opts.imageSize })
      : await provider.enhance(ctx, { image, scale: opts.scale, prompt: opts.prompt, imageSize: opts.imageSize });

    const record: AiImageRecord = {
      id: `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      provider: opts.provider,
      model,
      action: opts.action,
      prompt: opts.prompt,
      width: raw.width,
      height: raw.height,
      mime: raw.blob.type || 'image/png',
      blob: raw.blob,
      thumb: await makeThumb(raw.blob).catch(() => ''),
      usage: raw.usage,
      cost: AiPricing.cost(opts.provider, model, opts.action, raw.usage, raw.width * raw.height / 1e6),
    };

    let saved = true;
    try {
      await AiLibrary.add(record);
    } catch (err) {
      console.warn('[AiService] could not store the image in the library:', err);
      saved = false;
    }

    return { record, saved };
  },

  /** Cheap key check (Gemini / OpenAI list their models; Magnific has no free endpoint, so it is only checked on first use). */
  async validateKey(id: AiProviderId, apiKey: string, signal?: AbortSignal): Promise<boolean> {
    const provider = PROVIDERS[id];
    if (!provider.validateKey) return false;
    await provider.validateKey(apiKey, signal);
    return true;
  },
};
