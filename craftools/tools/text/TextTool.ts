/**
 * TextTool.ts — Schema-based TypeScript migration of TextTool.
 *
 * Handles both 'title' (heading) and 'paragraph' (paragraph) element types.
 * The DOM manipulation logic remains in TextTool.js for backward compat with
 * the existing Editor.js. This file adds:
 *   - getPropertySchema()  → declarative field definitions
 *   - _syncFromDOM()       → bridges CSS state → dataset.ctState
 *   - _applyProperty()     → writes state AND updates CSS
 *   - ToolRegistry.register() × 2
 */

import { BaseTool } from '../BaseTool';
import { ToolRegistry } from '../../utils/ToolRegistry';
import { PropertyRenderer } from '../../utils/PropertyRenderer';
import { formaSection, sizePositionSection, pageAlignSection, contentAlignSection, backgroundSection, fontStyleField } from '../../utils/CommonSchema';
import { AutoFitText } from '../../utils/AutoFitText.js';
import { withEmojiFallback } from '../../utils/EmojiFont.js';
import { normalizeValue as normalizeColorValue, type ColorPickerValue } from '../../utils/ColorPickerUI';
import { AppSettings } from '../../utils/AppSettings.js';
import type { PropertySchema } from '../../types/PropertySchema';
import '../../components/CtFontSelect.js';
import { FONTS, loadGoogleFonts, getSavedLocalFonts } from '../../utils/FontList.js';
import { applyTextEffect, buildTextEffectCss, getEffectPreset, EFFECT_FIELD_VISIBILITY, type TextEffectState } from '../../utils/TextEffects.js';
// Was never imported anywhere in the app -- the whole 'textTool' i18n
// namespace this registers (propsTitle/typography/color/... and now the
// "Efeitos de Texto" keys below) silently never loaded, so every schema
// section/field here that relies on an i18nKey fell back to its literal
// (English) label regardless of the selected language. See i18nLabel.ts's
// tr(): I18n.t() returns the raw key unresolved when its namespace was
// never registered, and tr() can't tell that apart from "translated but
// happens to equal the key" -- it just falls back silently either way.
import './TextTool_Translations.js';

/**
 * Builds the `hidden` predicate for one of "Efeitos de Texto"'s tunable
 * sub-fields (color/offset/blur/thickness/intensity/opacity) -- visible
 * only while the currently-picked `effectStyle` actually uses that
 * particular knob (see TextEffects.ts's EFFECT_FIELD_VISIBILITY), and
 * always hidden while no effect ('none') is picked at all.
 */
function hiddenForEffectField(field: keyof typeof EFFECT_FIELD_VISIBILITY): (el: HTMLElement) => boolean {
  return (el) => {
    const style = String(PropertyRenderer._readState(el).effectStyle || 'none');
    if (style === 'none') return true;
    return !(EFFECT_FIELD_VISIBILITY[field] as string[]).includes(style);
  };
}

/** "Moldura" (frame)'s own border-count picker -- visible only for that
 * one preset (the count itself doesn't apply to any other style). */
function hiddenUnlessFrame(el: HTMLElement): boolean {
  return String(PropertyRenderer._readState(el).effectStyle || 'none') !== 'frame';
}

/** "Moldura"'s 2nd (outer) border color/thickness -- visible only for
 * that preset AND only while its own border-count picker is set to 2. */
