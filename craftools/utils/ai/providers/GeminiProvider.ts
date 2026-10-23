/**
 * GeminiProvider.ts -- Google Gemini image models ("Nano Banana" family),
 * through the Gemini API with the user's own key.
 *
 * The photo (and, for expand, the empty margins around it) goes in as an
 * inline image next to a text instruction; the edited image comes back as
 * inline base64, with the token counts the cost estimate is built from.
 *
 * `generateContent` is tried first; if a model is only served by the newer
 * Interactions API, the request is replayed against that (same key, same
 * image/prompt).
 */

import { AiError, type AiContext, type AiEnhanceInput, type AiExpandInput, type AiProvider, type AiRawResult, type AiUsage } from '../AiTypes.js';
import { PROVIDER_MODELS } from '../AiPricing.js';
import {
  base64ToBlob, blobSize, blobToBase64, canvasToBlob, nearestGeminiAspect,
  planExpand, renderExpandCanvas, renderScaled,
} from '../AiCanvas.js';
import { json, send, text } from './AiHttp.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

const EXPAND_PROMPT =
  'Extend this image to fill the entire canvas (outpainting). The flat gray bands at the edges are empty space ' +
  'that must be filled with new content continuing the scene naturally: same lighting, perspective, colors, grain and style. ' +
  'Keep everything already in the photo exactly as it is - do not crop, zoom, resize or restyle it - ' +
  'and do not add borders, text or watermarks.';

const ENHANCE_PROMPT =
  'Restore and upscale this photo: remove noise, blur and compression artifacts, recover fine detail and sharpness, ' +
  'and increase the resolution. Keep the composition, subjects, colors and lighting exactly the same; ' +
  'do not add, remove or alter any element, and do not add text or watermarks.';

interface Call {
  prompt: string;
  data: string;
  mime: string;
  aspect: string;
  imageSize: '1K' | '2K' | '4K';
}

export class GeminiProvider implements AiProvider {
  readonly id = 'gemini' as const;
  readonly label = 'Gemini';
  readonly models = PROVIDER_MODELS.gemini;

  async expand(ctx: AiContext, input: AiExpandInput): Promise<AiRawResult> {
    const { image } = input;
    const plan = planExpand(image.naturalWidth, image.naturalHeight, input.targetAspect, input.anchor, { maxLongSide: 2048 });
    const canvas = renderExpandCanvas(image, plan, '#7f7f7f');

    return this.run(ctx, {
      prompt: [EXPAND_PROMPT, input.prompt].filter(Boolean).join(' '),
      data: await blobToBase64(await canvasToBlob(canvas, 'image/png')),
      mime: 'image/png',
      aspect: nearestGeminiAspect(plan.canvasW / plan.canvasH),
      imageSize: input.imageSize,
    });
  }

  async enhance(ctx: AiContext, input: AiEnhanceInput): Promise<AiRawResult> {
    const { image } = input;
    const canvas = renderScaled(image, 2048);

    return this.run(ctx, {
      prompt: [ENHANCE_PROMPT, input.prompt].filter(Boolean).join(' '),
      data: await blobToBase64(await canvasToBlob(canvas, 'image/jpeg', 0.92)),
      mime: 'image/jpeg',
      aspect: nearestGeminiAspect(image.naturalWidth / image.naturalHeight),
      imageSize: input.imageSize,
    });
  }

  async validateKey(apiKey: string, signal?: AbortSignal): Promise<void> {
    await json(await send(`${BASE}/models?pageSize=1`, { headers: { 'x-goog-api-key': apiKey }, signal }));
  }

  // ── One request ───────────────────────────────────────────────────────────

  private async run(ctx: AiContext, call: Call): Promise<AiRawResult> {
    ctx.onStatus?.(text('statusSending'));

    let result: { base64: string; mime: string; usage: AiUsage };
    try {
      result = await this.generateContent(ctx, call);
    } catch (err) {
      // A model only reachable through the Interactions API answers
      // generateContent with 404 ("not found / not supported").
      if (err instanceof AiError && (err.status === 404 || /not supported|not found/i.test(err.message))) {
        result = await this.interactions(ctx, call);
      } else {
        throw err;
      }
    }

    const blob = base64ToBlob(result.base64, result.mime);
    const { width, height } = await blobSize(blob);
    return { blob, width, height, usage: result.usage };
  }

