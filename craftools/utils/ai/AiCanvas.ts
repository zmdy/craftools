/**
 * AiCanvas.ts -- the pixel plumbing the AI providers share: loading a photo,
 * planning how a photo grows into a bigger canvas ("expand"), drawing that
 * canvas and its mask, picking output sizes within a provider's limits, and
 * turning results back into Blobs / thumbnails.
 */

import type { AiAnchor } from './AiTypes.js';

// ── Loading / converting ─────────────────────────────────────────────────────

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Needed for a remote (non data:) src to stay readable on a canvas.
    if (!src.startsWith('data:') && !src.startsWith('blob:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the image.'));
    img.src = src;
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the image.')), type, quality);
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Base64 payload without the `data:...;base64,` prefix. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const url = await blobToDataUrl(blob);
  return url.slice(url.indexOf(',') + 1);
}

export function base64ToBlob(base64: string, mime = 'image/png'): Blob {
  const bytes = atob(base64);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
  return new Blob([out], { type: mime });
}

export async function blobSize(blob: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Small JPEG data URL for the gallery. */
export async function makeThumb(blob: Blob, longSide = 192): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, longSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── Expand planning ──────────────────────────────────────────────────────────

export interface ExpandPlan {
  /** The photo, scaled for the plan. */
  photoW: number;
  photoH: number;
  canvasW: number;
  canvasH: number;
  /** Where the photo's top-left corner lands, and how much new canvas there is on each side. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How a `srcW x srcH` photo grows into a canvas of `aspect` (width/height):
 * the photo keeps its proportions, only the missing side grows. `maxLongSide`
 * caps the canvas (the photo is scaled down to fit), and `multiple` rounds the
 * canvas up to a multiple of that many px (some APIs require 16).
 */
export function planExpand(
  srcW: number,
  srcH: number,
  aspect: number,
  anchor: AiAnchor,
  { maxLongSide = 2048, multiple = 1 }: { maxLongSide?: number; multiple?: number } = {},
): ExpandPlan {
  const grow = (w: number, h: number): [number, number] => aspect > w / h
    ? [Math.round(h * aspect), h]
    : [w, Math.round(w / aspect)];

  const [rawW, rawH] = grow(srcW, srcH);
  const scale = Math.min(1, maxLongSide / Math.max(rawW, rawH));

  const photoW = Math.max(1, Math.round(srcW * scale));
  const photoH = Math.max(1, Math.round(srcH * scale));

  let [canvasW, canvasH] = grow(photoW, photoH);
  canvasW = Math.max(photoW, Math.ceil(canvasW / multiple) * multiple);
  canvasH = Math.max(photoH, Math.ceil(canvasH / multiple) * multiple);

  const left = Math.round((canvasW - photoW) * anchor.x);
  const top = Math.round((canvasH - photoH) * anchor.y);

  return {
    photoW, photoH, canvasW, canvasH,
    left, top,
    right: canvasW - photoW - left,
    bottom: canvasH - photoH - top,
  };
}

/**
 * The photo on its new canvas. `fill` paints the empty margins (a flat color
 * tells the model "this is the part to invent"); null leaves them transparent.
 */
export function renderExpandCanvas(image: HTMLImageElement, plan: ExpandPlan, fill: string | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = plan.canvasW;
  canvas.height = plan.canvasH;
  const ctx = canvas.getContext('2d')!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, plan.canvasW, plan.canvasH);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, plan.left, plan.top, plan.photoW, plan.photoH);
  return canvas;
}

/** Opaque where the photo is, transparent where the model should paint -- the mask format OpenAI's edits endpoint takes. */
export function renderExpandMask(plan: ExpandPlan): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = plan.canvasW;
  canvas.height = plan.canvasH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(plan.left, plan.top, plan.photoW, plan.photoH);
  return canvas;
}

/** The photo drawn at exactly `width x height` (up or down). */
export function renderPhoto(image: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The photo alone, scaled so its long side is at most `maxLongSide`. */
export function renderScaled(image: HTMLImageElement, maxLongSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxLongSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// ── Output sizes ─────────────────────────────────────────────────────────────

/** The aspect ratios Gemini's image models accept. */
const GEMINI_ASPECTS: Array<[string, number]> = [
  ['1:1', 1], ['2:3', 2 / 3], ['3:2', 3 / 2], ['3:4', 3 / 4], ['4:3', 4 / 3],
  ['4:5', 4 / 5], ['5:4', 5 / 4], ['9:16', 9 / 16], ['16:9', 16 / 9], ['21:9', 21 / 9],
];

export function nearestGeminiAspect(aspect: number): string {
  let best = GEMINI_ASPECTS[0];
  for (const candidate of GEMINI_ASPECTS) {
    if (Math.abs(Math.log(aspect / candidate[1])) < Math.abs(Math.log(aspect / best[1]))) best = candidate;
  }
  return best[0];
}

/**
 * A `WIDTHxHEIGHT` for OpenAI's image models: sides multiples of 16, ratio no
 * wider than 3:1, and the area inside the 655,360 - 8,294,400 px window the
 * API accepts. `targetLongSide` is what we would like the long side to be.
 */
export function openAiSize(aspect: number, targetLongSide: number): { width: number; height: number } {
  const clamped = Math.min(3, Math.max(1 / 3, aspect));
  const long = Math.max(256, targetLongSide);
  let width = clamped >= 1 ? long : long * clamped;
  let height = clamped >= 1 ? long / clamped : long;

  const area = width * height;
  const fit = area < 655_360 ? Math.sqrt(655_360 / area) : area > 8_294_400 ? Math.sqrt(8_294_400 / area) : 1;
  width *= fit;
  height *= fit;

  const round16 = (n: number): number => Math.max(16, Math.round(n / 16) * 16);
  let w = round16(width);
  let h = round16(height);

  // Rounding can push the area just outside the window -- nudge back in.
  while (w * h < 655_360) { if (w <= h) w += 16; else h += 16; }
  while (w * h > 8_294_400) { if (w >= h) w -= 16; else h -= 16; }

  return { width: w, height: h };
}
