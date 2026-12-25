/**
 * PhotoMaskEngine.ts
 *
 * Core geometry, SVG rendering, Canvas 2D rasterization (for pixel-perfect
 * PNG/PDF export), and physical-millimeter Cricut/Silhouette/Laser cut-path
 * generation for PhotoMaskTool ("Foto em Forma").
 *
 * Supports three mask sources:
 *   1. `shape`  — 13 procedural closed vector shapes in a 0..100 viewBox
 *   2. `asset`  — Any of the CC0 sticker/frame/badge SVGs in assets/shapes/
 *   3. `puzzle` — Deterministic interlocking cubic-bezier jigsaw puzzle grid
 *                 with mathematically watertight shared edges (reversible
 *                 segment lists guarantee zero gap between neighboring pieces).
 */

export type MaskSource = 'shape' | 'asset' | 'puzzle';

export type MaskShapeType =
  | 'heart'
  | 'star'
  | 'circle'
  | 'roundedRect'
  | 'polygon'
  | 'flower'
  | 'diamond'
  | 'shield'
  | 'badge'
  | 'blob'
  | 'cross'
  | 'speechBubble'
  | 'cloud';

export type PuzzleCutMode = 'pieces' | 'single-line';

export interface PhotoMaskMeta {
  /** Data URL / URL of the photo inside the mask (empty = show clean placeholder). */
  src: string;
  /** Optional raw/original photo source. */
  originalSrc?: string;
  maskSource: MaskSource;
  shapeType: MaskShapeType;
  /** Asset ID from ShapeAssetLoader (e.g. "frames-badges/badges/seal-check"). */
  assetId?: string;
  // Procedural shape tuning
  points: number;         // star / badge points (4..24)
  innerRatio: number;     // star / badge inner radius ratio (0.2..0.9)
  sides: number;          // polygon sides (3..12)
  petals: number;         // flower petals (4..12)
  cornerRadius: number;   // roundedRect corner radius (0..50)
  blobSeed: number;       // deterministic blob seed
  // Jigsaw puzzle tuning
  puzzleRows: number;     // 2..6
  puzzleCols: number;     // 2..6
  puzzleSeed: number;     // deterministic tab polarity/jitter seed
  puzzleGap: number;      // 0..20 px visual separation preview on canvas
  puzzleTabSize: number;  // 0.14..0.28 relative to min(cellW, cellH)
  puzzleCutMode: PuzzleCutMode;
  // Photo placement inside mask
  objectFit: 'cover' | 'contain';
  zoom: number;           // 1..4
  posX: number;           // -100..100 (% of box)
  posY: number;           // -100..100 (% of box)
  imgRotation: number;    // -180..180 deg
  flipH: boolean;
  flipV: boolean;
  // Visual frame & background
  borderWidth: number;    // 0..20 px
  borderColor: string;
  bgColor: string;        // 'transparent' or hex
  // Cut guide & SVG export options
  showCutGuide: boolean;  // dashed guide visible on canvas only (hidden in PNG/PDF export)
  cutOffsetMm: number;    // -5..10 mm offset for die-cut bleed / sticker margin
  cutGuideColor: string;  // preview guide color (default '#ef4444')
}

export const MASK_SHAPE_TYPES: readonly MaskShapeType[] = [
  'heart',
  'star',
  'circle',
  'roundedRect',
  'polygon',
  'flower',
  'badge',
  'shield',
  'diamond',
  'cloud',
  'blob',
  'speechBubble',
  'cross',
];

export const DEFAULT_PHOTO_MASK_META: PhotoMaskMeta = {
  src: '',
  maskSource: 'shape',
  shapeType: 'heart',
  assetId: 'frames-badges/badges/seal-scallop-star',
  points: 5,
  innerRatio: 0.45,
  sides: 6,
  petals: 6,
  cornerRadius: 16,
  blobSeed: 4219,
  puzzleRows: 3,
  puzzleCols: 3,
  puzzleSeed: 1337,
  puzzleGap: 0,
  puzzleTabSize: 0.21,
  puzzleCutMode: 'pieces',
  objectFit: 'cover',
  zoom: 1,
  posX: 0,
  posY: 0,
  imgRotation: 0,
  flipH: false,
  flipV: false,
  borderWidth: 0,
  borderColor: '#ffffff',
  bgColor: 'transparent',
  showCutGuide: true,
  cutOffsetMm: 0,
  cutGuideColor: '#ef4444',
};

