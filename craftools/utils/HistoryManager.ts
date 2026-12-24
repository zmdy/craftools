/**
 * HistoryManager — Undo/redo engine for CrafTools, inspired by Doory's
 * immutable snapshot history.
 *
 * Key properties:
 *  - Structural sharing: unchanged pages and elements reuse the previous
 *    snapshot's object references, keeping a 200-step stack light in memory
 *    and making duplicate detection O(pages) pointer comparisons.
 *  - Coalescing: continuous edits (dragging, sliders, arrow-key nudging,
 *    typing bursts) that share the same `coalesceKey` within `COALESCE_MS`
 *    replace the top of the stack instead of flooding it.
 *  - Sealing: `seal()` closes the active coalescing run (on page switch,
 *    undo/redo, etc.) so the next edit always starts a fresh step.
 *  - Place restoration: each step remembers `activePageId` and selected
 *    element `data-ct-id`s so undo/redo restores context, not just DOM.
 *  - Labels: every step carries a human-readable `label` exposed via
 *    `undoLabel` / `redoLabel` for dynamic button tooltips.
 */

import { StateSerializer, type EditorState, type ElementState, type PageState } from './StateSerializer';
import { SelectionManager } from './SelectionManager.js';
import type { Craftools_Element } from '../components/Element.js';

const MAX_STATES = 200;
const COALESCE_MS = 1200;

export interface HistorySnapshotOptions {
  /** Human-readable action label shown in Undo/Redo tooltips. */
  label?: string;
  /** Edits sharing this key within COALESCE_MS merge into the top step. */
  coalesceKey?: string;
}

export interface HistoryEntry {
  state: EditorState;
  label: string;
  key?: string;
  at: number;
  activePageId: string | null;
  selectionIds: string[];
}

/** Payload of the 'craftools-history-change' CustomEvent. */
export interface HistoryChangeDetail {
  canUndo: boolean;
  canRedo: boolean;
  count: number;
  depth: number;
  max: number;
  undoLabel: string | null;
  redoLabel: string | null;
}

/** Fast structural fingerprints cached per immutable snapshot node. */
const elementFingerprintCache = new WeakMap<ElementState, string>();
const pageFingerprintCache = new WeakMap<PageState, string>();

function fingerprintElement(el: ElementState): string {
  const cached = elementFingerprintCache.get(el);
  if (cached !== undefined) return cached;
  const fp = JSON.stringify(el);
  elementFingerprintCache.set(el, fp);
  return fp;
}

function fingerprintPageMeta(page: PageState): string {
  const cached = pageFingerprintCache.get(page);
  if (cached !== undefined) return cached;
  const fp = JSON.stringify({
    id: page.id,
    cssText: page.cssText,
    dataset: page.dataset,
    gridContainerHTML: page.gridContainerHTML,
  });
  pageFingerprintCache.set(page, fp);
  return fp;
}

/**
 * Produces an `EditorState` that shares object references with `prev` for
 * every page and element whose serialized content is identical.
 * Returns `prev` itself when nothing changed.
 */
function shareState(prev: EditorState | null, next: EditorState): EditorState {
  if (!prev) {
    // Prime caches for the initial snapshot
    for (const p of next.pages) {
      fingerprintPageMeta(p);
      for (const e of p.elements) fingerprintElement(e);
    }
    return next;
  }

  let anyPageChanged = prev.pages.length !== next.pages.length;
  const prevPagesById = new Map<string, PageState>();
  for (const p of prev.pages) prevPagesById.set(p.id, p);

  const sharedPages: PageState[] = next.pages.map((nextPage, i) => {
    const prevPage = prevPagesById.get(nextPage.id);
    if (!prevPage) {
      anyPageChanged = true;
      fingerprintPageMeta(nextPage);
      for (const e of nextPage.elements) fingerprintElement(e);
      return nextPage;
    }

    const metaSame = fingerprintPageMeta(prevPage) === fingerprintPageMeta(nextPage);
    let anyElChanged = prevPage.elements.length !== nextPage.elements.length;

    const prevElsById = new Map<string, ElementState>();
    for (const e of prevPage.elements) prevElsById.set(e.id, e);

    const sharedElements: ElementState[] = nextPage.elements.map((nextEl, j) => {
      const prevEl = prevElsById.get(nextEl.id);
      if (prevEl && fingerprintElement(prevEl) === fingerprintElement(nextEl)) {
        if (prevPage.elements[j] !== prevEl) anyElChanged = true;
        return prevEl;
      }
      anyElChanged = true;
      fingerprintElement(nextEl);
      return nextEl;
    });

    if (metaSame && !anyElChanged) {
      if (prev.pages[i] !== prevPage) anyPageChanged = true;
      return prevPage;
    }

    anyPageChanged = true;
    const merged: PageState = {
      ...nextPage,
      elements: sharedElements,
    };
    pageFingerprintCache.set(merged, fingerprintPageMeta(nextPage));
    return merged;
  });

  if (!anyPageChanged) return prev;
  return { pages: sharedPages };
}

