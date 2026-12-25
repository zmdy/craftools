/**
 * PhotoMaskTool.ts — "Foto em Forma" (Shape Photo & Cut-Ready Mask Tool)
 *
 * Wraps any photo inside:
 *   1. Procedural vector shapes (heart, star, circle, seal/badge, flower, shield, etc.)
 *   2. Any of the 360+ CC0 sticker/frame/badge SVGs via ShapeBrowserUI
 *   3. Interlocking jigsaw puzzle grids (with preview separation & watertight cut curves)
 *
 * Generates exact physical-millimeter SVG cut files directly (single photo or
 * full page via CricutCutSvgExport). Preview dashed cut guides are stripped
 * automatically when exporting PNG / JPG / PDF via ExportNormalizer.
 */

import { BaseTool } from '../BaseTool.js';
import { PanelShell } from '../../utils/PanelShell.js';
import { ToolRegistry } from '../../utils/ToolRegistry.js';
import { PropertyRenderer } from '../../utils/PropertyRenderer.js';
import { zIndexSection } from '../../utils/CommonSchema.js';
import {
  DEFAULT_PHOTO_MASK_META,
  MASK_SHAPE_TYPES,
  buildProceduralShapePath,
  renderPhotoMaskSvg,
  buildCutSvgFragmentMm,
  type MaskShapeType,
  type PhotoMaskMeta,
} from '../../utils/PhotoMaskEngine.js';
import { findShapeAsset, loadAssetSvgText } from '../../utils/ShapeAssetLoader.js';
import { renderShapeBrowser } from '../../utils/ShapeBrowserUI.js';
import { CricutCutSvgExport } from '../../utils/CricutCutSvgExport.js';
import { PhotoPanZoomController } from '../../utils/PhotoPanZoomController.js';
import { Notify } from '../../utils/Notify.js';
import { I18n } from '../../settings/Translations.js';
import { ProjectMetaStore } from '../../utils/ProjectMetaStore.js';
import type { PropertySchema } from '../../types/PropertySchema.js';
import '../shape/ShapeTool_Translations.js';
import './PhotoMaskTool_Translations.js';

const t = (key: string): string => I18n.t(`photoMaskTool.${key}`);

const SHAPE_LABEL_KEY: Record<MaskShapeType, string> = {
  heart: 'shapeHeart',
  star: 'shapeStar',
  circle: 'shapeCircle',
  roundedRect: 'shapeRoundedRect',
  polygon: 'shapePolygon',
  flower: 'shapeFlower',
  badge: 'shapeBadge',
  shield: 'shapeShield',
  diamond: 'shapeDiamond',
  cloud: 'shapeCloud',
  blob: 'shapeBlob',
  speechBubble: 'shapeSpeechBubble',
  cross: 'shapeCross',
};

type MaskElement = HTMLElement & {
  _craftoolsMeta?: PhotoMaskMeta;
  contentArea?: HTMLElement;
  _pmUid?: string;
  _pmBound?: boolean;
  _pmLastSizeKey?: string;
};

let uidCounter = 1;

function getUid(el: MaskElement): string {
  if (!el._pmUid) el._pmUid = `${Date.now().toString(36)}-${uidCounter++}`;
  return el._pmUid;
}

function getMeta(el: HTMLElement): PhotoMaskMeta {
  const m = (el as MaskElement)._craftoolsMeta;
  return { ...DEFAULT_PHOTO_MASK_META, ...(m ?? {}) };
}

function setMeta(el: HTMLElement, patch: Partial<PhotoMaskMeta>): PhotoMaskMeta {
  const next = { ...getMeta(el), ...patch };
  (el as MaskElement)._craftoolsMeta = next;
  // Mirror to dataset.ctState so cloneNode()-based export pipelines
  // (ExportNormalizer / ImageExport / PdfVectorExport) always see current mask state.
  el.dataset.ctState = JSON.stringify(next);
  return next;
}

