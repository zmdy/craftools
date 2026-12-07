import { CropMarks } from './CropMarks.js';
import { I18n } from '../settings/Translations.js';

I18n.addTranslations('guideLines', {
  'pt-br': {
    tabTitle: 'Linha de Grade',
    enable: 'Ativar linha de grade',
    exportable: 'Incluir na exportação',
    exportableHint: 'Exporta as linhas no PDF, SVG, Imagem e Agenda',
    mode: 'Formato da grade',
    modeBox: 'Linha única (retângulo)',
    modeFour: '4 linhas (cruzadas)',
    margins: 'Distância das bordas (mm)',
    top: 'Superior',
    bottom: 'Inferior',
    left: 'Esquerda',
    right: 'Direita',
    appearance: 'Estilo da linha',
    width: 'Espessura (px)',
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
    exportableHint: 'Exports the lines to PDF, SVG, Image and Planner',
    mode: 'Grid shape',
    modeBox: 'Single line (rectangle)',
    modeFour: '4 lines (intersecting)',
    margins: 'Edge offsets (mm)',
    top: 'Top',
    bottom: 'Bottom',
    left: 'Left',
    right: 'Right',
    appearance: 'Line style',
    width: 'Width (px)',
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
    exportableHint: 'Exporta las líneas en PDF, SVG, Imagen y Agenda',
    mode: 'Formato de guía',
    modeBox: 'Línea única (rectángulo)',
    modeFour: '4 líneas (cruzadas)',
    margins: 'Distancia de los bordes (mm)',
    top: 'Superior',
    bottom: 'Inferior',
    left: 'Izquierda',
    right: 'Derecha',
    appearance: 'Estilo de línea',
    width: 'Grosor (px)',
    style: 'Trazo',
    styleSolid: 'Continua',
    styleDashed: 'Discontinua',
    styleDotted: 'Punteada',
    color: 'Color de línea',
  },
});

export type GuideLinesMode = 'box' | 'four';
export type GuideLineStyle = 'solid' | 'dashed' | 'dotted';
export type GuideAlign =
  | 'top-left' | 'top-center' | 'top-right'
  | 'center-left' | 'center-center' | 'center-right'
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

