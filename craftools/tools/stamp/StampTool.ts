/**
 * StampTool.ts — Stamp tool. Stores state in dataset.ctState (and
 * mirrored onto element._ctState), so _syncFromDOM is a no-op.
 */
import { BaseTool } from '../BaseTool';
import { PanelShell } from '../../utils/PanelShell.js';
import { ToolRegistry } from '../../utils/ToolRegistry';
import { PropertyRenderer } from '../../utils/PropertyRenderer';
import { zIndexSection, fontStyleField } from '../../utils/CommonSchema';
import { normalizeValue, svgPaintFromValue } from '../../utils/ColorPickerUI';
import { findShapeAsset, loadAssetSvgText, recolorAssetSvgMarkup } from '../../utils/ShapeAssetLoader.js';
import { renderShapeBrowser } from '../../utils/ShapeBrowserUI.js';
import { I18n } from '../../settings/Translations.js';
import './StampTool_Translations.js';
import '../shape/ShapeTool_Translations.js';
import type { PropertySchema } from '../../types/PropertySchema';

interface StampState {
  /** Optional SVG sticker/frame/badge asset id (empty = classic concentric rings). */
  frameAssetId?:  string;
  /** Scale percentage (50..130) for the chosen sticker/frame SVG inside 200x200. */
  frameScale?:    number;
  /** Fill/tint color for the sticker/frame SVG (solid or gradient JSON). */
  frameColor?:    string;
  showOuterText?: boolean;
  outerText:      string;
  outerFontSize:  number;
  outerBold:      boolean;
  showInnerText:  boolean;
  innerText:      string;
  innerFontSize:  number;
  centerType:     string; // 'text' | 'none'
  centerText:     string;
  centerFontSize: number;
  centerBold:     boolean;
  outerRadius:    number; // controls overall stamp size inside 200x200 viewBox
  rings:          number; // 0 | 1 | 2 | 3
  ringWidth:      number;
  separator:      string; // 'star' | 'dot' | 'diamond' | 'none'
  fontFamily:     string;
  color:          string;
}

const DEFAULT_STATE = (): StampState => ({
  frameAssetId:  '',
  frameScale:    100,
  frameColor:    '#e11d48',
  showOuterText: true,
  outerText:     I18n.t('stamp.defaultOuterText'),
  outerFontSize: 11,
  outerBold:     true,
  showInnerText: true,
  innerText:     I18n.t('stamp.defaultInnerText'),
  innerFontSize: 9,
  centerType:    'text',
  centerText:    I18n.t('stamp.defaultCenterText'),
  centerFontSize: 14,
  centerBold:    true,
  outerRadius:   85,
  rings:         2,
  ringWidth:     1.5,
  separator:     'star',
  fontFamily:    'Arial',
  color:         '#1a1a2e',
});

/** In-memory cache of fetched sticker/frame raw SVG markup for synchronous buildSVG(). */
const rawFrameSvgCache = new Map<string, string>();

