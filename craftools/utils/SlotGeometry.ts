/**
 * SlotGeometry.ts
 * Pure coordinate-transform helpers for Album / Business Card grid slots,
 * including slots rotated +90° clockwise by Cricut Print & Cut packing
 * (`data-cell-rotated="true"`).
 */

export interface CellBox {
  left:   number;
  top:    number;
  width:  number;
  height: number;
}

export interface SlotSnapResult {
  x:   number;
  y:   number;
  deg: number;
}

export interface MappedSlotPoint {
  cx:  number;
  cy:  number;
  deg: number;
}

/** Normalizes any angle in degrees to [0, 360). */
export function normalizeAngleDeg(deg: number): number {
  const n = deg % 360;
  return n < 0 ? n + 360 : n;
}

/** Returns the slot's physical clockwise rotation angle in degrees (0 or 90). */
export function getSlotAngle(cellEl: HTMLElement | null | undefined): number {
  return cellEl?.dataset?.['cellRotated'] === 'true' ? 90 : 0;
}

/** Hit-tests `.craftools-grid-cell` elements on `pageEl` at screen coords `(clientX, clientY)`. */
export function findCellAtScreenPoint(pageEl: HTMLElement, clientX: number, clientY: number): HTMLElement | null {
  const cells = pageEl.querySelectorAll<HTMLElement>('.craftools-grid-cell');
  for (const cell of cells) {
    const r = cell.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return cell;
    }
  }
  return null;
}

/** Finds the `.craftools-grid-cell` on the same page containing `element`'s visual center. */
export function findCellForElement(element: HTMLElement): HTMLElement | null {
  const page = element.closest<HTMLElement>('.craftools-page');
  if (!page) return null;
  const r = element.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return findCellAtScreenPoint(page, r.left + r.width / 2, r.top + r.height / 2);
}

/** Rotates a 2D delta vector `(dx, dy)` by `deltaDeg` clockwise in screen coords (multiples of 90°). */
export function rotateDelta(dx: number, dy: number, deltaDeg: number): { dx: number; dy: number } {
  const norm = Math.round(normalizeAngleDeg(deltaDeg) / 90) % 4;
  if (norm === 1) return { dx: -dy, dy: dx };   // +90° CW
  if (norm === 2) return { dx: -dx, dy: -dy };  // 180°
  if (norm === 3) return { dx: dy,  dy: -dx };  // -90° / 270°
  return { dx, dy };
}

/**
 * Computes `<craftools-element>` `(x, y, deg)` so an element of unrotated size
 * `(elW, elH)` snaps cleanly to `align` (`'top-left'`, `'bottom-center'`, etc.)
 * inside a cell whose frame is rotated `slotDeg` (0 or 90) clockwise.
 *
 * When `slotDeg === 90`:
 *  - logical upright card size is `(cHeight x cWidth)`
 *  - logical 'bottom' (e.g. Polaroid chin) sits along the cell's physical LEFT edge
 *  - element rotation becomes `elBaseDeg + 90`, pivoted around `(elW/2, elH/2)`.
 */
export function computeCellSnapPosition(params: {
  cell:      CellBox;
  slotDeg:   number;
  elW:       number;
  elH:       number;
  elBaseDeg?: number;
  align?:    string;
  offset?:   number;
}): SlotSnapResult {
  const { cell, slotDeg, elW, elH, elBaseDeg = 0, align = 'bottom-center', offset = 5 } = params;
  const rot90 = ((Math.round(normalizeAngleDeg(slotDeg) / 90) % 4) === 1);

  const cardW = rot90 ? cell.height : cell.width;
  const cardH = rot90 ? cell.width  : cell.height;

  const rad = (elBaseDeg * Math.PI) / 180;
  const visW = Math.abs(elW * Math.cos(rad)) + Math.abs(elH * Math.sin(rad));
  const visH = Math.abs(elW * Math.sin(rad)) + Math.abs(elH * Math.cos(rad));

  const cardCX = align.includes('left')   ? offset + visW / 2
               : align.includes('right')  ? cardW - offset - visW / 2
               : cardW / 2;

  const cardCY = align.includes('top')    ? offset + visH / 2
               : align.includes('bottom') ? cardH - offset - visH / 2
               : cardH / 2;

  const cellCX = rot90 ? cell.left + (cell.width - cardCY) : cell.left + cardCX;
  const cellCY = rot90 ? cell.top  + cardCX                : cell.top  + cardCY;

  return {
    x:   cellCX - elW / 2,
    y:   cellCY - elH / 2,
    deg: elBaseDeg + (rot90 ? 90 : 0),
  };
}

/**
 * Maps an element's center `(cx, cy)` and angle `deg` from a source cell
 * `(srcCell, srcSlotDeg)` into the equivalent relative position and angle
 * inside `(dstCell, dstSlotDeg)`.
 */
export function mapPointBetweenCells(params: {
  cx:         number;
  cy:         number;
  deg:        number;
  srcCell:    CellBox;
  srcSlotDeg: number;
  dstCell:    CellBox;
  dstSlotDeg: number;
}): MappedSlotPoint {
  const { cx, cy, deg, srcCell, srcSlotDeg, dstCell, dstSlotDeg } = params;
  const srcRot90 = ((Math.round(normalizeAngleDeg(srcSlotDeg) / 90) % 4) === 1);
  const dstRot90 = ((Math.round(normalizeAngleDeg(dstSlotDeg) / 90) % 4) === 1);

  const rx = cx - srcCell.left;
  const ry = cy - srcCell.top;

  const cardX   = srcRot90 ? ry                 : rx;
  const cardY   = srcRot90 ? srcCell.width - rx : ry;
  const cardDeg = srcRot90 ? deg - 90           : deg;

  const dstCX  = dstRot90 ? dstCell.left + (dstCell.width - cardY) : dstCell.left + cardX;
  const dstCY  = dstRot90 ? dstCell.top  + cardX                   : dstCell.top  + cardY;
  const dstDeg = dstRot90 ? cardDeg + 90                           : cardDeg;

  return { cx: dstCX, cy: dstCY, deg: dstDeg };
}
