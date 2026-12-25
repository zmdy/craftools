/**
 * CricutCutSvgExport.ts
 *
 * Exports pure Basic-Cut SVG files matching the exact millimeter coordinates
 * of Album Grid cells (`.craftools-grid-cell`) or freeform page elements
 * (`craftools-element`) on `.craftools-page` elements.
 *
 * Designed for the Cricut "Jig / Mat Guide" workflow (no Print Then Cut
 * optical sensor marks needed):
 *  - Uses physical `mm` units (`width="Wmm" height="Hmm" viewBox="0 0 W H"`).
 *  - Includes a thin outer sheet-frame `<rect>` at `(0, 0, W, H)` so Cricut
 *    Design Space preserves exact page margins instead of trimming to the
 *    inner cut bounding box.
 *  - Groups all cut slots separately so the user can set the sheet frame to
 *    Guide (or hide it after positioning) and Attach the cut rectangles.
 */

import { CropMarks } from './CropMarks.js';
import { Notify } from './Notify.js';
import { I18n } from '../settings/Translations.js';
import { ProjectMetaStore } from './ProjectMetaStore.js';
import { buildCutSvgFragmentMm, DEFAULT_PHOTO_MASK_META, type PhotoMaskMeta } from './PhotoMaskEngine.js';
import { findShapeAsset, loadAssetSvgText } from './ShapeAssetLoader.js';

export interface CutRectMm {
  x: number;
  y: number;
  w: number;
  h: number;
  rx: number;
  ry: number;
  rotateDeg?: number;
}

export interface PageCutSpec {
  pageIndex: number;
  widthMm: number;
  heightMm: number;
  rects: CutRectMm[];
  /** Custom vector cut fragments (e.g. PhotoMaskTool shapes, stickers, jigsaw puzzles). */
  customFragments?: string[];
}

export class CricutCutSvgExport {
  static cssLengthToMm(value: string | undefined | null, fallbackMm = 0): number {
    if (!value) return fallbackMm;
    const v = value.trim();
    if (!v || v.endsWith('%')) return fallbackMm;
    const px = CropMarks.cssLengthToPx(v);
    return px > 0 ? (px * 25.4) / 96 : fallbackMm;
  }

  private static _round(n: number): string {
    return Number(n.toFixed(3)).toString();
  }

