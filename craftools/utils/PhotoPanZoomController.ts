/**
 * PhotoPanZoomController.ts
 *
 * Shared interactive photo-adjust controller reused by:
 *   - ImageTransform.ts (standalone ImageTool + Album grid slots)
 *   - PhotoMaskTool.ts ("Foto em Forma" — shapes, stickers, jigsaw puzzles)
 *
 * Interaction model (matches Album's double-click workflow):
 *   - Double-click on the element enters adjust mode (`_isImageActive = true`)
 *   - Pointer drag moves/pans the photo inside its frame
 *   - Mouse wheel zooms in/out
 *   - Ctrl/Cmd + mouse wheel rotates the photo
 *   - Keyboard shortcuts while active:
 *       Arrow keys      -> nudge pan (Shift = 10x faster)
 *       + / = / -       -> zoom in / out (Shift = larger step)
 *       [ / ]           -> rotate -2° / +2° (Shift = ±15°)
 *       0               -> reset pan, zoom & rotation
 *       Esc             -> exit adjust mode
 *   - Element deselect cleans up adjust mode automatically.
 */

export interface AdjustablePhotoElement extends HTMLElement {
  contentArea?: HTMLElement;
  _isImageActive?: boolean;
  _ctPanZoomBound?: boolean;
}

export interface PanZoomCallbacks {
  /** Called on drag start; return false to abort panning (e.g. no photo loaded yet). */
  canInteract?: () => boolean;
  /** Called continuously while dragging with cumulative delta in screen px from drag start. */
  onPanStart?: () => void;
  onPanMove: (dxPx: number, dyPx: number) => void;
  /** Called on wheel zoom / keyboard +/- with zoom delta (e.g. ±0.05). */
  onZoom: (delta: number) => void;
  /** Called on Ctrl+wheel / keyboard [ ] with rotation delta in degrees. */
  onRotate: (deltaDeg: number) => void;
  /** Called on Arrow keys with incremental nudge in screen px. */
  onNudge?: (dxPx: number, dyPx: number) => void;
  /** Called on `0` key to reset zoom/pan/rotation. */
  onReset?: () => void;
  /** Called whenever adjust mode is entered or exited. */
  onModeChange?: (active: boolean) => void;
  /** If true, keeps content `overflow: visible` (needed for exploded puzzle previews). */
  allowOverflow?: boolean;
  /** Optional hint text shown subtly while adjust mode is active. */
  hintText?: string;
}