export function createPlaceholderSvgDataUrl(label = 'Clique ou arraste\numa foto'): string {
  const lines = label.split('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
    <defs>
      <linearGradient id="pmg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#e0e7ff"/>
        <stop offset="100%" stop-color="#fce7f3"/>
      </linearGradient>
    </defs>
    <rect width="240" height="240" fill="url(#pmg)"/>
    <circle cx="92" cy="86" r="18" fill="#818cf8" opacity="0.65"/>
    <path d="M24 188 L88 120 L132 162 L166 132 L216 188 Z" fill="#6366f1" opacity="0.45"/>
    <path d="M0 190 L240 190 L240 240 L0 240 Z" fill="#4f46e5" opacity="0.18"/>
    <text x="120" y="210" font-family="DM Sans, sans-serif" font-size="13" font-weight="600" fill="#3730a3" text-anchor="middle">${lines[0] ?? ''}</text>
    ${lines[1] ? `<text x="120" y="226" font-family="DM Sans, sans-serif" font-size="13" font-weight="600" fill="#3730a3" text-anchor="middle">${lines[1]}</text>` : ''}
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ── Seeded PRNG (deterministic curves for blobs & puzzles) ───────────────────

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Procedural Shape Paths (0..100 viewBox) ──────────────────────────────────

export function buildProceduralShapePath(meta: Partial<PhotoMaskMeta>): string {
  const type: MaskShapeType = meta.shapeType ?? 'heart';
  const cx = 50;
  const cy = 50;

  switch (type) {
    case 'circle':
      // Two arcs form a crisp closed circle path (better for SVG cut & Path2D).
      return 'M 50 3 A 47 47 0 1 0 50 97 A 47 47 0 1 0 50 3 Z';

    case 'roundedRect': {
      const r = Math.max(0, Math.min(47, Number(meta.cornerRadius ?? 16)));
      const x = 3, y = 3, w = 94, h = 94;
      if (r <= 0.01) return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
      return [
        `M ${fmt(x + r)} ${y}`,
        `L ${fmt(x + w - r)} ${y}`,
        `A ${fmt(r)} ${fmt(r)} 0 0 1 ${x + w} ${fmt(y + r)}`,
        `L ${x + w} ${fmt(y + h - r)}`,
        `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x + w - r)} ${y + h}`,
        `L ${fmt(x + r)} ${y + h}`,
        `A ${fmt(r)} ${fmt(r)} 0 0 1 ${x} ${fmt(y + h - r)}`,
        `L ${x} ${fmt(y + r)}`,
        `A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(x + r)} ${y}`,
        'Z',
      ].join(' ');
    }

    case 'diamond':
      return 'M 50 3 L 96 50 L 50 97 L 4 50 Z';

    case 'polygon': {
      const sides = Math.max(3, Math.min(12, Math.round(Number(meta.sides ?? 6))));
      const R = 47;
      const pts: string[] = [];
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides - Math.PI / 2;
        pts.push(`${i === 0 ? 'M' : 'L'} ${fmt(cx + R * Math.cos(a))} ${fmt(cy + R * Math.sin(a))}`);
      }
      pts.push('Z');
      return pts.join(' ');
    }

    case 'star': {
      const points = Math.max(4, Math.min(20, Math.round(Number(meta.points ?? 5))));
      const outer = 47;
      const inner = outer * Math.max(0.2, Math.min(0.85, Number(meta.innerRatio ?? 0.45)));
      const pts: string[] = [];
      for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / points - Math.PI / 2;
        pts.push(`${i === 0 ? 'M' : 'L'} ${fmt(cx + r * Math.cos(a))} ${fmt(cy + r * Math.sin(a))}`);
      }
      pts.push('Z');
      return pts.join(' ');
    }

    case 'badge': {
      // Smooth scalloped seal (ideal for photo stickers & stamps!)
      const lobes = Math.max(6, Math.min(24, Math.round(Number(meta.points ?? 12))));
      const outer = 47;
      const inner = outer * Math.max(0.75, Math.min(0.95, Number(meta.innerRatio ?? 0.86)));
      const step = (2 * Math.PI) / lobes;
      const d: string[] = [];
      for (let i = 0; i < lobes; i++) {
        const a0 = i * step - Math.PI / 2;
        const aMid = a0 + step / 2;
        const a1 = a0 + step;
        const x0 = cx + inner * Math.cos(a0);
        const y0 = cy + inner * Math.sin(a0);
        const xm = cx + (outer + 4.5) * Math.cos(aMid);
        const ym = cy + (outer + 4.5) * Math.sin(aMid);
        const x1 = cx + inner * Math.cos(a1);
        const y1 = cy + inner * Math.sin(a1);
        if (i === 0) d.push(`M ${fmt(x0)} ${fmt(y0)}`);
        d.push(`Q ${fmt(xm)} ${fmt(ym)} ${fmt(x1)} ${fmt(y1)}`);
      }
      d.push('Z');
      return d.join(' ');
    }

    case 'flower': {
      const petals = Math.max(4, Math.min(12, Math.round(Number(meta.petals ?? 6))));
      const R = 46;
      const inner = R * 0.56;
      const step = (2 * Math.PI) / petals;
      const d: string[] = [];
      for (let i = 0; i < petals; i++) {
        const a0 = i * step - Math.PI / 2;
        const a1 = a0 + step;
        const c1 = a0 + step * 0.28;
        const c2 = a0 + step * 0.72;
        const x0 = cx + inner * Math.cos(a0);
        const y0 = cy + inner * Math.sin(a0);
        const cx1 = cx + (R + 10) * Math.cos(c1);
        const cy1 = cy + (R + 10) * Math.sin(c1);
        const cx2 = cx + (R + 10) * Math.cos(c2);
        const cy2 = cy + (R + 10) * Math.sin(c2);
        const x1 = cx + inner * Math.cos(a1);
        const y1 = cy + inner * Math.sin(a1);
        if (i === 0) d.push(`M ${fmt(x0)} ${fmt(y0)}`);
        d.push(`C ${fmt(cx1)} ${fmt(cy1)} ${fmt(cx2)} ${fmt(cy2)} ${fmt(x1)} ${fmt(y1)}`);
      }
      d.push('Z');
      return d.join(' ');
    }

    case 'heart':
      return 'M 50 90 C 50 90 8 63 8 34 C 8 18 20 8 33 8 C 42 8 47 13 50 21 C 53 13 58 8 67 8 C 80 8 92 18 92 34 C 92 63 50 90 50 90 Z';

    case 'shield':
      return 'M 50 4 L 90 16 L 90 48 C 90 73 72 88 50 96 C 28 88 10 73 10 48 L 10 16 Z';

    case 'cloud':
      return 'M 24 78 C 11 78 4 69 4 58 C 4 49 10 42 18 40 C 19 28 29 19 42 19 C 50 19 57 22 61 28 C 65 25 70 24 75 26 C 83 29 88 36 88 45 C 94 48 97 54 97 61 C 97 71 89 78 78 78 Z';

    case 'cross':
      return 'M 34 6 L 66 6 L 66 34 L 94 34 L 94 66 L 66 66 L 66 94 L 34 94 L 34 66 L 6 66 L 6 34 L 34 34 Z';

    case 'speechBubble':
      return 'M 18 10 L 82 10 Q 94 10 94 22 L 94 62 Q 94 74 82 74 L 44 74 L 24 92 L 28 74 L 18 74 Q 6 74 6 62 L 6 22 Q 6 10 18 10 Z';

    case 'blob': {
      const rand = mulberry32(Number(meta.blobSeed ?? 4219));
      const n = 8;
      const pts: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < n; i++) {
        const a = (i * 2 * Math.PI) / n;
        const r = 34 + rand() * 14;
        pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
      }
      // Closed Catmull-Rom -> cubic Bezier
      const d: string[] = [`M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`];
      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % n];
        const p3 = pts[(i + 2) % n];
        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = p1.y + (p2.y - p0.y) / 6;
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = p2.y - (p3.y - p1.y) / 6;
        d.push(`C ${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2.x)} ${fmt(p2.y)}`);
      }
      d.push('Z');
      return d.join(' ');
    }
  }
}