  /** Extracts exact cut rectangles/paths (in mm relative to page top-left) for a single page. */
  static extractPageCutSpec(
    pageEl: HTMLElement,
    pageIndex: number,
    assetSvgCache?: Map<string, string>,
  ): PageCutSpec | null {
    const widthMm = CricutCutSvgExport.cssLengthToMm(pageEl.style.width, 210);
    const heightMm = CricutCutSvgExport.cssLengthToMm(pageEl.style.minHeight, 297);
    if (!(widthMm > 0) || !(heightMm > 0)) return null;

    const pageRect = pageEl.getBoundingClientRect();
    const useDomRect = pageRect.width > 0 && pageRect.height > 0;
    const scaleX = useDomRect ? widthMm / pageRect.width : 25.4 / 96;
    const scaleY = useDomRect ? heightMm / pageRect.height : 25.4 / 96;

    const rects: CutRectMm[] = [];

    // 1. Prefer album grid cells when present
    const gridCells = [...pageEl.querySelectorAll<HTMLElement>('.craftools-grid-cell')];
    if (gridCells.length > 0) {
      for (const cell of gridCells) {
        const cr = cell.getBoundingClientRect();
        if (!(cr.width > 0) || !(cr.height > 0)) continue;
        const x = useDomRect ? (cr.left - pageRect.left) * scaleX : 0;
        const y = useDomRect ? (cr.top - pageRect.top) * scaleY : 0;
        const w = cr.width * scaleX;
        const h = cr.height * scaleY;
        const br = CricutCutSvgExport.cssLengthToMm(cell.style.borderRadius, 0);
        const clampedR = Math.max(0, Math.min(br, w / 2, h / 2));
        rects.push({ x, y, w, h, rx: clampedR, ry: clampedR });
      }
      return { pageIndex, widthMm, heightMm, rects };
    }

    // 2. Fallback: freeform <craftools-element> items on the page
    const elements = [...pageEl.querySelectorAll<HTMLElement>(':scope > craftools-element')];
    const customFragments: string[] = [];
    for (const el of elements) {
      const er = el.getBoundingClientRect();
      if (!(er.width > 0) || !(er.height > 0)) continue;
      const wAttr = CricutCutSvgExport.cssLengthToMm(el.getAttribute('w'), er.width * scaleX);
      const hAttr = CricutCutSvgExport.cssLengthToMm(el.getAttribute('h'), er.height * scaleY);
      const xAttr = CricutCutSvgExport.cssLengthToMm(el.getAttribute('x'), (er.left - pageRect.left) * scaleX);
      const yAttr = CricutCutSvgExport.cssLengthToMm(el.getAttribute('y'), (er.top - pageRect.top) * scaleY);
      const rAttr = parseFloat(el.getAttribute('r') || '') || 0;
      const meta = (el as HTMLElement & { _craftoolsMeta?: Record<string, unknown> })._craftoolsMeta;
      const rot = rAttr || (typeof meta?.rotation === 'number' ? meta.rotation : 0);

      // Exact vector cut paths for PhotoMaskTool ("Foto em Forma")
      if (el.getAttribute('data-craftool') === 'photomask') {
        let pmMeta: PhotoMaskMeta = { ...DEFAULT_PHOTO_MASK_META };
        if (meta) {
          pmMeta = { ...pmMeta, ...(meta as Partial<PhotoMaskMeta>) };
        } else if (el.dataset.ctState) {
          try { pmMeta = { ...pmMeta, ...JSON.parse(el.dataset.ctState) }; } catch { /* ignore */ }
        }
        const rawAsset = pmMeta.maskSource === 'asset' && pmMeta.assetId
          ? assetSvgCache?.get(pmMeta.assetId)
          : undefined;
        const frag = buildCutSvgFragmentMm(
          pmMeta,
          xAttr,
          yAttr,
          wAttr,
          hAttr,
          rot || undefined,
          `corte-foto-${customFragments.length + 1}`,
          rawAsset,
        );
        customFragments.push(frag);
        continue;
      }

      const br = typeof meta?.borderRadius === 'number' ? meta.borderRadius * (25.4 / 96) : 0;
      const clampedR = Math.max(0, Math.min(br, wAttr / 2, hAttr / 2));
      rects.push({
        x: xAttr,
        y: yAttr,
        w: wAttr,
        h: hAttr,
        rx: clampedR,
        ry: clampedR,
        rotateDeg: rot || undefined,
      });
    }

    return {
      pageIndex,
      widthMm,
      heightMm,
      rects,
      customFragments: customFragments.length ? customFragments : undefined,
    };
  }