function buildClassicIconSvg(color = '#71717a'): string {
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
    <circle cx="50" cy="50" r="42" fill="none" stroke="${color}" stroke-width="5"/>
    <circle cx="50" cy="50" r="34" fill="none" stroke="${color}" stroke-width="2"/>
    <text x="50" y="54" text-anchor="middle" font-size="14" font-weight="700" fill="${color}" font-family="sans-serif">ABC</text>
  </svg>`;
}

function buildFrameLayerMarkup(state: StampState, uid: string): string {
  const assetId = state.frameAssetId;
  if (!assetId) return '';
  const raw = rawFrameSvgCache.get(assetId);
  if (!raw) return '';

  const recolored = recolorAssetSvgMarkup(
    raw,
    state.frameColor || state.color,
    state.frameColor || state.color,
    { idPrefix: `stamp-frame-${uid}`, preserveWhiteCutouts: true },
  );

  const wrapper = document.createElement('div');
  wrapper.innerHTML = recolored;
  const svg = wrapper.firstElementChild as SVGSVGElement | null;
  if (!svg) return '';

  const scale = Math.max(50, Math.min(130, Number(state.frameScale ?? 100))) / 100;
  const size = 200 * scale;
  const offset = (200 - size) / 2;

  svg.setAttribute('x', String(offset));
  svg.setAttribute('y', String(offset));
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.removeAttribute('style');
  return svg.outerHTML;
}

const escXml = (s: unknown): string =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SEP_GLYPHS: Record<string, string> = { star: '★', dot: '●', diamond: '◆', none: '' };

export class StampTool extends BaseTool {

  // _syncFromDOM: no-op -- dataset.ctState already populated by createElement()

  /**
   * Builds the complete stamp SVG from a state object.
   *
   * Layout (viewBox 0 0 200 200, centre = 100,100):
   *
   *   [outerBorderR]  -- outermost ring  (outerRadius)
   *   [outerBorderR2] -- second thin ring (outerRadius - 4)
   *   [outerTextR]    -- outer text arc   (outerRadius - 10)
   *   sep glyphs        -- at (cx +/- outerTextR, cy)
   *   [innerTextR]    -- inner text arc   (outerRadius - 33)
   *   [innerBorderR]  -- inner thin ring  (outerRadius - 37) if rings=3
   *   CENTER TEXT     -- at (cx, cy)
   */
  public static buildSVG(state: StampState, uid: string): string {
    const {
      outerText, outerFontSize, outerBold,
      showOuterText = true,
      showInnerText, innerText, innerFontSize,
      centerType, centerText, centerFontSize, centerBold,
      outerRadius, rings, ringWidth,
      separator, fontFamily, color,
    } = state;

    const cx = 100, cy = 100;
    const r = Math.max(30, Math.min(93, outerRadius)); // clamp

    const outerBorderR  = r;
    const outerBorderR2 = r - 4;
    const outerTextR    = r - 10;
    const innerTextR    = r - 33;
    const innerBorderR  = r - 37;

    const outerPathId = `cb-op-${uid}`;
    const innerPathId = `cb-ip-${uid}`;

    // `color` holds whatever the standardized color-picker field reports: a
    // bare hex string (legacy value / DEFAULT_STATE()) or a JSON
    // ColorPickerValue string when the user has picked a gradient -- same
    // technique as ShapeGenerator.ts/IconLibrary.ts. Resolved once and
    // reused everywhere below (rings, both text arcs, separators, center
    // text) so the whole stamp shares a single gradient definition instead
    // of one per element.
    const colorPaint = svgPaintFromValue(normalizeValue(color), `cb-color-${uid}`);
    const paint = colorPaint.paint;

    // Arc paths (see CurvedTextTool.ts for the geometry proof):
    //   Top arc (CW, sweep=1):  M left A r r 0 0,1 right -> outside top, L->R
    //   Bot arc (CCW, sweep=0): M left A r r 0 0,0 right -> outside bottom, L->R
    const outerTopPath = `M ${cx - outerTextR},${cy} A ${outerTextR},${outerTextR} 0 0,1 ${cx + outerTextR},${cy}`;
    const innerBotPath = `M ${cx - innerTextR},${cy} A ${innerTextR},${innerTextR} 0 0,0 ${cx + innerTextR},${cy}`;

    const ringCount = Number(rings);
    const ring1 = ringCount >= 1
      ? `<circle cx="${cx}" cy="${cy}" r="${outerBorderR}" fill="none" stroke="${paint}" stroke-width="${ringWidth}"/>`
      : '';
    const ring2 = ringCount >= 2
      ? `<circle cx="${cx}" cy="${cy}" r="${outerBorderR2}" fill="none" stroke="${paint}" stroke-width="${ringWidth * 0.4}"/>`
      : '';
    const ring3 = ringCount >= 3
      ? `<circle cx="${cx}" cy="${cy}" r="${innerBorderR}" fill="none" stroke="${paint}" stroke-width="${ringWidth * 0.4}"/>`
      : '';

    const frameLayer = buildFrameLayerMarkup(state, uid);

    const glyph = SEP_GLYPHS[separator] || '';
    const sepHtml = glyph ? `
      <text font-size="8" fill="${paint}" font-family="${escXml(fontFamily)},sans-serif"
            text-anchor="middle" dominant-baseline="middle">
        <tspan x="${cx - outerTextR}" y="${cy}">${glyph}</tspan>
      </text>
      <text font-size="8" fill="${paint}" font-family="${escXml(fontFamily)},sans-serif"
            text-anchor="middle" dominant-baseline="middle">
        <tspan x="${cx + outerTextR}" y="${cy}">${glyph}</tspan>
      </text>` : '';

    let centerHtml = '';
    if (centerType === 'text' && centerText) {
      const lines = String(centerText).split(/\\n|\n/);
      const lineH = Number(centerFontSize) * 1.25;
      const totalH = lines.length * lineH;
      const startY = cy - totalH / 2 + lineH * 0.45;
      centerHtml = `
      <text font-family="${escXml(fontFamily)},sans-serif"
            font-size="${centerFontSize}"
            font-weight="${centerBold ? 'bold' : 'normal'}"
            fill="${paint}"
            text-anchor="middle">
        ${lines.map((line, i) =>
          `<tspan x="${cx}" y="${startY + i * lineH}">${escXml(line)}</tspan>`
        ).join('')}
      </text>`;
    }

    return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"
                 width="100%" height="100%" overflow="visible">
      <defs>
        <path id="${outerPathId}" d="${outerTopPath}"/>
        <path id="${innerPathId}" d="${innerBotPath}"/>
        ${colorPaint.defs}
      </defs>

      ${frameLayer}
      ${ring1}
      ${ring2}
      ${ring3}

      ${showOuterText ? `
      <text font-size="${outerFontSize}"
            font-family="${escXml(fontFamily)},sans-serif"
            font-weight="${outerBold ? 'bold' : 'normal'}"
            fill="${paint}">
        <textPath href="#${outerPathId}" startOffset="50%" text-anchor="middle">
          ${escXml(outerText)}
        </textPath>
      </text>` : ''}

      ${showInnerText ? `
      <text font-size="${innerFontSize}"
            font-family="${escXml(fontFamily)},sans-serif"
            fill="${paint}">
        <textPath href="#${innerPathId}" startOffset="50%" text-anchor="middle">
          ${escXml(innerText)}
        </textPath>
      </text>` : ''}

      ${sepHtml}
      ${centerHtml}
    </svg>`;
  }

  /**
   * Builds a fresh `<craftools-element data-craftool="stamp">` with its
   * stamp SVG inside. Recovered from the pre-migration StampTool.js
   * (deleted by the "Purge legacy JS" commit without this logic being
   * ported) -- the previous file had no createElement() at all, throwing
   * "createElement is not a function" for every stamp element creation.
   */
  public static createElement(_type: string, _editor?: unknown): HTMLElement {
    const el = document.createElement('craftools-element') as HTMLElement & { _ctState?: StampState };
    const uid = Math.random().toString(36).slice(2, 8);

    el.setAttribute('data-craftool', 'stamp');
    el.setAttribute('data-ct-uid',   uid);
    el.setAttribute('w',  '160');
    el.setAttribute('h',  '160');
    el.setAttribute('x',  '20');
    el.setAttribute('y',  '20');

    const state = DEFAULT_STATE();
    el.dataset.ctState = JSON.stringify(state);
    el._ctState = state;

    el.innerHTML = StampTool.buildSVG(state, uid);
    return el;
  }

  /** Updates the element's SVG and persisted state in-place, fetching any uncached frame SVG lazily. */
  public static updateElement(el: HTMLElement & { _ctState?: StampState; contentArea?: HTMLElement }, state: StampState): void {
    el._ctState = state;
    el.dataset.ctState = JSON.stringify(state);

    const uid = el.getAttribute('data-ct-uid') || 'x';
    const svgHtml = StampTool.buildSVG(state, uid);

    const container = el.contentArea || el;
    const existing = container.querySelector('svg');
    if (existing) {
      existing.outerHTML = svgHtml;
    } else {
      container.innerHTML = svgHtml;
    }

    const assetId = state.frameAssetId;
    if (assetId && !rawFrameSvgCache.has(assetId)) {
      const asset = findShapeAsset(assetId);
      if (asset) {
        loadAssetSvgText(asset.url).then(markup => {
          rawFrameSvgCache.set(assetId, markup);
          if (el._ctState?.frameAssetId === assetId) {
            const refreshed = StampTool.buildSVG(el._ctState, uid);
            const target = (el.contentArea || el).querySelector('svg');
            if (target) target.outerHTML = refreshed;
          }
        }).catch(() => { /* leave current stamp visible */ });
      }
    }
  }

  /** Ensures any frame SVG referenced by a restored element is loaded and painted. */
  public static ensureFrameLoaded(el: HTMLElement): void {
    const raw = el.dataset.ctState;
    if (!raw) return;
    try {
      const state = JSON.parse(raw) as StampState;
      if (state.frameAssetId && !rawFrameSvgCache.has(state.frameAssetId)) {
        StampTool.updateElement(el as HTMLElement & { _ctState?: StampState }, state);
      }
    } catch { /* ignore */ }
  }

  /** Opens the Doory-style sticker/shape browser to choose the stamp's frame/badge. */
  public static renderFramePickerPanel(
    panelBody: HTMLElement,
    element: HTMLElement & { _ctState?: StampState },
    onApplied: (() => void) | null = null,
  ): void {
    const current = StampTool._readStampState(element);
    const s = (k: string): string => I18n.t('shapeTool.' + k);

    const applyFrame = (assetId: string): void => {
      const prev = StampTool._readStampState(element);
      const isSwitchingToAsset = !!assetId && !prev.frameAssetId;
      const next: StampState = {
        ...prev,
        frameAssetId: assetId,
        ...(isSwitchingToAsset ? {
          frameColor: prev.frameColor || '#e11d48',
          color: '#ffffff',
          rings: 0,
          showOuterText: false,
          showInnerText: false,
          separator: 'none',
        } : {}),
        ...(!assetId ? {
          rings: prev.rings || 2,
          showOuterText: true,
          color: prev.color === '#ffffff' ? '#1a1a2e' : prev.color,
          separator: prev.separator === 'none' ? 'star' : prev.separator,
        } : {}),
      };
      element.dataset.ctState = JSON.stringify(next);
      StampTool.updateElement(element, next);
      element.dispatchEvent(new CustomEvent('craftools-element-change', { bubbles: true, detail: { element } }));
      if (onApplied) onApplied();
    };

    renderShapeBrowser(panelBody, {
      storageKey: 'craftools-stamp-frame-filter',
      defaultCollection: 'frames-badges',
      defaultSubcollection: 'badges',
      activeAssetId: current.frameAssetId || null,
      leadingOption: {
        id: 'classic',
        label: I18n.t('stamp.classicRings'),
        svgHtml: buildClassicIconSvg(),
        active: !current.frameAssetId,
        onSelect: () => applyFrame(''),
      },
      onSelectAsset: (asset) => applyFrame(asset.id),
      labels: {
        searchPlaceholder: s('searchPlaceholder'),
        clearSearch: s('clearSearch'),
        allCategories: s('allCategories'),
        allPacks: s('allPacks'),
        basicCategory: s('tabBasic'),
        noResults: s('noResults'),
        emptyPack: s('noAssets'),
        categoryLabels: {
          'frames-badges':    s('catFramesBadges'),
          'dividers-borders': s('catDividersBorders'),
          'speech-bubbles':   s('catSpeechBubbles'),
          'social-media':     s('catSocialMedia'),
          'sale-promo':       s('catSalePromo'),
          'doodle-accents':   s('catDoodleAccents'),
        },
        subLabels: {
          frames: s('subFrames'), badges: s('subBadges'),
          dividers: s('subDividers'), borders: s('subBorders'),
          speech: s('subSpeech'), chat: s('subChat'), thought: s('subThought'), quotes: s('subQuotes'), callouts: s('subCallouts'),
          reactions: s('subReactions'), actions: s('subActions'), profile: s('subProfile'), media: s('subMedia'), layouts: s('subLayouts'),
          sale: s('subSale'), labels: s('subLabels'), discount: s('subDiscount'), tags: s('subTags'), icons: s('subIcons'),
          underlines: s('subUnderlines'), rings: s('subRings'), arrows: s('subArrows'), stars: s('subStars'), symbols: s('subSymbols'),
        },
      },
    });
  }

  private static _readStampState(element: HTMLElement): StampState {
    const e = element as HTMLElement & { _ctState?: StampState };
    if (e._ctState) return e._ctState;
    try {
      if (element.dataset.ctState) {
        e._ctState = { ...DEFAULT_STATE(), ...JSON.parse(element.dataset.ctState) };
        return e._ctState!;
      }
    } catch { /* ignore */ }
    e._ctState = DEFAULT_STATE();
    return e._ctState;
  }

  private static _openFramePicker(element: HTMLElement): void {
    const panelBody = PanelShell.getBody();
    if (!panelBody) return;
    PanelShell.open();
    PanelShell.setTitle(I18n.t('stamp.pickerTitle'));
    StampTool.renderFramePickerPanel(panelBody, element, () => {
      panelBody.innerHTML = '';
      PanelShell.setTitle(I18n.t('stamp.panelTitle'));
      StampTool.renderPropertiesPanel(panelBody, element);
    });
  }

  static getCtxOptions(): Array<{ icon: string; label: string; command: (element: HTMLElement) => void }> {
    return [
      {
        icon: 'published_with_changes',
        label: I18n.t('stamp.changeFrame'),
        command: (element: HTMLElement) => StampTool._openFramePicker(element),
      },
    ];
  }

  static getPropertySchema(element: HTMLElement): PropertySchema {
    StampTool.ensureFrameLoaded(element);
    const state = StampTool._readStampState(element);
    const hasFrame = !!state.frameAssetId;

    return [
      {
        section: 'Shape / Badge',
        i18nKey: 'stamp.sectionFrame',
        icon: 'verified',
        defaultOpen: true,
        fields: [
          {
            type: 'custom',
            key: 'framePickerBtn',
            render: (el) => {
              const wrap = document.createElement('div');
              wrap.style.cssText = 'display:flex; align-items:center; gap:10px; margin-bottom:4px;';
              const cur = StampTool._readStampState(el);
              const asset = cur.frameAssetId ? findShapeAsset(cur.frameAssetId) : null;
              const thumb = asset
                ? `<img src="${asset.url}" alt="${asset.label}" style="width:100%;height:100%;object-fit:contain;">`
                : buildClassicIconSvg();
              const name = asset ? asset.label : I18n.t('stamp.classicRings');
              wrap.innerHTML = `
                <div style="width:44px;height:44px;flex-shrink:0;border-radius:8px;border:1px solid var(--border,#e4e4e7);background:var(--bg-input,#f4f4f5);display:flex;align-items:center;justify-content:center;padding:4px;">${thumb}</div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:11px;font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:4px;">${escXml(name)}</div>
                  <button type="button" class="craftools-pill" style="width:100%;justify-content:center;gap:5px;padding:5px 10px;">
                    <span class="material-symbols-outlined" style="font-size:14px;">style</span>
                    ${I18n.t('stamp.chooseFrame')}
                  </button>
                </div>
              `;
              wrap.querySelector('button')?.addEventListener('click', () => StampTool._openFramePicker(el));
              return wrap;
            },
          },
          ...(hasFrame ? [
            { type: 'color-picker' as const, key: 'frameColor', label: 'Shape color', i18nKey: 'stamp.frameColor' },
            { type: 'slider' as const,       key: 'frameScale', label: 'Shape size',  i18nKey: 'stamp.frameScale', min: 50, max: 130, step: 1 },
          ] : []),
        ],
      },
      {
        section: 'Outer text',
        i18nKey: 'stamp.sectionOuter',
        icon: 'text_rotation_none',
        fields: [
          { type: 'toggle', key: 'showOuterText', label: 'Show top text', i18nKey: 'stamp.showOuterText' },
          { type: 'text',   key: 'outerText',     label: 'Text',          i18nKey: 'stamp.outerText' },
          { type: 'number', key: 'outerFontSize', label: 'Size',          i18nKey: 'stamp.fontSize',  min: 4, max: 30, step: 0.5 },
          fontStyleField([{ key: 'outerBold', style: 'bold', i18nKey: 'textTool.bold' }]),
        ],
      },
      {
        section: 'Inner text',
        i18nKey: 'stamp.sectionInner',
        icon: 'text_format',
        fields: [
          { type: 'toggle', key: 'showInnerText', label: 'Show inner text', i18nKey: 'stamp.showInnerText' },
          { type: 'text',   key: 'innerText',     label: 'Text',            i18nKey: 'stamp.innerText' },
          { type: 'number', key: 'innerFontSize', label: 'Size',            i18nKey: 'stamp.fontSize', min: 4, max: 20, step: 0.5 },
        ],
      },
      {
        section: 'Center',
        i18nKey: 'stamp.sectionCenter',
        icon: 'center_focus_weak',
        fields: [
          {
            type: 'select', key: 'centerType', label: 'Center type', i18nKey: 'stamp.centerType',
            options: [
              { value: 'text', label: 'Text', i18nKey: 'stamp.centerTypeText' },
              { value: 'none', label: 'None', i18nKey: 'stamp.centerTypeNone' },
            ],
          },
          { type: 'text',   key: 'centerText',    label: 'Text', i18nKey: 'stamp.centerText' },
          { type: 'number', key: 'centerFontSize', label: 'Size', i18nKey: 'stamp.fontSize', min: 4, max: 40, step: 0.5 },
          fontStyleField([{ key: 'centerBold', style: 'bold', i18nKey: 'textTool.bold' }]),
        ],
      },
      {
        section: 'Style',
        i18nKey: 'stamp.sectionStyle',
        icon: 'style',
        fields: [
          { type: 'font-select',  key: 'fontFamily', label: 'Font',       i18nKey: 'stamp.fontFamily' },
          { type: 'color-picker', key: 'color',      label: 'Color',      i18nKey: 'stamp.color' },
          { type: 'slider',       key: 'outerRadius', label: 'Radius',    i18nKey: 'stamp.outerRadius', min: 45, max: 93, step: 1 },
          {
            type: 'select', key: 'rings', label: 'Rings', i18nKey: 'stamp.rings',
            options: [{ value: '0', label: '0' }, { value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }],
          },
          { type: 'slider', key: 'ringWidth', label: 'Ring width', i18nKey: 'stamp.ringWidth', min: 0.5, max: 5, step: 0.5 },
          {
            type: 'select', key: 'separator', label: 'Separator', i18nKey: 'stamp.separator',
            options: [
              { value: 'star',    label: 'Star',    i18nKey: 'stamp.sepStar' },
              { value: 'dot',     label: 'Dot',     i18nKey: 'stamp.sepDot' },
              { value: 'diamond', label: 'Diamond', i18nKey: 'stamp.sepDiamond' },
              { value: 'none',    label: 'None',    i18nKey: 'stamp.sepNone' },
            ],
          },
        ],
      },
      zIndexSection(),
    ];
  }

  protected static _applyProperty(element: HTMLElement, key: string, value: unknown): void {
    PropertyRenderer.applyChange(element, key, value);
    const e = element as HTMLElement & { _ctState?: StampState };
    if (key === 'zIndex') { element.style.zIndex = String(value); return; }
    const state = StampTool._readStampState(e);
    (state as unknown as Record<string, unknown>)[key] = value;
    StampTool.updateElement(e, state);
  }
}

StampTool.registeredKeys = ['stamp'];
// icon matches the desktop sidebar (index.html #pwa-sidebar-stamp).
ToolRegistry.register({ key: 'stamp', label: 'editor.stamp', icon: 'verified', tool: StampTool, draggable: true, showInFooterNav: false, category: 'elements' });