function hiddenUnlessFrameWithTwoBorders(el: HTMLElement): boolean {
  const state = PropertyRenderer._readState(el);
  if (String(state.effectStyle || 'none') !== 'frame') return true;
  return Number(state.effectBorderCount ?? 1) < 2;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Returns the [contenteditable] child of a craftools-element, or null. */
const getTextEl = (element: HTMLElement): HTMLElement | null =>
  element.querySelector<HTMLElement>('[contenteditable]');

/** Converts rgb(r,g,b) → #rrggbb. Returns the input unchanged if not rgb. */
const rgbToHex = (rgb: string): string => {
  const m = rgb.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  if (!m) return rgb;
  return '#' + [m[1], m[2], m[3]].map(n => parseInt(n).toString(16).padStart(2, '0')).join('');
};

/**
 * Property keys that can change the text's natural (intrinsic) size --
 * after any of these, re-run AutoFitText.applyAutoSize() so the box keeps
 * tracking the content while auto-fit is on. See _applyProperty()'s tail.
 */
const AUTOFIT_RELEVANT_KEYS = new Set([
  'font', 'fontSize', 'lineHeight', 'bold', 'italic', 'underline',
  'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
]);

/** Class name for "Moldura"'s border clone layers -- see
 * TextTool._syncFrameBorderClones()'s own doc comment. */
const FRAME_BORDER_CLONE_CLASS = 'ct-text-effect-border';

// ── Tool class ────────────────────────────────────────────────────────────────

export class TextTool extends BaseTool {

  /**
   * Builds a fresh `<craftools-element data-craftool="title|paragraph">`
   * with a contenteditable heading/paragraph inside. Recovered from the
   * pre-migration TextTool.js (deleted by the "Purge legacy JS" commit
   * without this logic being ported) — the previous `createElement()` here
   * was a broken stub that called itself (`new this().createElement()`,
   * but createElement was never an instance method), throwing
   * "createElement is not a function" for every text element creation.
   */
  static createElement(type: string, _editor?: unknown): HTMLElement {
    let tag = 'p', size = 16, weight = 400, w = 200, h = 40;
    const text = 'Editar texto...';

    if (type === 'title') {
      tag = 'h1'; size = 48; weight = 700; w = 300; h = 70;
    } else if (type === 'paragraph') {
      // Title keeps its own structural 48px default (typographic
      // hierarchy, not a "preference") -- only paragraph's body-text size
      // follows the user's global AppSettings default.
      tag = 'p'; size = AppSettings.get('defaultFontSize'); weight = 400; w = 200; h = 40;
    }
    const defaultFont  = AppSettings.get('defaultFontFamily');
    const defaultAlign = AppSettings.get('defaultTextAlign');

    const el = document.createElement('craftools-element') as HTMLElement & { _craftoolsAutoResize?: boolean };
    el.setAttribute('x', '50');
    el.setAttribute('y', '50');
    el.setAttribute('w', String(w));
    el.setAttribute('h', String(h));
    el.setAttribute('data-craftool', type);
    // Auto-fit starts OFF (see AutoFitText.ts / CommonSchema.ts's
    // sizePositionSection({ autoFit: true })) -- only `true` turns it on.
    el._craftoolsAutoResize = false;

    const content = document.createElement(tag);
    content.setAttribute('contenteditable', 'true');
    content.setAttribute('spellcheck', 'false');
    content.style.cssText = `
      font-size: ${size}px;
      font-weight: ${weight};
      color: #1a1a1a;
      font-family: ${withEmojiFallback(defaultFont)};
      text-align: ${defaultAlign};
      display: flex;
      flex-direction: column;
      justify-content: center;
      width: 100%;
      height: 100%;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
      cursor: text;
      line-height: 1.3;
      margin: 0;
      outline: none;
    `;
    content.innerHTML = text;

    el.appendChild(content);

    return el;
  }

  // ── State sync (CSS → dataset.ctState) ──────────────────────────────────────

  protected static _syncFromDOM(element: HTMLElement): void {
    const textEl = getTextEl(element);
    if (!textEl) return;

    // Backfills `overflow: hidden` onto elements created before this was
    // part of createElement()'s baseline style -- without it, once
    // auto-fit is off and the box is manually resized smaller than the
    // text needs, the text visually spills straight past the selection
    // handles instead of clipping to the box (Element.ts's shared
    // `_content` wrapper is deliberately `overflow: visible`, for
    // CurvedText/Stamp's SVGs that legitimately bleed past their box, so
    // clipping has to happen on this tool's own text node instead).
    // Not part of `dataset.ctState` -- always enforced, not a user toggle.
    textEl.style.overflow = 'hidden';

    const existing = PropertyRenderer._readState(element);
    // Only populate keys that aren't already stored
    const patch: Record<string, unknown> = {};

    if (!('font' in existing)) {
      patch.font = (textEl.style.fontFamily || 'DM Sans')
        .replace(/['"]/g, '').split(',')[0].trim();
    }
    if (!('fontSize' in existing)) {
      patch.fontSize = parseFloat(textEl.style.fontSize) || 16;
    }
    if (!('lineHeight' in existing)) {
      patch.lineHeight = parseFloat(textEl.style.lineHeight) || 1.4;
    }
    if (!('textAlign' in existing)) {
      patch.textAlign = textEl.style.textAlign || 'left';
    }
    if (!('bold' in existing)) {
      patch.bold = textEl.style.fontWeight === 'bold' || textEl.style.fontWeight === '700';
    }
    if (!('italic' in existing)) {
      patch.italic = textEl.style.fontStyle === 'italic';
    }
    if (!('textTransform' in existing)) {
      patch.textTransform = textEl.style.textTransform || 'none';
    }
    if (!('underline' in existing)) {
      patch.underline = textEl.style.textDecoration?.includes('underline') ?? false;
    }
    // "Efeitos de Texto" (TextEffects.ts) -- 'none' is a true no-op (see
    // applyTextEffect()), so every pre-existing text element keeps
    // rendering exactly as before until the user actually picks a style.
    if (!('effectStyle' in existing)) {
      patch.effectStyle = 'none';
    }
    if (!('contentAlign' in existing)) {
      // Reverse-maps whatever's already inline (createElement()'s own
      // default, or a value from before this backfill existed and so is
      // still plain 'block'/no justify-content) back into the "h-v" string
      // -- H has no CSS equivalent to read back (see BaseTool.ts's
      // _applyTextContentAlign(), which never writes it), so it's always
      // 'center' here; only V actually varies.
      const justify = textEl.style.justifyContent;
      const v = justify === 'flex-start' ? 'top' : justify === 'flex-end' ? 'bottom' : 'center';
      patch.contentAlign = `center-${v}`;
    }

    // Color: detect gradient from webkitTextFillColor, migrate into the
    // standardized ColorPickerValue shape (see utils/ColorPickerUI.ts).
    // Only gates on the single 'color' key now -- a session saved before
    // this migration may still have the old flat `color` (bare hex string)
    // plus separate `colorMode`/`gradient` keys sitting in dataset.ctState;
    // those are simply left as harmless orphaned JSON and never read again
    // (normalizeColorValue() below already treats a bare string value as a
    // solid color, so old saved sessions keep rendering correctly either way).
    if (!('color' in existing)) {
      const isGradient = textEl.style.webkitTextFillColor === 'transparent';
      let colorValue: ColorPickerValue;
      if (isGradient) {
        const m = textEl.style.background?.match(
          /linear-gradient\((\d+)deg,\s*(#[\da-fA-F]+),\s*(#[\da-fA-F]+)\)/
        );
        colorValue = normalizeColorValue({
          mode: 'gradient',
          gradient: m
            ? { type: 'linear', angle: Number(m[1]), stops: [m[2], m[3]] }
            : { type: 'linear', angle: 90, stops: ['#f97316', '#ec4899'] },
        });
      } else {
        colorValue = normalizeColorValue({ mode: 'solid', solid: rgbToHex(textEl.style.color || '#1a1a1a') });
      }
      patch.color = JSON.stringify(colorValue);
    }

    if (Object.keys(patch).length) {
      element.dataset.ctState = JSON.stringify({ ...existing, ...patch });
    }

    // Background fill + border (CommonSchema.ts's backgroundSection()/
    // borderSection(), applied via BaseTool.ts's shared helpers) -- seed
    // border from whatever's already inline on textEl (may be a plain hex
    // from before the gradient-capable color-picker existed; _syncBorderState
    // wraps it in a solid ColorPickerValue, which normalizeValue() also
    // accepts directly for elements saved even before that).
    this._syncBackgroundState(element);
    this._syncBorderState(element, {
      width: parseFloat(textEl.style.borderWidth) || 0,
      color: textEl.style.borderColor || '#000000',
      style: textEl.style.borderStyle || 'none',
    });

    // "Moldura"'s border clones (see _syncFrameBorderClones()) only get
    // their own text content refreshed through _applyProperty()'s tail
    // sync and this element's own 'input' listener below -- neither of
    // which fire for keystrokes typed directly into the contenteditable
    // (that's native browser behavior, it never calls _applyProperty()).
    // Bound once per element (guarded by the flag) the first time its
    // panel is opened, whether the element is brand new or restored from
    // a saved project -- createElement() only runs for the former.
    if (!(textEl as unknown as { _ctFrameSyncBound?: boolean })._ctFrameSyncBound) {
      (textEl as unknown as { _ctFrameSyncBound?: boolean })._ctFrameSyncBound = true;
      textEl.addEventListener('input', () => {
        const clones = textEl.parentElement?.querySelectorAll<HTMLElement>(`:scope > .${FRAME_BORDER_CLONE_CLASS}`);
        clones?.forEach(c => { c.innerHTML = textEl.innerHTML; });
      });
    }
  }

  /**
   * Gets/creates/removes "Moldura"'s 1-2 border clones: inert (non-
   * editable, `pointer-events:none`) copies of the text, absolutely
   * positioned to exactly overlap the real one, kept immediately BEFORE
   * it in DOM order (outermost border first) so they all paint behind it
   * -- see TextEffectCss.frameBorders' own doc comment for why a real
   * text needs clone LAYERS for this instead of its own `-webkit-text-
   * stroke` the way hollow/outline/splice get away with.
   *
   * Inserted as siblings inside `textEl.parentElement` -- NOT the outer
   * `<craftools-element>` itself, which is a `NotFoundError` waiting to
   * happen: Element.ts wraps every tool's real content in its own
   * `._content` div (`position:absolute; inset:0;`), so `textEl` is a
   * grandchild of the craftools-element, not a direct child of it.
   * `._content` is itself already positioned, so a clone's own
   * `position:absolute; inset:0` still lands exactly on `textEl`'s own
   * box either way.
   *
   * Copies the real text's ENTIRE inline `style.cssText` first (font,
   * size, weight, align, line-height, margin, white-space, ...) so each
   * clone wraps and positions its text IDENTICALLY to the real one --
   * anything narrower (e.g. only copying font-family/size by hand) risks
   * them drifting apart the moment the real text wraps differently --
   * then overrides only what must differ for it to act as a transparent-
   * filled, stroke-only backdrop layer instead of a second visible copy
   * of the text itself. Reuses already-existing clones in place (only
   * ever adding/removing the DIFFERENCE in count) so a border that's
   * merely being resized/recolored doesn't flicker.
   */
  private static _syncFrameBorderClones(textEl: HTMLElement, borders: Array<{ width: number; color: string }>): void {
    const host = textEl.parentElement;
    if (!host) return;
    const existing = [...host.querySelectorAll<HTMLElement>(`:scope > .${FRAME_BORDER_CLONE_CLASS}`)];

    if (borders.length === 0) {
      existing.forEach(c => c.remove());
      return;
    }

    // `position:relative` (no visual offset) makes textEl itself a
    // POSITIONED element -- CSS paints positioned siblings with
    // z-index:auto in DOM order, so this keeps textEl (last in DOM,
    // after every clone) reliably on TOP of them, the same rule the
    // clones' own `position:absolute` already relies on.
    textEl.style.position = 'relative';

    for (let i = 0; i < borders.length; i++) {
      let clone = existing[i];
      if (!clone) {
        clone = document.createElement('div');
        clone.className = FRAME_BORDER_CLONE_CLASS;
        clone.setAttribute('aria-hidden', 'true');
        // Always inserted right before textEl -- repeated inserts here
        // stack in call order (each new one lands between the previous
        // clone and textEl), so the final DOM order ends up exactly
        // [borders[0], borders[1], ..., textEl], back-to-front.
        host.insertBefore(clone, textEl);
        existing.push(clone);
      }
      clone.style.cssText = textEl.style.cssText;
      clone.style.position = 'absolute';
      clone.style.inset = '0';
      clone.style.color = 'transparent';
      clone.style.webkitTextFillColor = 'transparent';
      clone.style.textShadow = 'none';
      clone.style.pointerEvents = 'none';
      clone.style.userSelect = 'none';
      clone.style.webkitTextStroke = `${borders[i].width}px ${borders[i].color}`;
      clone.innerHTML = textEl.innerHTML;
    }
    // Drop any leftover clone beyond what's needed now (e.g. switching
    // "2 molduras" -> "1 moldura").
    for (let i = borders.length; i < existing.length; i++) {
      existing[i].remove();
    }
  }

  /**
   * Paints an effect state onto the real text AND keeps "Moldura"'s
   * border clones (if this state needs any) in sync -- the single entry
   * point every effect/color-related `_applyProperty()` case below should
   * call instead of `applyTextEffect()` directly, so nothing ever forgets
   * to create/update/remove those clones alongside the real style.
   */
  private static _refreshTextEffect(textEl: HTMLElement, state: Record<string, unknown>): void {
    const effState = state as unknown as TextEffectState;
    applyTextEffect(textEl, effState);
    const { frameBorders } = buildTextEffectCss(effState);
    this._syncFrameBorderClones(textEl, frameBorders);
  }

  // ── Style bar target ─────────────────────────────────────────────────────────

  // Border/radius/margin styling lives on the [contenteditable] child, not
  // the outer craftools-element (see _applyProperty()'s border*/margin*
  // cases below) -- so the Copy/Paste bar (BaseTool.ts's _renderStyleBar())
  // must read/write cssText there too, or it would copy/paste nothing
  // meaningful from the outer element.
  protected static _getStyleTarget(element: HTMLElement): HTMLElement {
    return getTextEl(element) ?? element;
  }

  // ── Schema ────────────────────────────────────────────────────────────────────

  static getPropertySchema(_element: HTMLElement): PropertySchema {
    return [
      {
        section: 'Typography',
        i18nKey: 'textTool.typography',
        icon: 'text_fields',
        defaultOpen: true,
        fields: [
          { type: 'font-select', key: 'font',       label: 'Font',        i18nKey: 'textTool.font' },
          { type: 'slider',      key: 'fontSize',   label: 'Size',        i18nKey: 'textTool.size',       min: 8, max: 200, step: 1 },
          { type: 'slider',      key: 'lineHeight', label: 'Line height', i18nKey: 'textTool.lineHeight', min: 1, max: 4,   step: 0.05 },
          { type: 'align',       key: 'textAlign' },
          fontStyleField([
            { key: 'bold',      style: 'bold',      i18nKey: 'textTool.bold' },
            { key: 'italic',    style: 'italic',    i18nKey: 'textTool.italic' },
            { key: 'underline', style: 'underline', i18nKey: 'textTool.underline' },
          ]),
          { type: 'text-transform', key: 'textTransform' },
        ],
      },
      {
        section: 'Color',
        i18nKey: 'textTool.color',
        icon: 'palette',
        defaultOpen: true,
        fields: [
          // Standardized solid-or-gradient picker (see color-picker.field.ts) --
          // owns its own Cor/Gradiente toggle internally, so no separate mode
          // field or hidden-field pair is needed here anymore. No explicit
          // defaultSolid needed: ColorPickerUI.ts's shared default is already
          // near-black (#18181b), matching createElement()'s `color: #1a1a1a`.
          { type: 'color-picker', key: 'color', label: 'Color', i18nKey: 'textTool.color' },
        ],
      },
      {
        // "Efeitos de Texto" -- Canva-style grid of preset text effects
        // (Shadow/Lift/Hollow/Outline/Splice/Echo/Glitch/Neon/Glow/3D),
        // each with a handful of tunable knobs (color/offset/blur/
        // thickness/intensity/opacity) that only show up when the picked
        // preset actually uses them -- see TextEffects.ts for the shared
        // CSS builder both this panel and the style grid's own preview
        // thumbnails render through.
        section: 'Text Effects',
        i18nKey: 'textTool.effectsSection',
        icon: 'styles',
        fields: [
          { type: 'text-effect-style', key: 'effectStyle', label: 'Style', i18nKey: 'textTool.effectStyleLabel' },
          { type: 'color', key: 'effectColor', label: 'Effect color', i18nKey: 'textTool.effectColor', hidden: hiddenForEffectField('effectColor') },
          { type: 'slider', key: 'effectOffsetX', label: 'Horizontal offset', i18nKey: 'textTool.effectOffsetX', min: -30, max: 30, step: 1, hidden: hiddenForEffectField('effectOffsetX') },
          { type: 'slider', key: 'effectOffsetY', label: 'Vertical offset', i18nKey: 'textTool.effectOffsetY', min: -30, max: 30, step: 1, hidden: hiddenForEffectField('effectOffsetY') },
          { type: 'slider', key: 'effectBlur', label: 'Blur', i18nKey: 'textTool.effectBlur', min: 0, max: 40, step: 1, hidden: hiddenForEffectField('effectBlur') },
          { type: 'slider', key: 'effectThickness', label: 'Thickness', i18nKey: 'textTool.effectThickness', min: 0, max: 12, step: 1, hidden: hiddenForEffectField('effectThickness') },
          {
            type: 'pill-group', key: 'effectBorderCount', label: 'Borders', i18nKey: 'textTool.effectBorderCount', hidden: hiddenUnlessFrame,
            options: [
              { value: '1', label: '1 border', i18nKey: 'textTool.oneBorder' },
              { value: '2', label: '2 borders', i18nKey: 'textTool.twoBorders' },
            ],
          },
          { type: 'color', key: 'effectColor2', label: 'Outer border color', i18nKey: 'textTool.effectColor2', hidden: hiddenUnlessFrameWithTwoBorders },
          { type: 'slider', key: 'effectThickness2', label: 'Outer border thickness', i18nKey: 'textTool.effectThickness2', min: 0, max: 12, step: 1, hidden: hiddenUnlessFrameWithTwoBorders },
          { type: 'slider', key: 'effectIntensity', label: 'Intensity', i18nKey: 'textTool.effectIntensity', min: 1, max: 8, step: 1, hidden: hiddenForEffectField('effectIntensity') },
          { type: 'slider', key: 'effectOpacity', label: 'Opacity', i18nKey: 'textTool.effectOpacity', min: 0.1, max: 1, step: 0.05, hidden: hiddenForEffectField('effectOpacity') },
        ],
      },
      backgroundSection(),
      formaSection({ margin: true }),
      sizePositionSection({ autoFit: true }),
      contentAlignSection(),
      pageAlignSection(),
    ];
  }

  // ── Context bar ───────────────────────────────────────────────────────────────

  /**
   * Quick "auto-fit to text" toggle in the floating ctx-bar, mirroring the
   * Size & Position panel's own toggle (sizePositionSection({autoFit:true}))
   * so it can be flipped without opening the panel. Built on BaseTool's
   * shared _autoFitCtxOption() (see its own doc comment) -- reuses
   * _applyProperty's 'autoFit' case directly (persists state + resizes to
   * fit immediately when turning on) rather than duplicating that logic,
   * and gets the panel-resync-if-open behavior for free.
   */
  static getCtxOptions(element?: HTMLElement): any[] {
    if (!element) return [];
    const isOn = (el: HTMLElement) => (el as unknown as { _craftoolsAutoResize?: boolean })._craftoolsAutoResize === true;
    
    const isBold = (el: HTMLElement) => PropertyRenderer._readState(el).bold === true;
    const isItalic = (el: HTMLElement) => PropertyRenderer._readState(el).italic === true;
    const isUnderline = (el: HTMLElement) => PropertyRenderer._readState(el).underline === true;

    // Ctx-bar edits bypass the properties-panel onChange path (see
    // BaseTool.renderPropertiesPanel(), which wraps _applyProperty +
    // _syncLinkedClones together), so without this helper Business Card
    // clones linked via data-linked-id never stayed in sync when the user
    // tweaked font/size/bold/italic/underline/align/autoFit from the
    // floating ctx-bar. Route every ctx-bar mutation through both calls so
    // it propagates to linked clones exactly like panel edits already do.
    const apply = (el: HTMLElement, key: string, value: unknown) => {
      TextTool._applyProperty(el, key, value);
      TextTool._syncLinkedClones(el, key, value);
    };

    return [
      {
        render: (el: HTMLElement) => {
          const wrapper = document.createElement('div');
          wrapper.style.cssText = 'display:flex; align-items:center; gap:6px; margin:0 4px;';
          
          // Font selector
          const currentFont = PropertyRenderer._readState(el).font || 'Inter';
          const fontSelect = document.createElement('ct-font-select') as any;
          fontSelect.className = 'craftools-select ct-fi';
          // Make the trigger smaller for the ctx bar
          fontSelect.style.width = '120px';
          
          // Build font list
          const allFonts = [...FONTS];
          getSavedLocalFonts().forEach(f => { if (!allFonts.includes(f)) allFonts.push(f); });
          if (currentFont && typeof currentFont === 'string' && !allFonts.includes(currentFont)) allFonts.push(currentFont);
          
          allFonts.forEach(f => {
            const opt = document.createElement('option');
            opt.value = f;
            opt.textContent = f;
            fontSelect.appendChild(opt);
          });
          loadGoogleFonts(allFonts);
          fontSelect.value = currentFont;
          
          fontSelect.addEventListener('change', (e: Event) => {
            apply(el, 'font', (e.target as HTMLSelectElement).value);
          });
          
          // Size selector
          const currentSize = PropertyRenderer._readState(el).fontSize || 24;
          const sizeInput = document.createElement('input');
          sizeInput.type = 'number';
          sizeInput.className = 'craftools-input';
          sizeInput.style.cssText = 'width: 50px; height: 30px; padding: 0 4px; text-align: center; font-size: 13px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-input); color: var(--text-primary); outline: none; margin: 0; box-sizing: border-box;';
          sizeInput.value = String(currentSize);
          sizeInput.min = '8';
          sizeInput.max = '500';
          
          sizeInput.addEventListener('change', (e: Event) => {
            apply(el, 'fontSize', parseFloat((e.target as HTMLInputElement).value) || 24);
          });
          sizeInput.addEventListener('input', (e: Event) => {
             const val = parseFloat((e.target as HTMLInputElement).value);
             if (val > 0) apply(el, 'fontSize', val);
          });

          wrapper.appendChild(fontSelect);
          wrapper.appendChild(sizeInput);
          return wrapper;
        }
      },
      {
        icon: 'format_bold',
        label: 'Bold',
        // Grouped with Italic/Underline below -- CtxBar.ts keeps same-group
        // options together as one atomic cluster, never split across the
        // ctx-bar's two lines.
        group: 'bius',
        isActive: isBold,
        command: (el: HTMLElement) => apply(el, 'bold', !isBold(el))
      },
      {
        icon: 'format_italic',
        label: 'Italic',
        group: 'bius',
        isActive: isItalic,
        command: (el: HTMLElement) => apply(el, 'italic', !isItalic(el))
      },
      {
        icon: 'format_underlined',
        label: 'Underline',
        group: 'bius',
        isActive: isUnderline,
        command: (el: HTMLElement) => apply(el, 'underline', !isUnderline(el))
      },
      {
        icon: 'format_align_left',
        label: 'Align Left',
        // Grouped with Center/Right below -- see the 'bius' comment above.
        group: 'align',
        isActive: (el: HTMLElement) => PropertyRenderer._readState(el).textAlign === 'left',
        command: (el: HTMLElement) => apply(el, 'textAlign', 'left')
      },
      {
        icon: 'format_align_center',
        label: 'Align Center',
        group: 'align',
        isActive: (el: HTMLElement) => {
          const state = PropertyRenderer._readState(el);
          return state.textAlign === 'center' || !state.textAlign;
        },
        command: (el: HTMLElement) => apply(el, 'textAlign', 'center')
      },
      {
        icon: 'format_align_right',
        label: 'Align Right',
        group: 'align',
        isActive: (el: HTMLElement) => PropertyRenderer._readState(el).textAlign === 'right',
        command: (el: HTMLElement) => apply(el, 'textAlign', 'right')
      },
      this._autoFitCtxOption({
        isActive: isOn,
        toggle:   (el: HTMLElement) => apply(el, 'autoFit', !isOn(el)),
        label:    'Auto-fit to text',
      })
    ];
  }

  // ── Apply ─────────────────────────────────────────────────────────────────────

  protected static _applyProperty(element: HTMLElement, key: string, value: unknown): void {
    // 'pageAlign' (pageAlignSection()) is a fire-and-forget action with no
    // stored value -- delegate to BaseTool's shared SnapEngine.align()
    // wiring and skip the state write below entirely.
    if (key === 'pageAlign') {
      super._applyProperty(element, key, value);
      return;
    }

    // Background fill (backgroundSection()) -- whole-element concept, always
    // handled generically regardless of this tool's own style target.
    if (this._applyBackground(element, key, value)) return;

    const textEl = getTextEl(element);
    if (!textEl) return;

    // Border (borderSection(), now gradient-capable) -- _getStyleTarget()
    // already points at textEl for this tool, so this replaces the
    // hand-rolled borderWidth/borderStyle/borderColor cases below with the
    // shared, gradient-aware implementation.
    if (this._applyBorder(element, key, value)) return;

    // Internal alignment (contentAlignSection()) -- shared with
    // VariableContentTool.ts, see BaseTool.ts's doc comment.
    if (this._applyTextContentAlign(element, key, value)) return;

    // Persist to state store
    PropertyRenderer.applyChange(element, key, value);

    const state = PropertyRenderer._readState(element);

    switch (key) {
      case 'autoFit': {
        (element as unknown as { _craftoolsAutoResize?: boolean })._craftoolsAutoResize = !!value;
        if (value) AutoFitText.applyAutoSize(element, textEl);
        break;
      }

      case 'width':
        element.style.width = `${value}px`;
        if (typeof (element as unknown as { pw?: number }).pw === 'number') {
          (element as unknown as { pw?: number }).pw = parseFloat(String(value)) || 0;
        }
        break;
      case 'height':
        element.style.height = `${value}px`;
        if (typeof (element as unknown as { ph?: number }).ph === 'number') {
          (element as unknown as { ph?: number }).ph = parseFloat(String(value)) || 0;
        }
        break;
      case 'x':
        element.style.left = `${value}px`;
        element.setAttribute('x', String(value));
        break;
      case 'y':
        element.style.top = `${value}px`;
        element.setAttribute('y', String(value));
        break;

      case 'marginTop':
        textEl.style.marginTop = `${value}px`;
        break;
      case 'marginRight':
        textEl.style.marginRight = `${value}px`;
        break;
      case 'marginBottom':
        textEl.style.marginBottom = `${value}px`;
        break;
      case 'marginLeft':
        textEl.style.marginLeft = `${value}px`;
        break;
      case 'font':
        // Was `'${value}', sans-serif` -- dropped the emoji fallback that
        // createElement()'s own font-family stack has, so an emoji typed
        // after changing the font (but not before) silently rendered as
        // tofu/blank instead of falling back to the emoji font.
        textEl.style.fontFamily = withEmojiFallback(String(value));
        break;

      case 'fontSize':
        textEl.style.fontSize = `${value}px`;
        break;

      case 'lineHeight':
        textEl.style.lineHeight = String(value);
        break;

      case 'textAlign':
        textEl.style.textAlign = String(value);
        break;

      case 'bold':
        textEl.style.fontWeight = value ? 'bold' : 'normal';
        break;

      case 'italic':
        textEl.style.fontStyle = value ? 'italic' : 'normal';
        break;

      case 'underline':
        textEl.style.textDecoration = value ? 'underline' : 'none';
        break;

      case 'textTransform':
        textEl.style.textTransform = String(value);
        break;

      case 'color':
        // Effects (TextEffects.ts) layer on top of the fill via CSS
        // (text-shadow / -webkit-text-stroke), and 'hollow' specifically
        // overrides the fill to transparent -- always reapply the effect
        // right after repainting the color so that override survives a
        // plain color-picker change, instead of only reflecting it the
        // next time an effect field itself is touched.
        this._paintTextColor(textEl, state.color);
        this._refreshTextEffect(textEl, state);
        break;

      case 'effectStyle': {
        // Reseed every OTHER effect field to the newly-picked preset's own
        // defaults, so the sliders immediately show numbers that actually
        // match what's rendering -- rather than carrying over values tuned
        // for a completely different preset (e.g. "Espessura" left over
        // from "Contorno" after switching to "Sombra", where it does
        // nothing) -- and re-render the panel so those sliders (and which
        // ones are even visible, per hiddenForEffectField()) update too.
        const preset = getEffectPreset(String(value));
        const seeded: Record<string, unknown> = { ...state, ...preset.defaults, effectStyle: value };
        element.dataset.ctState = JSON.stringify(seeded);
        this._paintTextColor(textEl, seeded.color);
        this._refreshTextEffect(textEl, seeded);
        this._refreshPanelIfShowing(element);
        break;
      }

      case 'effectColor':
      case 'effectOffsetX':
      case 'effectOffsetY':
      case 'effectBlur':
      case 'effectThickness':
      case 'effectIntensity':
      case 'effectOpacity':
      case 'effectColor2':
      case 'effectThickness2':
        this._refreshTextEffect(textEl, state);
        break;

      case 'effectBorderCount':
        // Unlike the other effect fields above, this one ALSO gates
        // whether effectColor2/effectThickness2 are shown at all
        // (hiddenUnlessFrameWithTwoBorders) and drives its own pill-
        // group's active-button highlight -- neither updates on its own
        // the way a plain re-render-on-value-change field would, since a
        // panel-originated change doesn't auto-refresh sibling fields
        // (see _refreshPanelIfShowing()'s own doc comment). Without this,
        // switching "2 molduras" -> "1 moldura" kept showing the outer
        // border's now-irrelevant color/thickness sliders AND left "2
        // molduras" looking selected, even though the CSS itself (and the
        // stored state) had already switched correctly.
        this._refreshTextEffect(textEl, state);
        this._refreshPanelIfShowing(element);
        break;

      case 'borderRadius':
        textEl.style.borderRadius = `${value}px`;
        break;
      case 'zIndex':
        element.style.zIndex = String(value);
        break;
    }

    // Keep the box in sync with the content while auto-fit is on: previously
    // AutoFitText.applyAutoSize() only ran once, at the moment the toggle
    // itself was switched on -- every later panel edit that could change the
    // text's natural size (font, size, line height, weight/style, margin)
    // left the box exactly where it was, so it silently stopped tracking
    // the content the moment you touched anything else. Re-measure after
    // any of those (applyAutoSize() no-ops immediately if auto-fit isn't
    // on, so this is always safe/cheap to call).
    if (AUTOFIT_RELEVANT_KEYS.has(key)) {
      AutoFitText.applyAutoSize(element, textEl);
    }

    // Keep "Moldura"'s outer-border clone (if one exists) in lockstep with
    // ANY change that could affect the real text's layout/typography --
    // not just the effect fields themselves (those already went through
    // _refreshTextEffect() above, so this is a harmless redundant call for
    // those; every OTHER key -- font/size/align/margin/... , none of which
    // touch the clone otherwise -- actually needs it). The clone is a
    // separate sibling element rather than something the real text
    // contains, so it has no other way to pick up a layout change; this is
    // a cheap no-op via _refreshTextEffect()'s own querySelector whenever
    // 'frame' isn't the active effect.
    this._refreshTextEffect(textEl, PropertyRenderer._readState(element));
  }

  /**
   * Re-renders the properties panel for `element`, but only if it's the
   * one currently shown -- same guarded pattern as ShapeTool.ts's own
   * `_refreshPanelIfShowing()` (see PropertyRenderer.ts's doc comment on
   * why a panel-originated change doesn't already auto-refresh sibling
   * fields). Needed here so picking a new effect style immediately shows/
   * hides the right sub-fields (hiddenForEffectField()) and their reseeded
   * values, instead of only reflecting on the next unrelated re-render.
   */
  private static _refreshPanelIfShowing(element: HTMLElement): void {
    const panelBody = document.getElementById('panel-body') as (HTMLElement & { _ctRenderedElement?: HTMLElement }) | null;
    if (panelBody && panelBody._ctRenderedElement === element) {
      this.renderPropertiesPanel(panelBody, element);
    }
  }
}

// ── Self-registration ─────────────────────────────────────────────────────────

TextTool.registeredKeys = ['title', 'paragraph'];

ToolRegistry.register({
  key:             'title',
  label:           'editor.toolTitle',
  icon:            'title',
  tool:            TextTool,
  draggable:       true,
  showInFooterNav: true,
  category:        'text',
});

ToolRegistry.register({
  key:             'paragraph',
  label:           'editor.text',
  icon:            'notes',
  tool:            TextTool,
  draggable:       true,
  showInFooterNav: true,
  category:        'text',
});