// ── Jigsaw Puzzle Generator (watertight shared cubic-bezier edges) ───────────

interface Pt { x: number; y: number; }
interface CubicSeg { cp1: Pt; cp2: Pt; end: Pt; }

/**
 * Generates one classic jigsaw edge curve from p0 to p1 with tab height `tabH`
 * (`+1` or `-1` * tabSize). Returned segments are strictly ordered p0 -> p1.
 */
function buildJigsawEdge(
  p0: Pt,
  p1: Pt,
  dir: 1 | -1,
  tabDepth: number,
  jitter: number,
): CubicSeg[] {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return [{ cp1: p0, cp2: p1, end: p1 }];

  // Unit tangent (tx, ty) and unit normal (nx, ny)
  const tx = dx / L;
  const ty = dy / L;
  const nx = -ty;
  const ny = tx;

  const map = (u: number, v: number): Pt => ({
    x: p0.x + tx * (u * L) + nx * (v * tabDepth * dir),
    y: p0.y + ty * (u * L) + ny * (v * tabDepth * dir),
  });

  const c = 0.5 + jitter;
  return [
    { cp1: map(c - 0.18, 0.00), cp2: map(c - 0.04, 0.02), end: map(c - 0.09, 0.28) },
    { cp1: map(c - 0.14, 0.55), cp2: map(c - 0.19, 1.00), end: map(c,        1.00) },
    { cp1: map(c + 0.19, 1.00), cp2: map(c + 0.14, 0.55), end: map(c + 0.09, 0.28) },
    { cp1: map(c + 0.04, 0.02), cp2: map(c + 0.18, 0.00), end: p1 },
  ];
}

function reverseEdge(startPt: Pt, segs: CubicSeg[]): CubicSeg[] {
  const out: CubicSeg[] = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const end = i === 0 ? startPt : segs[i - 1].end;
    out.push({ cp1: segs[i].cp2, cp2: segs[i].cp1, end });
  }
  return out;
}

function segsToPathCmds(segs: CubicSeg[]): string {
  return segs
    .map(s => `C ${fmt(s.cp1.x)} ${fmt(s.cp1.y)} ${fmt(s.cp2.x)} ${fmt(s.cp2.y)} ${fmt(s.end.x)} ${fmt(s.end.y)}`)
    .join(' ');
}

export interface PuzzlePiece {
  row: number;
  col: number;
  pathD: string;
  /** Offset direction from puzzle center when rendering exploded gap preview. */
  dx: number;
  dy: number;
}

