/**
 * ShapeBrowserUI.ts — Reusable Doory-inspired sticker & shape browser.
 *
 * Mirrors Doory's StickerPanel UX:
 *   - Pill search input with clear button
 *   - Pill category dropdown with item counts
 *   - Horizontal sub-collection filter chips (`All | ...`) when a category
 *     contains 2+ nested packs (e.g. Frames & Badges -> Frames | Badges)
 *   - 3-column visual SVG grid with optional drag-and-drop
 *
 * Shared by both ShapeTool (Forma) and StampTool (Carimbo / Selo).
 */

import {
  ALL_SHAPE_ASSETS,
  SHAPE_COLLECTIONS,
  filterShapeAssets,
  type ShapeAsset,
} from './ShapeAssetLoader.js';
import { SafeStorage } from './SafeStorage.js';

export interface BrowserCustomItem {
  id:       string;
  label:    string;
  /** Raw inline SVG markup rendered inside the cell. */
  svgHtml:  string;
  /** Optional drag payload metadata. */
  dragData?: Record<string, string>;
}

export interface ShapeBrowserLabels {
  searchPlaceholder: string;
  clearSearch:       string;
  allCategories:     string;
  allPacks:          string;
  basicCategory:     string;
  noResults:         string;
  emptyPack:         string;
  categoryLabels?:   Record<string, string>;
  subLabels?:        Record<string, string>;
}

export interface ShapeBrowserOptions {
  /** localStorage key to remember the last selected category/subcollection. */
  storageKey: string;
  /** Default category on first visit (e.g. 'all', 'basic', or 'frames-badges'). */
  defaultCollection?: string;
  /** Default subcollection on first visit (e.g. 'all' or 'badges'). */
  defaultSubcollection?: string;
  /** Optional procedural shapes displayed under the "Basic" category. */
  basicItems?: BrowserCustomItem[];
  /** Optional leading card pinned at the top (e.g. StampTool's "Classic rings"). */
  leadingOption?: {
    id:      string;
    label:   string;
    svgHtml: string;
    active?: boolean;
    onSelect: () => void;
  };
  /** Currently selected asset id (highlights its cell). */
  activeAssetId?: string | null;
  /** Called when the user clicks an asset SVG cell. */
  onSelectAsset: (asset: ShapeAsset) => void;
  /** Called when the user clicks a procedural basic item. */
  onSelectBasic?: (item: BrowserCustomItem) => void;
  /** Optional dragstart hook for asset cells (ShapeTool drags onto canvas). */
  onDragStartAsset?: (asset: ShapeAsset, ev: DragEvent) => void;
  /** Optional dragstart hook for basic cells. */
  onDragStartBasic?: (item: BrowserCustomItem, ev: DragEvent) => void;
  /** Localized labels. */
  labels: ShapeBrowserLabels;
}