export interface GuideSectionBindOptions {
  panelRoot: HTMLElement;
  getPages: () => HTMLElement[];
  onChange?: (cfg: PageGuideConfig) => void;
  idPrefix?: string;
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

const VALID_ALIGNS: readonly GuideAlign[] = [
  'top-left', 'top-center', 'top-right',
  'center-left', 'center-center', 'center-right',
  'bottom-left', 'bottom-center', 'bottom-right',
];

function _num(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function _t(key: string, fallback: string): string {
  const val = I18n.t(key);
  return val && val !== key ? val : fallback;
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

function _splitAlign(align: GuideAlign): { v: 'start' | 'center' | 'end'; h: 'start' | 'center' | 'end' } {
  const [vRaw, hRaw] = align.split('-') as ['top' | 'center' | 'bottom', 'left' | 'center' | 'right'];
  const v = vRaw === 'top' ? 'start' : (vRaw === 'bottom' ? 'end' : 'center');
  const h = hRaw === 'left' ? 'start' : (hRaw === 'right' ? 'end' : 'center');
  return { v, h };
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

  static normalizeAlign(raw?: string | null): GuideAlign {
    if (raw && (VALID_ALIGNS as readonly string[]).includes(raw)) {
      return raw as GuideAlign;
    }
    return 'center-center';
  }

  static toCssAlign(align: GuideAlign): { justifyContent: 'start' | 'center' | 'end'; alignContent: 'start' | 'center' | 'end' } {
    const { v, h } = _splitAlign(align);
    return { justifyContent: h, alignContent: v };
  }

  static computeAlignedOffset(
    containerW: number,
    containerH: number,
    contentW: number,
    contentH: number,
    align: GuideAlign,
  ): { dx: number; dy: number } {
    const { v, h } = _splitAlign(align);
    const freeX = Math.max(0, containerW - contentW);
    const freeY = Math.max(0, containerH - contentH);
    const dx = h === 'start' ? 0 : (h === 'end' ? freeX : freeX / 2);
    const dy = v === 'start' ? 0 : (v === 'end' ? freeY : freeY / 2);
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
    if (!merged.enabled) {
      d.pageGuideEnabled = 'false';
    } else {
      d.pageGuideEnabled = 'true';
    }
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

  static renderSectionHtml(cfg: PageGuideConfig, idPrefix = 'ct-guide'): string {
    const p = idPrefix;
    const isFour = cfg.mode === 'four';
    const colors = [
      '#e11d48', '#111827', '#2563eb', '#16a34a',
      '#d97706', '#7c3aed', '#0891b2', '#ffffff',
    ];

    const lblEnable = _t('guideLines.enable', 'Ativar linha de grade');
    const lblExport = _t('guideLines.exportable', 'Incluir na exportação');
    const lblExportHint = _t('guideLines.exportableHint', 'Exporta as linhas no PDF, SVG, Imagem e Agenda');
    const lblMode = _t('guideLines.mode', 'Formato da grade');
    const lblModeBox = _t('guideLines.modeBox', 'Linha única (retângulo)');
    const lblModeFour = _t('guideLines.modeFour', '4 linhas (cruzadas)');
    const lblMargins = _t('guideLines.margins', 'Distância das bordas (mm)');
    const lblTop = _t('guideLines.top', 'Superior');
    const lblBottom = _t('guideLines.bottom', 'Inferior');
    const lblLeft = _t('guideLines.left', 'Esquerda');
    const lblRight = _t('guideLines.right', 'Direita');
    const lblAppearance = _t('guideLines.appearance', 'Estilo da linha');
    const lblWidth = _t('guideLines.width', 'Espessura (px)');
    const lblStyle = _t('guideLines.style', 'Traço');
    const lblSolid = _t('guideLines.styleSolid', 'Contínua');
    const lblDashed = _t('guideLines.styleDashed', 'Tracejada');
    const lblDotted = _t('guideLines.styleDotted', 'Pontilhada');
    const lblColor = _t('guideLines.color', 'Cor da linha');

    return `
      <div class="ct-field ct-field--block">
        <div class="craftools-toggle-row" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span class="craftools-label" style="margin:0;">${lblEnable}</span>
          <label class="ct-toggle">
            <input type="checkbox" id="${p}-enabled" ${cfg.enabled ? 'checked' : ''}>
            <span class="ct-toggle-track"></span>
          </label>
        </div>
      </div>

      <div id="${p}-body" style="display:${cfg.enabled ? 'block' : 'none'};">
        <div class="ct-field ct-field--block">
          <div class="craftools-toggle-row" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div>
              <span class="craftools-label" style="margin:0;">${lblExport}</span>
              <div class="ct-hint" style="margin-top:2px;">${lblExportHint}</div>
            </div>
            <label class="ct-toggle">
              <input type="checkbox" id="${p}-exportable" ${cfg.exportable ? 'checked' : ''}>
              <span class="ct-toggle-track"></span>
            </label>
          </div>
        </div>

        <div class="ct-field ct-field--block">
          <label class="craftools-label">${lblMode}</label>
          <div class="ct-seg" style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
            <button type="button" class="ct-seg-btn ${!isFour ? 'active' : ''}" data-guide-mode="box" style="font-size:11px;padding:6px 4px;">
              <span class="material-icons" style="font-size:14px;vertical-align:middle;">crop_square</span>
              <span>${lblModeBox}</span>
            </button>
            <button type="button" class="ct-seg-btn ${isFour ? 'active' : ''}" data-guide-mode="four" style="font-size:11px;padding:6px 4px;">
              <span class="material-icons" style="font-size:14px;vertical-align:middle;">grid_on</span>
              <span>${lblModeFour}</span>
            </button>
          </div>
        </div>

        <div class="ct-field ct-field--block">
          <label class="craftools-label">${lblMargins}</label>
          <div class="ct-field-grid4" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">
            <div>
              <label class="ct-hint" for="${p}-top">${lblTop}</label>
              <input type="number" id="${p}-top" class="craftools-input" min="0" max="200" step="0.5" value="${cfg.topMm}">
            </div>
            <div>
              <label class="ct-hint" for="${p}-right">${lblRight}</label>
              <input type="number" id="${p}-right" class="craftools-input" min="0" max="200" step="0.5" value="${cfg.rightMm}">
            </div>
            <div>
              <label class="ct-hint" for="${p}-bottom">${lblBottom}</label>
              <input type="number" id="${p}-bottom" class="craftools-input" min="0" max="200" step="0.5" value="${cfg.bottomMm}">
            </div>
            <div>
              <label class="ct-hint" for="${p}-left">${lblLeft}</label>
              <input type="number" id="${p}-left" class="craftools-input" min="0" max="200" step="0.5" value="${cfg.leftMm}">
            </div>
          </div>
        </div>

        <div class="ct-field ct-field--block">
          <label class="craftools-label">${lblAppearance}</label>
          <div class="ct-field-grid2">
            <div>
              <label class="ct-hint" for="${p}-width">${lblWidth}</label>
              <input type="number" id="${p}-width" class="craftools-input" min="0.25" max="12" step="0.25" value="${cfg.lineWidth}">
            </div>
            <div>
              <label class="ct-hint" for="${p}-style">${lblStyle}</label>
              <select id="${p}-style" class="craftools-select">
                <option value="solid" ${cfg.lineStyle === 'solid' ? 'selected' : ''}>${lblSolid}</option>
                <option value="dashed" ${cfg.lineStyle === 'dashed' ? 'selected' : ''}>${lblDashed}</option>
                <option value="dotted" ${cfg.lineStyle === 'dotted' ? 'selected' : ''}>${lblDotted}</option>
              </select>
            </div>
          </div>
        </div>

        <div class="ct-field ct-field--block">
          <label class="craftools-label">${lblColor}</label>
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
            ${colors.map(c => `
              <button type="button"
                class="ct-guide-color-swatch ${cfg.lineColor.toLowerCase() === c ? 'active' : ''}"
                data-guide-color="${c}"
                title="${c}"
                style="width:20px;height:20px;border-radius:4px;background:${c};border:${c === '#ffffff' ? '1px solid #cbd5e1' : '1px solid rgba(0,0,0,0.18)'};cursor:pointer;outline:${cfg.lineColor.toLowerCase() === c ? '2px solid #ff6b00' : 'none'};outline-offset:1px;">
              </button>
            `).join('')}
            <input type="color" id="${p}-color" value="${_escapeAttr(cfg.lineColor)}"
              style="width:26px;height:22px;padding:0;border:1px solid #cbd5e1;border-radius:4px;background:transparent;cursor:pointer;">
          </div>
        </div>
      </div>
    `;
  }

  static bindSectionEvents(opts: GuideSectionBindOptions): void {
    const p = opts.idPrefix || 'ct-guide';
    const root = opts.panelRoot;

    const chkEnabled = root.querySelector<HTMLInputElement>(`#${p}-enabled`);
    const bodyEl = root.querySelector<HTMLElement>(`#${p}-body`);
    const chkExport = root.querySelector<HTMLInputElement>(`#${p}-exportable`);
    const modeBtns = root.querySelectorAll<HTMLButtonElement>(`[data-guide-mode]`);
    const inpTop = root.querySelector<HTMLInputElement>(`#${p}-top`);
    const inpRight = root.querySelector<HTMLInputElement>(`#${p}-right`);
    const inpBottom = root.querySelector<HTMLInputElement>(`#${p}-bottom`);
    const inpLeft = root.querySelector<HTMLInputElement>(`#${p}-left`);
    const inpWidth = root.querySelector<HTMLInputElement>(`#${p}-width`);
    const selStyle = root.querySelector<HTMLSelectElement>(`#${p}-style`);
    const inpColor = root.querySelector<HTMLInputElement>(`#${p}-color`);
    const swatches = root.querySelectorAll<HTMLButtonElement>(`[data-guide-color]`);

    if (!chkEnabled) return;

    const readFromUI = (base: PageGuideConfig): PageGuideConfig => {
      const activeModeBtn = root.querySelector<HTMLButtonElement>(`[data-guide-mode].active`);
      const mode: GuideLinesMode = activeModeBtn?.dataset.guideMode === 'four' ? 'four' : 'box';
      const styleRaw = selStyle?.value;
      const lineStyle: GuideLineStyle =
        styleRaw === 'solid' || styleRaw === 'dotted' ? styleRaw : 'dashed';

      return {
        enabled: !!chkEnabled.checked,
        exportable: chkExport ? !!chkExport.checked : base.exportable,
        mode,
        topMm: _num(inpTop?.value, base.topMm, 0, 200),
        rightMm: _num(inpRight?.value, base.rightMm, 0, 200),
        bottomMm: _num(inpBottom?.value, base.bottomMm, 0, 200),
        leftMm: _num(inpLeft?.value, base.leftMm, 0, 200),
        lineWidth: _num(inpWidth?.value, base.lineWidth, 0.25, 12),
        lineStyle,
        lineColor: inpColor?.value || base.lineColor,
      };
    };

    const syncSwatches = (color: string): void => {
      const low = color.toLowerCase();
      swatches.forEach(sw => {
        const match = (sw.dataset.guideColor || '').toLowerCase() === low;
        sw.classList.toggle('active', match);
        sw.style.outline = match ? '2px solid #ff6b00' : 'none';
      });
    };

    const commit = (): void => {
      const pages = opts.getPages();
      if (!pages.length) return;
      const nextCfg = readFromUI(this.readConfig(pages[0]));
      if (bodyEl) bodyEl.style.display = nextCfg.enabled ? 'block' : 'none';
      for (const page of pages) {
        this.writeConfig(page, nextCfg);
        this.renderLiveOverlay(page);
      }
      opts.onChange?.(nextCfg);
    };

    chkEnabled.addEventListener('change', commit);
    chkExport?.addEventListener('change', commit);

    modeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        modeBtns.forEach(b => b.classList.toggle('active', b === btn));
        commit();
      });
    });

    [inpTop, inpRight, inpBottom, inpLeft, inpWidth].forEach(inp => {
      inp?.addEventListener('input', commit);
      inp?.addEventListener('change', commit);
    });

    selStyle?.addEventListener('change', commit);

    inpColor?.addEventListener('input', () => {
      syncSwatches(inpColor.value);
      commit();
    });

    swatches.forEach(sw => {
      sw.addEventListener('click', () => {
        const c = sw.dataset.guideColor;
        if (!c) return;
        if (inpColor) inpColor.value = c;
        syncSwatches(c);
        commit();
      });
    });
  }
}