export interface PuzzleGridData {
  rows: number;
  cols: number;
  width: number;
  height: number;
  pieces: PuzzlePiece[];
  /** Outer rect + unique interior cut curves (zero double-cuts for laser/plotter). */
  singleLinePaths: string[];
  outerRectPath: string;
}

export function buildPuzzleGrid(
  rowsRaw: number,
  colsRaw: number,
  width: number,
  height: number,
  seed: number,
  tabRatioRaw = 0.21,
): PuzzleGridData {
  const rows = Math.max(2, Math.min(6, Math.round(rowsRaw || 3)));
  const cols = Math.max(2, Math.min(6, Math.round(colsRaw || 3)));
  const tabRatio = Math.max(0.14, Math.min(0.28, Number(tabRatioRaw || 0.21)));
  const cellW = width / cols;
  const cellH = height / rows;
  const tabDepth = Math.min(cellW, cellH) * tabRatio;
  const rand = mulberry32(seed || 1337);

  // Corner vertices (rows+1) x (cols+1)
  const corners: Pt[][] = [];
  for (let r = 0; r <= rows; r++) {
    const rowPts: Pt[] = [];
    for (let c = 0; c <= cols; c++) {
      rowPts.push({ x: c * cellW, y: r * cellH });
    }
    corners.push(rowPts);
  }

  // Interior horizontal edges: hEdges[r][c] goes from (r, c) -> (r, c+1) for r=1..rows-1
  const hEdges: CubicSeg[][][] = [];
  for (let r = 1; r < rows; r++) {
    const rowEdges: CubicSeg[][] = [];
    for (let c = 0; c < cols; c++) {
      const dir: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const jitter = (rand() - 0.5) * 0.06;
      rowEdges.push(buildJigsawEdge(corners[r][c], corners[r][c + 1], dir, tabDepth, jitter));
    }
    hEdges.push(rowEdges);
  }

  // Interior vertical edges: vEdges[r][c] goes from (r, c) -> (r+1, c) for c=1..cols-1
  const vEdges: CubicSeg[][][] = [];
  for (let r = 0; r < rows; r++) {
    const rowEdges: CubicSeg[][] = [];
    for (let c = 1; c < cols; c++) {
      const dir: 1 | -1 = rand() > 0.5 ? 1 : -1;
      const jitter = (rand() - 0.5) * 0.06;
      rowEdges.push(buildJigsawEdge(corners[r][c], corners[r + 1][c], dir, tabDepth, jitter));
    }
    vEdges.push(rowEdges);
  }

  const pieces: PuzzlePiece[] = [];
  const centerR = (rows - 1) / 2;
  const centerC = (cols - 1) / 2;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tl = corners[r][c];
      const tr = corners[r][c + 1];
      const br = corners[r + 1][c + 1];
      const bl = corners[r + 1][c];

      const cmds: string[] = [`M ${fmt(tl.x)} ${fmt(tl.y)}`];

      // Top edge (left -> right)
      if (r === 0) {
        cmds.push(`L ${fmt(tr.x)} ${fmt(tr.y)}`);
      } else {
        cmds.push(segsToPathCmds(hEdges[r - 1][c]));
      }

      // Right edge (top -> bottom)
      if (c === cols - 1) {
        cmds.push(`L ${fmt(br.x)} ${fmt(br.y)}`);
      } else {
        cmds.push(segsToPathCmds(vEdges[r][c]));
      }

      // Bottom edge (right -> left)
      if (r === rows - 1) {
        cmds.push(`L ${fmt(bl.x)} ${fmt(bl.y)}`);
      } else {
        cmds.push(segsToPathCmds(reverseEdge(bl, hEdges[r][c])));
      }

      // Left edge (bottom -> top)
      if (c === 0) {
        cmds.push(`L ${fmt(tl.x)} ${fmt(tl.y)}`);
      } else {
        cmds.push(segsToPathCmds(reverseEdge(tl, vEdges[r][c - 1])));
      }

      cmds.push('Z');
      pieces.push({
        row: r,
        col: c,
        pathD: cmds.join(' '),
        dx: c - centerC,
        dy: r - centerR,
      });
    }
  }

  const outerRectPath = `M 0 0 L ${fmt(width)} 0 L ${fmt(width)} ${fmt(height)} L 0 ${fmt(height)} Z`;
  const singleLinePaths: string[] = [outerRectPath];

  for (let r = 1; r < rows; r++) {
    const start = corners[r][0];
    const parts: string[] = [`M ${fmt(start.x)} ${fmt(start.y)}`];
    for (let c = 0; c < cols; c++) {
      parts.push(segsToPathCmds(hEdges[r - 1][c]));
    }
    singleLinePaths.push(parts.join(' '));
  }
  for (let c = 1; c < cols; c++) {
    const start = corners[0][c];
    const parts: string[] = [`M ${fmt(start.x)} ${fmt(start.y)}`];
    for (let r = 0; r < rows; r++) {
      parts.push(segsToPathCmds(vEdges[r][c - 1]));
    }
    singleLinePaths.push(parts.join(' '));
  }

  return { rows, cols, width, height, pieces, singleLinePaths, outerRectPath };
}