const STYLE_ID = 'ct-shape-browser-styles';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .ct-sb {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 12px 12px;
      height: 100%;
      box-sizing: border-box;
    }
    .ct-sb-search {
      position: relative;
      display: flex;
      align-items: center;
      height: 36px;
      padding: 0 10px 0 34px;
      border: 1px solid var(--border, #e4e4e7);
      border-radius: 999px;
      background: var(--bg-panel, #ffffff);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
      flex-shrink: 0;
    }
    .ct-sb-search:focus-within {
      border-color: var(--accent, #f97316);
      box-shadow: 0 0 0 3px var(--accent-subtle, rgba(249,115,22,0.14));
    }
    .ct-sb-search-icon {
      position: absolute;
      left: 11px;
      top: 50%;
      transform: translateY(-50%);
      font-size: 18px;
      color: var(--text-muted, #a1a1aa);
      pointer-events: none;
    }
    .ct-sb-search input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: none;
      background: transparent;
      color: var(--text-primary, #18181b);
      font-size: 12px;
      outline: none;
    }
    .ct-sb-clear {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: none;
      background: var(--bg-input, #f4f4f5);
      color: var(--text-secondary, #71717a);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }
    .ct-sb-clear:hover { background: var(--bg-hover, #e4e4e7); color: var(--text-primary, #18181b); }
    .ct-sb-clear .material-symbols-outlined { font-size: 13px; }

    .ct-sb-cat-wrap {
      position: relative;
      flex-shrink: 0;
    }
    .ct-sb-cat-btn {
      width: 100%;
      height: 36px;
      padding: 0 12px;
      border: 1px solid var(--border, #e4e4e7);
      border-radius: 999px;
      background: var(--bg-panel, #ffffff);
      color: var(--text-primary, #18181b);
      font-size: 12px;
      font-weight: 500;
      display: flex;
      align-items: center;
      justify-content: space-between;
      cursor: pointer;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .ct-sb-cat-btn:hover { border-color: var(--text-muted, #a1a1aa); }
    .ct-sb-cat-btn.open {
      border-color: var(--accent, #f97316);
      box-shadow: 0 0 0 3px var(--accent-subtle, rgba(249,115,22,0.14));
    }
    .ct-sb-cat-btn .material-symbols-outlined {
      font-size: 18px;
      color: var(--text-muted, #a1a1aa);
      transition: transform 0.15s ease;
    }
    .ct-sb-cat-btn.open .material-symbols-outlined { transform: rotate(180deg); }

    .ct-sb-menu {
      position: absolute;
      top: calc(100% + 5px);
      left: 0;
      right: 0;
      z-index: 30;
      max-height: 260px;
      overflow-y: auto;
      background: var(--bg-panel, #ffffff);
      border: 1px solid var(--border, #e4e4e7);
      border-radius: 12px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.14);
      padding: 5px;
      list-style: none;
      margin: 0;
    }
    .ct-sb-menu button {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 7px 10px;
      border: none;
      background: transparent;
      border-radius: 8px;
      font-size: 12px;
      color: var(--text-primary, #18181b);
      cursor: pointer;
      text-align: left;
    }
    .ct-sb-menu button:hover { background: var(--bg-input, #f4f4f5); }
    .ct-sb-menu button.active {
      background: var(--accent-subtle, rgba(249,115,22,0.12));
      color: var(--accent, #f97316);
      font-weight: 600;
    }
    .ct-sb-count {
      font-size: 11px;
      color: var(--text-muted, #a1a1aa);
      font-variant-numeric: tabular-nums;
    }
    .ct-sb-menu button.active .ct-sb-count { color: var(--accent, #f97316); }

    .ct-sb-chips {
      display: flex;
      flex-wrap: nowrap;
      gap: 5px;
      overflow-x: auto;
      padding-bottom: 2px;
      flex-shrink: 0;
      scrollbar-width: none;
    }
    .ct-sb-chips::-webkit-scrollbar { display: none; }
    .ct-sb-chip {
      border: 1px solid var(--border, #e4e4e7);
      background: transparent;
      color: var(--text-secondary, #71717a);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      transition: border-color 0.12s, background 0.12s, color 0.12s;
    }
    .ct-sb-chip:hover {
      border-color: var(--text-muted, #a1a1aa);
      color: var(--text-primary, #18181b);
    }
    .ct-sb-chip.active {
      border-color: var(--text-primary, #18181b);
      color: var(--text-primary, #18181b);
      background: var(--bg-input, #f4f4f5);
      font-weight: 600;
    }

    .ct-sb-grid-wrap {
      flex: 1;
      min-height: 180px;
      overflow-y: auto;
      border-top: 1px solid var(--border, #e4e4e7);
      padding-top: 10px;
    }
    .ct-sb-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      padding-bottom: 12px;
    }
    .ct-sb-cell {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      aspect-ratio: 1;
      padding: 8px;
      border: 1.5px solid transparent;
      border-radius: 10px;
      background: var(--bg-input, #f4f4f5);
      cursor: pointer;
      transition: transform 0.12s ease, border-color 0.12s ease, background 0.12s ease;
      overflow: hidden;
    }
    .ct-sb-cell:hover {
      border-color: var(--accent, #f97316);
      background: var(--bg-hover, rgba(0,0,0,0.05));
      transform: translateY(-1px) scale(1.03);
    }
    .ct-sb-cell.active {
      border-color: var(--accent, #f97316);
      background: var(--accent-subtle, rgba(249,115,22,0.12));
    }
    .ct-sb-cell img,
    .ct-sb-cell svg {
      width: 100%;
      height: 100%;
      object-fit: contain;
      pointer-events: none;
      user-select: none;
    }
    .ct-sb-badge {
      position: absolute;
      bottom: 3px;
      left: 3px;
      right: 3px;
      font-size: 9px;
      font-weight: 600;
      line-height: 1.2;
      text-align: center;
      color: var(--text-secondary, #71717a);
      background: rgba(255,255,255,0.85);
      border-radius: 4px;
      padding: 1px 3px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.12s ease;
      pointer-events: none;
    }
    .ct-sb-cell:hover .ct-sb-badge { opacity: 1; }
    [data-theme="dark"] .ct-sb-badge {
      background: rgba(24,24,27,0.85);
      color: rgba(244,244,245,0.8);
    }
    .ct-sb-leading-label {
      font-size: 9px;
      font-weight: 600;
      color: var(--text-secondary, #71717a);
      margin-top: 3px;
      line-height: 1.1;
      text-align: center;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ct-sb-empty {
      grid-column: 1 / -1;
      text-align: center;
      font-size: 12px;
      color: var(--text-muted, #a1a1aa);
      padding: 24px 8px;
      line-height: 1.4;
    }
    .ct-sb-section-tag {
      grid-column: 1 / -1;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: var(--text-muted, #a1a1aa);
      padding: 4px 2px 0;
    }
  `;
  document.head.appendChild(style);
}

interface FilterState {
  collection: string;
  subcollection: string;
}

function loadFilter(storageKey: string, fallbackCol: string, fallbackSub: string): FilterState {
  try {
    const raw = SafeStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FilterState>;
      if (typeof parsed.collection === 'string') {
        return {
          collection: parsed.collection,
          subcollection: typeof parsed.subcollection === 'string' ? parsed.subcollection : 'all',
        };
      }
    }
  } catch { /* ignore */ }
  return { collection: fallbackCol, subcollection: fallbackSub };
}

function saveFilter(storageKey: string, state: FilterState): void {
  try {
    SafeStorage.setItem(storageKey, JSON.stringify(state));
  } catch { /* ignore */ }
}

/**
 * Renders the Doory-style shape/sticker browser inside `container`.
 */
export function renderShapeBrowser(container: HTMLElement, opts: ShapeBrowserOptions): void {
  ensureStyles();

  const { labels, basicItems = [], leadingOption } = opts;
  const colLabel = (id: string, fallback: string) => labels.categoryLabels?.[id] ?? fallback;
  const subLabel = (id: string, fallback: string) => labels.subLabels?.[id] ?? fallback;

  const state = loadFilter(
    opts.storageKey,
    opts.defaultCollection ?? 'all',
    opts.defaultSubcollection ?? 'all',
  );

  // Guard against stale saved collection ids
  const hasBasic = basicItems.length > 0;
  if (
    state.collection !== 'all' &&
    !(state.collection === 'basic' && hasBasic) &&
    !SHAPE_COLLECTIONS.some(c => c.id === state.collection)
  ) {
    state.collection = 'all';
    state.subcollection = 'all';
  }

  let query = '';
  let menuOpen = false;

  const root = document.createElement('div');
  root.className = 'ct-sb';

  // Build category dropdown entries
  const totalCount = ALL_SHAPE_ASSETS.length + basicItems.length;
  const categoryOptions: Array<{ id: string; label: string; count: number }> = [
    { id: 'all', label: labels.allCategories, count: totalCount },
    ...(hasBasic ? [{ id: 'basic', label: labels.basicCategory, count: basicItems.length }] : []),
    ...SHAPE_COLLECTIONS.map(c => ({
      id: c.id,
      label: colLabel(c.id, c.label),
      count: c.assets.length,
    })),
  ];

  // Search box
  const searchWrap = document.createElement('div');
  searchWrap.className = 'ct-sb-search';
  searchWrap.innerHTML = `
    <span class="material-symbols-outlined ct-sb-search-icon">search</span>
    <input type="search" placeholder="${labels.searchPlaceholder}" aria-label="${labels.searchPlaceholder}">
    <button type="button" class="ct-sb-clear d-none" title="${labels.clearSearch}" aria-label="${labels.clearSearch}">
      <span class="material-symbols-outlined">close</span>
    </button>
  `;
  const searchInput = searchWrap.querySelector<HTMLInputElement>('input')!;
  const clearBtn = searchWrap.querySelector<HTMLButtonElement>('.ct-sb-clear')!;

  // Category dropdown
  const catWrap = document.createElement('div');
  catWrap.className = 'ct-sb-cat-wrap';
  const catBtn = document.createElement('button');
  catBtn.type = 'button';
  catBtn.className = 'ct-sb-cat-btn';
  const catMenu = document.createElement('ul');
  catMenu.className = 'ct-sb-menu d-none';
  catWrap.appendChild(catBtn);
  catWrap.appendChild(catMenu);

  // Sub-filter pill chips
  const chipsWrap = document.createElement('div');
  chipsWrap.className = 'ct-sb-chips';

  // Results grid
  const gridWrap = document.createElement('div');
  gridWrap.className = 'ct-sb-grid-wrap';
  const grid = document.createElement('div');
  grid.className = 'ct-sb-grid';
  gridWrap.appendChild(grid);

  root.appendChild(searchWrap);
  root.appendChild(catWrap);
  root.appendChild(chipsWrap);
  root.appendChild(gridWrap);

  container.innerHTML = '';
  container.appendChild(root);

  const closeMenu = () => {
    menuOpen = false;
    catBtn.classList.remove('open');
    catMenu.classList.add('d-none');
  };

  const renderCategoryButton = () => {
    const active = categoryOptions.find(o => o.id === state.collection) ?? categoryOptions[0];
    catBtn.innerHTML = `
      <span>${active.label}</span>
      <span class="material-symbols-outlined">expand_more</span>
    `;
  };

  const renderCategoryMenu = () => {
    catMenu.innerHTML = categoryOptions.map(opt => `
      <li>
        <button type="button" data-cat-id="${opt.id}" class="${opt.id === state.collection ? 'active' : ''}">
          <span>${opt.label}</span>
          <span class="ct-sb-count">${opt.count}</span>
        </button>
      </li>
    `).join('');

    catMenu.querySelectorAll<HTMLButtonElement>('button[data-cat-id]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextId = btn.dataset.catId!;
        state.collection = nextId;
        state.subcollection = 'all';
        saveFilter(opts.storageKey, state);
        closeMenu();
        renderCategoryButton();
        renderCategoryMenu();
        renderChips();
        renderGrid();
      });
    });
  };

  const renderChips = () => {
    const activeCol = SHAPE_COLLECTIONS.find(c => c.id === state.collection);
    if (!activeCol || activeCol.subcollections.length < 2) {
      chipsWrap.classList.add('d-none');
      chipsWrap.innerHTML = '';
      return;
    }

    chipsWrap.classList.remove('d-none');
    const chips = [
      { id: 'all', label: labels.allPacks },
      ...activeCol.subcollections.map(sc => ({ id: sc.id, label: subLabel(sc.id, sc.label) })),
    ];
    chipsWrap.innerHTML = chips.map(chip => `
      <button type="button" class="ct-sb-chip${state.subcollection === chip.id ? ' active' : ''}" data-sub-id="${chip.id}">
        ${chip.label}
      </button>
    `).join('');

    chipsWrap.querySelectorAll<HTMLButtonElement>('.ct-sb-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.subcollection = btn.dataset.subId!;
        saveFilter(opts.storageKey, state);
        renderChips();
        renderGrid();
      });
    });
  };

  const renderGrid = () => {
    grid.innerHTML = '';
    const q = query.trim().toLowerCase();
    let count = 0;

    // Optional pinned leading card (e.g. StampTool's "Classic rings")
    if (leadingOption && !q) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `ct-sb-cell${leadingOption.active ? ' active' : ''}`;
      cell.title = leadingOption.label;
      cell.innerHTML = `${leadingOption.svgHtml}<span class="ct-sb-leading-label">${leadingOption.label}</span>`;
      cell.addEventListener('click', (e) => {
        e.preventDefault();
        leadingOption.onSelect();
      });
      grid.appendChild(cell);
      count++;
    }

    // Basic procedural items
    const showBasic = hasBasic && (state.collection === 'all' || state.collection === 'basic');
    const matchingBasic = showBasic
      ? basicItems.filter(it => !q || it.label.toLowerCase().includes(q) || it.id.toLowerCase().includes(q))
      : [];

    if (matchingBasic.length > 0) {
      if (state.collection === 'all') {
        const tag = document.createElement('div');
        tag.className = 'ct-sb-section-tag';
        tag.textContent = labels.basicCategory;
        grid.appendChild(tag);
      }
      matchingBasic.forEach(item => {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'ct-sb-cell';
        cell.title = item.label;
        cell.draggable = !!opts.onDragStartBasic;
        cell.innerHTML = item.svgHtml;
        cell.addEventListener('click', (e) => {
          e.preventDefault();
          opts.onSelectBasic?.(item);
        });
        if (opts.onDragStartBasic) {
          cell.addEventListener('dragstart', (ev) => opts.onDragStartBasic!(item, ev));
        }
        grid.appendChild(cell);
        count++;
      });
    }

    // Asset SVG items
    const showAssets = state.collection !== 'basic';
    const matchingAssets = showAssets
      ? filterShapeAssets({
          collection: state.collection,
          subcollection: state.subcollection,
          query: q,
        })
      : [];

    if (matchingAssets.length > 0) {
      if (state.collection === 'all' && matchingBasic.length > 0) {
        const tag = document.createElement('div');
        tag.className = 'ct-sb-section-tag';
        tag.textContent = labels.allCategories;
        grid.appendChild(tag);
      }
      matchingAssets.forEach(asset => {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `ct-sb-cell${opts.activeAssetId === asset.id ? ' active' : ''}`;
        const packLabel = asset.subcollection
          ? subLabel(asset.subcollection, asset.subcollectionLabel ?? asset.subcollection)
          : colLabel(asset.collection, asset.collection);
        cell.title = `${asset.label} — ${packLabel}`;
        cell.draggable = !!opts.onDragStartAsset;
        cell.innerHTML = `
          <img src="${asset.url}" alt="${asset.label}" loading="lazy" draggable="false">
          ${(state.collection === 'all' || state.subcollection === 'all') ? `<span class="ct-sb-badge">${packLabel}</span>` : ''}
        `;
        cell.addEventListener('click', (e) => {
          e.preventDefault();
          opts.onSelectAsset(asset);
        });
        if (opts.onDragStartAsset) {
          cell.addEventListener('dragstart', (ev) => opts.onDragStartAsset!(asset, ev));
        }
        grid.appendChild(cell);
        count++;
      });
    }

    if (count === 0) {
      const empty = document.createElement('div');
      empty.className = 'ct-sb-empty';
      empty.textContent = q ? labels.noResults.replace('{q}', query.trim()) : labels.emptyPack;
      grid.appendChild(empty);
    }
  };

  // Event bindings
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    clearBtn.classList.toggle('d-none', !query);
    renderGrid();
  });

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    query = '';
    clearBtn.classList.add('d-none');
    searchInput.focus();
    renderGrid();
  });

  catBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menuOpen = !menuOpen;
    catBtn.classList.toggle('open', menuOpen);
    catMenu.classList.toggle('d-none', !menuOpen);
  });

  const onDocClick = (e: MouseEvent) => {
    if (!root.isConnected) {
      document.removeEventListener('click', onDocClick);
      return;
    }
    if (menuOpen && !catWrap.contains(e.target as Node)) closeMenu();
  };
  document.addEventListener('click', onDocClick);

  renderCategoryButton();
  renderCategoryMenu();
  renderChips();
  renderGrid();
}