const STYLE_ID = 'ct-photo-panzoom-style';

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
    craftools-element.ct-photo-adjusting {
      outline: 2px dashed var(--accent, #f97316) !important;
      outline-offset: 2px;
    }
    .ct-photo-adjust-hint {
      position: absolute;
      left: 50%;
      bottom: -26px;
      transform: translateX(-50%);
      background: rgba(15, 23, 42, 0.88);
      color: #f8fafc;
      font-family: 'DM Sans', sans-serif;
      font-size: 10px;
      font-weight: 600;
      padding: 3px 9px;
      border-radius: 999px;
      white-space: nowrap;
      pointer-events: none;
      z-index: 30;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
    }
  `;
  document.head.appendChild(s);
}

export class PhotoPanZoomController {
  /** Activates adjust mode on an element (shows cursor, focus, subtle ring & hint). */
  static activate(element: AdjustablePhotoElement, hintText?: string): void {
    ensureStyles();
    const content = element.contentArea;
    element._isImageActive = true;
    element.classList.add('ct-photo-adjusting');
    if (content) {
      content.style.pointerEvents = 'auto';
      content.style.cursor = 'move';
    }
    if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
    try { element.focus({ preventScroll: true }); } catch { /* ignore */ }

    if (hintText && !element.querySelector('.ct-photo-adjust-hint')) {
      const hint = document.createElement('div');
      hint.className = 'ct-photo-adjust-hint';
      hint.textContent = hintText;
      element.appendChild(hint);
    }
  }

  /** Exits adjust mode cleanly and restores default interaction lock. */
  static deactivate(element: AdjustablePhotoElement): void {
    const content = element.contentArea;
    element._isImageActive = false;
    element.classList.remove('ct-photo-adjusting');
    element.querySelectorAll('.ct-photo-adjust-hint').forEach(h => h.remove());
    if (content) {
      content.style.pointerEvents = 'none';
      content.style.cursor = 'default';
    }
  }

  /**
   * Attaches the unified double-click, wheel, Ctrl+wheel, pointer drag, and
   * keyboard shortcut handlers to a `<craftools-element>`. Idempotent.
   */
  static attach(element: AdjustablePhotoElement, cb: PanZoomCallbacks): void {
    const content = element.contentArea;
    if (!content || element._ctPanZoomBound) return;
    element._ctPanZoomBound = true;
    ensureStyles();

    if (!cb.allowOverflow) {
      content.style.overflow = 'hidden';
    }

    let isPanning = false;
    let startX = 0;
    let startY = 0;
    let activePointerId: number | null = null;

    const canRun = (): boolean => (cb.canInteract ? cb.canInteract() : true);

    const exitMode = (): void => {
      const wasActive = !!element._isImageActive;
      PhotoPanZoomController.deactivate(element);
      if (wasActive) cb.onModeChange?.(false);
    };

    // Wheel: Zoom (default) or Rotate (Ctrl/Cmd + wheel)
    element.addEventListener('wheel', (e: WheelEvent) => {
      if (!element._isImageActive || !canRun()) return;
      e.preventDefault();
      e.stopPropagation();

      if (e.ctrlKey || e.metaKey) {
        cb.onRotate(e.deltaY > 0 ? -2 : 2);
      } else {
        cb.onZoom(e.deltaY > 0 ? -0.05 : 0.05);
      }
    }, { passive: false });

    // Double-click inside content toggles/keeps adjust mode safely without bubbling
    content.addEventListener('dblclick', (e: MouseEvent) => {
      if (!element._isImageActive) return;
      e.stopPropagation();
    });

    // Pointer drag pan
    content.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!element._isImageActive || !canRun()) return;
      isPanning = true;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      cb.onPanStart?.();

      e.stopPropagation();
      content.style.cursor = 'grabbing';
      try { content.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });

    content.addEventListener('pointermove', (e: PointerEvent) => {
      if (!isPanning) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      cb.onPanMove(dx, dy);
    });

    const endPan = (e: Event): void => {
      if (!isPanning) return;
      isPanning = false;
      content.style.cursor = element._isImageActive ? 'move' : 'default';
      if (e instanceof PointerEvent && activePointerId !== null) {
        try { content.releasePointerCapture(activePointerId); } catch { /* ignore */ }
      }
      activePointerId = null;
    };

    content.addEventListener('pointerup', endPan);
    content.addEventListener('pointercancel', endPan);

    // Keyboard shortcuts while adjusting photo
    element.addEventListener('keydown', (e: KeyboardEvent) => {
      if (!element._isImageActive || !canRun()) return;
      // Don't hijack typing inside inputs/contenteditable
      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;

      const step = e.shiftKey ? 10 : 2;
      switch (e.key) {
        case 'Escape':
          e.preventDefault();
          e.stopPropagation();
          exitMode();
          break;
        case 'ArrowLeft':
          if (!cb.onNudge) return;
          e.preventDefault();
          e.stopPropagation();
          cb.onNudge(-step, 0);
          break;
        case 'ArrowRight':
          if (!cb.onNudge) return;
          e.preventDefault();
          e.stopPropagation();
          cb.onNudge(step, 0);
          break;
        case 'ArrowUp':
          if (!cb.onNudge) return;
          e.preventDefault();
          e.stopPropagation();
          cb.onNudge(0, -step);
          break;
        case 'ArrowDown':
          if (!cb.onNudge) return;
          e.preventDefault();
          e.stopPropagation();
          cb.onNudge(0, step);
          break;
        case '+':
        case '=':
          e.preventDefault();
          e.stopPropagation();
          cb.onZoom(e.shiftKey ? 0.2 : 0.05);
          break;
        case '-':
        case '_':
          e.preventDefault();
          e.stopPropagation();
          cb.onZoom(e.shiftKey ? -0.2 : -0.05);
          break;
        case '[':
          e.preventDefault();
          e.stopPropagation();
          cb.onRotate(e.shiftKey ? -15 : -2);
          break;
        case ']':
          e.preventDefault();
          e.stopPropagation();
          cb.onRotate(e.shiftKey ? 15 : 2);
          break;
        case '0':
          if (!cb.onReset) return;
          e.preventDefault();
          e.stopPropagation();
          cb.onReset();
          break;
      }
    });

    // Listen to Element.ts entering adjust mode (via dblclick on overlay)
    element.addEventListener('craftools-photo-adjust-start', () => {
      if (!canRun()) return;
      PhotoPanZoomController.activate(element, cb.hintText);
      cb.onModeChange?.(true);
    });

    // Deselect cleanly exits adjust mode
    element.addEventListener('craftools-element-deselect', () => {
      exitMode();
    });
  }
}