function readElementPxSize(el: HTMLElement): { w: number; h: number } {
  const wAttr = parseFloat(el.getAttribute('w') || '');
  const hAttr = parseFloat(el.getAttribute('h') || '');
  const rect = el.getBoundingClientRect();
  const w = Number.isFinite(wAttr) && wAttr > 0 ? wAttr : (rect.width > 0 ? rect.width : 240);
  const h = Number.isFinite(hAttr) && hAttr > 0 ? hAttr : (rect.height > 0 ? rect.height : 240);
  return { w, h };
}

function readElementMmSize(el: HTMLElement): { wMm: number; hMm: number } {
  const { w, h } = readElementPxSize(el);
  return {
    wMm: CricutCutSvgExport.cssLengthToMm(el.getAttribute('w'), (w * 25.4) / 96),
    hMm: CricutCutSvgExport.cssLengthToMm(el.getAttribute('h'), (h * 25.4) / 96),
  };
}

function promptFileUpload(onDataUrl: (dataUrl: string) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const dataUrl = typeof ev.target?.result === 'string' ? ev.target.result : '';
      if (dataUrl) onDataUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  });
  document.body.appendChild(input);
  input.click();
  setTimeout(() => input.remove(), 1000);
}

export class PhotoMaskTool extends BaseTool {
  /** Shared raw SVG cache (also read by CricutCutSvgExport / ExportNormalizer). */
  static readonly assetSvgCache = new Map<string, string>();

  static createElement(_type: string, _editor?: unknown): HTMLElement {
    const el = document.createElement('craftools-element') as MaskElement;
    el.setAttribute('x', '50');
    el.setAttribute('y', '50');
    el.setAttribute('w', '240');
    el.setAttribute('h', '240');
    el.setAttribute('data-craftool', 'photomask');

    el._craftoolsMeta = { ...DEFAULT_PHOTO_MASK_META };
    el.dataset.ctState = JSON.stringify(el._craftoolsMeta);
    PhotoMaskTool.renderElement(el);
    PhotoMaskTool.bindInteractions(el);

    const ensureConnected = (): void => {
      if (el.contentArea) {
        PhotoMaskTool.bindInteractions(el);
        PhotoMaskTool.renderElement(el);
      } else {
        requestAnimationFrame(ensureConnected);
      }
    };
    ensureConnected();

    return el;
  }

  /** Wires drag-and-drop photo replacement + shared Album-style pan/zoom/rotate shortcuts. */
  static bindInteractions(el: MaskElement): void {
    if (!el._pmBound) {
      el._pmBound = true;

      el.addEventListener('dragover', (e: DragEvent) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          e.stopPropagation();
        }
      });

      el.addEventListener('drop', (e: DragEvent) => {
        const file = e.dataTransfer?.files?.[0];
        if (!file || !file.type.startsWith('image/')) return;
        e.preventDefault();
        e.stopPropagation();
        const reader = new FileReader();
        reader.onload = ev => {
          const dataUrl = typeof ev.target?.result === 'string' ? ev.target.result : '';
          if (!dataUrl) return;
          setMeta(el, { src: dataUrl, originalSrc: dataUrl });
          PhotoMaskTool.renderElement(el);
          PhotoMaskTool._syncFromDOM(el);
        };
        reader.readAsDataURL(file);
      });

      // If no photo yet, double-click opens upload dialog immediately;
      // Ctrl/Cmd+double-click always replaces photo.
      el.addEventListener('dblclick', (e: MouseEvent) => {
        const hasPhoto = !!getMeta(el).src;
        if (!hasPhoto || e.ctrlKey || e.metaKey) {
          e.stopPropagation();
          promptFileUpload(dataUrl => {
            setMeta(el, { src: dataUrl, originalSrc: dataUrl });
            PhotoMaskTool.renderElement(el);
            PhotoMaskTool._syncFromDOM(el);
          });
        }
      });