// ── Asset SVG Geometry Extraction (for sticker/badge/frame masks) ────────────

function isWhiteFill(val: string | null | undefined): boolean {
  if (!val) return false;
  const c = val.trim().toLowerCase();
  return c === '#fff' || c === '#ffffff' || c === 'white' || c === 'rgb(255, 255, 255)' || c === 'rgb(255,255,255)';
}

export interface ExtractedAssetClip {
  viewBox: { x: number; y: number; w: number; h: number };
  /** Clean geometry elements (stripped of fill/stroke/style) suitable for <clipPath>. */
  clipElementsXml: string;
  /** Same geometry elements converted to stroke-only XML for cut SVG export. */
  cutElementsXml: string;
  /** Individual element descriptors for Canvas 2D Path2D drawing. */
  shapes: Array<{ tag: string; attrs: Record<string, string> }>;
}

const GEOM_TAGS = new Set(['path', 'circle', 'ellipse', 'rect', 'polygon']);

function parseViewBox(svg: Element): { x: number; y: number; w: number; h: number } {
  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const nums = vb.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
    }
  }
  const w = parseFloat(svg.getAttribute('width') || '100') || 100;
  const h = parseFloat(svg.getAttribute('height') || '100') || 100;
  return { x: 0, y: 0, w, h };
}