  private headers(ctx: AiContext): Record<string, string> {
    return { 'Content-Type': 'application/json', 'x-goog-api-key': ctx.apiKey };
  }

  private async generateContent(ctx: AiContext, call: Call): Promise<{ base64: string; mime: string; usage: AiUsage }> {
    const imageConfig: Record<string, string> = { aspectRatio: call.aspect };
    if (call.imageSize !== '1K') imageConfig.imageSize = call.imageSize;

    const res = await send(`${BASE}/models/${encodeURIComponent(ctx.model)}:generateContent`, {
      method: 'POST',
      headers: this.headers(ctx),
      signal: ctx.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: call.prompt }, { inlineData: { mimeType: call.mime, data: call.data } }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig },
      }),
    });
    const body = await json(res);

    const parts: any[] = body?.candidates?.[0]?.content?.parts ?? [];
    const imagePart = parts.map(p => p.inlineData ?? p.inline_data).find(d => d?.data);
    if (!imagePart) {
      const said = parts.map(p => p.text).filter(Boolean).join(' ').trim();
      const reason = body?.promptFeedback?.blockReason ?? body?.candidates?.[0]?.finishReason ?? '';
      throw new AiError(`${text('errNoImage')}${said ? ` ${said}` : reason ? ` (${reason})` : ''}`);
    }

    const meta = body?.usageMetadata ?? {};
    const imageIn = (meta.promptTokensDetails ?? [])
      .filter((d: any) => String(d.modality).toUpperCase() === 'IMAGE')
      .reduce((sum: number, d: any) => sum + (d.tokenCount ?? 0), 0);

    return {
      base64: imagePart.data,
      mime: imagePart.mimeType ?? imagePart.mime_type ?? 'image/png',
      usage: {
        inputTokens: meta.promptTokenCount,
        imageInputTokens: imageIn || undefined,
        // Thinking tokens are billed as output.
        outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0),
        totalTokens: meta.totalTokenCount,
      },
    };
  }

  private async interactions(ctx: AiContext, call: Call): Promise<{ base64: string; mime: string; usage: AiUsage }> {
    const res = await send(`${BASE}/interactions`, {
      method: 'POST',
      headers: this.headers(ctx),
      signal: ctx.signal,
      body: JSON.stringify({
        model: ctx.model,
        input: [
          { type: 'text', text: call.prompt },
          { type: 'image', mime_type: call.mime, data: call.data },
        ],
        response_format: { type: 'image', aspect_ratio: call.aspect, image_size: call.imageSize },
      }),
    });
    const body = await json(res);

    const found = findImageBlock(body);
    if (!found) throw new AiError(text('errNoImage'));

    const usage = body?.usage ?? {};
    const imageIn = (usage.input_tokens_by_modality ?? [])
      .filter((d: any) => String(d.modality).toLowerCase() === 'image')
      .reduce((sum: number, d: any) => sum + (d.tokens ?? 0), 0);

    return {
      base64: found.data,
      mime: found.mime_type ?? 'image/png',
      usage: {
        inputTokens: usage.total_input_tokens,
        imageInputTokens: imageIn || undefined,
        outputTokens: (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0),
        totalTokens: usage.total_tokens,
      },
    };
  }
}

/** The first `{type: 'image', data}` block anywhere in an Interactions response. */
function findImageBlock(node: unknown): { data: string; mime_type?: string } | null {
  if (!node || typeof node !== 'object') return null;
  const n = node as Record<string, any>;
  if (n.type === 'image' && typeof n.data === 'string' && n.data) return { data: n.data, mime_type: n.mime_type };
  for (const value of Object.values(n)) {
    const found = findImageBlock(value);
    if (found) return found;
  }
  return null;
}
