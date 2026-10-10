/**
 * PostKitBuilder.ts -- "Criar kits de postagem": turns one finished post into
 * the same post re-composed for other social formats.
 *
 * For each requested format the source page is cloned (PageTool._duplicatePage()
 * -- so every tool's own expando state, ids, etc. get the same treatment as a
 * normal page duplication), resized to the format, and every element on the
 * clone is re-placed and re-sized:
 *
 *   - geometry: x/y/w/h are recomputed for the new canvas (see `_place()`),
 *   - properties: every size-like value the element's tool exposes (font size,
 *     letter spacing, stroke/border widths, radii, paddings, shadow and text
 *     effect offsets...) is multiplied by the same scale factor and re-applied
 *     through the tool's own `_applyProperty()`, so the element repaints itself
 *     exactly as if the user had changed that field by hand.
 *
 * Two placement strategies (KitLayoutMode):
 *   - 'spread': each element keeps its *relative* position on the canvas and
 *     is scaled uniformly, so a square post becomes a tall story whose blocks
 *     are distributed down the extra height instead of huddling in the middle.
 *   - 'center': the whole composition is scaled uniformly (nothing moves
 *     relative to anything else) and centered; the page background fills the
 *     rest.
 *
 * In both, an element that covered (nearly) the entire source page -- a
 * background photo, a full-page shape, the paper layer -- is stretched to
 * cover the new canvas instead, so no bare bands appear.
 *
 * Elements are scaled uniformly (never stretched), so photos and shapes keep
 * their proportions; and since an element's centre moves by at least the scale
 * factor in both axes, elements that did not overlap in the source do not start
 * overlapping in the kit.
 */

import { PageTool } from '../tools/page/PageTool.js';
import { PaperTool } from '../tools/paper/PaperTool.js';
import { PropertyRenderer } from './PropertyRenderer';
import { ToolRegistry } from './ToolRegistry';
import { CropMarks } from './CropMarks.js';

export type KitLayoutMode = 'spread' | 'center';

export interface KitTarget {
  key: string;
  /** Pixels. */
  width: number;
  height: number;
}

/** A craftools-element, with the live geometry Element.ts keeps on it. */
interface LiveElement extends HTMLElement {
  px: number; py: number; pw: number; ph: number; pr: number;
  unitX: string; unitY: string; unitW: string; unitH: string;
  _applyTransform(): void;
}

/** The part of a tool class this builder talks to (all of it `protected static` in BaseTool). */
interface ToolHooks {
  _syncFromDOM?(el: HTMLElement): void;
  _applyProperty?(el: HTMLElement, key: string, value: unknown): void;
}

interface Box { x: number; y: number; w: number; h: number }

const PX_PER_UNIT: Record<string, number> = { px: 1, '': 1, mm: 3.7795275591, cm: 37.795275591, in: 96, pt: 96 / 72 };

/**
 * State keys whose value is a length in px -- they scale with the element.
 * Everything else (colors, booleans, ratios, counts, 0-1 intensities, unitless
 * line-height...) is left alone.
 */
const SCALABLE_KEYS: ReadonlySet<string> = new Set([
  'fontSize', 'headerFontSize', 'bodyFontSize', 'innerFontSize', 'outerFontSize', 'centerFontSize',
  'letterSpacing', 'wordSpacing',
  'strokeWidth', 'lineWidth', 'ringWidth',
  'borderWidth', 'borderRadius', 'cornerRadius', 'highlightBorderWidth', 'highlightBorderRadius',
  'bgPadding', 'bgBorderRadius', 'bgBlur',
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
  'shadowX', 'shadowY', 'shadowBlur',
  'effectThickness', 'effectThickness2', 'effectOffsetX', 'effectOffsetY', 'effectBlur',
  'posX', 'posY',
]);

/** Keys that are only a px length for one specific tool. */
const TOOL_SCALABLE_KEYS: Record<string, readonly string[]> = {
  curvedtext: ['radius'],
};

/** An element covering at least this share of the page, edge to edge, is a background. */
const BLEED_COVERAGE = 0.9;
const BLEED_EDGE_SLACK = 0.05;