function capturePlace(pagesWrapper: HTMLElement): { activePageId: string | null; selectionIds: string[] } {
  const selectedEls = new Set<HTMLElement>();
  const single = document.querySelector<HTMLElement>('craftools-element.craftools-selected');
  if (single && pagesWrapper.contains(single)) selectedEls.add(single);
  SelectionManager.getAll().forEach(el => {
    if (pagesWrapper.contains(el)) selectedEls.add(el);
  });

  const selectionIds: string[] = [];
  let activePageId: string | null = null;

  selectedEls.forEach(el => {
    const id = el.dataset.ctId;
    if (id) selectionIds.push(id);
    if (!activePageId) {
      activePageId = el.closest<HTMLElement>('.craftools-page')?.dataset.ctId ?? null;
    }
  });

  if (!activePageId) {
    const editor = document.querySelector<HTMLElement & { activePage?: HTMLElement | null }>('craftools-editor');
    activePageId = editor?.activePage?.dataset?.ctId
      ?? pagesWrapper.querySelector<HTMLElement>('.craftools-page')?.dataset.ctId
      ?? null;
  }

  return { activePageId, selectionIds };
}

function restorePlace(pagesWrapper: HTMLElement, entry: HistoryEntry): void {
  const { activePageId, selectionIds } = entry;

  if (activePageId) {
    const targetPage = pagesWrapper.querySelector<HTMLElement>(`.craftools-page[data-ct-id="${activePageId}"]`);
    if (targetPage) {
      const editor = document.querySelector<HTMLElement & { activePage?: HTMLElement | null }>('craftools-editor');
      if (editor) editor.activePage = targetPage;
    }
  }

  if (selectionIds.length === 0) return;

  const matched: HTMLElement[] = [];
  for (const id of selectionIds) {
    const el = pagesWrapper.querySelector<HTMLElement>(`craftools-element[data-ct-id="${id}"]`);
    if (el) matched.push(el);
  }
  if (matched.length === 0) return;

  requestAnimationFrame(() => {
    if (matched.length === 1) {
      const el = matched[0] as HTMLElement & { select?: () => void };
      el.select?.();
    } else {
      SelectionManager.clear();
      matched.forEach(el => SelectionManager.add(el as unknown as Craftools_Element));
    }
  });
}

class _HistoryManager {
  private _entries: HistoryEntry[] = [];
  private _index = -1;
  private _locked = false;
  private _sealed = false;

  // ─── Public API ──────────────────────────────────────────────────────

  /**
   * Captures the current page state and pushes it onto the history stack.
   * When `coalesceKey` matches the top entry within `COALESCE_MS` (and the
   * run hasn't been sealed), the top step is replaced in place.
   */
  snapshot(pagesWrapper?: HTMLElement | null, options: HistorySnapshotOptions = {}): void {
    if (this._locked) return;
    if (!pagesWrapper) {
      pagesWrapper = document.querySelector<HTMLElement>('#pages-wrapper');
    }
    if (!pagesWrapper) return;

    const rawState = StateSerializer.serialize(pagesWrapper);
    const top = this._index >= 0 ? this._entries[this._index] : null;
    const state = shareState(top?.state ?? null, rawState);

    // O(1) reference check — `shareState` returns `top.state` when identical
    if (top && state === top.state) return;

    const place = capturePlace(pagesWrapper);
    const now = Date.now();
    const label = options.label ?? (this._entries.length === 0 ? 'Initial' : '');
    const coalesceKey = options.coalesceKey;
    const atTip = this._index === this._entries.length - 1;

    if (
      coalesceKey !== undefined &&
      !this._sealed &&
      atTip &&
      this._index > 0 &&
      top?.key === coalesceKey &&
      now - top.at <= COALESCE_MS
    ) {
      this._entries[this._index] = {
        state,
        label: label || top.label,
        key: coalesceKey,
        at: now,
        activePageId: place.activePageId,
        selectionIds: place.selectionIds,
      };
      this._emit();
      return;
    }

    // Discard states ahead of the cursor (redo branch)
    if (this._index < this._entries.length - 1) {
      this._entries = this._entries.slice(0, this._index + 1);
    }

    this._entries.push({
      state,
      label,
      key: coalesceKey,
      at: now,
      activePageId: place.activePageId,
      selectionIds: place.selectionIds,
    });
    this._sealed = false;

    if (this._entries.length > MAX_STATES) {
      this._entries.shift();
    }

    this._index = this._entries.length - 1;
    this._emit();
  }

