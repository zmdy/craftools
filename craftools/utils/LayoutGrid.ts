/**
 * LayoutGrid.ts
 */

import type { GridTemplate, GridTemplateSlot } from './GridSizes.js';
// Vendored via npm (previously loaded at runtime from a jsDelivr CDN
// <script> injected below) -- Vite bundles it into dist/assets/*.js on
// build, so grid drag-reorder no longer depends on a third-party network
// request the first time it's used.
import Sortable from 'sortablejs';
import { CellPanel } from '../tools/album/CellPanel.js';
import { CropMarks } from './CropMarks.js';
import { PageGuideLines, type GuideAlign } from './PageGuideLines.js';

export interface PageSizeDef {
  size: string;
  sizeUnit?: string;
}

export interface CricutLayoutOptions {
  enabled: boolean;
  bleedMm?: number;
}

export interface GuideLayoutOptions {
  enabled: boolean;
  topMm: number;
  rightMm: number;
  bottomMm: number;
  leftMm: number;
  align: GuideAlign;
}

export interface GridSlotCoord {
  row: number;
  col: number;
}

export interface CricutSlotPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  rotated: boolean;
}

export type AlbumBorderMode = 'cells' | 'outer' | 'box';

export class Craftools_LayoutGrid {
  public editor:    HTMLElement;
  public startPage: HTMLElement;
  public pageSize:  PageSizeDef;
  public template:  GridTemplate;
  public cricutOptions?: CricutLayoutOptions;
  public guideOptions?: GuideLayoutOptions;

  constructor(
    editor: HTMLElement,
    startPage: HTMLElement,
    pageSize: PageSizeDef,
    template: GridTemplate,
    cricutOptions?: CricutLayoutOptions,
    guideOptions?: GuideLayoutOptions,
  ) {
      this.editor = editor;
      this.startPage = startPage;
      this.pageSize = pageSize;
      this.template = template;
      this.cricutOptions = cricutOptions;
      this.guideOptions = guideOptions;
  }

  /** Computes grid margins, cols/rows, and valid slots. When `cricutOptions.enabled`
   *  is true, uses a row-aware DP solver that centers each row inside either the
   *  notched width (`[cornerExcl .. docW - cornerExcl]`) or the full middle width
   *  (`[mL .. docW - mR]`), tests jumping past the top corner, and (for non-strip
   *  slots) evaluates rotated/mixed-row orientations to maximize slots per page. */
  static computeGridSlots(
    docW: number,
    docH: number,
    unit: string,
    template: GridTemplate,
    cricutOptions?: CricutLayoutOptions,
    guideOptions?: GuideLayoutOptions,
  ): {
    mT: number; mR: number; mB: number; mL: number;
    availableW: number; availableH: number;
    cols: number; rows: number;
    validCoords: GridSlotCoord[];
    cricutPlacements?: CricutSlotPlacement[];
    cricutCornerExcl: number;
    cricutCornerMid: number;
  } {
    const margins = template.pageMargin.split(" ").map(v => parseFloat(v));
    let [mT, mR, mB, mL] = margins;
    let cricutCornerExcl = 0;
    let cricutCornerMid = 0;

    if (guideOptions?.enabled) {
      mT = CropMarks.mmToUnit(guideOptions.topMm, unit);
      mR = CropMarks.mmToUnit(guideOptions.rightMm, unit);
      mB = CropMarks.mmToUnit(guideOptions.bottomMm, unit);
      mL = CropMarks.mmToUnit(guideOptions.leftMm, unit);
    }

    if (cricutOptions?.enabled) {
      const bleedU = CropMarks.mmToUnit(cricutOptions.bleedMm ?? 0, unit);
      const sideMin = CropMarks.ptToUnit(CropMarks.CRICUT_SIDE_MARGIN_PT, unit) + bleedU;
      cricutCornerExcl = CropMarks.ptToUnit(CropMarks.CRICUT_CORNER_EXCLUSION_PT, unit) + bleedU;
      cricutCornerMid  = CropMarks.ptToUnit(CropMarks.CRICUT_CORNER_MID_PT, unit) + bleedU;
      mT = Math.max(mT, sideMin);
      mR = Math.max(mR, sideMin);
      mB = Math.max(mB, sideMin);
      mL = Math.max(mL, sideMin);
    }

    const availableW = Math.max(0, docW - mL - mR);
    const availableH = Math.max(0, docH - mT - mB);
    const cellW = template.cellWidth || 0;
    const cellH = template.cellHeight || 0;
    const gap = template.cellGap || 0;
    const slotW = cellW + gap;
    const slotH = cellH + gap;

    const cols = slotW > 0 ? (Math.floor((availableW + gap) / slotW) || 1) : 1;
    const rows = slotH > 0 ? (Math.floor((availableH + gap) / slotH) || 1) : 1;

    if (cricutOptions?.enabled && template.type !== 'promo_kit' && cellW > 0 && cellH > 0) {
      const isStrip = !!(template.cellLines || template.cellColumns);
      let cricutPlacements = Craftools_LayoutGrid._solveCricutPlacements(
        docW, docH, mT, mR, mB, mL, cricutCornerExcl, cellW, cellH, gap, !isStrip, cricutCornerMid,
      );
      if (guideOptions?.enabled && cricutPlacements.length > 0) {
        cricutPlacements = Craftools_LayoutGrid._alignCricutPlacements(
          cricutPlacements, availableW, availableH, docW, docH, mL, mT, cricutCornerExcl, guideOptions.align, cricutCornerMid,
        );
      }
      const validCoords = cricutPlacements.map((_, idx) => ({ row: 0, col: idx }));
      return { mT, mR, mB, mL, availableW, availableH, cols, rows, validCoords, cricutPlacements, cricutCornerExcl, cricutCornerMid };
    }

    const validCoords: GridSlotCoord[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        validCoords.push({ row: r, col: c });
      }
    }