      // Re-render SVG viewBox when element is resized so puzzle proportions and
      // dashed cut-guide remain exact.
      el.addEventListener('craftools-element-change', () => {
        const { w, h } = readElementPxSize(el);
        const sizeKey = `${Math.round(w)}x${Math.round(h)}`;
        if (el._pmLastSizeKey !== sizeKey) {
          PhotoMaskTool.renderElement(el);
        }
      });
    }

    // Shared pan/zoom/rotate controller (same shortcuts as Album photo slots!)
    // Attached once contentArea exists (idempotent via _ctPanZoomBound).
    if (el.contentArea) {
      let initPosX = 0;
      let initPosY = 0;

      const syncLive = (): void => {
        PhotoMaskTool.renderElement(el);
        // Sync open panel slider values smoothly without tearing down DOM
        const body = PanelShell.getBody();
        if (body && el.classList.contains('craftools-selected')) {
          PropertyRenderer.render(body, PhotoMaskTool.getPropertySchema(el), el, (k, v) => {
            PhotoMaskTool._applyProperty(el, k, v);
          });
        }
      };

      const screenPxToPct = (dxPx: number, dyPx: number): { dPctX: number; dPctY: number } => {
        const rect = el.getBoundingClientRect();
        const w = Math.max(20, rect.width || readElementPxSize(el).w);
        const h = Math.max(20, rect.height || readElementPxSize(el).h);
        return { dPctX: (dxPx / w) * 100, dPctY: (dyPx / h) * 100 };
      };

      PhotoPanZoomController.attach(el, {
        allowOverflow: true,
        canInteract: () => !!getMeta(el).src,
        onPanStart: () => {
          const m = getMeta(el);
          initPosX = m.posX ?? 0;
          initPosY = m.posY ?? 0;
        },
        onPanMove: (dxPx, dyPx) => {
          const { dPctX, dPctY } = screenPxToPct(dxPx, dyPx);
          const nextX = Math.max(-100, Math.min(100, Math.round(initPosX + dPctX)));
          const nextY = Math.max(-100, Math.min(100, Math.round(initPosY + dPctY)));
          setMeta(el, { posX: nextX, posY: nextY });
          syncLive();
        },
        onNudge: (dxPx, dyPx) => {
          const m = getMeta(el);
          const nextX = Math.max(-100, Math.min(100, (m.posX ?? 0) + Math.sign(dxPx) * (Math.abs(dxPx) >= 10 ? 5 : 1)));
          const nextY = Math.max(-100, Math.min(100, (m.posY ?? 0) + Math.sign(dyPx) * (Math.abs(dyPx) >= 10 ? 5 : 1)));
          setMeta(el, { posX: nextX, posY: nextY });
          syncLive();
        },
        onZoom: (delta) => {
          const m = getMeta(el);
          const nextZoom = parseFloat(Math.max(1, Math.min(4, (m.zoom ?? 1) + delta)).toFixed(2));
          setMeta(el, { zoom: nextZoom });
          syncLive();
        },
        onRotate: (deltaDeg) => {
          const m = getMeta(el);
          let nextRot = (m.imgRotation ?? 0) + deltaDeg;
          if (nextRot > 180) nextRot -= 360;
          if (nextRot < -180) nextRot += 360;
          setMeta(el, { imgRotation: Math.round(nextRot) });
          syncLive();
        },
        onReset: () => {
          setMeta(el, { posX: 0, posY: 0, zoom: 1, imgRotation: 0 });
          syncLive();
        },
        hintText: 'Scroll: zoom · Ctrl+Scroll: girar · Setas: mover · 0: reset · Esc: sair',
      });
    }
  }

  /** Ensures raw SVG text for an asset-based mask is cached, then re-renders. */
  static async ensureAssetLoaded(assetId: string): Promise<string | null> {
    if (PhotoMaskTool.assetSvgCache.has(assetId)) return PhotoMaskTool.assetSvgCache.get(assetId)!;
    const asset = findShapeAsset(assetId);
    if (!asset) return null;
    try {
      const raw = await loadAssetSvgText(asset.url);
      PhotoMaskTool.assetSvgCache.set(assetId, raw);
      return raw;
    } catch (err) {
      console.warn('[PhotoMaskTool] Failed to load mask asset:', assetId, err);
      return null;
    }
  }

  /** Renders (or re-renders) the live inline SVG inside the element's contentArea. */
  static renderElement(el: MaskElement): void {
    const meta = getMeta(el);
    const target = el.contentArea ?? el;
    const { w, h } = readElementPxSize(el);
    el._pmLastSizeKey = `${Math.round(w)}x${Math.round(h)}`;
    const { wMm, hMm } = readElementMmSize(el);
    const assetRawSvg = meta.maskSource === 'asset' && meta.assetId
      ? PhotoMaskTool.assetSvgCache.get(meta.assetId)
      : undefined;

    if (meta.maskSource === 'asset' && meta.assetId && !assetRawSvg) {
      void PhotoMaskTool.ensureAssetLoaded(meta.assetId).then(loaded => {
        if (loaded && el.isConnected) {
          PhotoMaskTool.renderElement(el);
        }
      });
    }

    target.innerHTML = renderPhotoMaskSvg(meta, w, h, getUid(el), {
      assetRawSvg,
      widthMm: wMm,
      heightMm: hMm,
    });
    target.style.overflow = 'visible';
  }

  /** Exports a standalone physical-mm cut SVG just for this single PhotoMask element. */
  static async exportSingleCutSvg(el: HTMLElement): Promise<void> {
    const meta = getMeta(el);
    const { wMm, hMm } = readElementMmSize(el);
    const marginMm = 10;
    const extraOffset = Math.max(0, Number(meta.cutOffsetMm ?? 0));
    const pad = marginMm + extraOffset;
    const sheetW = wMm + pad * 2;
    const sheetH = hMm + pad * 2;

    let assetRawSvg: string | undefined;
    if (meta.maskSource === 'asset' && meta.assetId) {
      assetRawSvg = (await PhotoMaskTool.ensureAssetLoaded(meta.assetId)) ?? undefined;
    }

    const r = (n: number) => Number(n.toFixed(3)).toString();
    const frag = buildCutSvgFragmentMm(meta, pad, pad, wMm, hMm, undefined, 'corte-foto-1', assetRawSvg);
    const svgText = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<svg xmlns="http://www.w3.org/2000/svg" width="${r(sheetW)}mm" height="${r(sheetH)}mm" viewBox="0 0 ${r(sheetW)} ${r(sheetH)}">`,
      '  <!-- CrafTools: SVG de Corte (Foto em Forma) -->',
      '  <g id="folha-guia">',
      `    <rect id="moldura-guia-${r(sheetW)}x${r(sheetH)}mm" x="0" y="0" width="${r(sheetW)}" height="${r(sheetH)}" fill="none" stroke="#ef4444" stroke-width="0.25"/>`,
      '  </g>',
      '  <g id="cortes">',
      frag,
      '  </g>',
      '</svg>',
      '',
    ].join('\n');

    const title = (ProjectMetaStore.get().title?.trim() || 'craftools')
      .replace(/[^\w\-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'craftools';
    const suffix = meta.maskSource === 'puzzle'
      ? `quebracabeca_${meta.puzzleRows}x${meta.puzzleCols}`
      : (meta.maskSource === 'asset' ? 'sticker' : meta.shapeType);

    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}_corte_${suffix}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    Notify.toast(t('cutSvgExported'), 'success');
  }

  /** Opens the shared Doory-style shape/sticker browser to pick an asset mask. */
  static renderMaskAssetPicker(container: HTMLElement, element: HTMLElement): void {
    const meta = getMeta(element);
    const s = (k: string) => I18n.t(`shapeTool.${k}`);
    PanelShell.setTitle(t('pickerTitle'));
    renderShapeBrowser(container, {
      storageKey: 'craftools-photomask-asset-filter',
      defaultCollection: 'frames-badges',
      defaultSubcollection: 'badges',
      activeAssetId: meta.maskSource === 'asset' ? (meta.assetId || null) : null,
      onSelectAsset: async (asset) => {
        setMeta(element, { maskSource: 'asset', assetId: asset.id });
        await PhotoMaskTool.ensureAssetLoaded(asset.id);
        PhotoMaskTool.renderElement(element as MaskElement);
        PhotoMaskTool._syncFromDOM(element);
        const panelBody = PanelShell.getBody();
        if (panelBody) {
          panelBody.innerHTML = '';
          PanelShell.setTitle(t('panelTitle'));
          PhotoMaskTool.renderPropertiesPanel(panelBody, element);
        }
      },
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

  // ── Schema-driven properties panel ────────────────────────────────────────

  protected static _syncFromDOM(element: HTMLElement): void {
    const m = getMeta(element);
    PhotoMaskTool.bindInteractions(element as MaskElement);
    element.dataset.ctState = JSON.stringify({
      ...m,
      zIndex: parseInt(element.style.zIndex || '1', 10) || 1,
    });
  }

  private static _refreshPanel(element: HTMLElement): void {
    const panelBody = PanelShell.getBody();
    if (!panelBody) return;
    panelBody.innerHTML = '';
    PanelShell.setTitle(t('panelTitle'));
    PhotoMaskTool.renderPropertiesPanel(panelBody, element);
  }

  static override getPropertySchema(element?: HTMLElement): PropertySchema {
    const isShape = (el: HTMLElement) => getMeta(el).maskSource === 'shape';
    const isAsset = (el: HTMLElement) => getMeta(el).maskSource === 'asset';
    const isPuzzle = (el: HTMLElement) => getMeta(el).maskSource === 'puzzle';
    void element;

    return [
      {
        section: t('sectionImage'),
        icon: 'photo',
        defaultOpen: true,
        fields: [
          { key: 'src', type: 'image-upload', label: t('imageUpload') },
          {
            key: 'objectFit',
            type: 'pill-group',
            label: t('objectFit'),
            options: [
              { value: 'cover', label: t('fitCover') },
              { value: 'contain', label: t('fitContain') },
            ],
          },
          { key: 'zoom', type: 'slider', label: t('zoom'), min: 1, max: 4, step: 0.05 },
          { key: 'posX', type: 'slider', label: t('posX'), min: -100, max: 100, step: 1 },
          { key: 'posY', type: 'slider', label: t('posY'), min: -100, max: 100, step: 1 },
          { key: 'imgRotation', type: 'slider', label: t('imgRotation'), min: -180, max: 180, step: 1 },
          { key: 'flipH', type: 'toggle', label: t('flipH') },
          { key: 'flipV', type: 'toggle', label: t('flipV') },
        ],
      },
      {
        section: t('sectionMask'),
        icon: 'interests',
        defaultOpen: true,
        fields: [
          {
            key: 'maskSource',
            type: 'pill-group',
            label: t('maskSource'),
            options: [
              { value: 'shape', label: t('srcShape') },
              { value: 'asset', label: t('srcAsset') },
              { value: 'puzzle', label: t('srcPuzzle') },
            ],
          },
          {
            key: '_shapeGrid',
            type: 'custom',
            hidden: (el) => !isShape(el),
            render(el, onChange) {
              const wrap = document.createElement('div');
              wrap.style.cssText = 'display:grid;grid-template-columns:repeat(5,1fr);gap:6px;padding:4px 0;';
              const current = getMeta(el).shapeType;
              wrap.innerHTML = MASK_SHAPE_TYPES.map(st => {
                const active = st === current;
                const pathD = buildProceduralShapePath({ shapeType: st, points: st === 'badge' ? 12 : 5, innerRatio: st === 'badge' ? 0.86 : 0.45, sides: 6, petals: 6, cornerRadius: 16 });
                return `<button type="button" data-pm-shape="${st}" title="${t(SHAPE_LABEL_KEY[st])}" style="
                  aspect-ratio:1;padding:6px;border-radius:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;
                  border:1.5px solid ${active ? 'var(--accent,#f97316)' : 'var(--border)'};
                  background:${active ? 'rgba(249,115,22,0.12)' : 'var(--bg-input)'};
                  transition:all 0.12s;">
                  <svg viewBox="0 0 100 100" style="width:100%;height:100%;pointer-events:none;">
                    <path d="${pathD}" fill="${active ? 'var(--accent,#f97316)' : 'var(--text-secondary,#64748b)'}"/>
                  </svg>
                </button>`;
              }).join('');
              wrap.addEventListener('click', (e: Event) => {
                const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pm-shape]');
                if (!btn) return;
                const st = btn.dataset.pmShape as MaskShapeType;
                if (st === 'badge') {
                  setMeta(el, { points: 12, innerRatio: 0.86 });
                } else if (st === 'star') {
                  setMeta(el, { points: 5, innerRatio: 0.45 });
                }
                onChange(st);
                PhotoMaskTool._applyProperty(el, 'shapeType', st);
                PhotoMaskTool._refreshPanel(el);
              });
              return wrap;
            },
          },
          { key: 'points', type: 'slider', label: t('points'), min: 4, max: 20, step: 1, hidden: (el) => !isShape(el) || (getMeta(el).shapeType !== 'star' && getMeta(el).shapeType !== 'badge') },
          { key: 'innerRatio', type: 'slider', label: t('innerRatio'), min: 0.2, max: 0.92, step: 0.02, hidden: (el) => !isShape(el) || (getMeta(el).shapeType !== 'star' && getMeta(el).shapeType !== 'badge') },
          { key: 'sides', type: 'slider', label: t('sides'), min: 3, max: 12, step: 1, hidden: (el) => !isShape(el) || getMeta(el).shapeType !== 'polygon' },
          { key: 'petals', type: 'slider', label: t('petals'), min: 4, max: 12, step: 1, hidden: (el) => !isShape(el) || getMeta(el).shapeType !== 'flower' },
          { key: 'cornerRadius', type: 'slider', label: t('cornerRadius'), min: 0, max: 46, step: 1, hidden: (el) => !isShape(el) || getMeta(el).shapeType !== 'roundedRect' },
          {
            key: '_newBlob',
            type: 'custom',
            hidden: (el) => !isShape(el) || getMeta(el).shapeType !== 'blob',
            render(el, onChange) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'craftools-pill';
              btn.style.cssText = 'width:100%;justify-content:center;gap:6px;';
              btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:15px;">casino</span>${t('newBlob')}`;
              btn.addEventListener('click', () => {
                const seed = Math.floor(Math.random() * 1e6);
                onChange(seed);
                PhotoMaskTool._applyProperty(el, 'blobSeed', seed);
              });
              return btn;
            },
          },
          {
            key: '_openAssetBrowser',
            type: 'custom',
            hidden: (el) => !isAsset(el),
            render(el) {
              const wrap = document.createElement('div');
              wrap.style.cssText = 'display:flex;align-items:center;gap:8px;padding:4px 0;';
              const cur = getMeta(el).assetId;
              const asset = cur ? findShapeAsset(cur) : null;
              wrap.innerHTML = `
                <div style="width:42px;height:42px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input);display:flex;align-items:center;justify-content:center;padding:5px;flex-shrink:0;">
                  ${asset ? `<img src="${asset.url}" alt="" style="width:100%;height:100%;object-fit:contain;">` : '<span class="material-symbols-outlined">category</span>'}
                </div>
                <button type="button" class="craftools-pill pm-open-browser" style="flex:1;justify-content:center;gap:6px;">
                  <span class="material-symbols-outlined" style="font-size:15px;">interests</span>${t('openBrowser')}
                </button>`;
              wrap.querySelector('.pm-open-browser')?.addEventListener('click', () => {
                const body = PanelShell.getBody();
                if (body) PhotoMaskTool.renderMaskAssetPicker(body, el);
              });
              return wrap;
            },
          },
          // Puzzle controls
          { key: 'puzzleRows', type: 'slider', label: t('puzzleRows'), min: 2, max: 6, step: 1, hidden: (el) => !isPuzzle(el) },
          { key: 'puzzleCols', type: 'slider', label: t('puzzleCols'), min: 2, max: 6, step: 1, hidden: (el) => !isPuzzle(el) },
          { key: 'puzzleTabSize', type: 'slider', label: t('puzzleTabSize'), min: 0.14, max: 0.28, step: 0.01, hidden: (el) => !isPuzzle(el) },
          { key: 'puzzleGap', type: 'slider', label: t('puzzleGap'), min: 0, max: 18, step: 1, hidden: (el) => !isPuzzle(el) },
          {
            key: 'puzzleCutMode',
            type: 'select',
            label: t('puzzleCutMode'),
            hidden: (el) => !isPuzzle(el),
            options: [
              { value: 'pieces', label: t('cutModePieces') },
              { value: 'single-line', label: t('cutModeSingle') },
            ],
          },
          {
            key: '_newPuzzleSeed',
            type: 'custom',
            hidden: (el) => !isPuzzle(el),
            render(el, onChange) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'craftools-pill';
              btn.style.cssText = 'width:100%;justify-content:center;gap:6px;';
              btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:15px;">shuffle</span>${t('newPuzzleSeed')}`;
              btn.addEventListener('click', () => {
                const seed = Math.floor(Math.random() * 1e6);
                onChange(seed);
                PhotoMaskTool._applyProperty(el, 'puzzleSeed', seed);
              });
              return btn;
            },
          },
        ],
      },
      {
        section: t('sectionFrame'),
        icon: 'content_cut',
        defaultOpen: true,
        fields: [
          { key: 'borderWidth', type: 'slider', label: t('borderWidth'), min: 0, max: 20, step: 0.5 },
          { key: 'borderColor', type: 'color', label: t('borderColor') },
          { key: 'bgColor', type: 'color', label: t('bgColor') },
          { key: 'showCutGuide', type: 'toggle', label: t('showCutGuide') },
          { key: 'cutOffsetMm', type: 'slider', label: t('cutOffsetMm'), min: -5, max: 10, step: 0.5, hidden: (el) => isPuzzle(el) },
          { key: 'cutGuideColor', type: 'color', label: t('cutGuideColor'), hidden: (el) => getMeta(el).showCutGuide === false },
          {
            key: '_exportButtons',
            type: 'custom',
            render(el) {
              const wrap = document.createElement('div');
              wrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding-top:6px;';
              wrap.innerHTML = `
                <button type="button" class="craftools-pill pm-exp-single" style="width:100%;justify-content:center;gap:6px;background:rgba(20,184,166,0.14);color:#14b8a6;border-color:rgba(20,184,166,0.35);font-weight:600;">
                  <span class="material-symbols-outlined" style="font-size:16px;">content_cut</span>${t('exportCutSvg')}
                </button>
                <button type="button" class="craftools-pill pm-exp-page" style="width:100%;justify-content:center;gap:6px;font-size:11px;">
                  <span class="material-symbols-outlined" style="font-size:14px;">file_download</span>${t('exportCutSvgPage')}
                </button>
                <p style="margin:2px 0 0;font-size:10px;color:var(--text-muted);line-height:1.35;">${t('dropPhotoHint')}</p>`;
              wrap.querySelector('.pm-exp-single')?.addEventListener('click', () => {
                void PhotoMaskTool.exportSingleCutSvg(el);
              });
              wrap.querySelector('.pm-exp-page')?.addEventListener('click', () => {
                const editor = el.closest('craftools-editor') as HTMLElement | null;
                const page = el.closest('.craftools-page') as HTMLElement | null;
                if (editor) {
                  void CricutCutSvgExport.exportAndDownload(editor, page ? [page] : undefined);
                }
              });
              return wrap;
            },
          },
        ],
      },
      zIndexSection(),
    ];
  }

  protected static _applyProperty(element: HTMLElement, key: string, value: unknown): void {
    PropertyRenderer.applyChange(element, key, value);
    if (key === 'zIndex') {
      element.style.zIndex = String(value);
      return;
    }

    const patch: Partial<PhotoMaskMeta> = { [key]: value } as Partial<PhotoMaskMeta>;
    if (key === 'src') {
      patch.originalSrc = String(value ?? '');
    }
    setMeta(element, patch);
    PhotoMaskTool.renderElement(element as MaskElement);

    // Structural changes (maskSource, showCutGuide) toggle conditional fields
    if (key === 'maskSource' || key === 'showCutGuide') {
      PhotoMaskTool._refreshPanel(element);
    }
  }
}

PhotoMaskTool.registeredKeys = ['photomask'];
ToolRegistry.register({
  key: 'photomask',
  label: 'photoMaskTool.panelTitle',
  icon: 'frame_person',
  tool: PhotoMaskTool,
  draggable: true,
  showInFooterNav: true,
  category: 'media',
});
