import { CropMarks } from './CropMarks.js';
import { I18n } from '../settings/Translations.js';
import { PropertyRenderer } from './PropertyRenderer.js';
import type { Section } from '../types/PropertySchema.js';
import './fields/index.js';

I18n.addTranslations('guideLines', {
  'pt-br': {
    tabTitle: 'Linha de Grade',
    enable: 'Ativar linha de grade',
    exportable: 'Incluir na exportação',
    mode: 'Formato da grade',
    modeBox: 'Linha única',
    modeFour: '4 linhas',
    margins: 'Distância das bordas',
    top: 'Superior',
    bottom: 'Inferior',
    left: 'Esquerda',
    right: 'Direita',
    appearance: 'Estilo da linha',
    width: 'Espessura',
    style: 'Traço',
    styleSolid: 'Contínua',
    styleDashed: 'Tracejada',
    styleDotted: 'Pontilhada',
    color: 'Cor da linha',
  },
  en: {
    tabTitle: 'Guide Lines',
    enable: 'Enable guide lines',
    exportable: 'Include on export',
    mode: 'Grid shape',
    modeBox: 'Single line',
    modeFour: '4 lines',
    margins: 'Edge offsets',
    top: 'Top',
    bottom: 'Bottom',
    left: 'Left',
    right: 'Right',
    appearance: 'Line style',
    width: 'Width',
    style: 'Stroke',
    styleSolid: 'Solid',
    styleDashed: 'Dashed',
    styleDotted: 'Dotted',
    color: 'Line color',
  },
  es: {
    tabTitle: 'Línea de Guía',
    enable: 'Activar línea de guía',
    exportable: 'Incluir en exportación',
    mode: 'Formato de guía',
    modeBox: 'Línea única',
    modeFour: '4 líneas',
    margins: 'Distancia de bordes',
    top: 'Superior',
    bottom: 'Inferior',
    left: 'Izquierda',
    right: 'Derecha',
    appearance: 'Estilo de línea',
    width: 'Grosor',
    style: 'Trazo',
    styleSolid: 'Continua',
    styleDashed: 'Discontinua',
    styleDotted: 'Punteada',
    color: 'Color de línea',
  },
});

export type GuideLinesMode = 'box' | 'four';
export type GuideLineStyle = 'solid' | 'dashed' | 'dotted';
/** Supports both legacy `v-h` (`top-left`) and native `content-align` `h-v` (`left-top`). */
export type GuideAlign =
  | 'left-top' | 'center-top' | 'right-top'
  | 'left-center' | 'center-center' | 'right-center'
  | 'left-bottom' | 'center-bottom' | 'right-bottom'
  | 'top-left' | 'top-center' | 'top-right'
  | 'center-left' | 'center-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface PageGuideConfig {
  enabled: boolean;
  mode: GuideLinesMode;
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
  lineWidth: number;
  lineStyle: GuideLineStyle;
  lineColor: string;
  exportable: boolean;
}

export interface AlbumGuideState {
  adaptToGuides: boolean;
  guideAlign: GuideAlign;
}