export function extractAssetClipData(rawSvg: string): ExtractedAssetClip | null {
  try {
    const doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    if (!svg) return null;

    const viewBox = parseViewBox(svg);
    const allNodes = Array.from(svg.querySelectorAll('*'));

    const hasNonWhiteFill = allNodes.some(el => {
      if (!GEOM_TAGS.has(el.tagName.toLowerCase())) return false;
      const f = el.getAttribute('fill') || (el as SVGElement).style?.fill;
      return !!f && f !== 'none' && !isWhiteFill(f);
    });

    const clipParts: string[] = [];
    const cutParts: string[] = [];
    const shapes: Array<{ tag: string; attrs: Record<string, string> }> = [];

    for (const el of allNodes) {
      const tag = el.tagName.toLowerCase();
      if (!GEOM_TAGS.has(tag)) continue;
      // Ignore shapes inside <defs>, <clipPath>, <mask>
      if (el.closest('defs, clipPath, mask, pattern')) continue;

      const fill = el.getAttribute('fill') || (el as SVGElement).style?.fill || '';
      const stroke = el.getAttribute('stroke') || (el as SVGElement).style?.stroke || '';

      // Skip inner white cutouts (checkmarks, stars, hearts) so photo fills whole badge
      if (hasNonWhiteFill && isWhiteFill(fill) && (!stroke || stroke === 'none')) {
        continue;
      }
      // Skip pure stroke-only decorative rings when solid fills already exist
      if (hasNonWhiteFill && (fill === 'none' || fill === 'transparent') && stroke && stroke !== 'none') {
        continue;
      }

      const keptAttrs: Record<string, string> = {};
      const attrNames = ['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'points', 'transform'];
      for (const name of attrNames) {
        const val = el.getAttribute(name);
        if (val !== null) keptAttrs[name] = val;
      }
      if (Object.keys(keptAttrs).length === 0) continue;

      const attrStr = Object.entries(keptAttrs)
        .map(([k, v]) => `${k}="${escAttr(v)}"`)
        .join(' ');

      clipParts.push(`<${tag} ${attrStr}/>`);
      cutParts.push(`<${tag} ${attrStr} fill="none" stroke="#000000" stroke-width="0.25" vector-effect="non-scaling-stroke"/>`);
      shapes.push({ tag, attrs: keptAttrs });
    }

    if (!clipParts.length) return null;

    return {
      viewBox,
      clipElementsXml: clipParts.join(''),
      cutElementsXml: cutParts.join(''),
      shapes,
    };
  } catch {
    return null;
  }
}

// ── Live Inline SVG Builder (for Canvas Display) ─────────────────────────────

export interface RenderMaskOptions {
  /** Override cut guide visibility (false for PNG/PDF exports). */
  hideCutGuide?: boolean;
  /** Raw SVG markup when maskSource === 'asset'. */
  assetRawSvg?: string;
  /** Physical element dimensions in mm (used to scale cutOffsetMm accurately). */
  widthMm?: number;
  heightMm?: number;
}

function imagePlacementAttrs(meta: PhotoMaskMeta, w: number, h: number): string {
  const preserve = meta.objectFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
  const zoom = Math.max(1, Math.min(4, Number(meta.zoom ?? 1)));
  const panX = ((Number(meta.posX ?? 0)) / 100) * w;
  const panY = ((Number(meta.posY ?? 0)) / 100) * h;
  const rot = Number(meta.imgRotation ?? 0);
  const sx = meta.flipH ? -zoom : zoom;
  const sy = meta.flipV ? -zoom : zoom;
  const cx = w / 2;
  const cy = h / 2;
  const transform = `translate(${fmt(cx + panX)} ${fmt(cy + panY)}) rotate(${fmt(rot)}) scale(${fmt(sx)} ${fmt(sy)}) translate(${fmt(-cx)} ${fmt(-cy)})`;
  return `x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="${preserve}" transform="${transform}"`;
}

/**
 * Computes the uniform scale factor to apply `cutOffsetMm` outward/inward from
 * the shape center (0.5, 0.5) relative to the element's physical size.
 */
function offsetScaleFactor(meta: PhotoMaskMeta, widthMm: number, heightMm: number): { sx: number; sy: number } {
  const off = Number(meta.cutOffsetMm ?? 0);
  if (Math.abs(off) < 0.01) return { sx: 1, sy: 1 };
  const halfW = Math.max(1, widthMm / 2);
  const halfH = Math.max(1, heightMm / 2);
  return {
    sx: Math.max(0.2, (halfW + off) / halfW),
    sy: Math.max(0.2, (halfH + off) / halfH),
  };
}

export function renderPhotoMaskSvg(
  meta: PhotoMaskMeta,
  elementW: number,
  elementH: number,
  uid: string,
  opts: RenderMaskOptions = {},
): string {
  const w = Math.max(20, elementW || 220);
  const h = Math.max(20, elementH || 220);
  const imgSrc = meta.src || createPlaceholderSvgDataUrl();
  const isPlaceholder = !meta.src;
  const showGuide = !opts.hideCutGuide && meta.showCutGuide !== false;
  const guideColor = meta.cutGuideColor || '#ef4444';
  const borderW = Math.max(0, Number(meta.borderWidth ?? 0));
  const borderColor = meta.borderColor || '#ffffff';
  const bgFill = meta.bgColor && meta.bgColor !== 'transparent' ? meta.bgColor : 'none';
  const widthMm = opts.widthMm ?? (w * 25.4) / 96;
  const heightMm = opts.heightMm ?? (h * 25.4) / 96;
  const offScale = offsetScaleFactor(meta, widthMm, heightMm);

  // ── 1. Jigsaw Puzzle Mode ────────────────────────────────────────────────
  if (meta.maskSource === 'puzzle') {
    const gap = Math.max(0, Number(meta.puzzleGap ?? 0));
    const pad = gap > 0 ? Math.max(14, gap * 2.5) : 0;
    const puzzleW = Math.max(20, w - pad * 2);
    const puzzleH = Math.max(20, h - pad * 2);
    const grid = buildPuzzleGrid(
      meta.puzzleRows,
      meta.puzzleCols,
      puzzleW,
      puzzleH,
      meta.puzzleSeed,
      meta.puzzleTabSize,
    );
    const imgAttrs = imagePlacementAttrs(meta, puzzleW, puzzleH);
    const defsParts: string[] = [];
    const pieceLayers: string[] = [];
    const guideParts: string[] = [];

    grid.pieces.forEach((piece, idx) => {
      const clipId = `pm-pz-${uid}-${idx}`;
      defsParts.push(`<clipPath id="${clipId}"><path d="${piece.pathD}"/></clipPath>`);
      const tx = pad + piece.dx * gap;
      const ty = pad + piece.dy * gap;
      const pieceTransform = `translate(${fmt(tx)} ${fmt(ty)})`;
      pieceLayers.push(
        `<g transform="${pieceTransform}">` +
          (bgFill !== 'none' ? `<path d="${piece.pathD}" fill="${escAttr(bgFill)}"/>` : '') +
          `<g clip-path="url(#${clipId})">` +
            `<image href="${escAttr(imgSrc)}" ${imgAttrs}/>` +
          `</g>` +
          (borderW > 0
            ? `<path d="${piece.pathD}" fill="none" stroke="${escAttr(borderColor)}" stroke-width="${fmt(borderW)}" stroke-linejoin="round"/>`
            : '') +
        `</g>`,
      );
      if (showGuide) {
        guideParts.push(
          `<path transform="${pieceTransform}" d="${piece.pathD}" fill="none" stroke="${escAttr(guideColor)}" stroke-width="1.2" stroke-dasharray="4 3" class="ct-cut-guide"/>`,
        );
      }
    });

    const singleLineGuide = showGuide && meta.puzzleCutMode === 'single-line' && gap === 0
      ? grid.singleLinePaths
          .map(d => `<path transform="translate(${fmt(pad)} ${fmt(pad)})" d="${d}" fill="none" stroke="${escAttr(guideColor)}" stroke-width="1.2" stroke-dasharray="4 3" class="ct-cut-guide"/>`)
          .join('')
      : guideParts.join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(w)} ${fmt(h)}" width="100%" height="100%" style="display:block;overflow:visible;">` +
      `<defs>${defsParts.join('')}</defs>` +
      pieceLayers.join('') +
      singleLineGuide +
    `</svg>`;
  }

  // ── 2. Asset Sticker / Frame Mode ────────────────────────────────────────
  if (meta.maskSource === 'asset' && opts.assetRawSvg) {
    const extracted = extractAssetClipData(opts.assetRawSvg);
    if (extracted) {
      const vb = extracted.viewBox;
      // Preserve aspect ratio centered inside (0..w, 0..h)
      const scale = Math.min(w / vb.w, h / vb.h);
      const tx = (w - vb.w * scale) / 2 - vb.x * scale;
      const ty = (h - vb.h * scale) / 2 - vb.y * scale;
      const mapTransform = `translate(${fmt(tx)} ${fmt(ty)}) scale(${fmt(scale)})`;
      const clipId = `pm-asset-${uid}`;
      const imgAttrs = imagePlacementAttrs(isPlaceholder ? { ...meta, zoom: 1, posX: 0, posY: 0, imgRotation: 0 } : meta, w, h);

      const cutTransform = (offScale.sx !== 1 || offScale.sy !== 1)
        ? `translate(${fmt(w / 2)} ${fmt(h / 2)}) scale(${fmt(offScale.sx)} ${fmt(offScale.sy)}) translate(${fmt(-w / 2)} ${fmt(-h / 2)}) ${mapTransform}`
        : mapTransform;

      const borderSvg = borderW > 0
        ? `<g transform="${mapTransform}" fill="none" stroke="${escAttr(borderColor)}" stroke-width="${fmt(borderW / scale)}" stroke-linejoin="round" stroke-linecap="round">${extracted.clipElementsXml}</g>`
        : '';

      const guideSvg = showGuide
        ? `<g transform="${cutTransform}" fill="none" stroke="${escAttr(guideColor)}" stroke-width="${fmt(1.3 / (scale * offScale.sx))}" stroke-dasharray="${fmt(4 / scale)} ${fmt(3 / scale)}" class="ct-cut-guide">${extracted.clipElementsXml}</g>`
        : '';

      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(w)} ${fmt(h)}" width="100%" height="100%" style="display:block;overflow:visible;">` +
        `<defs><clipPath id="${clipId}"><g transform="${mapTransform}">${extracted.clipElementsXml}</g></clipPath></defs>` +
        (bgFill !== 'none' ? `<g transform="${mapTransform}" fill="${escAttr(bgFill)}">${extracted.clipElementsXml}</g>` : '') +
        `<g clip-path="url(#${clipId})"><image href="${escAttr(imgSrc)}" ${imgAttrs}/></g>` +
        borderSvg +
        guideSvg +
      `</svg>`;
    }
  }

  // ── 3. Procedural Shape Mode (default) ───────────────────────────────────
  const pathD = buildProceduralShapePath(meta);
  const clipId = `pm-shape-${uid}`;
  const sx = w / 100;
  const sy = h / 100;
  const mapTransform = `scale(${fmt(sx)} ${fmt(sy)})`;
  const cutTransform = (offScale.sx !== 1 || offScale.sy !== 1)
    ? `translate(${fmt(w / 2)} ${fmt(h / 2)}) scale(${fmt(offScale.sx)} ${fmt(offScale.sy)}) translate(${fmt(-w / 2)} ${fmt(-h / 2)}) ${mapTransform}`
    : mapTransform;

  const imgAttrs = imagePlacementAttrs(isPlaceholder ? { ...meta, zoom: 1, posX: 0, posY: 0, imgRotation: 0 } : meta, w, h);

  const borderSvg = borderW > 0
    ? `<path d="${pathD}" transform="${mapTransform}" fill="none" stroke="${escAttr(borderColor)}" stroke-width="${fmt(borderW / Math.min(sx, sy))}" stroke-linejoin="round" stroke-linecap="round"/>`
    : '';

  const guideSvg = showGuide
    ? `<path d="${pathD}" transform="${cutTransform}" fill="none" stroke="${escAttr(guideColor)}" stroke-width="1.3" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" class="ct-cut-guide"/>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(w)} ${fmt(h)}" width="100%" height="100%" style="display:block;overflow:visible;">` +
    `<defs><clipPath id="${clipId}"><path d="${pathD}" transform="${mapTransform}"/></clipPath></defs>` +
    (bgFill !== 'none' ? `<path d="${pathD}" transform="${mapTransform}" fill="${escAttr(bgFill)}"/>` : '') +
    `<g clip-path="url(#${clipId})"><image href="${escAttr(imgSrc)}" ${imgAttrs}/></g>` +
    borderSvg +
    guideSvg +
  `</svg>`;
}