  /** Serializes a PageCutSpec into a Cricut-ready Basic-Cut SVG string. */
  static buildSvgString(spec: PageCutSpec): string {
    const r = CricutCutSvgExport._round;
    const W = r(spec.widthMm);
    const H = r(spec.heightMm);

    const cutRectsXml = spec.rects.map((rect, idx) => {
      const rxAttr = rect.rx > 0 ? ` rx="${r(rect.rx)}" ry="${r(rect.ry)}"` : '';
      let transformAttr = '';
      if (rect.rotateDeg) {
        const cx = r(rect.x + rect.w / 2);
        const cy = r(rect.y + rect.h / 2);
        transformAttr = ` transform="rotate(${r(rect.rotateDeg)} ${cx} ${cy})"`;
      }
      return `    <rect id="corte-${idx + 1}" x="${r(rect.x)}" y="${r(rect.y)}" width="${r(rect.w)}" height="${r(rect.h)}"${rxAttr}${transformAttr} fill="none" stroke="#000000" stroke-width="0.25"/>`;
    }).join('\n');

    const customXml = (spec.customFragments ?? []).join('\n');
    const cutsBody = [cutRectsXml, customXml].filter(Boolean).join('\n');

    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
      `  <!-- CrafTools: Corte Basico Cricut (Sem Sensor / Metodo Gabarito) -->`,
      `  <g id="folha-guia">`,
      `    <rect id="borda-folha-${W}x${H}mm" x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#ef4444" stroke-width="0.25"/>`,
      `  </g>`,
      `  <g id="cortes">`,
      cutsBody,
      `  </g>`,
      `</svg>`,
      '',
    ].join('\n');
  }

  /** Extracts specs for all pages and deduplicates identical layouts so a 10-page
   *  identical album produces a single reusable SVG cut template (plus a separate
   *  SVG only if e.g. the last page has fewer slots). */
  static async exportAndDownload(editor: HTMLElement, targetPages?: HTMLElement[]): Promise<void> {
    const pages = targetPages?.length
      ? targetPages
      : [...editor.querySelectorAll<HTMLElement>('.craftools-page')];

    if (!pages.length) {
      Notify.toast(I18n.t('exportTool.cricutCutNoSlots') || 'Nenhuma página encontrada para exportar.', 'error');
      return;
    }

    // Pre-fetch any external sticker/frame SVGs referenced by PhotoMask elements.
    const assetCache = new Map<string, string>();
    const pmEls = pages.flatMap(p => [...p.querySelectorAll<HTMLElement>(':scope > craftools-element[data-craftool="photomask"]')]);
    await Promise.all(pmEls.map(async (el) => {
      const meta = (el as HTMLElement & { _craftoolsMeta?: Partial<PhotoMaskMeta> })._craftoolsMeta;
      const assetId = meta?.maskSource === 'asset' ? meta.assetId : undefined;
      if (!assetId || assetCache.has(assetId)) return;
      const asset = findShapeAsset(assetId);
      if (!asset) return;
      try {
        assetCache.set(assetId, await loadAssetSvgText(asset.url));
      } catch { /* fallback handled by fragment builder */ }
    }));

    const specs: PageCutSpec[] = [];
    pages.forEach((p, idx) => {
      const s = CricutCutSvgExport.extractPageCutSpec(p, idx + 1, assetCache);
      if (s && (s.rects.length > 0 || (s.customFragments?.length ?? 0) > 0)) specs.push(s);
    });

    if (!specs.length) {
      Notify.toast(
        I18n.t('exportTool.cricutCutNoSlots') || 'Nenhum slot ou elemento de corte encontrado na página.',
        'error',
      );
      return;
    }

    // Deduplicate pages that share the exact same sheet size + cut rects + custom paths
    const seen = new Set<string>();
    const uniqueSpecs: PageCutSpec[] = [];
    for (const s of specs) {
      const sig = `${CricutCutSvgExport._round(s.widthMm)}x${CricutCutSvgExport._round(s.heightMm)}|` +
        s.rects.map(rc => `${CricutCutSvgExport._round(rc.x)},${CricutCutSvgExport._round(rc.y)},${CricutCutSvgExport._round(rc.w)},${CricutCutSvgExport._round(rc.h)},${CricutCutSvgExport._round(rc.rx)}`).join(';') +
        '|' + (s.customFragments ?? []).join('#');
      if (!seen.has(sig)) {
        seen.add(sig);
        uniqueSpecs.push(s);
      }
    }

    const rawTitle = ProjectMetaStore.get().title?.trim() || 'craftools';
    const baseName = rawTitle.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'craftools';

    uniqueSpecs.forEach((spec, idx) => {
      const svgText = CricutCutSvgExport.buildSvgString(spec);
      const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = uniqueSpecs.length === 1
        ? `${baseName}_corte_cricut.svg`
        : `${baseName}_corte_cricut_pag${spec.pageIndex}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000 + idx * 200);
    });

    const totalSlots = specs[0].rects.length + (specs[0].customFragments?.length ?? 0);
    const msg = uniqueSpecs.length === 1
      ? (I18n.t('exportTool.cricutCutExportedSingle') || 'SVG de corte Cricut exportado ({n} cortes).').replace('{n}', String(totalSlots))
      : (I18n.t('exportTool.cricutCutExportedMulti') || '{files} arquivos SVG de corte Cricut exportados.').replace('{files}', String(uniqueSpecs.length));
    Notify.toast(msg, 'success');
  }
}