    return { mT, mR, mB, mL, availableW, availableH, cols, rows, validCoords, cricutCornerExcl, cricutCornerMid };
  }

  private static _cricutCache = new Map<string, CricutSlotPlacement[]>();

  /** Solves Cricut safe-area packing (respecting side margins and 4 notched
   *  L-bracket corners). First runs fast row-by-row DP; when individual 90°
   *  slot rotation is allowed (`allowRotate && w !== h`), also runs a fast
   *  2D anchor beam-search that can mix upright and 90°-rotated slots anywhere
   *  within the same row/band or across corners to maximize slots per sheet. */
  private static _solveCricutPlacements(
    docW: number,
    docH: number,
    mT: number,
    mR: number,
    mB: number,
    mL: number,
    cornerExcl: number,
    w: number,
    h: number,
    gap: number,
    allowRotate: boolean,
    cornerMid = cornerExcl,
  ): CricutSlotPlacement[] {
    const cacheKey = [
      docW.toFixed(3), docH.toFixed(3),
      mT.toFixed(3), mR.toFixed(3), mB.toFixed(3), mL.toFixed(3),
      cornerExcl.toFixed(3), cornerMid.toFixed(3), w.toFixed(3), h.toFixed(3), gap.toFixed(3),
      allowRotate ? '1' : '0',
    ].join('|');
    const cachedResult = Craftools_LayoutGrid._cricutCache.get(cacheKey);
    if (cachedResult) {
      return cachedResult.map(p => ({ ...p }));
    }

    const eps = 1e-4;
    const maxY = docH - mB + eps;

    const runDp = (rotMode: 0 | 1 | 2): CricutSlotPlacement[] => {
      const memo = new Map<string, CricutSlotPlacement[]>();
      const dp = (y: number): CricutSlotPlacement[] => {
        const key = `${Math.round(y * 1000)}:${rotMode}`;
        const cached = memo.get(key);
        if (cached) return cached;

        let best: CricutSlotPlacement[] = [];
        const tryOrient = (rw: number, rh: number, rotated: boolean): void => {
          if (y + rh > maxY) return;
          const inMidNotch = (y < cornerMid - eps) || (y + rh > docH - cornerMid + eps);
          const inSpanNotch = (y < cornerExcl - eps) || (y + rh > docH - cornerExcl + eps);
          const sideInset = inMidNotch ? cornerExcl : (inSpanNotch ? cornerMid : 0);
          const rowMinX = Math.max(mL, sideInset);
          const rowMaxX = Math.min(docW - mR, docW - sideInset);
          const availW = rowMaxX - rowMinX;
          const n = availW + gap >= rw ? Math.floor((availW + gap) / (rw + gap)) : 0;
          if (n <= 0) return;

          const usedW = n * rw + (n - 1) * gap;
          const x0 = rowMinX + (availW - usedW) / 2;
          const row: CricutSlotPlacement[] = [];
          for (let c = 0; c < n; c++) {
            row.push({
              x: x0 + c * (rw + gap) - mL,
              y: y - mT,
              width: rw,
              height: rh,
              rotated,
            });
          }
          const rest = dp(y + rh + gap);
          if (row.length + rest.length > best.length) {
            best = row.concat(rest);
          }
        };

        if (rotMode === 0) {
          tryOrient(w, h, false);
        } else if (rotMode === 1) {
          tryOrient(h, w, true);
        } else {
          tryOrient(w, h, false);
          if (Math.abs(w - h) > eps) tryOrient(h, w, true);
        }

        // Also try stepping past the 2-step corner notch thresholds to unlock wider rows
        if (y < cornerMid - eps) {
          const skipMid = dp(cornerMid);
          if (skipMid.length > best.length) {
            best = skipMid;
          }
        }
        if (y < cornerExcl - eps) {
          const skipTop = dp(cornerExcl);
          if (skipTop.length > best.length) {
            best = skipTop;
          }
        }

        memo.set(key, best);
        return best;
      };
      return dp(mT);
    };

    // Prefer uniform upright > uniform rotated > mixed-row on ties
    let best = runDp(0);
    if (allowRotate && Math.abs(w - h) > eps) {
      const uniformRot = runDp(1);
      if (uniformRot.length > best.length) best = uniformRot;
      const mixed = runDp(2);
      if (mixed.length > best.length) best = mixed;
    }

    // Also run per-slot 2D anchor search (handles staggered placements around
    // Cricut L-brackets even for squares like 70x70 or fixed-orientation slots,
    // plus per-slot 0°/90° mixing when allowRotate is true).
    const free2D = Craftools_LayoutGrid._solveCricut2DFree(
      docW, docH, mT, mR, mB, mL, cornerExcl, w, h, gap, allowRotate && Math.abs(w - h) > eps, cornerMid,
    );
    if (free2D.length > best.length) {
      best = free2D;
    }

    if (best.length === 0) {
      // Fallback: place 1 centered slot inside safe area
      const rw = Math.min(w, Math.max(1, docW - mL - mR));
      const rh = Math.min(h, Math.max(1, docH - mT - mB));
      best = [{
        x: Math.max(0, (docW - mL - mR - rw) / 2),
        y: Math.max(0, (docH - mT - mB - rh) / 2),
        width: rw,
        height: rh,
        rotated: false,
      }];
    }

    if (Craftools_LayoutGrid._cricutCache.size > 200) {
      Craftools_LayoutGrid._cricutCache.clear();
    }
    Craftools_LayoutGrid._cricutCache.set(cacheKey, best.map(p => ({ ...p })));
    return best;
  }

  /** Per-slot 2D anchor beam-search packer allowing independent 90° slot rotation
   *  within rows, columns, and around Cricut's 4 notched L-bracket corners. */
  private static _solveCricut2DFree(
    docW: number,
    docH: number,
    mT: number,
    mR: number,
    mB: number,
    mL: number,
    cornerExcl: number,
    w: number,
    h: number,
    gap: number,
    canRotate: boolean,
    cornerMid = cornerExcl,
  ): CricutSlotPlacement[] {
    const eps = 1e-4;
    const maxX = docW - mR + eps;
    const maxY = docH - mB + eps;

    const isSafe = (x: number, y: number, rw: number, rh: number): boolean => {
      if (x < mL - eps || y < mT - eps || x + rw > maxX || y + rh > maxY) return false;
      return cornerExcl <= 0 || !CropMarks.rectIntersectsCricutCorner(x, y, rw, rh, docW, docH, cornerExcl, cornerMid);
    };

    const overlaps = (a: CricutSlotPlacement, x: number, y: number, rw: number, rh: number): boolean => (
      a.x < x + rw + gap - eps && a.x + a.width + gap > x + eps &&
      a.y < y + rh + gap - eps && a.y + a.height + gap > y + eps
    );

    const usableArea = Math.max(0, (docW - mL - mR) * (docH - mT - mB));
    const estMax = w * h > 0 ? Math.floor(usableArea / (w * h)) : 0;
    if (estMax <= 0) return [];

    const beamWidth = estMax <= 16 ? 24 : (estMax <= 28 ? 10 : (estMax <= 40 ? 5 : 3));
    const orients: Array<[number, number, boolean]> = canRotate
      ? [[w, h, false], [h, w, true]]
      : [[w, h, false]];
    const xsInit = [mL];
    if (cornerMid > mL + eps) xsInit.push(cornerMid);
    if (cornerExcl > Math.max(mL, cornerMid) + eps) xsInit.push(cornerExcl);
    const ysInit = [mT];
    if (cornerMid > mT + eps) ysInit.push(cornerMid);
    if (cornerExcl > Math.max(mT, cornerMid) + eps) ysInit.push(cornerExcl);

    const nextCandidates = (placed: CricutSlotPlacement[]): CricutSlotPlacement[] => {
      const xSet = new Set<number>(xsInit);
      const ySet = new Set<number>(ysInit);
      for (const p of placed) {
        xSet.add(p.x + p.width + gap);
        ySet.add(p.y + p.height + gap);
      }
      const xs = [...xSet].sort((a, b) => a - b);
      const ys = [...ySet].sort((a, b) => a - b);

      const picked: CricutSlotPlacement[] = [];
      const seen = new Set<string>();
      const pushUnique = (cand: CricutSlotPlacement): void => {
        const key = `${Math.round(cand.x * 100)},${Math.round(cand.y * 100)},${cand.rotated ? 1 : 0}`;
        if (!seen.has(key)) {
          seen.add(key);
          picked.push(cand);
        }
      };

      // Top-down band sweep
      let firstRowY = Infinity;
      for (const y of ys) {
        if (y > firstRowY + eps) break;
        for (const x of xs) {
          for (const [rw, rh, rotated] of orients) {
            if (!isSafe(x, y, rw, rh)) continue;
            if (placed.every(q => !overlaps(q, x, y, rw, rh))) {
              if (firstRowY === Infinity) firstRowY = y;
              pushUnique({ x, y, width: rw, height: rh, rotated });
            }
          }
        }
      }

      // Left-right column sweep
      let firstColX = Infinity;
      for (const x of xs) {
        if (x > firstColX + eps) break;
        for (const y of ys) {
          for (const [rw, rh, rotated] of orients) {
            if (!isSafe(x, y, rw, rh)) continue;
            if (placed.every(q => !overlaps(q, x, y, rw, rh))) {
              if (firstColX === Infinity) firstColX = x;
              pushUnique({ x, y, width: rw, height: rh, rotated });
            }
          }
        }
      }

      return picked;
    };

    let beam: CricutSlotPlacement[][] = [[]];
    let bestSheet: CricutSlotPlacement[] = [];

    for (let step = 0; step < estMax + 2; step++) {
      const nextMap = new Map<string, CricutSlotPlacement[]>();
      for (const state of beam) {
        const cands = nextCandidates(state);
        for (const cand of cands) {
          const ns = state.concat(cand);
          if (ns.length > bestSheet.length) bestSheet = ns;
          const sig = ns
            .map(p => `${Math.round(p.x * 10)},${Math.round(p.y * 10)},${p.rotated ? 1 : 0}`)
            .sort()
            .join('|');
          if (!nextMap.has(sig)) nextMap.set(sig, ns);
        }
      }
      if (nextMap.size === 0) break;
      const ranked = [...nextMap.values()];
      ranked.sort((a, b) => {
        let maxYA = 0, maxYB = 0, scoreA = 0, scoreB = 0;
        for (const p of a) {
          if (p.y + p.height > maxYA) maxYA = p.y + p.height;
          scoreA += p.y + 0.25 * p.x;
        }
        for (const p of b) {
          if (p.y + p.height > maxYB) maxYB = p.y + p.height;
          scoreB += p.y + 0.25 * p.x;
        }
        return (maxYA - maxYB) * 0.3 + (scoreA - scoreB);
      });
      beam = ranked.slice(0, beamWidth);
    }

    if (bestSheet.length === 0) return [];

    // Center the packed group symmetrically inside the safe box if corners allow
    let minX = Infinity, minY = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (const p of bestSheet) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x + p.width > maxR) maxR = p.x + p.width;
      if (p.y + p.height > maxB) maxB = p.y + p.height;
    }
    const cxShift = Math.max(0, ((docW - mL - mR) - (maxR - minX)) / 2 + mL - minX);
    const cyShift = Math.max(0, ((docH - mT - mB) - (maxB - minY)) / 2 + mT - minY);
    const allSafeAfterShift = (sx: number, sy: number): boolean =>
      bestSheet.every(p => isSafe(p.x + sx, p.y + sy, p.width, p.height));

    let shiftX = 0;
    let shiftY = 0;
    if (allSafeAfterShift(cxShift, cyShift)) {
      shiftX = cxShift;
      shiftY = cyShift;
    } else if (allSafeAfterShift(cxShift, 0)) {
      shiftX = cxShift;
    } else if (allSafeAfterShift(0, cyShift)) {
      shiftY = cyShift;
    }

    return bestSheet
      .map(p => ({
        x: p.x + shiftX - mL,
        y: p.y + shiftY - mT,
        width: p.width,
        height: p.height,
        rotated: p.rotated,
      }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
  }

  private static _alignCricutPlacements(
    placements: CricutSlotPlacement[],
    availableW: number,
    availableH: number,
    docW: number,
    docH: number,
    mL: number,
    mT: number,
    cornerExcl: number,
    align: GuideAlign,
    cornerMid = cornerExcl,
  ): CricutSlotPlacement[] {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of placements) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x + p.width > maxX) maxX = p.x + p.width;
      if (p.y + p.height > maxY) maxY = p.y + p.height;
    }
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const { dx, dy } = PageGuideLines.computeAlignedOffset(availableW, availableH, contentW, contentH, align);
    const shiftX = dx - minX;
    const shiftY = dy - minY;

    const fitsSafely = (sx: number, sy: number): boolean => {
      for (const p of placements) {
        const nx = p.x + sx;
        const ny = p.y + sy;
        if (nx < -1e-4 || ny < -1e-4 || nx + p.width > availableW + 1e-4 || ny + p.height > availableH + 1e-4) {
          return false;
        }
        if (cornerExcl > 0 && CropMarks.rectIntersectsCricutCorner(mL + nx, mT + ny, p.width, p.height, docW, docH, cornerExcl, cornerMid)) {
          return false;
        }
      }
      return true;
    };

    let applyX = 0;
    let applyY = 0;
    if (fitsSafely(shiftX, shiftY)) {
      applyX = shiftX;
      applyY = shiftY;
    } else if (fitsSafely(shiftX, 0)) {
      applyX = shiftX;
    } else if (fitsSafely(0, shiftY)) {
      applyY = shiftY;
    }
    if (Math.abs(applyX) < 1e-4 && Math.abs(applyY) < 1e-4) return placements;
    return placements.map(p => ({ ...p, x: p.x + applyX, y: p.y + applyY }));
  }

  private static _rotatedSlotTemplate(template: GridTemplate): GridTemplate {
    const parts = String(template.cellPadding || '0').split(' ');
    const pT = parts[0] ?? '0';
    const pR = parts[1] ?? pT;
    const pB = parts[2] ?? pT;
    const pL = parts[3] ?? pR;
    return {
      ...template,
      cellWidth: template.cellHeight,
      cellHeight: template.cellWidth,
      cellPadding: `${pL} ${pT} ${pR} ${pB}`,
      _isRotatedSlot: true,
    } as GridTemplate & { _isRotatedSlot?: boolean };
  }

  get isPhotostrip(): boolean {
      return !!(this.template.cellLines || this.template.cellColumns);
  }

  get stripLines(): number {
      return this.template.cellLines || 1;
  }

  get stripCols(): number {
      return this.template.cellColumns || 1;
  }

  get itemsPerStripe(): number {
      return this.stripLines * this.stripCols;
  }

  get cellSpacing(): number {
      return this.template.cellSpacing || 0;
  }

  _isStripeSlot(slot: GridTemplateSlot | GridTemplate): boolean {
      return !!(slot && (slot.cellLines || slot.cellColumns));
  }

  _itemsPerUnit(slot: GridTemplateSlot | GridTemplate): number {
      return this._isStripeSlot(slot) ? (slot.cellLines || 1) * (slot.cellColumns || 1) : 1;
  }

  async render(items: any[], renderCellContentCallback?: (container: Element | null, item: any, idx: number, slotDef: any) => void): Promise<void> {
      const unit = this.pageSize.sizeUnit || 'px';

      const pageSizeParts = this.pageSize.size.split(',').map(Number);
      const docW = pageSizeParts[0];
      const docH = pageSizeParts[1];

      const {
          mT, mR, mB, mL,
          availableW, availableH,
          cols,
          validCoords,
          cricutPlacements,
          cricutCornerExcl,
          cricutCornerMid,
      } = Craftools_LayoutGrid.computeGridSlots(docW, docH, unit, this.template, this.cricutOptions, this.guideOptions);

      const cellW = this.template.cellWidth || 0;
      const cellH = this.template.cellHeight || 0;
      const gap = this.template.cellGap || 0;

      const isPromo = this.template.type === 'promo_kit';
      let perPage = 0;
      let stripesPerPage = cricutPlacements ? cricutPlacements.length : validCoords.length;

      if (isPromo) {
          perPage = (this.template.cellSlots || []).reduce((sum, slot) => sum + slot.cellCount * this._itemsPerUnit(slot), 0);
      } else {
          perPage = this.isPhotostrip ? stripesPerPage * this.itemsPerStripe : stripesPerPage;
      }

      let currentPage = this.startPage;
      let pagesWrapper = this.editor.querySelector('#pages-wrapper') as HTMLElement;

      const existingGrid = this.startPage.querySelector<HTMLElement>(':scope > .craftools-grid-container');
      const preservedBorderWidth = existingGrid?.dataset['borderWidth'] ?? this.startPage.dataset['albumBorderWidth'] ?? '1';
      const preservedBorderStyle = existingGrid?.dataset['borderStyle'] ?? this.startPage.dataset['albumBorderStyle'] ?? 'dashed';
      const preservedBorderColor = existingGrid?.dataset['borderColor'] ?? this.startPage.dataset['albumBorderColor'] ?? '#cccccc';
      const preservedBorderMode = Craftools_LayoutGrid.parseBorderMode(
        existingGrid?.dataset['borderMode'] ?? this.startPage.dataset['albumBorderMode'],
      );

      const photostripGroup = `photostrip-group-${Date.now()}`;

      const startGuideCfg = PageGuideLines.readConfig(this.startPage);
      const startAlbumGuideState = PageGuideLines.readAlbumGuideState(this.startPage);

      for (let i = 0; i < items.length; i += perPage) {
          if (i > 0) {
              const { PageTool } = await import('../tools/page/PageTool.js');
              PageTool.addNewPage(this.editor);
              currentPage = pagesWrapper.querySelector('.craftools-page:last-child') as HTMLElement;
              PageGuideLines.writeConfig(currentPage, startGuideCfg);
              PageGuideLines.writeAlbumGuideState(currentPage, startAlbumGuideState);
          }

          currentPage.innerHTML = '';
          currentPage.style.width = docW + unit;
          currentPage.style.minHeight = docH + unit;
          currentPage.style.background = '#ffffff';
          currentPage.style.position = 'relative';

          let grid = document.createElement('div');
          grid.className = "craftools-grid-container";
          grid.dataset['borderWidth'] = preservedBorderWidth;
          grid.dataset['borderStyle'] = preservedBorderStyle;
          grid.dataset['borderColor'] = preservedBorderColor;
          grid.dataset['borderMode']  = preservedBorderMode;
          grid.dataset['gridSource']  = 'album';
          grid.dataset['defaultPageMargin'] = this.template.pageMargin;
          grid.dataset['gridUnit'] = unit;

          if (isPromo) {
              grid.style.cssText = `
                  position: absolute;
                  top: ${mT}${unit};
                  right: ${mR}${unit};
                  bottom: ${mB}${unit};
                  left: ${mL}${unit};
                  box-sizing: border-box;
              `;
              currentPage.appendChild(grid);
              this._renderPromoKit(grid, items, i, perPage, unit, availableW, availableH, renderCellContentCallback, { docW, docH, mL, mT, cricutCornerExcl, cricutCornerMid });
          } else if (cricutPlacements) {
              grid.style.cssText = `
                  position: absolute;
                  top: ${mT}${unit};
                  right: ${mR}${unit};
                  bottom: ${mB}${unit};
                  left: ${mL}${unit};
                  box-sizing: border-box;
              `;
              currentPage.appendChild(grid);

              if (this.isPhotostrip) {
                  this._renderPhotostripes(grid, items, i, perPage, stripesPerPage, unit, photostripGroup, renderCellContentCallback, cricutPlacements);
              } else {
                  this._renderNormalCells(grid, items, i, perPage, unit, renderCellContentCallback, cricutPlacements);

                  let lastRelated: HTMLElement | null = null;
                  new Sortable(grid, {
                      animation: 150,
                      handle: '.album-drag-handle',
                      ghostClass: 'sortable-ghost',
                      onStart: (evt: any) => {
                          const h = evt.item.querySelector('.album-drag-handle');
                          if (h) h.style.cursor = 'grabbing';
                      },
                      onMove: (evt: any) => {
                          lastRelated = evt.related;
                          return true;
                      },
                      onEnd: (evt: any) => {
                          const h = evt.item.querySelector('.album-drag-handle');
                          if (h) h.style.cursor = 'grab';
                          const itemEl = evt.item;
                          const displaced = lastRelated;
                          const refNode = grid.children[evt.oldIndex] || null;
                          grid.insertBefore(itemEl, refNode);
                          if (displaced && displaced !== itemEl && displaced.parentNode === grid) {
                              this._swapCellContent(itemEl, displaced, unit);
                          }
                      }
                  });
              }
          } else {
              const cssAlign = this.guideOptions?.enabled
                ? PageGuideLines.toCssAlign(this.guideOptions.align)
                : { justifyContent: 'start' as const, alignContent: 'start' as const };
              grid.style.cssText = `
                  position: absolute;
                  top: ${mT}${unit};
                  right: ${mR}${unit};
                  bottom: ${mB}${unit};
                  left: ${mL}${unit};
                  display: grid;
                  grid-template-columns: repeat(${cols}, ${cellW}${unit});
                  grid-auto-rows: ${cellH}${unit};
                  gap: ${gap}${unit};
                  justify-content: ${cssAlign.justifyContent};
                  align-content: ${cssAlign.alignContent};
                  box-sizing: border-box;
              `;
              currentPage.appendChild(grid);

              if (this.isPhotostrip) {
                  this._renderPhotostripes(grid, items, i, perPage, stripesPerPage, unit, photostripGroup, renderCellContentCallback);
              } else {
                  this._renderNormalCells(grid, items, i, perPage, unit, renderCellContentCallback);

                  new Sortable(grid, {
                      animation: 200,
                      handle: '.album-drag-handle',
                      ghostClass: "sortable-ghost",
                      onStart: (evt: any) => {
                          const h = evt.item.querySelector('.album-drag-handle');
                          if (h) h.style.cursor = 'grabbing';
                      },
                      onEnd: (evt: any) => {
                          const h = evt.item.querySelector('.album-drag-handle');
                          if (h) h.style.cursor = 'grab';
                      }
                  });
              }
          }

          Craftools_LayoutGrid.applyGridBorders(
            grid,
            preservedBorderWidth,
            preservedBorderStyle,
            preservedBorderColor,
            preservedBorderMode,
          );
          PageGuideLines.renderLiveOverlay(currentPage);
      }
  }

  _renderNormalCells(grid: HTMLElement, items: any[], startIdx: number, perPage: number, unit: string, renderCellContentCallback?: Function, placements?: CricutSlotPlacement[]) {
      const cellW = this.template.cellWidth || 0;
      const cellH = this.template.cellHeight || 0;
      let rotatedTemplate: GridTemplate | null = null;

      items.slice(startIdx, startIdx + perPage).forEach((itemData, indexOffset) => {
          const p = placements?.[indexOffset];
          const activeTemplate = p?.rotated
            ? (rotatedTemplate ??= Craftools_LayoutGrid._rotatedSlotTemplate(this.template))
            : this.template;
          const rw = p ? p.width : cellW;
          const rh = p ? p.height : cellH;

          const cellWrap = this._buildStripeContainer(rw, rh, unit, grid, startIdx + indexOffset, p?.rotated ? activeTemplate : null);
          if (p?.rotated) {
              cellWrap.dataset['cellRotated'] = 'true';
          }
          if (p) {
              cellWrap.style.position = 'absolute';
              cellWrap.style.left = `${p.x}${unit}`;
              cellWrap.style.top = `${p.y}${unit}`;
          }
          grid.appendChild(cellWrap);

          if (renderCellContentCallback) {
              const contentLayer = cellWrap.querySelector('.cell-content-layer');
              renderCellContentCallback(contentLayer, itemData, startIdx + indexOffset, activeTemplate);
          }
      });
  }

  // NOTE: _availableH is accepted for API symmetry with the other layout
  // methods but not actually used to cap/paginate the shelf-packing below --
  // blocks stack downward via currentY with no check against this bound, so
  // a promo-kit page with enough items can overflow the available height.
  // Flagged during a static-analysis pass; left as-is since fixing it means
  // deciding a real behavior (clip? paginate? shrink?), not a mechanical fix.
  _renderPromoKit(
    grid: HTMLElement,
    items: any[],
    startIdx: number,
    perPage: number,
    unit: string,
    availableW: number,
    _availableH: number,
    renderCellContentCallback?: Function,
    cricutCtx?: { docW: number; docH: number; mL: number; mT: number; cricutCornerExcl: number; cricutCornerMid: number },
  ) {
      const gap = parseFloat(String(this.template.cellGap)) || 0;
      let currentX = 0;
      let currentY = 0;
      let shelfH = 0;

      const blocks = (this.template.cellSlots || []).map((slot) => {
          const slotGap = slot.cellGap !== undefined ? parseFloat(String(slot.cellGap)) : gap;

          let cols, rows;
          if (slot.slotColumns && slot.slotLines) {
              cols = slot.slotColumns;
              rows = slot.slotLines;
          } else {
              const Kmax = Math.floor((availableW + slotGap) / (slot.cellWidth + slotGap)) || 1;
              cols = Math.min(slot.cellCount, Kmax);
              rows = Math.ceil(slot.cellCount / cols);
          }

          const blockW = cols * slot.cellWidth + (cols > 1 ? (cols - 1) * slotGap : 0);
          const blockH = rows * slot.cellHeight + (rows > 1 ? (rows - 1) * slotGap : 0);
          return { slot, cols, rows, blockW, blockH, slotGap, x: 0, y: 0 };
      });

      blocks.forEach(b => {
          if (currentX + b.blockW > availableW && currentX > 0) {
              currentX = 0;
              currentY += shelfH + gap;
              shelfH = 0;
          }
          if (cricutCtx && cricutCtx.cricutCornerExcl > 0) {
              const { docW, docH, mL, mT, cricutCornerExcl, cricutCornerMid } = cricutCtx;
              if (CropMarks.rectIntersectsCricutCorner(mL + currentX, mT + currentY, b.blockW, b.blockH, docW, docH, cricutCornerExcl, cricutCornerMid)) {
                  const shiftedMid = Math.max(currentX, cricutCornerMid - mL);
                  const shiftedExcl = Math.max(currentX, cricutCornerExcl - mL);
                  if (shiftedMid + b.blockW <= availableW && !CropMarks.rectIntersectsCricutCorner(mL + shiftedMid, mT + currentY, b.blockW, b.blockH, docW, docH, cricutCornerExcl, cricutCornerMid)) {
                      currentX = shiftedMid;
                  } else if (shiftedExcl + b.blockW <= availableW && !CropMarks.rectIntersectsCricutCorner(mL + shiftedExcl, mT + currentY, b.blockW, b.blockH, docW, docH, cricutCornerExcl, cricutCornerMid)) {
                      currentX = shiftedExcl;
                  } else {
                      currentX = 0;
                      const jumpY = cricutCornerMid - mT - currentY > 0 ? (cricutCornerMid - mT - currentY) : (cricutCornerExcl - mT - currentY);
                      currentY += Math.max(shelfH + gap, jumpY);
                      shelfH = 0;
                  }
              }
          }
          b.x = currentX;
          b.y = currentY;
          currentX += b.blockW + gap;
          shelfH = Math.max(shelfH, b.blockH);
      });

      if (this.guideOptions?.enabled && blocks.length > 0) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          blocks.forEach(b => {
              if (b.x < minX) minX = b.x;
              if (b.y < minY) minY = b.y;
              if (b.x + b.blockW > maxX) maxX = b.x + b.blockW;
              if (b.y + b.blockH > maxY) maxY = b.y + b.blockH;
          });
          const { dx, dy } = PageGuideLines.computeAlignedOffset(
            availableW,
            _availableH,
            maxX - minX,
            maxY - minY,
            this.guideOptions.align,
          );
          const shiftX = dx - minX;
          const shiftY = dy - minY;
          const canShift = (sx: number, sy: number): boolean => {
              if (!cricutCtx || cricutCtx.cricutCornerExcl <= 0) return true;
              const { docW, docH, mL, mT, cricutCornerExcl, cricutCornerMid } = cricutCtx;
              return blocks.every(b => !CropMarks.rectIntersectsCricutCorner(
                mL + b.x + sx,
                mT + b.y + sy,
                b.blockW,
                b.blockH,
                docW,
                docH,
                cricutCornerExcl,
                cricutCornerMid,
              ));
          };
          let ax = 0, ay = 0;
          if (canShift(shiftX, shiftY)) {
              ax = shiftX;
              ay = shiftY;
          } else if (canShift(shiftX, 0)) {
              ax = shiftX;
          } else if (canShift(0, shiftY)) {
              ay = shiftY;
          }
          if (Math.abs(ax) > 1e-4 || Math.abs(ay) > 1e-4) {
              blocks.forEach(b => {
                  b.x += ax;
                  b.y += ay;
              });
          }
      }

      let localItemIdx = 0;
      const pageItems = items.slice(startIdx, startIdx + perPage);

      const promoGroupName = `promo-kit-group-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let lastRelated: HTMLElement | null = null;

      blocks.forEach((b, blockIdx) => {
          let groupDiv = document.createElement('div');
          groupDiv.className = 'promo-group';
          groupDiv.style.cssText = `
              position: absolute;
              left: ${b.x}${unit};
              top: ${b.y}${unit};
              width: ${b.blockW}${unit};
              height: ${b.blockH}${unit};
              display: grid;
              grid-template-columns: repeat(${b.cols}, ${b.slot.cellWidth}${unit});
              grid-auto-rows: ${b.slot.cellHeight}${unit};
              gap: ${b.slotGap}${unit};
          `;
          grid.appendChild(groupDiv);

          const isStripeSlot = this._isStripeSlot(b.slot);
          const itemsPerUnit = this._itemsPerUnit(b.slot);
          const stripGroupName = `${promoGroupName}-strip-${b.slot.id || blockIdx}`;

          for (let c = 0; c < b.slot.cellCount; c++) {
              const cellWrap = this._buildStripeContainer(b.slot.cellWidth, b.slot.cellHeight, unit, groupDiv, startIdx + localItemIdx, b.slot);
              groupDiv.appendChild(cellWrap);

              if (isStripeSlot) {
                  const subItems = pageItems.slice(localItemIdx, localItemIdx + itemsPerUnit);
                  this._buildInnerStripGrid(cellWrap, b.slot, subItems, startIdx + localItemIdx, unit, stripGroupName, renderCellContentCallback);
              } else {
                  const itemData = pageItems[localItemIdx];
                  if (itemData && renderCellContentCallback) {
                      const contentLayer = cellWrap.querySelector('.cell-content-layer');
                      renderCellContentCallback(contentLayer, itemData, startIdx + localItemIdx, b.slot);
                  }

                  const imgEl = cellWrap.querySelector('craftools-element');
                  if (imgEl) {
                      imgEl.setAttribute('draggable', 'false');
                      const imgNode = imgEl.querySelector('img');
                      if (imgNode) imgNode.setAttribute('draggable', 'false');
                  }
              }

              localItemIdx += itemsPerUnit;
          }

          if (!isStripeSlot) {
              new Sortable(groupDiv, {
                  group: promoGroupName,
                  handle: '.album-drag-handle',
                  animation: 150,
                  ghostClass: 'sortable-ghost',
                  onStart: (evt: any) => {
                      const h = evt.item.querySelector('.album-drag-handle');
                      if (h) h.style.cursor = 'grabbing';
                  },
                  onMove: (evt: any) => {
                      lastRelated = evt.related;
                      return true;
                  },
                  onEnd: (evt: any) => {
                      const h = evt.item.querySelector('.album-drag-handle');
                      if (h) h.style.cursor = 'grab';

                      if (evt.from === evt.to) return; 

                      const itemEl = evt.item;
                      const displaced = lastRelated;

                      const refNode = evt.from.children[evt.oldIndex] || null;
                      evt.from.insertBefore(itemEl, refNode);

                      if (displaced && displaced !== itemEl && displaced.parentNode) {
                          this._swapCellContent(itemEl, displaced, unit);
                      }
                  }
              });
          }
      });
  }

  _renderPhotostripes(grid: HTMLElement, items: any[], startIdx: number, perPage: number, stripesPerPage: number, unit: string, photostripGroup: string, renderCellContentCallback?: Function, placements?: CricutSlotPlacement[]) {
      const cellW = this.template.cellWidth || 0;
      const cellH = this.template.cellHeight || 0;
      const stripItems = items.slice(startIdx, startIdx + perPage);

      for (let s = 0; s < stripesPerPage; s++) {
          const stripeItems = stripItems.slice(s * this.itemsPerStripe, (s + 1) * this.itemsPerStripe);
          if (stripeItems.length === 0) break;

          const p = placements?.[s];
          const stripeEl = this._buildStripeContainer(p ? p.width : cellW, p ? p.height : cellH, unit, grid, startIdx + s * this.itemsPerStripe);
          if (p) {
              stripeEl.style.position = 'absolute';
              stripeEl.style.left = `${p.x}${unit}`;
              stripeEl.style.top = `${p.y}${unit}`;
          }
          grid.appendChild(stripeEl);

          this._buildInnerStripGrid(stripeEl, this.template, stripeItems, startIdx + s * this.itemsPerStripe, unit, photostripGroup, renderCellContentCallback);
      }
  }

  _buildInnerStripGrid(stripeEl: HTMLElement, slotDef: any, subItems: any[], baseGlobalIdx: number, unit: string, groupName: string, renderCellContentCallback?: Function) {
      const stripLines = slotDef.cellLines || 1;
      const stripCols = slotDef.cellColumns || 1;
      const spacing = slotDef.cellSpacing || 0;

      const paddings = String(slotDef.cellPadding || '0').split(" ").map(p => parseFloat(p));
      const pT = isNaN(paddings[0]) ? 0 : paddings[0];
      const pR = isNaN(paddings[1]) ? pT : paddings[1];
      const pB = isNaN(paddings[2]) ? pT : paddings[2];
      const pL = isNaN(paddings[3]) ? pR : paddings[3];

      const innerGrid = document.createElement('div');
      innerGrid.className = 'photostrip-inner-grid';
      innerGrid.style.cssText = `
          position: absolute;
          inset: ${pT}${unit} ${pR}${unit} ${pB}${unit} ${pL}${unit};
          z-index: 2;
          display: grid;
          grid-template-columns: repeat(${stripCols}, 1fr);
          grid-template-rows: repeat(${stripLines}, 1fr);
          gap: ${spacing}${unit};
          box-sizing: border-box;
      `;

      const overlayLayer = stripeEl.querySelector('.cell-overlay-layer');
      if (overlayLayer) stripeEl.insertBefore(innerGrid, overlayLayer);
      else stripeEl.appendChild(innerGrid);

      subItems.forEach((itemData, slotIdx) => {
          const slot = document.createElement('div');
          slot.className = 'photostrip-slot';
          slot.dataset['slotIdx'] = String(slotIdx);
          slot.style.cssText = `
              position: relative;
              overflow: hidden;
              box-sizing: border-box;
          `;

          const slotHandle = document.createElement('div');
          slotHandle.className = 'slot-drag-handle';
          slotHandle.innerHTML = '<span class="material-symbols-outlined" style="font-size:13px;color:var(--text-secondary);">drag_indicator</span>';
          slotHandle.style.cssText = `
              position: absolute;
              top: 2px;
              left: 2px;
              z-index: 110;
              background: var(--bg-input, rgba(255,255,255,0.85));
              border: 1px solid var(--border, #e5e7eb);
              border-radius: 3px;
              padding: 1px 2px;
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: grab;
              box-shadow: 0 1px 2px rgba(0,0,0,0.12);
              opacity: 0.8;
              transition: opacity 0.15s;
          `;
          slot.appendChild(slotHandle);

          slotHandle.addEventListener('mouseenter', () => { slotHandle.style.opacity = '1'; });
          slotHandle.addEventListener('mouseleave', () => { slotHandle.style.opacity = '0.8'; });

          innerGrid.appendChild(slot);

          if (renderCellContentCallback) {
              renderCellContentCallback(slot, itemData, baseGlobalIdx + slotIdx, slotDef);
          }

          const imgEl = slot.querySelector('craftools-element');
          if (imgEl) {
              imgEl.setAttribute('draggable', 'false');
              const imgNode = imgEl.querySelector('img');
              if (imgNode) {
                  imgNode.setAttribute('draggable', 'false');
              }
          }
      });

      new Sortable(innerGrid, {
          group: groupName,
          handle: '.slot-drag-handle',
          animation: 150,
          ghostClass: 'sortable-ghost',
          onStart: (evt: any) => {
              const h = evt.item.querySelector('.slot-drag-handle');
              if (h) h.style.cursor = 'grabbing';
          },
          onEnd: (evt: any) => {
              const h = evt.item.querySelector('.slot-drag-handle');
              if (h) h.style.cursor = 'grab';
          }
      });

      return innerGrid;
  }

  _swapCellContent(cellA: HTMLElement, cellB: HTMLElement, unit: string) {
      const layerA = cellA.querySelector('.cell-content-layer') as HTMLElement;
      const layerB = cellB.querySelector('.cell-content-layer') as HTMLElement;
      if (!layerA || !layerB) return;

      const elsA = Array.from(layerA.children);
      const elsB = Array.from(layerB.children);

      const wA = parseFloat(cellA.style.width);
      const hA = parseFloat(cellA.style.height);
      const wB = parseFloat(cellB.style.width);
      const hB = parseFloat(cellB.style.height);

      const fit = (el: any, targetLayer: HTMLElement, targetW: number, targetH: number) => {
          if (!el.tagName || el.tagName.toLowerCase() !== 'craftools-element') return;
          const padT = parseFloat(targetLayer.style.paddingTop) || 0;
          const padR = parseFloat(targetLayer.style.paddingRight) || 0;
          const padB = parseFloat(targetLayer.style.paddingBottom) || 0;
          const padL = parseFloat(targetLayer.style.paddingLeft) || 0;
          const innerW = targetW - padL - padR;
          const innerH = targetH - padT - padB;

          el.pw = innerW;
          el.ph = innerH;
          el.px = padL;
          el.py = padT;
          if (typeof el._applyTransform === 'function') el._applyTransform();

          el.setAttribute('w', String(innerW) + unit);
          el.setAttribute('h', String(innerH) + unit);
          el.setAttribute('x', String(padL) + unit);
          el.setAttribute('y', String(padT) + unit);
          el.dispatchEvent(new CustomEvent('craftools-element-change', { bubbles: true, detail: { element: el } }));
      };

      elsA.forEach(el => { fit(el, layerB, wB, hB); layerB.appendChild(el); });
      elsB.forEach(el => { fit(el, layerA, wA, hA); layerA.appendChild(el); });
  }

  _buildStripeContainer(cellW: number, cellH: number, unit: string, grid: HTMLElement, globalIndex: number, activeSlot: any = null): HTMLElement {
      const slot = activeSlot || this.template;
      const isStripe = activeSlot ? this._isStripeSlot(activeSlot) : this.isPhotostrip;
      const paddings = String(slot.cellPadding || '0').split(" ").map(p => parseFloat(p));
      const pT = isNaN(paddings[0]) ? 0 : paddings[0];
      const pR = isNaN(paddings[1]) ? pT : paddings[1];
      const pB = isNaN(paddings[2]) ? pT : paddings[2];
      const pL = isNaN(paddings[3]) ? pR : paddings[3];

      const defaultBWidth = grid.dataset['borderWidth'] || '1';
      const defaultBStyle = grid.dataset['borderStyle'] || 'dashed';
      const defaultBColor = grid.dataset['borderColor'] || '#cccccc';

      let cellWrap = document.createElement('div');
      cellWrap.className = "craftools-grid-cell";
      cellWrap.dataset['cellId'] = `cell-${Date.now()}-${globalIndex}`;
      if (isStripe) {
          cellWrap.dataset['isPhotostrip'] = 'true';
      }
      cellWrap.style.cssText = `
          width: ${cellW}${unit};
          height: ${cellH}${unit};
          padding: 0;
          box-sizing: border-box;
          background: transparent;
          position: relative;
          overflow: hidden;
      `;

      cellWrap.style.borderWidth = `${defaultBWidth}px`;
      cellWrap.style.borderStyle = defaultBStyle;
      cellWrap.style.borderColor = defaultBColor;
      cellWrap.style.setProperty('--cell-border-width', `${defaultBWidth}px`);
      cellWrap.style.setProperty('--cell-border-style', defaultBStyle);
      cellWrap.style.setProperty('--cell-border-color', defaultBColor);

      let contentLayer = document.createElement('div');
      contentLayer.className = "cell-content-layer";
      contentLayer.style.cssText = `
          position: absolute; inset: 0; z-index: 1;
          ${isStripe ? '' : `padding: ${pT}${unit} ${pR}${unit} ${pB}${unit} ${pL}${unit};`}
          box-sizing: border-box;
      `;
      cellWrap.appendChild(contentLayer);

      let overlayLayer = document.createElement('div');
      overlayLayer.className = "cell-overlay-layer";
      overlayLayer.style.cssText = `
          position: absolute; inset: 0;
          z-index: 4;
          pointer-events: none;
          background-size: cover;
          background-position: center center;
          background-repeat: no-repeat;
          opacity: 1;
      `;
      cellWrap.appendChild(overlayLayer);

      if (!isStripe) {
          let dragHandle = document.createElement('div');
          dragHandle.className = "album-drag-handle";
          dragHandle.innerHTML = '<span class="material-symbols-outlined" style="font-size: 16px; color: var(--text-secondary);">drag_indicator</span>';
          dragHandle.style.cssText = `
              position: absolute;
              top: 4px;
              left: 4px;
              z-index: 110;
              background: var(--bg-input, #fff);
              border: 1px solid var(--border, #e5e7eb);
              border-radius: 4px;
              padding: 2px;
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: grab;
              box-shadow: 0 1px 3px rgba(0,0,0,0.1);
          `;
          cellWrap.appendChild(dragHandle);
      }

      let editBtn = document.createElement('div');
      editBtn.className = "cell-edit-btn";
      editBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size: 16px;">settings</span>';
      editBtn.style.cssText = `
          position: absolute;
          top: 4px;
          right: 4px;
          z-index: 120;
          background: var(--bg-input, #fff);
          border: 1px solid var(--border, #e5e7eb);
          border-radius: 4px;
          padding: 2px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          box-shadow: 0 1px 3px rgba(0,0,0,0.1);
          color: var(--text-secondary, #4b5563);
          transition: all 0.15s;
      `;
      editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          CellPanel.open(this.editor, cellWrap);
      });
      cellWrap.appendChild(editBtn);

      cellWrap.addEventListener('click', (e: Event) => {
          const target = e.target as HTMLElement;
          if (!target.closest('.photostrip-slot') && !target.closest('.album-drag-handle') && !target.closest('.cell-edit-btn')) {
              CellPanel.open(this.editor, cellWrap);
          }
      });

      return cellWrap;
  }

  static parseBorderMode(raw: string | undefined | null): AlbumBorderMode {
      if (raw === 'outer' || raw === 'box') return raw;
      return 'cells';
  }

  private static _measureCellsInGrid(grid: HTMLElement): Array<{
      el: HTMLElement;
      left: number;
      top: number;
      right: number;
      bottom: number;
  }> {
      const cells = [...grid.querySelectorAll<HTMLElement>('.craftools-grid-cell')];
      if (!cells.length) return [];

      const gridRect = grid.getBoundingClientRect();
      const useDom = gridRect.width > 0 && gridRect.height > 0 && grid.offsetWidth > 0 && grid.offsetHeight > 0;
      const scaleX = useDom ? grid.offsetWidth / gridRect.width : 1;
      const scaleY = useDom ? grid.offsetHeight / gridRect.height : 1;

      return cells.map(el => {
          if (useDom) {
              const r = el.getBoundingClientRect();
              const left   = (r.left   - gridRect.left) * scaleX;
              const top    = (r.top    - gridRect.top)  * scaleY;
              const right  = (r.right  - gridRect.left) * scaleX;
              const bottom = (r.bottom - gridRect.top)  * scaleY;
              return { el, left, top, right, bottom };
          }
          const left = el.offsetLeft;
          const top  = el.offsetTop;
          return { el, left, top, right: left + el.offsetWidth, bottom: top + el.offsetHeight };
      });
  }

  /** Applies border styling (`cells`, `outer`, or `box`) to a single grid
   *  container without touching other grids. */
  static applyGridBorders(
      grid: HTMLElement,
      width: string | number,
      style: string,
      color: string,
      mode?: AlbumBorderMode,
  ): void {
      const resolvedMode = mode ?? Craftools_LayoutGrid.parseBorderMode(grid.dataset['borderMode']);
      const wNum = parseFloat(String(width)) || 0;
      const effectiveStyle = wNum <= 0 ? 'none' : style;

      grid.dataset['borderWidth'] = String(wNum);
      grid.dataset['borderStyle'] = style;
      grid.dataset['borderColor'] = color;
      grid.dataset['borderMode']  = resolvedMode;

      const pageEl = grid.closest<HTMLElement>('.craftools-page');
      if (pageEl) {
          pageEl.dataset['albumBorderWidth'] = String(wNum);
          pageEl.dataset['albumBorderStyle'] = style;
          pageEl.dataset['albumBorderColor'] = color;
          pageEl.dataset['albumBorderMode']  = resolvedMode;
      }

      grid.querySelectorAll(':scope > .ct-grid-total-border').forEach(el => el.remove());

      const measured = Craftools_LayoutGrid._measureCellsInGrid(grid);
      if (!measured.length) return;

      const setCellVars = (cell: HTMLElement, w: number | string, s: string, c: string) => {
          cell.style.setProperty('--cell-border-width', `${w}px`);
          cell.style.setProperty('--cell-border-style', s);
          cell.style.setProperty('--cell-border-color', c);
      };

      if (resolvedMode === 'cells') {
          for (const { el } of measured) {
              el.style.borderWidth = `${wNum}px`;
              el.style.borderStyle = style;
              el.style.borderColor = color;
              setCellVars(el, wNum, style, color);
          }
          return;
      }

      if (resolvedMode === 'box') {
          let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
          for (const m of measured) {
              m.el.style.borderWidth = '0px';
              m.el.style.borderStyle = 'none';
              m.el.style.borderColor = color;
              setCellVars(m.el, 0, 'none', color);
              if (m.left   < minL) minL = m.left;
              if (m.top    < minT) minT = m.top;
              if (m.right  > maxR) maxR = m.right;
              if (m.bottom > maxB) maxB = m.bottom;
          }
          if (wNum > 0 && effectiveStyle !== 'none' && maxR > minL && maxB > minT) {
              const box = document.createElement('div');
              box.className = 'ct-grid-total-border';
              box.style.cssText = `
                  position: absolute;
                  left: ${minL}px;
                  top: ${minT}px;
                  width: ${maxR - minL}px;
                  height: ${maxB - minT}px;
                  border: ${wNum}px ${effectiveStyle} ${color};
                  box-sizing: border-box;
                  pointer-events: none;
                  z-index: 3;
              `;
              grid.appendChild(box);
          }
          return;
      }

      // resolvedMode === 'outer': keep only outer-facing cell edges (no internal dividers),
      // checking across any cellGap (`b.bottom <= a.top + tol`, etc.) so gaps > 0
      // don't re-introduce internal borders between neighboring slots.
      const tol = 2;
      for (let i = 0; i < measured.length; i++) {
          const a = measured[i];
          let hasTop = false, hasRight = false, hasBottom = false, hasLeft = false;

          for (let j = 0; j < measured.length; j++) {
              if (i === j) continue;
              const b = measured[j];
              const hOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left) > tol;
              const vOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tol;

              if (hOverlap && b.bottom <= a.top + tol)    hasTop = true;
              if (hOverlap && b.top >= a.bottom - tol)    hasBottom = true;
              if (vOverlap && b.right <= a.left + tol)    hasLeft = true;
              if (vOverlap && b.left >= a.right - tol)    hasRight = true;
          }

          const cell = a.el;
          cell.style.borderTopWidth    = hasTop    ? '0px' : `${wNum}px`;
          cell.style.borderTopStyle    = hasTop    ? 'none' : style;
          cell.style.borderTopColor    = color;

          cell.style.borderRightWidth  = hasRight  ? '0px' : `${wNum}px`;
          cell.style.borderRightStyle  = hasRight  ? 'none' : style;
          cell.style.borderRightColor  = color;

          cell.style.borderBottomWidth = hasBottom ? '0px' : `${wNum}px`;
          cell.style.borderBottomStyle = hasBottom ? 'none' : style;
          cell.style.borderBottomColor = color;

          cell.style.borderLeftWidth   = hasLeft   ? '0px' : `${wNum}px`;
          cell.style.borderLeftStyle   = hasLeft   ? 'none' : style;
          cell.style.borderLeftColor   = color;

          setCellVars(cell, wNum, style, color);
      }
  }

  static updateBorders(
      editor: HTMLElement,
      width: string | number,
      style: string,
      color: string,
      mode?: AlbumBorderMode,
  ): void {
      if (!editor) return;

      editor.querySelectorAll<HTMLElement>('.craftools-grid-container').forEach(grid => {
          Craftools_LayoutGrid.applyGridBorders(grid, width, style, color, mode);
      });
  }

  /** Live-updates existing album grids (margins, CSS alignment, and total border box)
   *  when PageGuideLines settings or album alignment options change. */
  static updateGuideLayoutOnPages(pages: HTMLElement[]): void {
      for (const page of pages) {
          const guideOpts = PageGuideLines.toLayoutOptions(page);
          const albumCm = CropMarks.readAlbumConfig(page);
          const pageCm = CropMarks.readConfig(page);
          const cricutEnabled = (albumCm.enabled && albumCm.style === 'cricut')
            || (pageCm.enabled && pageCm.style === 'cricut');
          const cricutBleedMm = (albumCm.enabled && albumCm.style === 'cricut')
            ? albumCm.bleedMm
            : pageCm.bleedMm;

          page.querySelectorAll<HTMLElement>(':scope > .craftools-grid-container').forEach(grid => {
              const unit = grid.dataset['gridUnit'] || 'px';
              const rawDefaultMargin = grid.dataset['defaultPageMargin'];
              let mT = 0, mR = 0, mB = 0, mL = 0;

              if (guideOpts.enabled) {
                  mT = CropMarks.mmToUnit(guideOpts.topMm, unit);
                  mR = CropMarks.mmToUnit(guideOpts.rightMm, unit);
                  mB = CropMarks.mmToUnit(guideOpts.bottomMm, unit);
                  mL = CropMarks.mmToUnit(guideOpts.leftMm, unit);
              } else if (rawDefaultMargin) {
                  const parts = rawDefaultMargin.split(' ').map(v => parseFloat(v) || 0);
                  mT = parts[0] ?? 0;
                  mR = parts[1] ?? mT;
                  mB = parts[2] ?? mT;
                  mL = parts[3] ?? mR;
              }

              if (cricutEnabled) {
                  const bleedU = CropMarks.mmToUnit(cricutBleedMm ?? 0, unit);
                  const sideMin = CropMarks.ptToUnit(CropMarks.CRICUT_SIDE_MARGIN_PT, unit) + bleedU;
                  mT = Math.max(mT, sideMin);
                  mR = Math.max(mR, sideMin);
                  mB = Math.max(mB, sideMin);
                  mL = Math.max(mL, sideMin);
              }

              if (guideOpts.enabled || rawDefaultMargin) {
                  grid.style.top = `${mT}${unit}`;
                  grid.style.right = `${mR}${unit}`;
                  grid.style.bottom = `${mB}${unit}`;
                  grid.style.left = `${mL}${unit}`;
              }

              if (grid.style.display === 'grid') {
                  const cssAlign = guideOpts.enabled
                    ? PageGuideLines.toCssAlign(guideOpts.align)
                    : { justifyContent: 'start', alignContent: 'start' };
                  grid.style.justifyContent = cssAlign.justifyContent;
                  grid.style.alignContent = cssAlign.alignContent;
              }

              const bw = grid.dataset['borderWidth'] ?? '1';
              const bs = grid.dataset['borderStyle'] ?? 'dashed';
              const bc = grid.dataset['borderColor'] ?? '#cccccc';
              const bm = Craftools_LayoutGrid.parseBorderMode(grid.dataset['borderMode']);
              Craftools_LayoutGrid.applyGridBorders(grid, bw, bs, bc, bm);
          });
      }
  }
}