// ── Exact Physical-mm Cut SVG Builder (for CricutCutSvgExport) ───────────────

/**
 * Generates exact vector SVG cut markup positioned at `(xMm, yMm)` with
 * dimensions `(wMm, hMm)` and optional rotation `rotateDeg` around its center.
 */
export function buildCutSvgFragmentMm(
  meta: PhotoMaskMeta,
  xMm: number,
  yMm: number,
  wMm: number,
  hMm: number,
  rotateDeg: number | undefined,
  idPrefix: string,
  assetRawSvg?: string,
): string {
  const cx = xMm + wMm / 2;
  const cy = yMm + hMm / 2;
  const rotPart = rotateDeg ? ` rotate(${fmt(rotateDeg)} ${fmt(cx)} ${fmt(cy)})` : '';
  const offScale = offsetScaleFactor(meta, wMm, hMm);
  const offPart = (offScale.sx !== 1 || offScale.sy !== 1)
    ? ` translate(${fmt(cx)} ${fmt(cy)}) scale(${fmt(offScale.sx)} ${fmt(offScale.sy)}) translate(${fmt(-cx)} ${fmt(-cy)})`
    : '';

  // 1. Jigsaw Puzzle (no visual gap in physical cut — exact interlocking lines!)
  if (meta.maskSource === 'puzzle') {
    const grid = buildPuzzleGrid(
      meta.puzzleRows,
      meta.puzzleCols,
      wMm,
      hMm,
      meta.puzzleSeed,
      meta.puzzleTabSize,
    );
    const groupTransform = `transform="${rotPart.trim()} translate(${fmt(xMm)} ${fmt(yMm)})"`;
    if (meta.puzzleCutMode === 'single-line') {
      const lines = grid.singleLinePaths.map((d, idx) =>
        `      <path id="${idPrefix}-linha-${idx + 1}" d="${d}" fill="none" stroke="#000000" stroke-width="0.25"/>`,
      ).join('\n');
      return `    <g id="${idPrefix}" ${groupTransform}>\n${lines}\n    </g>`;
    }
    const piecePaths = grid.pieces.map((p, idx) =>
      `      <path id="${idPrefix}-peca-${idx + 1}" d="${p.pathD}" fill="none" stroke="#000000" stroke-width="0.25"/>`,
    ).join('\n');
    return `    <g id="${idPrefix}" ${groupTransform}>\n${piecePaths}\n    </g>`;
  }

  // 2. Asset Sticker / Badge / Frame
  if (meta.maskSource === 'asset' && assetRawSvg) {
    const extracted = extractAssetClipData(assetRawSvg);
    if (extracted) {
      const vb = extracted.viewBox;
      const scale = Math.min(wMm / vb.w, hMm / vb.h);
      const tx = xMm + (wMm - vb.w * scale) / 2 - vb.x * scale;
      const ty = yMm + (hMm - vb.h * scale) / 2 - vb.y * scale;
      const gTransform = `${rotPart}${offPart} translate(${fmt(tx)} ${fmt(ty)}) scale(${fmt(scale)})`.trim();
      const stroked = extracted.shapes.map((s, idx) => {
        const attrStr = Object.entries(s.attrs).map(([k, v]) => `${k}="${escAttr(v)}"`).join(' ');
        const sw = fmt(0.25 / (scale * offScale.sx));
        return `      <${s.tag} id="${idPrefix}-${idx + 1}" ${attrStr} fill="none" stroke="#000000" stroke-width="${sw}"/>`;
      }).join('\n');
      return `    <g id="${idPrefix}" transform="${gTransform}">\n${stroked}\n    </g>`;
    }
  }

  // 3. Procedural Shape
  const pathD = buildProceduralShapePath(meta);
  const sx = wMm / 100;
  const sy = hMm / 100;
  const gTransform = `${rotPart}${offPart} translate(${fmt(xMm)} ${fmt(yMm)}) scale(${fmt(sx)} ${fmt(sy)})`.trim();
  const sw = fmt(0.25 / (Math.min(sx, sy) * Math.min(offScale.sx, offScale.sy)));
  return `    <g id="${idPrefix}" transform="${gTransform}">\n      <path id="${idPrefix}-contorno" d="${pathD}" fill="none" stroke="#000000" stroke-width="${sw}"/>\n    </g>`;
}

