/**
 * OpenAiProvider.ts -- OpenAI's GPT Image models, through the images/edits
 * endpoint with the user's own key.
 *
 *  - expand: the photo sits on a bigger transparent canvas and a mask marks
 *    that new area as the part to paint (transparent = "edit here").
 *  - enhance: the photo goes in unmasked with a restore-and-upscale prompt and
 *    a larger output size.
 *
 * The response carries the image as base64 plus a `usage` object with the
 * input/output token counts the cost estimate is built from.
 */

import { AiError, type AiContext, type AiEnhanceInput, type AiExpandInput, type AiProvider, type AiRawResult } from '../AiTypes.js';
import { PROVIDER_MODELS } from '../AiPricing.js';
import {
  base64ToBlob, blobSize, canvasToBlob, openAiSize,
  planExpand, renderExpandCanvas, renderExpandMask, renderScaled,
} from '../AiCanvas.js';
import { json, send, text } from './AiHttp.js';

const BASE = 'https://api.openai.com/v1';

const EXPAND_PROMPT =
  'Extend this image into the transparent area (outpainting). Continue the scene naturally with the same lighting, ' +
  'perspective, colors, grain and style. Keep the existing photo exactly as it is, and do not add borders, text or watermarks.';

const ENHANCE_PROMPT =
  'Restore and upscale this photo: remove noise, blur and compression artifacts, recover fine detail and sharpness, ' +
  'and increase the resolution. Keep the composition, subjects, colors and lighting exactly the same; ' +
  'do not add, remove or alter any element, and do not add text or watermarks.';

export class OpenAiProvider implements AiProvider {
  readonly id = 'openai' as const;
  readonly label = 'OpenAI';
  readonly models = PROVIDER_MODELS.openai;

  async expand(ctx: AiContext, input: AiExpandInput): Promise<AiRawResult> {
    const { image } = input;
    // Sides must be multiples of 16 -- let the plan round the canvas up to that.
    const plan = planExpand(image.naturalWidth, image.naturalHeight, input.targetAspect, input.anchor, { maxLongSide: 1536, multiple: 16 });

    const photo = await canvasToBlob(renderExpandCanvas(image, plan, null), 'image/png');
    const mask = await canvasToBlob(renderExpandMask(plan), 'image/png');
    const size = openAiSize(plan.canvasW / plan.canvasH, Math.max(plan.canvasW, plan.canvasH));

    return this.edit(ctx, {
      prompt: [EXPAND_PROMPT, input.prompt].filter(Boolean).join(' '),
      image: photo,
      mask,
      size,
      quality: 'medium',
    });
  }

  async enhance(ctx: AiContext, input: AiEnhanceInput): Promise<AiRawResult> {
    const { image } = input;
    const source = renderScaled(image, 1536);
    const aspect = image.naturalWidth / image.naturalHeight;
    // Ask for a bigger picture than we sent -- that is the "upscale".
    const wanted = Math.min(2048, Math.max(1024, Math.max(image.naturalWidth, image.naturalHeight) * input.scale));

    return this.edit(ctx, {
      prompt: [ENHANCE_PROMPT, input.prompt].filter(Boolean).join(' '),
      image: await canvasToBlob(source, 'image/png'),
      size: openAiSize(aspect, wanted),
      quality: 'high',
    });
  }

  async validateKey(apiKey: string, signal?: AbortSignal): Promise<void> {
    await json(await send(`${BASE}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal }));
  }

  private async edit(
    ctx: AiContext,
    p: { prompt: string; image: Blob; mask?: Blob; size: { width: number; height: number }; quality: string },
  ): Promise<AiRawResult> {
    ctx.onStatus?.(text('statusSending'));

    const form = new FormData();
    form.append('model', ctx.model);
    form.append('prompt', p.prompt);
    form.append('image', p.image, 'image.png');
    if (p.mask) form.append('mask', p.mask, 'mask.png');
    form.append('size', `${p.size.width}x${p.size.height}`);
    form.append('quality', p.quality);
    form.append('output_format', 'png');

    // No Content-Type: the browser has to set the multipart boundary itself.
    const body = await json(await send(`${BASE}/images/edits`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.apiKey}` },
      body: form,
      signal: ctx.signal,
    }));

    const item = body?.data?.[0];
    if (!item?.b64_json) throw new AiError(text('errNoImage'));

    const blob = base64ToBlob(item.b64_json, 'image/png');
    const { width, height } = await blobSize(blob);
    const usage = body?.usage ?? {};

    return {
      blob, width, height,
      usage: {
        inputTokens: usage.input_tokens,
        imageInputTokens: usage.input_tokens_details?.image_tokens,
        outputTokens: usage.output_tokens,
        totalTokens: usage.total_tokens,
      },
    };
  }
}
