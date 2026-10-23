/**
 * MagnificProvider.ts -- Freepik's AI image API (now Magnific): the creative
 * upscaler for "improve quality" and the Flux Pro expand endpoint for "expand
 * photo", with the user's own key.
 *
 * Both are asynchronous: the POST returns a task id, which is polled until it
 * completes and hands back the URL of the finished image. Neither reports
 * tokens -- they bill per request (see AiPricing.ts).
 *
 * The key is sent under both header names (`x-magnific-api-key` and the older
 * `x-freepik-api-key`), so a key issued under either brand works.
 */

import { AiError, type AiContext, type AiEnhanceInput, type AiExpandInput, type AiProvider, type AiRawResult } from '../AiTypes.js';
import { PROVIDER_MODELS } from '../AiPricing.js';
import { blobSize, blobToBase64, canvasToBlob, planExpand, renderPhoto, renderScaled } from '../AiCanvas.js';
import { json, send as rawSend, text, wait } from './AiHttp.js';

const BASE = 'https://api.magnific.com';

const EXPAND_PATH = '/v1/ai/image-expand/flux-pro';
const UPSCALE_PATH = '/v1/ai/image-upscaler';

const POLL_EVERY_MS = 3000;
const GIVE_UP_AFTER_MS = 8 * 60 * 1000;

/** The upscaler refuses outputs above this many pixels. */
const MAX_OUTPUT_PIXELS = 25_000_000;
/** The expand endpoint wants every side of the sent image to be at least this long. */
const MIN_SIDE = 256;

/**
 * Magnific's error responses (a rejected key, for one) are sent without CORS
 * headers, so the browser hides them and reports a plain network failure --
 * which is why a failed request here is explained as "no answer, or the key
 * was refused" instead of just "network error".
 */
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await rawSend(url, init);
  } catch (err) {
    if (err instanceof AiError && err.message === text('errNetwork')) {
      throw new AiError(text('errNetworkMagnific'));
    }
    throw err;
  }
}

export class MagnificProvider implements AiProvider {
  readonly id = 'magnific' as const;
  readonly label = 'Freepik / Magnific';
  readonly models = PROVIDER_MODELS.magnific;

  async expand(ctx: AiContext, input: AiExpandInput): Promise<AiRawResult> {
    const { image } = input;

    // Every side of the image sent must be >= 256 px: scale small photos up first.
    const lift = Math.max(1, MIN_SIDE / Math.min(image.naturalWidth, image.naturalHeight));
    const plan = planExpand(image.naturalWidth * lift, image.naturalHeight * lift, input.targetAspect, input.anchor, { maxLongSide: 1600 });

    // Only the photo is sent; the margins go as pixel counts per side.
    const photo = renderPhoto(image, plan.photoW, plan.photoH);
    const body: Record<string, unknown> = {
      image: await blobToBase64(await canvasToBlob(photo, 'image/jpeg', 0.92)),
      left: Math.min(2048, plan.left),
      right: Math.min(2048, plan.right),
      top: Math.min(2048, plan.top),
      bottom: Math.min(2048, plan.bottom),
    };
    if (input.prompt) body.prompt = input.prompt;

    if (plan.left + plan.right + plan.top + plan.bottom === 0) {
      throw new AiError(text('errNothingToExpand'));
    }

    return this.task(ctx, EXPAND_PATH, body);
  }

  async enhance(ctx: AiContext, input: AiEnhanceInput): Promise<AiRawResult> {
    const { image } = input;

    // Keep the OUTPUT inside the pixel limit: shrink the input if the factor would overshoot.
    const maxInputPixels = MAX_OUTPUT_PIXELS / (input.scale * input.scale);
    const inputPixels = image.naturalWidth * image.naturalHeight;
    const shrink = inputPixels > maxInputPixels ? Math.sqrt(maxInputPixels / inputPixels) : 1;
    const longSide = Math.max(image.naturalWidth, image.naturalHeight) * shrink;

    const body: Record<string, unknown> = {
      image: await blobToBase64(await canvasToBlob(renderScaled(image, longSide), 'image/jpeg', 0.95)),
      scale_factor: `${input.scale}x`,
      optimized_for: 'standard',
      // Stay faithful to the photo rather than reinventing it.
      creativity: 0,
      resemblance: 5,
    };
    if (input.prompt) body.prompt = input.prompt;

    return this.task(ctx, UPSCALE_PATH, body);
  }

  // ── One asynchronous task ─────────────────────────────────────────────────

  private headers(ctx: AiContext): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-magnific-api-key': ctx.apiKey,
      'x-freepik-api-key': ctx.apiKey,
    };
  }

  private async task(ctx: AiContext, path: string, body: Record<string, unknown>): Promise<AiRawResult> {
    ctx.onStatus?.(text('statusSending'));

    const created = await json(await send(`${BASE}${path}`, {
      method: 'POST', headers: this.headers(ctx), body: JSON.stringify(body), signal: ctx.signal,
    }));

    const id = created?.data?.task_id;
    if (!id) throw new AiError(text('errGeneric'));

    const started = Date.now();
    let status = String(created?.data?.status ?? 'CREATED');
    let generated: string[] = created?.data?.generated ?? [];

    while (status !== 'COMPLETED') {
      if (status === 'FAILED') throw new AiError(text('errTaskFailed'));
      if (Date.now() - started > GIVE_UP_AFTER_MS) throw new AiError(text('errTimeout'));

      ctx.onStatus?.(text('statusWaiting'));
      await wait(POLL_EVERY_MS, ctx.signal);

      const polled = await json(await send(`${BASE}${path}/${encodeURIComponent(id)}`, {
        headers: this.headers(ctx), signal: ctx.signal,
      }));
      status = String(polled?.data?.status ?? status);
      generated = polled?.data?.generated ?? generated;
    }

    const url = generated[0];
    if (!url) throw new AiError(text('errNoImage'));

    ctx.onStatus?.(text('statusDownloading'));
    let blob: Blob;
    try {
      const res = await fetch(url, { signal: ctx.signal });
      if (!res.ok) throw new Error(String(res.status));
      blob = await res.blob();
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw new AiError(text('errCancelled'));
      // The image exists, the browser just may not read it (CORS) -- give the link.
      throw new AiError(`${text('errDownload')} ${url}`);
    }

    const { width, height } = await blobSize(blob);
    return { blob, width, height, usage: {} };
  }
}