// ── High-Res Rasterizer for PNG / PDF Export (bypasses html2canvas SVG bugs) ─

/**
 * Renders a PhotoMask element cleanly to an off-screen Canvas 2D (300 DPI-ready,
 * NO dashed red cut guide!) and returns a PNG data URL. Used by
 * ExportNormalizer.ts so ImageExport and PdfVectorExport always render the
 * clipped photo identically to the live browser canvas.
 */
export async function rasterizePhotoMaskToDataUrl(
  meta: PhotoMaskMeta,
  pxW: number,
  pxH: number,
  assetRawSvg?: string,
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const dpr = 2; // crisp retina/print output without blowing up RAM
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(pxW * dpr));
  canvas.height = Math.max(1, Math.round(pxH * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(dpr, dpr);

  const svgStr = renderPhotoMaskSvg(meta, pxW, pxH, `exp-${Math.random().toString(36).slice(2, 7)}`, {
    hideCutGuide: true,
    assetRawSvg,
  });

  // Render the self-contained SVG (embedded data URL photo!) onto the canvas.
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = blobUrl;
    });
    ctx.drawImage(img, 0, 0, pxW, pxH);
    return canvas.toDataURL('image/png');
  } catch (err) {
    console.warn('[PhotoMaskEngine] Failed to rasterize mask SVG for export:', err);
    return null;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