export interface GuideSectionMountOptions {
  container: HTMLElement;
  getPages: () => HTMLElement[];
  includeAlbumControls?: boolean;
  onChange?: (cfg: PageGuideConfig, albumState: AlbumGuideState) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const OVERLAY_CLASS = 'ct-page-guide-lines-wrap';
const SVG_OVERLAY_CLASS = 'ct-page-guide-lines-svg-overlay';

const GUIDE_DATA_KEYS = [
  'pageGuideEnabled',
  'pageGuideMode',
  'pageGuideTopMm',
  'pageGuideRightMm',
  'pageGuideBottomMm',
  'pageGuideLeftMm',
  'pageGuideLineWidth',
  'pageGuideLineStyle',
  'pageGuideLineColor',
  'pageGuideExportable',
] as const;

function _num(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function _escapeAttr(v: string): string {
  return String(v || '').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function _strokeDashArray(style: GuideLineStyle, widthPx: number): string {
  if (style === 'dashed') {
    const dash = Math.max(3, +(widthPx * 3).toFixed(2));
    const gap = Math.max(2, +(widthPx * 2).toFixed(2));
    return `${dash} ${gap}`;
  }
  if (style === 'dotted') {
    const dot = Math.max(1, +widthPx.toFixed(2));
    const gap = Math.max(2, +(widthPx * 2).toFixed(2));
    return `${dot} ${gap}`;
  }
  return '';
}

function _parseAlignAxes(align: GuideAlign | string | undefined | null): {
  h: 'left' | 'center' | 'right';
  v: 'top' | 'center' | 'bottom';
} {
  const parts = String(align || 'center-center').split('-');
  let h: 'left' | 'center' | 'right' = 'center';
  let v: 'top' | 'center' | 'bottom' = 'center';
  for (const part of parts) {
    if (part === 'left' || part === 'right') h = part;
    else if (part === 'top' || part === 'bottom') v = part;
  }
  return { h, v };
}

export class PageGuideLines {
  static readonly OVERLAY_CLASS = OVERLAY_CLASS;

  static defaultConfig(): PageGuideConfig {
    return {
      enabled: false,
      mode: 'box',
      topMm: 10,
      rightMm: 10,
      bottomMm: 10,
      leftMm: 10,
      lineWidth: 1,
      lineStyle: 'dashed',
      lineColor: '#e11d48',
      exportable: true,
    };
  }

  static defaultAlbumState(): AlbumGuideState {
    return {
      adaptToGuides: true,
      guideAlign: 'center-center',
    };
  }

  /** Normalizes any alignment value into native `content-align` `h-v` format. */
  static normalizeAlign(raw?: string | null): GuideAlign {
    const { h, v } = _parseAlignAxes(raw);
    return `${h}-${v}` as GuideAlign;
  }

  static toCssAlign(align: GuideAlign): { justifyContent: 'start' | 'center' | 'end'; alignContent: 'start' | 'center' | 'end' } {
    const { h, v } = _parseAlignAxes(align);
    return {
      justifyContent: h === 'left' ? 'start' : (h === 'right' ? 'end' : 'center'),
      alignContent: v === 'top' ? 'start' : (v === 'bottom' ? 'end' : 'center'),
    };
  }

  static computeAlignedOffset(
    containerW: number,
    containerH: number,
    contentW: number,
    contentH: number,
    align: GuideAlign,
  ): { dx: number; dy: number } {
    const { justifyContent, alignContent } = this.toCssAlign(align);
    const freeX = Math.max(0, containerW - contentW);
    const freeY = Math.max(0, containerH - contentH);
    const dx = justifyContent === 'start' ? 0 : (justifyContent === 'end' ? freeX : freeX / 2);
    const dy = alignContent === 'start' ? 0 : (alignContent === 'end' ? freeY : freeY / 2);
    return { dx, dy };
  }

  static readConfig(pageEl: HTMLElement | null | undefined): PageGuideConfig {
    const def = this.defaultConfig();
    if (!pageEl) return def;
    const d = pageEl.dataset;
    const mode: GuideLinesMode = d.pageGuideMode === 'four' ? 'four' : 'box';
    const style: GuideLineStyle =
      d.pageGuideLineStyle === 'solid' || d.pageGuideLineStyle === 'dotted'
        ? d.pageGuideLineStyle
        : 'dashed';
    return {
      enabled: d.pageGuideEnabled === 'true',
      mode,
      topMm: _num(d.pageGuideTopMm, def.topMm, 0, 200),
      rightMm: _num(d.pageGuideRightMm, def.rightMm, 0, 200),
      bottomMm: _num(d.pageGuideBottomMm, def.bottomMm, 0, 200),
      leftMm: _num(d.pageGuideLeftMm, def.leftMm, 0, 200),
      lineWidth: _num(d.pageGuideLineWidth, def.lineWidth, 0.25, 12),
      lineStyle: style,
      lineColor: d.pageGuideLineColor || def.lineColor,
      exportable: d.pageGuideExportable !== 'false',
    };
  }

  static writeConfig(pageEl: HTMLElement, cfg: Partial<PageGuideConfig>): PageGuideConfig {
    const merged: PageGuideConfig = { ...this.readConfig(pageEl), ...cfg };
    const d = pageEl.dataset;
    d.pageGuideEnabled = merged.enabled ? 'true' : 'false';
    d.pageGuideMode = merged.mode === 'four' ? 'four' : 'box';
    d.pageGuideTopMm = String(_num(String(merged.topMm), 10, 0, 200));
    d.pageGuideRightMm = String(_num(String(merged.rightMm), 10, 0, 200));
    d.pageGuideBottomMm = String(_num(String(merged.bottomMm), 10, 0, 200));
    d.pageGuideLeftMm = String(_num(String(merged.leftMm), 10, 0, 200));
    d.pageGuideLineWidth = String(_num(String(merged.lineWidth), 1, 0.25, 12));
    d.pageGuideLineStyle =
      merged.lineStyle === 'solid' || merged.lineStyle === 'dotted' ? merged.lineStyle : 'dashed';
    d.pageGuideLineColor = merged.lineColor || '#e11d48';
    d.pageGuideExportable = merged.exportable === false ? 'false' : 'true';
    return this.readConfig(pageEl);
  }

  static clearConfig(pageEl: HTMLElement): void {
    const d = pageEl.dataset;
    for (const k of GUIDE_DATA_KEYS) {
      delete d[k];
    }
    pageEl.querySelectorAll(`.${OVERLAY_CLASS}`).forEach(el => el.remove());
  }

  static readAlbumGuideState(pageEl: HTMLElement | null | undefined): AlbumGuideState {
    const def = this.defaultAlbumState();
    if (!pageEl) return def;
    const d = pageEl.dataset;
    return {
      adaptToGuides: d.albumAdaptToGuides !== 'false',
      guideAlign: this.normalizeAlign(d.albumGuideAlign),
    };
  }

  static writeAlbumGuideState(pageEl: HTMLElement, state: Partial<AlbumGuideState>): AlbumGuideState {
    const merged = { ...this.readAlbumGuideState(pageEl), ...state };
    pageEl.dataset.albumAdaptToGuides = merged.adaptToGuides ? 'true' : 'false';
    pageEl.dataset.albumGuideAlign = this.normalizeAlign(merged.guideAlign);
    return this.readAlbumGuideState(pageEl);
  }

  static toLayoutOptions(pageEl: HTMLElement | null | undefined): {
    enabled: boolean;
    topMm: number;
    rightMm: number;
    bottomMm: number;
    leftMm: number;
    align: GuideAlign;
  } {
    const cfg = this.readConfig(pageEl);
    const albumState = this.readAlbumGuideState(pageEl);
    return {
      enabled: cfg.enabled && albumState.adaptToGuides,
      topMm: cfg.topMm,
      rightMm: cfg.rightMm,
      bottomMm: cfg.bottomMm,
      leftMm: cfg.leftMm,
      align: albumState.guideAlign,
    };
  }

  static resolvePageTrimPx(pageEl: HTMLElement, explicitW?: string, explicitH?: string): { widthPx: number; heightPx: number } {
    const rawW = explicitW && !CropMarks.isPercentLength(explicitW)
      ? explicitW
      : (pageEl.style.width && !CropMarks.isPercentLength(pageEl.style.width) ? pageEl.style.width : '');
    const rawH = explicitH && !CropMarks.isPercentLength(explicitH)
      ? explicitH
      : (pageEl.style.minHeight && !CropMarks.isPercentLength(pageEl.style.minHeight)
          ? pageEl.style.minHeight
          : (pageEl.style.height && !CropMarks.isPercentLength(pageEl.style.height) ? pageEl.style.height : ''));

    let widthPx = rawW ? CropMarks.cssLengthToPx(rawW) : null;
    let heightPx = rawH ? CropMarks.cssLengthToPx(rawH) : null;

    if (!widthPx || widthPx <= 0) {
      widthPx = pageEl.clientWidth || CropMarks.mmToPx(210);
    }
    if (!heightPx || heightPx <= 0) {
      heightPx = pageEl.clientHeight || CropMarks.mmToPx(297);
    }
    return { widthPx, heightPx };
  }

  static buildSvgInner(cfg: PageGuideConfig, widthPx: number, heightPx: number): string {
    if (!cfg.enabled || widthPx <= 0 || heightPx <= 0) return '';

    const leftPx = Math.max(0, Math.min(widthPx, CropMarks.mmToPx(cfg.leftMm)));
    const rightPx = Math.max(0, Math.min(widthPx, CropMarks.mmToPx(cfg.rightMm)));
    const topPx = Math.max(0, Math.min(heightPx, CropMarks.mmToPx(cfg.topMm)));
    const bottomPx = Math.max(0, Math.min(heightPx, CropMarks.mmToPx(cfg.bottomMm)));

    const x1 = +leftPx.toFixed(2);
    const y1 = +topPx.toFixed(2);
    const x2 = +Math.max(x1, widthPx - rightPx).toFixed(2);
    const y2 = +Math.max(y1, heightPx - bottomPx).toFixed(2);

    const stroke = _escapeAttr(cfg.lineColor || '#e11d48');
    const strokeW = Math.max(0.25, +Number(cfg.lineWidth || 1).toFixed(2));
    const dash = _strokeDashArray(cfg.lineStyle, strokeW);
    const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';

    if (cfg.mode === 'four') {
      const W = +widthPx.toFixed(2);
      const H = +heightPx.toFixed(2);
      return [
        `<line x1="0" y1="${y1}" x2="${W}" y2="${y1}" stroke="${stroke}" stroke-width="${strokeW}" fill="none"${dashAttr} />`,
        `<line x1="0" y1="${y2}" x2="${W}" y2="${y2}" stroke="${stroke}" stroke-width="${strokeW}" fill="none"${dashAttr} />`,
        `<line x1="${x1}" y1="0" x2="${x1}" y2="${H}" stroke="${stroke}" stroke-width="${strokeW}" fill="none"${dashAttr} />`,
        `<line x1="${x2}" y1="0" x2="${x2}" y2="${H}" stroke="${stroke}" stroke-width="${strokeW}" fill="none"${dashAttr} />`,
      ].join('');
    }

    const w = +Math.max(0, x2 - x1).toFixed(2);
    const h = +Math.max(0, y2 - y1).toFixed(2);
    if (w <= 0 || h <= 0) return '';
    return `<rect x="${x1}" y="${y1}" width="${w}" height="${h}" stroke="${stroke}" stroke-width="${strokeW}" fill="none"${dashAttr} />`;
  }

  static _createOverlayElement(cfg: PageGuideConfig, widthPx: number, heightPx: number, isLive: boolean): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = OVERLAY_CLASS;
    wrap.dataset.ctGuideExportable = cfg.exportable ? 'true' : 'false';
    wrap.style.cssText = [
      'position:absolute',
      'left:0',
      'top:0',
      'width:100%',
      'height:100%',
      'pointer-events:none',
      'overflow:visible',
      `z-index:${isLive ? 5 : 4}`,
    ].join(';');

    const inner = this.buildSvgInner(cfg, widthPx, heightPx);
    if (inner) {
      const W = +widthPx.toFixed(2);
      const H = +heightPx.toFixed(2);
      wrap.innerHTML = `<svg xmlns="${SVG_NS}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:100%;display:block;overflow:visible;">${inner}</svg>`;
    }
    return wrap;
  }

  static renderLiveOverlay(pageEl: HTMLElement | null | undefined): void {
    if (!pageEl) return;
    pageEl.querySelectorAll(`.${OVERLAY_CLASS}`).forEach(el => el.remove());

    const cfg = this.readConfig(pageEl);
    if (!cfg.enabled) return;

    const { widthPx, heightPx } = this.resolvePageTrimPx(pageEl);
    if (widthPx <= 0 || heightPx <= 0) return;

    const overlay = this._createOverlayElement(cfg, widthPx, heightPx, true);
    pageEl.appendChild(overlay);
  }

  static applyToClone(
    origPageEl: HTMLElement,
    clonePageEl: HTMLElement,
    explicitW?: string,
    explicitH?: string,
  ): void {
    clonePageEl.querySelectorAll(`.${OVERLAY_CLASS}`).forEach(el => el.remove());

    const cfg = this.readConfig(origPageEl);
    if (!cfg.enabled || !cfg.exportable) return;

    const { widthPx, heightPx } = this.resolvePageTrimPx(origPageEl, explicitW, explicitH);
    if (widthPx <= 0 || heightPx <= 0) return;

    const overlay = this._createOverlayElement(cfg, widthPx, heightPx, false);
    clonePageEl.appendChild(overlay);
  }

  static stripFromContainer(rootEl: HTMLElement): void {
    rootEl.querySelectorAll(`.${OVERLAY_CLASS}`).forEach(el => el.remove());
  }

  static appendSvgOverlay(
    svgEl: SVGSVGElement,
    pageEl: HTMLElement,
    trimWpx: number,
    trimHpx: number,
  ): void {
    const cfg = this.readConfig(pageEl);
    if (!cfg.enabled || !cfg.exportable || trimWpx <= 0 || trimHpx <= 0) return;

    const inner = this.buildSvgInner(cfg, trimWpx, trimHpx);
    if (!inner) return;

    const vb = svgEl.getAttribute('viewBox');
    let offsetX = 0;
    let offsetY = 0;
    if (vb) {
      const parts = vb.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        const vbW = parts[2];
        const vbH = parts[3];
        if (vbW > trimWpx + 0.5 || vbH > trimHpx + 0.5) {
          offsetX = (vbW - trimWpx) / 2;
          offsetY = (vbH - trimHpx) / 2;
        }
      }
    }

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', SVG_OVERLAY_CLASS);
    if (Math.abs(offsetX) > 0.01 || Math.abs(offsetY) > 0.01) {
      g.setAttribute('transform', `translate(${offsetX.toFixed(2)} ${offsetY.toFixed(2)})`);
    }
    g.innerHTML = inner;
    svgEl.appendChild(g);
  }

  /**
   * Builds and mounts the Guide Lines fields inside `container` using the
   * standard `PropertyRenderer` + `FieldRegistry` components (`toggle`,
   * `pill-group`, `quad-number`, `divider`, `number`, `select`, `color`,
   * `content-align`).
   */
  static mountSection(opts: GuideSectionMountOptions): void {
    const pages = opts.getPages();
    const firstPage = pages[0];
    if (!firstPage || !opts.container) return;

    const cfg = this.readConfig(firstPage);
    const albumState = this.readAlbumGuideState(firstPage);

    const fakeEl = document.createElement('div');
    fakeEl.dataset.ctState = JSON.stringify({
      ...cfg,
      ...albumState,
    });

    const isOff = (el: HTMLElement): boolean => !PropertyRenderer._readState(el).enabled;
    const isAlignHidden = (el: HTMLElement): boolean => {
      const s = PropertyRenderer._readState(el);
      return !s.enabled || !s.adaptToGuides;
    };

    const section: Section = {
      section: 'Guide Lines',
      i18nKey: 'guideLines.tabTitle',
      fields: [
        { type: 'toggle', key: 'enabled', label: 'Ativar linha de grade', i18nKey: 'guideLines.enable' },
        { type: 'toggle', key: 'exportable', label: 'Incluir na exportação', i18nKey: 'guideLines.exportable', hidden: isOff },
        {
          type: 'pill-group',
          key: 'mode',
          label: 'Formato da grade',
          i18nKey: 'guideLines.mode',
          direction: 'horizontal',
          hidden: isOff,
          options: [
            { value: 'box',  label: 'Linha única', i18nKey: 'guideLines.modeBox',  icon: 'crop_square' },
            { value: 'four', label: '4 linhas',    i18nKey: 'guideLines.modeFour', icon: 'grid_on' },
          ],
        },
        {
          type: 'quad-number',
          key: 'topMm',
          watchKeys: ['topMm', 'rightMm', 'bottomMm', 'leftMm'],
          keys: ['topMm', 'rightMm', 'bottomMm', 'leftMm'],
          label: 'Distância das bordas',
          i18nKey: 'guideLines.margins',
          labels: ['Superior', 'Direita', 'Inferior', 'Esquerda'],
          i18nKeys: ['guideLines.top', 'guideLines.right', 'guideLines.bottom', 'guideLines.left'],
          min: 0,
          max: 200,
          step: 0.5,
          unit: 'mm',
          hidden: isOff,
        },
        {
          type: 'divider',
          key: 'guide-div-style',
          label: 'Estilo da linha',
          i18nKey: 'guideLines.appearance',
          icon: 'tune',
          hidden: isOff,
        },
        {
          type: 'number',
          key: 'lineWidth',
          label: 'Espessura',
          i18nKey: 'guideLines.width',
          min: 0.25,
          max: 12,
          step: 0.25,
          unit: 'px',
          hidden: isOff,
        },
        {
          type: 'select',
          key: 'lineStyle',
          label: 'Traço',
          i18nKey: 'guideLines.style',
          hidden: isOff,
          options: [
            { value: 'solid',  label: 'Contínua',   i18nKey: 'guideLines.styleSolid' },
            { value: 'dashed', label: 'Tracejada',  i18nKey: 'guideLines.styleDashed' },
            { value: 'dotted', label: 'Pontilhada', i18nKey: 'guideLines.styleDotted' },
          ],
        },
        {
          type: 'color',
          key: 'lineColor',
          label: 'Cor da linha',
          i18nKey: 'guideLines.color',
          hidden: isOff,
        },
        ...(opts.includeAlbumControls
          ? ([
              {
                type: 'divider',
                key: 'guide-div-album',
                label: 'Adaptação dos slots',
                i18nKey: 'albumTool.guideAdaptSection',
                icon: 'dashboard_customize',
                hidden: isOff,
              },
              {
                type: 'toggle',
                key: 'adaptToGuides',
                label: 'Adaptar slots às linhas de grade',
                i18nKey: 'albumTool.guideAdaptSlots',
                hidden: isOff,
              },
              {
                type: 'content-align',
                key: 'guideAlign',
                label: 'Alinhamento dos slots',
                i18nKey: 'albumTool.guideAlignLabel',
                hidden: isAlignHidden,
              },
            ] as Section['fields'])
          : []),
      ],
    };

    const handleChange = (key: string, value: unknown): void => {
      const state = PropertyRenderer._readState(fakeEl);
      state[key] = value;
      fakeEl.dataset.ctState = JSON.stringify(state);

      const targetPages = opts.getPages();
      const nextCfg: Partial<PageGuideConfig> = {
        enabled: Boolean(state.enabled),
        exportable: state.exportable !== false,
        mode: state.mode === 'four' ? 'four' : 'box',
        topMm: _num(String(state.topMm), 10, 0, 200),
        rightMm: _num(String(state.rightMm), 10, 0, 200),
        bottomMm: _num(String(state.bottomMm), 10, 0, 200),
        leftMm: _num(String(state.leftMm), 10, 0, 200),
        lineWidth: _num(String(state.lineWidth), 1, 0.25, 12),
        lineStyle:
          state.lineStyle === 'solid' || state.lineStyle === 'dotted' ? state.lineStyle : 'dashed',
        lineColor: String(state.lineColor || '#e11d48'),
      };
      const nextAlbum: Partial<AlbumGuideState> = {
        adaptToGuides: state.adaptToGuides !== false,
        guideAlign: this.normalizeAlign(String(state.guideAlign || 'center-center')),
      };

      for (const page of targetPages) {
        this.writeConfig(page, nextCfg);
        if (opts.includeAlbumControls) {
          this.writeAlbumGuideState(page, nextAlbum);
        }
        this.renderLiveOverlay(page);
      }

      PropertyRenderer.renderSectionFields(opts.container, section, fakeEl, handleChange);
      if (targetPages[0]) {
        opts.onChange?.(this.readConfig(targetPages[0]), this.readAlbumGuideState(targetPages[0]));
      }
    };

    opts.container.innerHTML = '';
    PropertyRenderer.renderSectionFields(opts.container, section, fakeEl, handleChange);
  }
}