  /**
   * Ends the current coalescing run so the next edit always creates a new
   * history step (call on page change, undo/redo, or discrete boundaries).
   */
  seal(): void {
    this._sealed = true;
  }

  /**
   * Replaces the current snapshot without creating a new step (e.g. for
   * post-load normalization or silent initial sync).
   */
  replaceCurrent(pagesWrapper?: HTMLElement | null, label?: string): void {
    if (this._locked) return;
    if (!pagesWrapper) pagesWrapper = document.querySelector<HTMLElement>('#pages-wrapper');
    if (!pagesWrapper) return;

    const rawState = StateSerializer.serialize(pagesWrapper);
    if (this._index < 0 || this._entries.length === 0) {
      this.snapshot(pagesWrapper, { label: label ?? 'Initial' });
      return;
    }

    const top = this._entries[this._index];
    const state = shareState(top.state, rawState);
    const place = capturePlace(pagesWrapper);
    this._entries[this._index] = {
      ...top,
      state,
      label: label ?? top.label,
      activePageId: place.activePageId,
      selectionIds: place.selectionIds,
    };
    this._emit();
  }

  /** Undoes the last action. Returns true on success. */
  undo(pagesWrapper?: HTMLElement | null): boolean {
    if (!pagesWrapper) pagesWrapper = document.querySelector<HTMLElement>('#pages-wrapper');
    if (!pagesWrapper) return false;

    // If there are unsaved changes since the last snapshot (e.g. rapid Ctrl+Z
    // before a debounce timer fires), capture them first so undo steps back
    // from the visible canvas rather than skipping a step.
    if (this._index >= 0 && this._index === this._entries.length - 1) {
      const top = this._entries[this._index];
      const currentState = shareState(top.state, StateSerializer.serialize(pagesWrapper));
      if (currentState !== top.state) {
        this.seal();
        this.snapshot(pagesWrapper);
      }
    }

    if (!this.canUndo) return false;

    this._index--;
    this._sealed = true;
    this._restore(pagesWrapper);
    return true;
  }

  /** Redoes the last undone action. Returns true on success. */
  redo(pagesWrapper?: HTMLElement | null): boolean {
    if (!this.canRedo) return false;
    if (!pagesWrapper) pagesWrapper = document.querySelector<HTMLElement>('#pages-wrapper');
    if (!pagesWrapper) return false;

    this._index++;
    this._sealed = true;
    this._restore(pagesWrapper);
    return true;
  }

  get canUndo(): boolean { return this._index > 0; }
  get canRedo(): boolean { return this._index < this._entries.length - 1; }

  /** Number of undoable steps (cursor position). */
  get depth(): number { return Math.max(0, this._index); }

  /** Number of states currently stored (0 to maxStates). */
  get historyCount(): number { return this._entries.length; }

  /** Maximum number of stored states (MAX_STATES). */
  get maxStates(): number { return MAX_STATES; }

  /** Label of the step `undo()` would revert, or null if unavailable. */
  get undoLabel(): string | null {
    if (!this.canUndo) return null;
    return this._entries[this._index]?.label || null;
  }

  /** Label of the step `redo()` would reapply, or null if unavailable. */
  get redoLabel(): string | null {
    if (!this.canRedo) return null;
    return this._entries[this._index + 1]?.label || null;
  }

  /** Clears the full history stack (e.g. when opening a new project). */
  clear(): void {
    this._entries = [];
    this._index = -1;
    this._sealed = false;
    this._emit();
  }

  suspend(): void { this._locked = true; }
  resume(): void { this._locked = false; }

  // ─── Private Internal ────────────────────────────────────────────────

  private _restore(pagesWrapper: HTMLElement): void {
    if (this._index < 0 || this._index >= this._entries.length) return;
    const entry = this._entries[this._index];

    this.suspend();
    try {
      StateSerializer.reconcile(pagesWrapper, entry.state);
    } finally {
      this.resume();
    }

    if (document.querySelector('craftools-editor')) {
      pagesWrapper.querySelectorAll('.craftools-page').forEach(page => {
        pagesWrapper.dispatchEvent(
          new CustomEvent('craftools-page-restored', { bubbles: true, detail: { page } }),
        );
      });
    }

    restorePlace(pagesWrapper, entry);

    this._emit();
    document.dispatchEvent(new CustomEvent('craftools-history-restored', { bubbles: true }));
  }

  private _emit(): void {
    document.dispatchEvent(
      new CustomEvent<HistoryChangeDetail>('craftools-history-change', {
        bubbles: true,
        detail: {
          canUndo: this.canUndo,
          canRedo: this.canRedo,
          count: this.historyCount,
          depth: this.depth,
          max: this.maxStates,
          undoLabel: this.undoLabel,
          redoLabel: this.redoLabel,
        },
      }),
    );
  }
}

export const HistoryManager = new _HistoryManager();