/** Round to 2 decimals -- fewer ugly floats in the saved state. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

export class PostKitBuilder {

  /**
   * True when the page can be turned into kits. Pages driven by a grid
   * (calendar/album/generator previews) lay their content out through the
   * grid's own cells, which this builder does not know how to re-flow.
   */
  static canBuildFrom(page: HTMLElement): boolean {
    return page.querySelector('.craftools-grid-container') === null;
  }

  /** The page's own size in px (the `width` / `min-height` the editor authors). */
  static pageSize(page: HTMLElement): { width: number; height: number } {
    const toPx = (raw: string, fallback: number): number => {
      const n = parseFloat(raw);
      if (!Number.isFinite(n)) return fallback;
      const unit = raw.replace(/[0-9.\-\s]/g, '').toLowerCase();
      if (unit === '%') return fallback;
      return n * (PX_PER_UNIT[unit] ?? 1);
    };

    return {
      width:  toPx(page.style.width, page.offsetWidth),
      height: toPx(page.style.minHeight || page.style.height, page.offsetHeight),
    };
  }

  /**
   * Creates one adapted page per target, inserted (in order) right after
   * `source`. Returns the new pages. Dispatches a single 'craftools-page-add'
   * for the whole batch, so the whole kit is ONE undo step.
   */
  static build(editor: HTMLElement, source: HTMLElement, targets: KitTarget[], mode: KitLayoutMode): HTMLElement[] {
    const created: HTMLElement[] = [];
    let anchor = source;

    for (const target of targets) {
      const page = PageTool._duplicatePage(editor, source, false, { insertAfter: anchor, silent: true });
      page.dataset.kitFormat = target.key;
      page.dataset.kitSource = source.id;

      PostKitBuilder._adapt(source, page, target, mode);

      created.push(page);
      anchor = page;
    }

    if (created.length) {
      document.dispatchEvent(new CustomEvent('craftools-page-add', { bubbles: true }));
    }

    return created;
  }

  // ── One page ────────────────────────────────────────────────────────────────

  private static _adapt(source: HTMLElement, page: HTMLElement, target: KitTarget, mode: KitLayoutMode): void {
    const src = PostKitBuilder.pageSize(source);

    page.style.width     = `${target.width}px`;
    page.style.minHeight = `${target.height}px`;
    page.style.removeProperty('height');
    CropMarks.renderLiveOverlay(page);

    // Uniform factor that makes the whole source fit inside the target.
    const scale = Math.min(target.width / src.width, target.height / src.height);

    const originals = Array.from(source.querySelectorAll<LiveElement>('craftools-element'));
    const clones    = Array.from(page.querySelectorAll<LiveElement>('craftools-element'));

    clones.forEach((clone, i) => {
      const original = originals[i];
      if (!original) return;

      try {
        PostKitBuilder._adaptElement(original, clone, src, target, scale, mode);
      } catch (err) {
        // One misbehaving element must not abort the whole kit.
        console.warn('[PostKitBuilder] could not adapt an element', clone, err);
      }
    });
  }

  private static _adaptElement(
    original: LiveElement,
    clone: LiveElement,
    src: { width: number; height: number },
    target: KitTarget,
    scale: number,
    mode: KitLayoutMode,
  ): void {
    const toolKey = original.getAttribute('data-craftool') ?? '';

    // 1. Properties first -- some of them (font size with auto-fit) may nudge
    //    the element's box, and the geometry below is what gets the last word.
    PostKitBuilder._scaleProperties(clone, toolKey, scale);

    // 2. Geometry.
    const box = PostKitBuilder._toPx(original, src);
    const next = PostKitBuilder._place(box, src, target, scale, mode);

    if (toolKey === 'paper') {
      // The paper layer draws its lines/margins in mm (see PaperTool), so it
      // keeps mm and is simply stretched over the new canvas.
      const mm = PX_PER_UNIT.mm;
      clone.unitX = clone.unitY = clone.unitW = clone.unitH = 'mm';
      clone.px = 0; clone.py = 0;
      clone.pw = round2(target.width / mm);
      clone.ph = round2(target.height / mm);
      clone._applyTransform();
      PaperTool.updatePaperSVG(clone);
      return;
    }

    clone.unitX = clone.unitY = clone.unitW = clone.unitH = 'px';
    clone.px = round2(next.x);
    clone.py = round2(next.y);
    clone.pw = Math.max(2, round2(next.w));
    clone.ph = Math.max(2, round2(next.h));
    clone.pr = original.pr || 0;
    clone._applyTransform();
  }

  // ── Geometry ────────────────────────────────────────────────────────────────

  /** The element's live box converted to px, in page coordinates. */
  private static _toPx(el: LiveElement, page: { width: number; height: number }): Box {
    const conv = (value: number, unit: string, pageDim: number): number =>
      unit === '%' ? value / 100 * pageDim : value * (PX_PER_UNIT[unit] ?? 1);

    return {
      x: conv(el.px, el.unitX, page.width),
      y: conv(el.py, el.unitY, page.height),
      w: conv(el.pw, el.unitW, page.width),
      h: conv(el.ph, el.unitH, page.height),
    };
  }

  private static _place(box: Box, src: { width: number; height: number }, target: KitTarget, scale: number, mode: KitLayoutMode): Box {
    // Background / full-bleed layers cover the whole new canvas.
    const coversPage = box.w >= src.width * BLEED_COVERAGE && box.h >= src.height * BLEED_COVERAGE
      && box.x <= src.width * BLEED_EDGE_SLACK && box.y <= src.height * BLEED_EDGE_SLACK;
    if (coversPage) {
      return { x: 0, y: 0, w: target.width, h: target.height };
    }

    const w = box.w * scale;
    const h = box.h * scale;
    let x: number;
    let y: number;

    if (mode === 'center') {
      x = (target.width  - src.width  * scale) / 2 + box.x * scale;
      y = (target.height - src.height * scale) / 2 + box.y * scale;
    } else {
      // Keep the element's centre at the same relative spot of the canvas.
      const cx = (box.x + box.w / 2) / src.width  * target.width;
      const cy = (box.y + box.h / 2) / src.height * target.height;
      x = cx - w / 2;
      y = cy - h / 2;
    }

    // An element that sat inside the source page stays inside the kit; one
    // that deliberately bled off an edge keeps its overhang.
    const wasInside = box.x >= 0 && box.y >= 0 && box.x + box.w <= src.width && box.y + box.h <= src.height;
    if (wasInside) {
      x = Math.min(Math.max(0, x), Math.max(0, target.width  - w));
      y = Math.min(Math.max(0, y), Math.max(0, target.height - h));
    }

    return { x, y, w, h };
  }

  // ── Properties ──────────────────────────────────────────────────────────────

  private static _scaleProperties(el: LiveElement, toolKey: string, scale: number): void {
    if (Math.abs(scale - 1) < 0.001) return;

    // The paper layer's numbers (margins, line width...) are millimetres of
    // printed paper, not px -- it is re-stretched in _adaptElement() instead.
    if (toolKey === 'paper') return;

    const tool = ToolRegistry.get(toolKey)?.tool as unknown as ToolHooks | undefined;
    if (!tool || typeof tool._applyProperty !== 'function') return;

    // Same priming the properties panel does the first time an element is
    // selected: pulls the values that live in the DOM / `_craftoolsMeta` into
    // `dataset.ctState`, so we can read them all from one place.
    try { tool._syncFromDOM?.(el); } catch { /* tool without DOM-backed state */ }

    const state = PropertyRenderer._readState(el);
    const extra = TOOL_SCALABLE_KEYS[toolKey] ?? [];

    Object.keys(state).forEach(key => {
      const value = state[key];
      if (typeof value !== 'number' || ! Number.isFinite(value)) return;
      if (! SCALABLE_KEYS.has(key) && ! extra.includes(key)) return;

      tool._applyProperty!(el, key, round2(value * scale));
    });
  }
}
