/**
 * Editor.ts — TypeScript replacement for Editor.js (Priority 5).
 *
 * Key changes vs Editor.js:
 *  - Removed static imports for TextTool / ImageTool / QRCodeTool.
 *  - ToolRegistry import; every tool module registers itself (calls
 *    ToolRegistry.register()) as a side effect of being loaded, but nothing
 *    is imported eagerly here anymore -- see LAZY_TOOL_LOADERS below. (This
 *    file used to side-effect-import all 19 tool files at module scope,
 *    which defeated Vite's per-tool code-splitting: everything ended up
 *    bundled into the initial chunk instead of loading on demand. The only
 *    thing that actually needs a tool's module loaded is either creating one
 *    of its elements -- already lazy via MODULE_MAP/PANEL_SETUP_MAP below --
 *    or selecting an existing element of that type, which is now handled
 *    lazily too.)
 *  - craftools-element-select handler: replaced 12-branch if/else chain with
 *    a single ToolRegistry.get() dispatch (~110 lines → ~25 lines); now
 *    lazily imports the tool's module first via LAZY_TOOL_LOADERS if it
 *    hasn't been registered yet (covers elements reconstructed from a
 *    restored session, which never go through a creation codepath).
 *  - Sidebar tool click handler: panel-only tools use PANEL_SETUP_MAP;
 *    picker tools (emoji/shape/icon) kept as dynamic imports.
 *  - Everything else (zoom, history, session, export, drag-drop) unchanged.
 */

import { PageTool } from '../tools/page/PageTool.js';
import { PaperTool } from '../tools/paper/PaperTool.js';
import { CtxBar } from '../utils/CtxBar.js';
import { I18n } from '../settings/Translations.js';
import { HistoryManager } from '../utils/HistoryManager.js';
import { SessionManager } from '../utils/SessionManager.js';
import { MobileToolbar } from '../utils/MobileToolbar.js';
import { ToolRegistry } from '../utils/ToolRegistry';
import { centerElementOnPage } from '../utils/ElementPlacement.js';
import { AppSettings } from '../utils/AppSettings.js';
import { SelectionManager } from '../utils/SelectionManager.js';
import { SnapEngine, type CraftoolsSnapTarget } from '../utils/SnapEngine.js';
import { findCellForElement, getSlotAngle, rotateDelta } from '../utils/SlotGeometry.js';
import { Notify } from '../utils/Notify.js';
import { safeImport } from '../utils/SafeImport.js';
import { UIErrorBoundary } from '../utils/UIErrorBoundary.js';
import { VersionCheckEngine } from '../utils/VersionCheckEngine.js';
import { SafeStorage } from '../utils/SafeStorage.js';
import { PanelManager } from '../utils/PanelManager.js';
import { PanelShell } from '../utils/PanelShell.js';
import { renderClassicSidebarList } from '../utils/ToolManifest.js';
import { applyUiFromSettings } from '../ui/UiLayoutManager.js';
import type { Craftools_Element } from './Element.js';
// PdfExport, ImageExport and ProjectSerializer are intentionally NOT imported
// statically here. All three are only ever used inside button-click callbacks
// (export actions) -- loading them eagerly would pull html2canvas (332 KB)
// and html-to-svg (385 KB) into the startup bundle for no benefit. The
// dynamic imports below load each module the first time the user clicks the
// corresponding button.

// ── Keyboard shortcuts: element clipboard ──────────────────────────────────────
// Holds the source element for Ctrl+C/Ctrl+V (see _initHistoryAndSession()'s
// keydown listener below). A live element reference rather than a serialized
// copy -- `isConnected` is checked before paste so a stale reference (source
// deleted, or a fresh page load) safely no-ops instead of pasting a ghost.
declare global {
  interface Window {
    __craftoolsElementClipboard?: HTMLElement | null;
  }
}

/** The position/transform API every <craftools-element> instance exposes (Element.ts). */
interface PositionedElement extends HTMLElement {
  px: number;
  py: number;
  _applyTransform: () => void;
  _craftoolsMeta?: unknown;
  _craftoolsAutoResize?: boolean;
  _craftoolsVariable?: unknown;
  deselect?: () => void;
}

// ── Canvas-element tools: key → lazy module import ────────────────────────────
// Every ToolRegistry key that can appear as a `data-craftool` on a live
// `<craftools-element>` (i.e. every tool registered with a `tool:` class,
// not the panelOnly ones -- see PANEL_SETUP_MAP for those). Used by the
// craftools-element-select handler below to import a tool's module
// on-demand the first time one of its elements is selected in this session.
const LAZY_TOOL_LOADERS: Record<string, () => Promise<unknown>> = {
  title:            () => safeImport(() => import('../tools/text/TextTool.js'), { moduleName: 'TextTool' }),
  paragraph:        () => safeImport(() => import('../tools/text/TextTool.js'), { moduleName: 'TextTool' }),
  image:           () => safeImport(() => import('../tools/image/ImageTool.js'), { moduleName: 'ImageTool' }),
  shape:            () => safeImport(() => import('../tools/shape/ShapeTool.js'), { moduleName: 'ShapeTool' }),
  icon:             () => safeImport(() => import('../tools/icon/IconTool.js'), { moduleName: 'IconTool' }),
  emoji:            () => safeImport(() => import('../tools/emoji/EmojiTool.js'), { moduleName: 'EmojiTool' }),
  emojikitchen:     () => safeImport(() => import('../tools/emojikitchen/EmojiKitchenTool.js'), { moduleName: 'EmojiKitchenTool' }),
  qrcode:           () => safeImport(() => import('../tools/qrcode/QRCodeTool.js'), { moduleName: 'QRCodeTool' }),
  barcode:          () => safeImport(() => import('../tools/barcode/BarcodeTool.js'), { moduleName: 'BarcodeTool' }),
  minicalendar:   () => safeImport(() => import('../tools/minicalendar/MiniCalendarTool.js'), { moduleName: 'MiniCalendarTool' }),
  curvedtext:       () => safeImport(() => import('../tools/curvedtext/CurvedTextTool.js'), { moduleName: 'CurvedTextTool' }),
  stamp:            () => safeImport(() => import('../tools/stamp/StampTool.js'), { moduleName: 'StampTool' }),
  photomask:        () => safeImport(() => import('../tools/photomask/PhotoMaskTool.js'), { moduleName: 'PhotoMaskTool' }),
  lettering:        () => safeImport(() => import('../tools/lettering/LetteringTool.js'), { moduleName: 'LetteringTool' }),
  paper:            () => Promise.resolve({ PaperTool }),
  variablecontent: () => safeImport(() => import('../tools/variablecontent/VariableContentTool.js'), { moduleName: 'VariableContentTool' }),
  table:            () => safeImport(() => import('../tools/table/TableTool.js'), { moduleName: 'TableTool' }),
  line:             () => safeImport(() => import('../tools/line/LineTool.js'), { moduleName: 'LineTool' }),
};

// ── Panel-only tools: key → lazy setup() import ───────────────────────────────
// These tools take over the entire right panel via their own setup(editor, page?) method.
// Separated here so adding a new panel-only tool only requires one new line.

type PanelSetupFn = (editor: HTMLElement, page?: HTMLElement | null) => void | Promise<void>;

const PANEL_SETUP_MAP: Record<string, () => Promise<PanelSetupFn>> = {
  // Dynamic imports target .js files; cast via `any` because TypeScript resolves
  // '.js' to '.ts' stubs (side-effect only) that don't export named classes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agenda:    () => safeImport(() => import('../tools/agenda/AgendaExportTool.js').then((m: any) => UIErrorBoundary.wrap('Agenda', m.AgendaExportTool.setup.bind(m.AgendaExportTool))), { moduleName: 'AgendaExportTool' }),
  // AlbumTool.js's wizard logic was ported to AlbumWizard.ts (see that file's
  // header comment for why it's split from AlbumTool.ts, the eagerly-loaded
  // ToolRegistry-only stub above). AlbumTool.js itself is now dead code.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  album:     () => safeImport(() => import('../tools/album/AlbumWizard').then((m: any) => UIErrorBoundary.wrap('Álbum', m.AlbumTool.setup.bind(m.AlbumTool))), { moduleName: 'AlbumWizard' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  calendar:  () => safeImport(() => import('../tools/calendar/CalendarTool.js').then((m: any) => UIErrorBoundary.wrap('Calendário', m.CalendarTool.setup.bind(m.CalendarTool))), { moduleName: 'CalendarTool' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  generator: () => safeImport(() => import('../tools/generator/GeneratorTool.js').then((m: any) => UIErrorBoundary.wrap('Gerador de Templates', m.GeneratorTool.setup.bind(m.GeneratorTool))), { moduleName: 'GeneratorTool' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  imageslicer: () => safeImport(() => import('../tools/imageslicer/ImageSlicerTool.js').then((m: any) => UIErrorBoundary.wrap('Fatiador de Imagens', m.ImageSlicerTool.setup.bind(m.ImageSlicerTool))), { moduleName: 'ImageSlicerTool' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  settings: () => safeImport(() => import('../tools/settings/SettingsTool.js').then((m: any) => UIErrorBoundary.wrap('Configurações', m.SettingsTool.setup.bind(m.SettingsTool))), { moduleName: 'SettingsTool' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export:   () => safeImport(() => import('../tools/export/ExportTool.js').then((m: any) => UIErrorBoundary.wrap('Exportar', m.ExportTool.setup.bind(m.ExportTool))), { moduleName: 'ExportTool' }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  projectinfo: () => safeImport(() => import('../tools/projectinfo/ProjectInfoTool.js').then((m: any) => UIErrorBoundary.wrap('Informações do projeto', m.ProjectInfoTool.setup.bind(m.ProjectInfoTool))), { moduleName: 'ProjectInfoTool' }),
};

// ── Editor custom element ──────────────────────────────────────────────────────

export class Craftools_Editor extends HTMLElement {
  // craftools.ts's _renderComponent() used to derive the tag name to
  // document.createElement() from this.screen.name.toLowerCase().replace(...)
  // -- reading the runtime class name. That only works unminified; a
  // production build's minifier mangles class names (e.g. "Craftools_Editor"
  // -> "a"), so document.createElement() silently created a plain, unknown
  // element instead of a real <craftools-editor>, leaving the app blank with
  // no console error. Explicit constant, read instead of the class name.
  static readonly TAG_NAME = 'craftools-editor';

  ctxBar!: CtxBar;
  activePage: Element | null = null;
  _savedPageHtml?: string;
  _savedPageCssText?: string;
  // Set by CalendarTool.ts when its live preview was hijacking a specific
  // page (drag-drop onto a non-first page, or clicking an existing calendar
  // page) rather than the default #main-page -- restoreOriginalCanvas()
  // below prefers this over #main-page when present, so the RIGHT page
  // gets its saved html/cssText back. Left unset for every other
  // #main-page-preview tool (GeneratorTool, plain sidebar-click Calendar),
  // which keep defaulting to #main-page exactly as before.
  _previewTargetEl?: HTMLElement;
  // Exposed for panel-only tools (CalendarTool, GeneratorTool) that take over
  // #main-page as a live preview and need to restore it afterward -- was
  // assigned in bindEvents() below (`this.restoreOriginalCanvas = ...`) in
  // the pre-migration Editor.js but dropped during the TS port, silently
  // breaking those tools' editor.restoreOriginalCanvas() calls.
  restoreOriginalCanvas?: () => void;

  private _onHistoryChange?: (e: Event) => void;
  private _onKeydown?: (e: KeyboardEvent) => void;
  private _onKeyup?: (e: KeyboardEvent) => void;
  private _onPageAdd?: (e: Event) => void;
  private _onPointerdown?: (e: PointerEvent) => void;
  // Keeps the ctx-bar and the properties panel in sync with each other --
  // see the 'craftools-element-select' handler below for how this is wired
  // and why it lives on the instance (so the deselect handler and the next
  // selection can both remove the previous element's listener instead of
  // leaking one every time the same element is reselected).
  private _panelSyncHandler?: (e: Event) => void;
  private _panelSyncTarget?: HTMLElement;

  // ── Rubber Band selection state ─────────────────────────────────────────
  private _rubberBandEl?: HTMLElement;
  private _rubberAnchorX = 0;
  private _rubberAnchorY = 0;
  private _rubberActive  = false;
  private _rubberOnMove?: (e: PointerEvent) => void;
  private _rubberOnUp?:   (e: PointerEvent) => void;

  constructor() { super(); }

  connectedCallback() {
    // Apply the saved snap/align defaults (Configurações panel) to their
    // runtime globals before anything is dragged or selected this session.
    AppSettings.applyRuntimeDefaults();
    this.render();

    // Start background deployment version poller & cache manager
    VersionCheckEngine.startMonitoring();

    // Sync desktop footer immediately when user toggles Settings -> Tela -> Comportamento do rodapé
    document.addEventListener('craftools-footer-mode-change', () => {
      if (PanelShell.isMobile()) return;
      const selected = this.querySelector<HTMLElement>('craftools-element.craftools-selected');
      const toolType = selected?.getAttribute('data-craftool') ?? '';
      if (AppSettings.get('footerMode') === 'panelShortcuts' && selected && toolType) {
        MobileToolbar.showDesktopElementShortcuts(selected, toolType);
      } else {
        MobileToolbar.exitDesktopElementShortcuts();
      }
    });

    // Check if page reloaded due to emergency auto-heal
    this._checkEmergencyDraftRestore();
  }

  private _checkEmergencyDraftRestore(): void {
    try {
      const isEmergencyReload = SafeStorage.getItem('craftools_emergency_reload_flag', sessionStorage);
      if (isEmergencyReload === 'true') {
        SafeStorage.removeItem('craftools_emergency_reload_flag', sessionStorage);
        const draftJson = SafeStorage.getItem('craftools_emergency_draft', sessionStorage);
        if (draftJson) {
          SafeStorage.removeItem('craftools_emergency_draft', sessionStorage);
          setTimeout(async () => {
            try {
              const { ProjectSerializer } = await safeImport(() => import('../utils/ProjectSerializer.js'), { moduleName: 'ProjectSerializer' });
              const pagesWrapper = document.getElementById('pages-wrapper');
              if (pagesWrapper) {
                const blob = new Blob([draftJson], { type: 'application/json' });
                await ProjectSerializer.importProject(pagesWrapper, blob);
                // Same follow-up the manual "Importar Projeto" button does
                // after its own ProjectSerializer.importProject() call
                // (see the `#project-import-file` change handler below) --
                // StateSerializer.reconcile() only ever rebuilds the DOM
                // tree, it never (re)attaches PageTool's click/drag
                // handlers to whatever pages it created or reused. Missing
                // here meant every page restored via this emergency-reload
                // path was unclickable/undraggable until the user manually
                // triggered some other action that happened to reattach
                // them (e.g. undo/redo, which does call this).
                this._reattachAllPageEvents(pagesWrapper);
              }
              Notify.toast('Sua sessão foi recuperada com sucesso após uma atualização do sistema.', 'info');
            } catch (err) {
              console.warn('[Editor] Emergency draft restoration error:', err);
            }
          }, 300);
        }
      }
    } catch (e) {
      console.warn('[Editor] Emergency draft check failed:', e);
    }
  }

  disconnectedCallback() {
    if (this._onHistoryChange) document.removeEventListener('craftools-history-change', this._onHistoryChange);
    if (this._onKeydown) document.removeEventListener('keydown', this._onKeydown);
    if (this._onKeyup) document.removeEventListener('keyup', this._onKeyup);
    if (this._onPageAdd) document.removeEventListener('craftools-page-add', this._onPageAdd);
    if (this._onPointerdown) document.removeEventListener('pointerdown', this._onPointerdown, { capture: true });
    
    // Clear global clipboard to avoid leaking DOM nodes
    const win = window as any;
    if (win.__craftoolsElementClipboard) {
      win.__craftoolsElementClipboard = null;
    }
  }

  render() {
    const activeSizeConfig = (window as any).craftoolsSize;
    let dimWidth  = '100%';
    let dimHeight = '100%';
    if (activeSizeConfig && activeSizeConfig.size !== '*') {
      const parts = activeSizeConfig.size.split(',');
      dimWidth  = parts[0] + activeSizeConfig.sizeUnit;
      dimHeight = parts[1] + activeSizeConfig.sizeUnit;
    }

    this.innerHTML = `
    <div class="craftools-app">
      <header class="craftools-topbar">
        <div style="display: flex; align-items: center; gap: 10px;">
          <button class="craftools-icon-btn" id="mobile-menu-btn" aria-label="Menu" style="display:none;">
            <span class="material-symbols-outlined">menu</span>
          </button>
          <span style="font-family: 'DM Serif Display', serif; font-size: 17px; font-weight: 700; color: var(--text-primary);">CrafTools</span>
          <span class="topbar-sep" style="width: 1px; height: 16px; background: var(--border); flex-shrink: 0;"></span>
          <div style="display: flex; align-items: center; gap: 2px; background: var(--bg-input); border-radius: 6px; padding: 2px;">
            <button class="craftools-icon-btn" title="${I18n.t('editor.undoTitle')}" id="undo-btn" disabled>
              <span class="material-symbols-outlined">undo</span>
            </button>
            <span id="history-indicator" title="${I18n.t('editor.historyIndicatorTitle')}" style="font-size: 10px; color: var(--text-secondary); padding: 0 2px; min-width: 28px; text-align: center; user-select: none;">0/10</span>
            <button class="craftools-icon-btn" title="${I18n.t('editor.redoTitle')}" id="redo-btn" disabled>
              <span class="material-symbols-outlined">redo</span>
            </button>
          </div>
          <span class="topbar-sep" style="width: 1px; height: 16px; background: var(--border); flex-shrink: 0;"></span>
          <div style="display: flex; align-items: center; gap: 4px; background: var(--bg-input); border-radius: 6px; padding: 2px;">
            <button class="craftools-icon-btn" title="${I18n.t('editor.zoomOut')}" id="zoom-out-btn">
              <span class="material-symbols-outlined">zoom_out</span>
            </button>
            <span id="zoom-level" style="font-size: 11px; color: var(--text-secondary); min-width: 45px; text-align: center; font-weight: 500;">100%</span>
            <button class="craftools-icon-btn" title="${I18n.t('editor.zoomIn')}" id="zoom-in-btn">
              <span class="material-symbols-outlined">zoom_in</span>
            </button>
            <button class="craftools-icon-btn" title="${I18n.t('editor.zoomReset')}" id="zoom-reset-btn">
              <span class="material-symbols-outlined">fit_screen</span>
            </button>
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 6px;">
          <select id="lang-select" style="padding: 4px 8px; border-radius: 6px; background: var(--bg-input); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; cursor: pointer; font-size: 11px; margin-right: 4px;">
            <option value="pt-br" ${I18n.currentLang === 'pt-br' ? 'selected' : ''}>PT-BR</option>
            <option value="en"    ${I18n.currentLang === 'en'    ? 'selected' : ''}>EN-US</option>
            <option value="es"    ${I18n.currentLang === 'es'    ? 'selected' : ''}>ES-ES</option>
          </select>
          <button class="craftools-icon-btn" title="${I18n.t('editor.themeToggle')}" id="theme-btn">
            <span class="material-symbols-outlined">dark_mode</span>
          </button>
        </div>
      </header>
      <div class="craftools-body">
        <div class="craftools-sidebar-overlay" id="sidebar-overlay"></div>
        <main class="craftools-canvas" id="canvas-area">
          <div class="craftools-pages" id="pages-wrapper">
            <section class="craftools-page" style="width: ${dimWidth}; min-height: ${dimHeight}; ${activeSizeConfig?.sizeUnit === 'px' ? `height: ${dimHeight}; ` : ''}background: white;" id="main-page">
              <div style="display: flex; align-items: center; justify-content: center; height: 100%; color: var(--text-muted); font-size: 14px;"></div>
            </section>
          </div>
        </main>
      </div>
    </div>
    `;

    const sidenavList = document.getElementById('sidenav-nav-list');
    if (sidenavList) {
      renderClassicSidebarList(sidenavList, key => I18n.t(key));
    }

    applyUiFromSettings();

    this.ctxBar = new CtxBar(this.querySelector('.craftools-app')!);
    this.bindEvents();
    this._initHistoryAndSession();
  }

  _initHistoryAndSession() {
    const pagesWrapper    = this.querySelector<HTMLElement>('#pages-wrapper')!;
    const undoBtn         = this.querySelector('#undo-btn') as HTMLButtonElement;
    const redoBtn         = this.querySelector('#redo-btn') as HTMLButtonElement;
    const historyIndicator = this.querySelector('#history-indicator') as HTMLElement;

    let actionDebounce: ReturnType<typeof setTimeout> | null = null;
    const cancelPendingSnapshot = () => {
      if (actionDebounce !== null) {
        clearTimeout(actionDebounce);
        actionDebounce = null;
      }
    };

    const runUndo = () => {
      cancelPendingSnapshot();
      HistoryManager.undo(pagesWrapper);
      this._reattachAllPageEvents(pagesWrapper);
    };
    const runRedo = () => {
      cancelPendingSnapshot();
      HistoryManager.redo(pagesWrapper);
      this._reattachAllPageEvents(pagesWrapper);
    };

    const updateHistoryUI = ({ count, max, depth, undoLabel, redoLabel }: {
      count?: number;
      max?: number;
      depth?: number;
      undoLabel?: string | null;
      redoLabel?: string | null;
    } = {}) => {
      undoBtn.disabled = !HistoryManager.canUndo;
      redoBtn.disabled = !HistoryManager.canRedo;
      const c = typeof count === 'number' ? count : HistoryManager.historyCount;
      const m = typeof max   === 'number' ? max   : HistoryManager.maxStates;
      const d = typeof depth === 'number' ? depth : HistoryManager.depth;
      const uLabel = undoLabel !== undefined ? undoLabel : HistoryManager.undoLabel;
      const rLabel = redoLabel !== undefined ? redoLabel : HistoryManager.redoLabel;

      const baseUndo = I18n.t('editor.undoTitle');
      const baseRedo = I18n.t('editor.redoTitle');
      undoBtn.title = uLabel ? `${baseUndo}: ${uLabel}` : baseUndo;
      redoBtn.title = rLabel ? `${baseRedo}: ${rLabel}` : baseRedo;

      historyIndicator.textContent = `${d}/${m}`;
      historyIndicator.title = I18n.t('editor.historyIndicatorDetail')
        .replace('{c}', String(c)).replace('{m}', String(m));
    };
    updateHistoryUI();

    undoBtn.addEventListener('click', runUndo);
    redoBtn.addEventListener('click', runRedo);

    this._onHistoryChange = (e: Event) => {
      updateHistoryUI((e as CustomEvent).detail ?? {});
    };
    document.addEventListener('craftools-history-change', this._onHistoryChange);

    this._onKeydown = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || (document.activeElement as HTMLElement)?.isContentEditable) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && key === 'z') {
        e.preventDefault(); runUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'y' || (e.shiftKey && key === 'z'))) {
        e.preventDefault(); runRedo();
        return;
      }

      // ── Element shortcuts: Esc, Delete, Ctrl+C / Ctrl+V, Arrow-key nudge ─────
      const selected = document.querySelector<PositionedElement>('craftools-element.craftools-selected');
      const multiSelected = SelectionManager.getAll() as unknown as PositionedElement[];
      const hasMulti = multiSelected.length > 0;

      if (e.key === 'Escape') {
        if (hasMulti) {
          e.preventDefault();
          SelectionManager.clear();
          return;
        }
        if (!selected) return;
        e.preventDefault();
        // Element.ts's own outside-click handler calls this exact method --
        // reusing it (rather than duplicating the panel-close/ctxbar-hide
        // logic here) guarantees Esc behaves identically to clicking outside
        // the element, including the 'craftools-element-deselect' event
        // Editor.ts listens for to close the properties panel.
        selected.deselect?.();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (hasMulti) {
          e.preventDefault();
          // Delete all multi-selected elements that are not locked.
          [...multiSelected].forEach(el => {
            if (el.getAttribute('data-locked') === 'true') return;
            el.querySelector<HTMLElement>('.del-handle')?.click();
          });
          SelectionManager.clear();
          return;
        }
        if (!selected || selected.getAttribute('data-locked') === 'true') return;
        e.preventDefault();
        // Reuse Element.ts's own delete-handle click handler rather than
        // duplicating its logic here -- it already dispatches
        // 'craftools-element-delete' (history snapshot) and correctly
        // removes every "linked" clone sharing the same data-linked-id
        // (Business Card mode), not just the selected one.
        selected.querySelector<HTMLElement>('.del-handle')?.click();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (hasMulti) {
          e.preventDefault();
          // Store the array of multi-selected elements in the clipboard.
          window.__craftoolsElementClipboard = multiSelected as unknown as HTMLElement;
          return;
        }
        if (!selected) return;
        e.preventDefault();
        window.__craftoolsElementClipboard = selected;
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        const source = window.__craftoolsElementClipboard;
        if (!source) return;
        e.preventDefault();
        // If clipboard holds an array (multi-copy), paste all elements
        // preserving their relative positions.
        if (Array.isArray(source)) {
          const elements = source as unknown as PositionedElement[];
          if (elements.length === 0 || !elements[0].isConnected) return;
          const OFFSET = 20;
          elements.forEach(el => this._pasteElementClipboard(el, OFFSET));
          return;
        }
        if (!source.isConnected) return;
        this._pasteElementClipboard(source as PositionedElement);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const step = e.shiftKey ? 10 : 1;
        // Nudge multi-selected elements first if any are selected.
        if (hasMulti) {
          e.preventDefault();
          multiSelected.forEach(el => {
            if (el.getAttribute('data-locked') === 'true') return;
            if (e.key === 'ArrowUp')    el.py -= step;
            if (e.key === 'ArrowDown')  el.py += step;
            if (e.key === 'ArrowLeft')  el.px -= step;
            if (e.key === 'ArrowRight') el.px += step;
            el._applyTransform();
            el.dispatchEvent(new CustomEvent('craftools-element-change', { bubbles: true, detail: { element: el } }));
          });
          return;
        }
        if (selected && selected.getAttribute('data-locked') !== 'true') {
          e.preventDefault();
          const oldPx = selected.px;
          const oldPy = selected.py;
          if (e.key === 'ArrowUp')    selected.py -= step;
          if (e.key === 'ArrowDown')  selected.py += step;
          if (e.key === 'ArrowLeft')  selected.px -= step;
          if (e.key === 'ArrowRight') selected.px += step;
          // Apply the nudged position first so getBoundingClientRect() is
          // current before SnapEngine reads screen position for snap
          // calculation, same pattern Element.ts's own pointer-drag handler
          // uses -- this is what makes the alignment guide lines appear
          // while nudging with the arrow keys, not just while dragging.
          selected._applyTransform();
          SnapEngine.snap(selected as unknown as CraftoolsSnapTarget); // may nudge px/py; re-applies transform below
          selected._applyTransform();

          const dx = selected.px - oldPx;
          const dy = selected.py - oldPy;
          const lid = selected.getAttribute('data-linked-id');
          if (lid && (dx !== 0 || dy !== 0)) {
            const srcBaseRaw = parseFloat(selected.dataset['slotBaseRot'] || '');
            const srcSlotDeg = Number.isFinite(srcBaseRaw) ? srcBaseRaw : getSlotAngle(findCellForElement(selected));
            document.querySelectorAll<PositionedElement>(`craftools-element[data-linked-id="${lid}"]`).forEach(clone => {
              if (clone === selected) return;
              const dstBaseRaw = parseFloat(clone.dataset['slotBaseRot'] || '');
              const dstSlotDeg = Number.isFinite(dstBaseRaw) ? dstBaseRaw : getSlotAngle(findCellForElement(clone));
              const rot = rotateDelta(dx, dy, dstSlotDeg - srcSlotDeg);
              clone.px += rot.dx;
              clone.py += rot.dy;
              clone._applyTransform();
            });
          }

          selected.dispatchEvent(new CustomEvent('craftools-element-change', { bubbles: true, detail: { element: selected } }));
        }
      }
    };
    document.addEventListener('keydown', this._onKeydown);

    // Arrow-key nudge shows the same snap guide lines as a mouse drag (see
    // above), but there's no pointerup to clear them on -- clear as soon as
    // the arrow key is released instead.
    this._onKeyup = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const selected = document.querySelector<PositionedElement>('craftools-element.craftools-selected');
        SnapEngine.clear(selected?.closest<HTMLElement>('.craftools-page') ?? null);
      }
    };
    document.addEventListener('keyup', this._onKeyup);

    this.addEventListener('craftools-element-change', (ev: Event) => {
      const targetEl = (ev as CustomEvent<{ element?: HTMLElement }>).detail?.element;
      const coalesceKey = targetEl?.dataset?.ctId ? `el:${targetEl.dataset.ctId}` : 'el:edit';
      cancelPendingSnapshot();
      actionDebounce = setTimeout(() => {
        actionDebounce = null;
        HistoryManager.snapshot(pagesWrapper, {
          label: I18n.t('editor.historyEditElement'),
          coalesceKey,
        });
        SessionManager.markDirty();
      }, 250);
      SessionManager.markDirty();
    });

    this.addEventListener('craftools-element-delete', () => {
      cancelPendingSnapshot();
      HistoryManager.seal();
      HistoryManager.snapshot(pagesWrapper, { label: I18n.t('editor.historyDeleteElement') });
      SessionManager.markDirty();
    });
    this._onPageAdd = () => {
      cancelPendingSnapshot();
      HistoryManager.seal();
      HistoryManager.snapshot(pagesWrapper, { label: I18n.t('editor.historyAddPage') });
      SessionManager.markDirty();
    };
    document.addEventListener('craftools-page-add', this._onPageAdd);

    setTimeout(() => HistoryManager.snapshot(pagesWrapper, { label: I18n.t('editor.historyInitial') }), 300);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const craftoolsSize = (window as any).craftoolsSize;
    const mediaKey = craftoolsSize?.key ?? 'unknown';
    SessionManager.startSession(mediaKey, craftoolsSize);
  }

  /**
   * Re-attaches PageTool events to all pages after undo/redo restore.
   * PageTool.attachPageEvents() is idempotent (guards itself against being
   * called twice on the same page node -- see its own comment), so this can
   * just call it unconditionally for every page rather than duplicating
   * that bookkeeping here.
   */
  _reattachAllPageEvents(pagesWrapper: Element | null): void {
    if (!pagesWrapper) return;
    pagesWrapper.querySelectorAll('.craftools-page').forEach(page => {
      PageTool.attachPageEvents(this, page as HTMLElement);
    });
  }

  /**
   * Ctrl+V handler (see the keydown listener in _initHistoryAndSession()):
   * clones `source` onto the same page it lives on, offset diagonally, and
   * selects the new copy.
   */
  private _pasteElementClipboard(source: PositionedElement, offsetOverride?: number): void {
    const page = source.closest<HTMLElement>('.craftools-page');
    if (!page) return;

    const clone = source.cloneNode(true) as PositionedElement;

    // cloneNode() only copies DOM attributes/children. Tool-specific state
    // kept as a plain JS expando on the element instance (not a DOM
    // attribute) is silently dropped otherwise -- e.g. PaperTool.ts/
    // ShapeTool.ts/IconTool.ts/StampTool.ts/CurvedTextTool.ts/
    // MiniCalendarTool.ts/EmojiKitchenTool.ts all set `el._craftoolsMeta`
    // directly, and TextTool.ts's autoFit toggle lives in
    // `_craftoolsAutoResize` the same way -- without this, pasting any of
    // those would create a visually-blank or default-state clone.
    //
    // Deep-cloned (JSON round-trip, both are always plain JSON-safe data),
    // NOT assigned by reference -- `clone._craftoolsMeta = source._craftoolsMeta`
    // used to point both elements at the very SAME object, so editing
    // either one's config (QR/Barcode payload, Shape/Icon/Stamp/etc.
    // settings) after a paste silently mutated the "other" one too, since
    // both were reading/writing through one shared reference.
    clone._craftoolsMeta       = source._craftoolsMeta ? JSON.parse(JSON.stringify(source._craftoolsMeta)) : source._craftoolsMeta;
    clone._craftoolsAutoResize = source._craftoolsAutoResize;
    // Variable Content's own binding cache (VariablePanel.ts's "Vincular a"
    // reads this first, before falling back to `dataset.ctState`) -- same
    // deep-clone reasoning as `_craftoolsMeta` above. Copying it here means
    // a pasted copy shows up as a link candidate (and keeps working as a
    // leader/follower itself) immediately, without requiring the user to
    // select it once first to prime it via `_syncFromDOM()`.
    clone._craftoolsVariable = source._craftoolsVariable ? JSON.parse(JSON.stringify(source._craftoolsVariable)) : source._craftoolsVariable;

    // The paste is a new, independent element -- it must not join the
    // source's "linked" clone group (Business Card mode, see PageTool.ts)
    // or inherit a locked state that would make it unmovable/undeletable
    // the moment it appears.
    clone.removeAttribute('data-linked-id');
    clone.removeAttribute('data-locked');

    // x/y attributes seed px/py in connectedCallback() (Element.ts) --
    // source.px/py is its LIVE position (drag/nudge never touch the x/y
    // attributes, only the transform), so read from there, not from
    // source's possibly-stale x/y attributes.
    const OFFSET = offsetOverride ?? 20;
    clone.setAttribute('x', String(source.px + OFFSET));
    clone.setAttribute('y', String(source.py + OFFSET));

    page.appendChild(clone);
    clone.dispatchEvent(new CustomEvent('craftools-element-change', { bubbles: true, detail: { element: clone } }));
    (clone as HTMLElement & { select?: () => void }).select?.();
  }

  /**
   * Initialises rubber-band marquee selection on the #canvas-area.
   *
   * Pointerdown on the background (target must NOT be a craftools-element
   * or any element inside one) starts the rubber band. Pointermove draws
   * the animated selection rectangle. Pointerup finalises the selection:
   * any <craftools-element> whose bounding rect intersects the rubber band
   * is added to SelectionManager.
   */
  private _initRubberBand(): void {
    const canvasArea = document.getElementById('canvas-area');
    if (!canvasArea) return;

    // Create rubber band element (hidden until dragging starts)
    const band = document.createElement('div');
    band.id = 'craftools-rubber-band';
    band.style.cssText = [
      'position:fixed;',
      'pointer-events:none;',
      'z-index:2000;',
      'border:2px dashed var(--accent, #f97316);',
      'background:rgba(249,115,22,0.08);',
      'border-radius:3px;',
      'display:none;',
    ].join('');
    document.body.appendChild(band);
    this._rubberBandEl = band;

    const onMove = (e: PointerEvent) => {
      if (!this._rubberActive) return;
      const x1 = Math.min(this._rubberAnchorX, e.clientX);
      const y1 = Math.min(this._rubberAnchorY, e.clientY);
      const x2 = Math.max(this._rubberAnchorX, e.clientX);
      const y2 = Math.max(this._rubberAnchorY, e.clientY);
      band.style.left   = `${x1}px`;
      band.style.top    = `${y1}px`;
      band.style.width  = `${x2 - x1}px`;
      band.style.height = `${y2 - y1}px`;
      band.style.display = 'block';
    };

    const onUp = (e: PointerEvent) => {
      this._rubberActive = false;
      band.style.display = 'none';
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup',   onUp);

      // Compute final rubber band rect in viewport coords
      const bRect = band.getBoundingClientRect();
      const rbLeft   = Math.min(this._rubberAnchorX, e.clientX);
      const rbTop    = Math.min(this._rubberAnchorY, e.clientY);
      const rbRight  = Math.max(this._rubberAnchorX, e.clientX);
      const rbBottom = Math.max(this._rubberAnchorY, e.clientY);

      // Only trigger if the user actually dragged a meaningful distance
      if (rbRight - rbLeft < 4 && rbBottom - rbTop < 4) return;

      // Find all elements on the active page that intersect the rubber band
      const page = this.activePage ?? document.querySelector('.craftools-page');
      if (!page) return;

      const elements = page.querySelectorAll<Craftools_Element & HTMLElement>('craftools-element');
      let count = 0;
      elements.forEach(el => {
        const r = el.getBoundingClientRect();
        const intersects = r.left < rbRight && r.right > rbLeft &&
                           r.top  < rbBottom && r.bottom > rbTop;
        if (intersects) {
          SelectionManager.add(el as unknown as import('./Element.js').Craftools_Element);
          count++;
        }
      });

      // If only 1 element intersected, normal-select it instead of multi-select
      if (count === 1) {
        const el = SelectionManager.getAll()[0] as unknown as HTMLElement & { select?: () => void };
        SelectionManager.clear();
        el.select?.();
      }
    };

    this._rubberOnMove = onMove;
    this._rubberOnUp   = onUp;

    canvasArea.addEventListener('pointerdown', (e: PointerEvent) => {
      const target = e.target as Element;

      // Only start rubber band when clicking on empty canvas space
      // (not on an element, not on the control bar, not on the canvas itself)
      if (target.closest('craftools-element')) return;
      if (target.closest('.craftools-ctxbar')) return;
      if (target.closest('.craftools-panel')) return;

      // Must be a real drag (not a quick click on the page for page settings)
      // — defer decision to move, just record anchor point.
      this._rubberAnchorX = e.clientX;
      this._rubberAnchorY = e.clientY;
      this._rubberActive  = true;

      // Clear any existing multi-selection on new rubber band start
      SelectionManager.clear();

      document.addEventListener('pointermove', onMove, { passive: true });
      document.addEventListener('pointerup',   onUp,   { once: true });
    }, { passive: true });
  }

  bindEvents() {
    const isMobile = () => window.innerWidth <= 768;

    // Wires up the Canva-style footer (tool list <-> per-element property
    // bar). Dropped during the JS->TS migration (a0c7b5c) -- MobileToolbar.ts
    // kept its `init()` entry point, but no call site survived, so
    // `_footer` stayed null forever and every showToolMode()/showElementMode()
    // call silently no-op'd via its `if (!this._footer) return;` guard,
    // leaving the footer stuck on the default tool list even after
    // selecting an element. Restored to match the original Editor.js.
    MobileToolbar.init(this);

    // Initialize rubber band marquee selection.
    this._initRubberBand();

    // When multi-selection changes, show/hide the group action bar.
    document.addEventListener('craftools-multiselect-change', (e: Event) => {
      const { elements } = (e as CustomEvent).detail as { elements: Craftools_Element[] };
      if (elements.length >= 2) {
        this.ctxBar.showMultiSelect(elements);
      } else if (elements.length === 0) {
        // If a single-selected element is still active, re-show its ctx bar
        const single = document.querySelector<HTMLElement & { _craftoolsMeta?: unknown }>('craftools-element.craftools-selected');
        if (!single) {
          this.ctxBar.hide();
        }
      }
    });

    // ── Sidebar helpers ─────────────────────────────────────────────────────
    const closeSidebar = () => {
      PanelShell.collapseSidebar();
    };

    const restoreOriginalCanvas = () => {
      // Generic tool cleanup hook -- e.g. ImageSlicerTool's preview overlay.
      // Dropped during the TS migration along with the rest of this
      // function's body; restored here since ImageSlicerTool.ts relies on
      // editor.restoreOriginalCanvas() invoking it when switching tools.
      const cleanupFn = (this as unknown as { _toolCleanup?: () => void })._toolCleanup;
      if (typeof cleanupFn === 'function') {
        cleanupFn();
        delete (this as unknown as { _toolCleanup?: () => void })._toolCleanup;
      }
      // Prefer whichever page CalendarTool.ts's preview actually hijacked
      // (set via _previewTargetEl when it was opened against a specific
      // page -- drag-drop onto a non-first page, or clicking an existing
      // calendar page) over the #main-page default every other
      // preview-taking-over tool (Generator, plain sidebar-click Calendar)
      // still uses.
      const mainPage = this._previewTargetEl ?? document.getElementById('main-page');
      if (mainPage && this._savedPageHtml !== undefined) {
        mainPage.innerHTML = this._savedPageHtml;
        mainPage.style.cssText = this._savedPageCssText ?? '';
        delete this._savedPageHtml;
        delete this._savedPageCssText;
        delete this._previewTargetEl;
        PageTool.attachPageEvents(this, mainPage);
      }
      // Calendar/Generator/ImageSlicer all show this same floating "Preview"
      // badge while taking over the canvas -- remove it here (once, in the
      // shared restore path) rather than in each tool.
      const badge = document.getElementById('generator-canvas-badge');
      if (badge) badge.remove();
    };
    // Exposed on the instance so panel-only tools (CalendarTool.ts,
    // GeneratorTool.ts) can call `editor.restoreOriginalCanvas()` themselves
    // right before generating real pages -- matches the pre-migration
    // Editor.js, which assigned this the same way.
    this.restoreOriginalCanvas = restoreOriginalCanvas;

    // ── Mobile menu toggle ──────────────────────────────────────────────────
    const mobileMenuBtn = this.querySelector('#mobile-menu-btn');
    if (mobileMenuBtn) {
      mobileMenuBtn.addEventListener('click', () => {
        if (PanelShell.getContainer()) {
          if (PanelShell.isOpen()) {
            closeSidebar();
          } else {
            PanelShell.open({ showOverlay: true, restoreWidth: false });
          }
        }
      });
    }

    // ── Element selected (canvas element) ──────────────────────────────────
    // PRIORITY 5 KEY CHANGE: single ToolRegistry dispatch replaces 12-branch if/else.
    this.addEventListener('craftools-element-select', (e: Event) => {
      HistoryManager.seal();
      const ce = e as CustomEvent<{ element: HTMLElement }>;
      const el = ce.detail.element;
      const toolType = el.getAttribute('data-craftool') ?? '';

      // Desktop: pan/scroll #canvas-area so the selected element is
      // centered in the visible viewport -- the same idea mobile already
      // has via MobileToolbar._keepElementVisible(), but computed manually
      // instead of via el.scrollIntoView(). scrollIntoView() walks and
      // scrolls EVERY scrollable ancestor between the element and the
      // viewport (and respects scroll-padding CSS, which MobileToolbar's
      // _updateScrollReserve() sets on #canvas-area for its own bottom-bar
      // reserve) -- in practice that ended up also nudging #right-panel's
      // size/position and leaving stray blank space above the bottom bar.
      // Scrolling #canvas-area's own scrollTop/scrollLeft directly touches
      // only the canvas, never the properties panel or anything else.
      // getBoundingClientRect() on both sides is post-zoom-transform, so
      // this still needs no manual zoom math.
      const defaultAutoCenter = AppSettings.get('defaultAutoCenterOnSelect');
      let elAutoCenter = el.getAttribute('data-autocenter');
      if (el.dataset.ctState) {
        try {
          const state = JSON.parse(el.dataset.ctState);
          if (state.autoCenter !== undefined) elAutoCenter = state.autoCenter ? 'true' : 'false';
        } catch (e) {}
      }
      const shouldCenter = elAutoCenter === 'true' || (defaultAutoCenter && elAutoCenter !== 'false');

      if (!isMobile() && shouldCenter) {
        const canvasArea = document.getElementById('canvas-area');
        if (canvasArea) {
          const canvasRect = canvasArea.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const deltaX = (elRect.left + elRect.width / 2) - (canvasRect.left + canvasRect.width / 2);
          const deltaY = (elRect.top + elRect.height / 2) - (canvasRect.top + canvasRect.height / 2);
          canvasArea.scrollBy({ left: deltaX, top: deltaY, behavior: 'smooth' });
        }
      }

      const openPanelMenu = () => {
        // Selecting an element always leaves page-preview mode -- needed on
        // desktop too now, where nothing else was watching for this
        // transition (mobile's showElementMode() below already fully
        // rebuilds the footer itself, so this is a harmless no-op there).
        MobileToolbar.exitPageMode();
        if (isMobile()) {
          MobileToolbar.showElementMode(el, toolType);
          return;
        }
        PanelShell.open({ mobileModal: false });
      };

      const reqId = PanelManager.startSession();

      const dispatch = (): void => {
        if (!PanelManager.isValid(reqId)) return;
        const toolDef = ToolRegistry.get(toolType);
        if (toolDef?.tool) {
          const tool = toolDef.tool;
          const panelBody = PanelShell.getBody();
          this.ctxBar.show(el, tool.getCtxOptions(el));
          PanelShell.setTitle(I18n.t(toolDef.label) || toolDef.label);
          if (panelBody)  tool.renderPropertiesPanel(panelBody, el);
          openPanelMenu();
          if (!isMobile() && AppSettings.get('footerMode') === 'panelShortcuts') {
            MobileToolbar.showDesktopElementShortcuts(el, toolType);
          }
          this.activePage = null;

          if (this._panelSyncHandler && this._panelSyncTarget) {
            this._panelSyncTarget.removeEventListener('craftools-state-change', this._panelSyncHandler);
          }
          this._panelSyncHandler = (e: Event) => {
            if (!PanelManager.isValid(reqId)) return;
            const detail = (e as CustomEvent).detail as { fromPanel?: boolean } | undefined;
            if (detail?.fromPanel) return;
            const body = PanelShell.getBody();
            if (body) tool.renderPropertiesPanel(body, el);
          };
          this._panelSyncTarget = el;
          el.addEventListener('craftools-state-change', this._panelSyncHandler);
        } else {
          this.ctxBar.show(el, []);
        }
      };

      // Elements created fresh in this session already went through a
      // dynamic import to be created, so ToolRegistry already has them. An
      // element reconstructed from a restored session never went through
      // that path — lazily import its module now, on first selection.
      if (!ToolRegistry.has(toolType) && LAZY_TOOL_LOADERS[toolType]) {
        LAZY_TOOL_LOADERS[toolType]().then(() => {
          if (PanelManager.isValid(reqId)) dispatch();
        });
      } else {
        dispatch();
      }
    });

    this.addEventListener('craftools-element-deselect', (e: Event) => {
      HistoryManager.seal();
      const ce = e as CustomEvent<{ element: HTMLElement }>;
      const el = ce.detail.element;
      if (el && el.getAttribute('data-craftool') === 'paper') el.style.zIndex = '1';
      this.ctxBar.hide();
      if (this._panelSyncHandler && this._panelSyncTarget) {
        this._panelSyncTarget.removeEventListener('craftools-state-change', this._panelSyncHandler);
        this._panelSyncHandler = undefined;
        this._panelSyncTarget  = undefined;
      }
      if (isMobile()) {
        MobileToolbar.showToolMode();
        return;
      }
      // Desktop: close the properties panel unless another element is
      // already selected (select() deselects the previous sibling *before*
      // marking the new one 'craftools-selected' and firing its own
      // 'craftools-element-select' -- both happen synchronously in the same
      // call stack, so this check reflects the final DOM state with no
      // visible flicker). Without this guard, deleting an element or
      // clicking empty canvas left the last-rendered properties panel
      // showing stale controls for an element that no longer exists/is
      // selected.
      if (document.querySelector('craftools-element.craftools-selected')) return;
      MobileToolbar.exitDesktopElementShortcuts();
      PanelShell.close();
      // Deselecting an element (delete, click empty canvas, etc.) closes
      // whatever properties panel was showing it -- the sidebar/footer tool
      // button that opened it needs to lose its highlight too, same as
      // closePanelMenu() does when the user closes the panel explicitly.
      // `clearToolActive` is defined further down in this same bindEvents()
      // call, but this listener only ever RUNS later (on the deselect
      // event), by which point the whole function has already finished
      // executing and the const is safely initialized.
      clearToolActive();
      this.activePage = null;
    });

    // ── Language select ─────────────────────────────────────────────────────
    (this.querySelector('#lang-select') as HTMLSelectElement)
      .addEventListener('change', (e) => {
        I18n.lang = (e.target as HTMLSelectElement).value;
        this.render();
      });

    // ── Theme toggle ────────────────────────────────────────────────────────
    const themeBtn = this.querySelector('#theme-btn')!;
    themeBtn.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', isDark ? '' : 'dark');
      themeBtn.innerHTML = `<span class="material-symbols-outlined">${isDark ? 'dark_mode' : 'light_mode'}</span>`;
    });

    // ── Sidebar tool buttons ────────────────────────────────────────────────
    const toolBtns = document.querySelectorAll<HTMLElement>('.craftools-tool-btn[data-tool], .footer-nav-btn, .sidenav-nav a');
    // Every "clear the highlighted sidebar/footer tool button" call used to
    // re-query its own ad hoc selector ('.craftools-tool-btn, .footer-nav-btn'
    // -- copied from the mobile footer toolbar) that never actually matched
    // the desktop sidebar's `.sidenav-nav a` buttons, even though `toolBtns`
    // above (the set actually clicked/activated) always included them. Net
    // effect: clicking a sidebar tool added 'active' to it directly (that
    // part targets the specific clicked element, so it always worked), but
    // every later "clear" call silently missed it, so it and every
    // previously-clicked sidebar button stayed highlighted forever. Reusing
    // the exact same `toolBtns` collection here guarantees the set that gets
    // cleared always matches the set that can get 'active' added to it.
    const clearToolActive = (): void => toolBtns.forEach(b => b.classList.remove('active'));
    const closePanel = PanelShell.getCloseButton();
    const panelBody  = PanelShell.getBody();

    const openPanelMenu = () => {
      PanelShell.open();
    };

    const closePanelMenu = () => {
      PanelShell.close();
      clearToolActive();
      this.querySelectorAll('.craftools-grid-cell.cell-selected').forEach(c => c.classList.remove('cell-selected'));
      this.activePage = null;
      // Leaves page-preview mode on every device -- exitPageMode() restores
      // desktop's original footer buttons (same DOM nodes, listeners
      // intact) and is a no-op if a page wasn't open; showToolMode() then
      // additionally rebuilds mobile's own Canva-style tool list on top,
      // matching its prior always-called behavior exactly.
      MobileToolbar.exitPageMode();
      if (isMobile()) MobileToolbar.showToolMode();
      restoreOriginalCanvas();
    };

    // Page Settings' own fields (background, dimensions, custom paper...)
    // mutate the page element's style directly rather than going through
    // PropertyRenderer's 'craftools-state-change' event -- there's no
    // single event to key a live-refresh off of, so instead any
    // input/change/click bubbling out of the panel schedules a debounced
    // re-render of the mobile page-thumbnail strip (a no-op outside page
    // mode -- see MobileToolbar.scheduleThumbnailRefresh()'s own comment).
    if (panelBody) {
      ['input', 'change', 'click'].forEach(evt => {
        panelBody.addEventListener(evt, () => MobileToolbar.scheduleThumbnailRefresh());
      });
    }

    // Desktop drag-and-drop source
    toolBtns.forEach(btn => {
      if (btn.getAttribute('draggable') === 'true') {
        btn.addEventListener('dragstart', (e) => {
          const tool = btn.dataset.tool ?? btn.id.replace('pwa-btn-', '').replace('pwa-sidebar-', '');
          (e as DragEvent).dataTransfer!.setData('ToolType', tool);
          (e as DragEvent).dataTransfer!.effectAllowed = 'copy';
        });
      }
    });

    // Mobile: tap to add (places tool in center of first visible page)
    const DRAGGABLE_CANVAS_TOOLS = new Set([
      'title','paragraph','image','photomask','album','qrcode','barcode','minicalendar',
      'emojikitchen','emoji','shape','variablecontent','curvedtext','stamp','icon','table','lettering',
    ]);

    toolBtns.forEach(btn => {
      const tool = btn.dataset.tool;
      if (!tool || !DRAGGABLE_CANVAS_TOOLS.has(tool)) return;

      btn.addEventListener('click', async () => {
        if (!isMobile()) return;
        closeSidebar();

        const mainPage = this.querySelector('.craftools-page') as HTMLElement | null;
        if (!mainPage) return;

        const rect   = mainPage.getBoundingClientRect();
        const scale  = window.craftoolsZoomLevel ?? 1;
        const cx     = rect.width  / scale / 2;
        const cy     = rect.height / scale / 2;

        if (tool === 'album') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m: any = await import('../tools/album/AlbumWizard');
          m.AlbumTool.setup(this, mainPage);
          return;
        }
        if (tool === 'emoji') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m: any = await import('../tools/emoji/EmojiTool.js');
          const body = PanelShell.getBody();
          PanelShell.setTitle('Emoji');
          if (body) m.EmojiTool.renderPickerPanel(body, this);
          openPanelMenu();
          return;
        }
        if (tool === 'shape') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m: any = await import('../tools/shape/ShapeTool.js');
          const body = PanelShell.getBody();
          PanelShell.setTitle(I18n.t('shapeTool.panelTitle'));
          if (body) m.ShapeTool.renderPickerPanel(body, this);
          openPanelMenu();
          return;
        }
        if (tool === 'icon') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m: any = await import('../tools/icon/IconTool.js');
          const body = PanelShell.getBody();
          PanelShell.setTitle(I18n.t('iconTool.panelTitle'));
          if (body) m.IconTool.renderPickerPanel(body, this);
          openPanelMenu();
          return;
        }
        if (tool === 'table') {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const m: any = await import('../tools/table/TableTool.js');
          const body = PanelShell.getBody();
          PanelShell.setTitle(I18n.t('tableTool.pickerTitle'));
          if (body) m.TableTool.renderPickerPanel(body, this);
          openPanelMenu();
          return;
        }

        // Generic createElement via JS module (TS tools delegate createElement to JS).
        // Typed as `any` because TypeScript resolves .js imports to .ts stubs which
        // don't declare createElement — the real implementations live in .js files.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const MODULE_MAP: Record<string, () => Promise<any>> = {
          image:           () => import('../tools/image/ImageTool.js'),
          qrcode:          () => import('../tools/qrcode/QRCodeTool.js'),
          barcode:         () => import('../tools/barcode/BarcodeTool.js'),
          minicalendar:  () => import('../tools/minicalendar/MiniCalendarTool.js'),
          emojikitchen:    () => import('../tools/emojikitchen/EmojiKitchenTool.js'),
          variablecontent:() => import('../tools/variablecontent/VariableContentTool.js'),
          curvedtext:      () => import('../tools/curvedtext/CurvedTextTool.js'),
          stamp:           () => import('../tools/stamp/StampTool.js'),
          photomask:       () => import('../tools/photomask/PhotoMaskTool.js'),
          lettering:       () => import('../tools/lettering/LetteringTool.js'),
          title:           () => import('../tools/text/TextTool.js'),
          paragraph:       () => import('../tools/text/TextTool.js'),
        };

        const offsets: Record<string, [number, number]> = {
          image: [-100,-100], qrcode: [-90,-90], barcode: [-110,-50],
          minicalendar: [-95,-105], emojikitchen: [-80,-80],
          variablecontent: [-110,-25], curvedtext: [-80,-80], stamp: [-80,-80],
          photomask: [-120,-120],
          lettering: [-180,-70],
          title: [-100,-30], paragraph: [-100,-30],
        };

        const loader = MODULE_MAP[tool];
        if (!loader) return;
        const mod = await loader();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ToolClass = Object.values(mod)[0] as any;
        if (!ToolClass?.createElement) return;

        const el = ToolClass.createElement(tool, this);
        const [ox, oy] = offsets[tool] ?? [-80,-80];
        el.setAttribute('x', String(cx + ox));
        el.setAttribute('y', String(cy + oy));
        mainPage.appendChild(el);

        const placeholder = mainPage.querySelector('div[style*="font-size: 14px"]');
        if (placeholder) placeholder.remove();

        // Select the newly created element so the mobile UX matches tapping
        // an existing element: fires 'craftools-element-select', which both
        // switches the footer into element mode AND (via MobileToolbar's
        // _keepElementVisible) scrolls/centers the canvas on it. Previously
        // a freshly added element on mobile stayed off-screen/unfocused
        // until the user hunted for it and tapped it manually. rAF + short
        // timeout matches the same pattern EmojiTool/ShapeTool/IconTool's
        // picker panels already use after inserting an element.
        const created = el as HTMLElement & { select?: () => void };
        requestAnimationFrame(() => { setTimeout(() => created.select?.(), 20); });
      });
    });

    // Restore canvas when clicking any tool other than generator/calendar
    toolBtns.forEach(btn => {
      const tool = btn.dataset.tool ?? btn.id.replace('pwa-sidebar-', '').replace('pwa-btn-', '');
      if (tool !== 'generator' && tool !== 'calendar') {
        btn.addEventListener('click', () => restoreOriginalCanvas());
      }
    });

    // Sidebar panel-open / setup dispatchers (desktop click)
    // Tools are grouped into: picker-panel tools, panel-only setup tools, element-creator sidebar tools.
    toolBtns.forEach(btn => {
      const tool = btn.dataset.tool ?? btn.id.replace('pwa-sidebar-', '');

      // ── Picker tools: open a panel so user picks which item to add ──────
      if (['emoji', 'shape', 'icon', 'table'].includes(tool)) {
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearToolActive();
          btn.classList.add('active');

          const reqId = PanelManager.startSession();

          const body = PanelShell.getBody();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if (tool === 'emoji') {
            const m: any = await import('../tools/emoji/EmojiTool.js');
            if (!PanelManager.isValid(reqId)) return;
            PanelShell.setTitle('Emoji');
            if (body) m.EmojiTool.renderPickerPanel(body, this);
          } else if (tool === 'shape') {
            const m: any = await import('../tools/shape/ShapeTool.js');
            if (!PanelManager.isValid(reqId)) return;
            PanelShell.setTitle(I18n.t('shapeTool.panelTitle'));
            if (body) m.ShapeTool.renderPickerPanel(body, this);
          } else if (tool === 'icon') {
            const m: any = await import('../tools/icon/IconTool.js');
            if (!PanelManager.isValid(reqId)) return;
            PanelShell.setTitle(I18n.t('iconTool.panelTitle'));
            if (body) m.IconTool.renderPickerPanel(body, this);
          } else if (tool === 'table') {
            const m: any = await import('../tools/table/TableTool.js');
            if (!PanelManager.isValid(reqId)) return;
            PanelShell.setTitle(I18n.t('tableTool.pickerTitle'));
            if (body) m.TableTool.renderPickerPanel(body, this);
          }
          if (PanelManager.isValid(reqId)) openPanelMenu();
        });
      }

      // ── Panel-only tools + element-creator sidebar tools ─────────────────
      // Every tool button now activates the same way whether clicked or
      // dragged onto the canvas (see the matching drop-handler branches in
      // PageTool.ts): panel/wizard tools open their panel either way;
      // element-creator tools place a new element either way -- centered on
      // simple click, at the drop point when dragged.
      const ELEMENT_CREATOR_TOOLS = new Set([
        'curvedtext', 'stamp', 'lettering', 'title', 'paragraph', 'variablecontent',
        'image', 'photomask', 'qrcode', 'barcode', 'minicalendar', 'emojikitchen',
      ]);
      const SIDEBAR_CLICK_TOOLS = new Set([
        'generator', 'agenda', 'calendar', 'album', 'imageslicer', 'settings', 'export', 'line', 'projectinfo',
        ...ELEMENT_CREATOR_TOOLS,
      ]);
      if (SIDEBAR_CLICK_TOOLS.has(tool)) {
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          clearToolActive();
          btn.classList.add('active');

          const reqId = PanelManager.startSession();

          // album: open the wizard panel on the active page
          if (tool === 'album') {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const m: any = await import('../tools/album/AlbumWizard');
            if (!PanelManager.isValid(reqId)) return;
            const targetPage = (this.activePage ?? this.querySelector('.craftools-page')) as HTMLElement | null;
            if (targetPage) m.AlbumTool.setup(this, targetPage);
            return;
          }

          // line: unlike every other tool here, doesn't create an element
          // immediately -- starts an interactive click-points/freehand draw
          // session on the canvas instead (see LineTool.startDraw()'s own
          // doc comment). Works the same on mobile via pointer events, so
          // this one branch covers both instead of needing a second
          // tap-to-add case in the DRAGGABLE_CANVAS_TOOLS block above.
          if (tool === 'line') {
            closeSidebar();
            const { LineTool } = await import('../tools/line/LineTool.js');
            LineTool.startDraw(this);
            return;
          }

          // Element-creator tools: create directly on the active page,
          // centered (mobile has its own equivalent tap-to-add handler
          // above -- DRAGGABLE_CANVAS_TOOLS -- so this branch no-ops there
          // to avoid double-creating).
          if (ELEMENT_CREATOR_TOOLS.has(tool)) {
            if (isMobile()) return;
            const targetPage = (this.activePage ?? this.querySelector('.craftools-page')) as HTMLElement | null;
            const loader = LAZY_TOOL_LOADERS[tool];
            if (!targetPage || !loader) return;
            const mod = await loader();
            if (!PanelManager.isValid(reqId)) return;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ToolClass = Object.values(mod as object)[0] as any;
            if (!ToolClass?.createElement) return;
            const el = ToolClass.createElement(tool, this) as HTMLElement & { select?: () => void };
            centerElementOnPage(el, targetPage);
            targetPage.appendChild(el);
            closeSidebar();
            // Select the new element so desktop matches mobile's UX after
            // creation (also triggers the auto-center-on-select scroll
            // above). Same rAF+timeout pattern the mobile handler and the
            // Emoji/Shape/Icon pickers already use.
            requestAnimationFrame(() => { setTimeout(() => el.select?.(), 20); });
            return;
          }

          // generator: save page HTML before taking it over as live preview
          if (tool === 'generator') {
            const mainPage = document.getElementById('main-page');
            if (mainPage && this._savedPageHtml === undefined) {
              this._savedPageHtml    = mainPage.innerHTML;
              this._savedPageCssText = mainPage.style.cssText;
            }
          }

          // panel-only tools: agenda / calendar / generator / imageslicer
          if (!PanelManager.isValid(reqId)) return;
          openPanelMenu();
          this.activePage = null;
          const setupLoader = PANEL_SETUP_MAP[tool];
          if (setupLoader) {
            const setupFn = await setupLoader();
            if (!PanelManager.isValid(reqId)) return;
            await setupFn(this);
          } else {
            if (!PanelManager.isValid(reqId)) return;
            const body = PanelShell.getBody();
            PanelShell.setTitle((btn as HTMLElement).title || I18n.t('editor.papers'));
            if (body) body.innerHTML = `<div style="padding:14px;"><p style="font-size:12px;color:var(--text-secondary)">${I18n.t('editor.emptyPanel')}</p></div>`;
          }
        });
      }
    });

    // Close-panel button
    if (closePanel) closePanel.addEventListener('click', () => closePanelMenu());

    // Close the page-properties panel when clicking outside the active page.
    // Unlike craftools-element (which owns its own per-instance outside-click
    // handler in Element.ts, wired up on select()), the page panel opened by
    // PageTool.ts's pageEl click handler never had an outside-click listener
    // at all -- clicking empty canvas or a different page left the page
    // panel showing forever, unlike every other element type which already
    // closes correctly (see the 'craftools-element-deselect' handler above).
    this._onPointerdown = (e: PointerEvent) => {
      if (!this.activePage) return;
      const t = e.target as Element | null;
      if (
        this.activePage.contains(t) ||
        t?.closest?.('craftools-element') ||
        t?.closest?.('.craftools-ctxbar') ||
        t?.closest?.('.craftools-panel') ||
        t?.closest?.('.footer-nav-area') ||
        t?.closest?.('#mobile-mini-panel') ||
        t?.closest?.('#mobile-mini-overlay') ||
        t?.closest?.('#bottom-sheet') ||
        t?.closest?.('#sheet-overlay') ||
        t?.closest?.('#api-picker-backdrop') ||
        // Same reasoning as the exclusion in Element.ts's outside handler:
        // the font dropdown list renders in document.body, outside
        // '.craftools-panel'.
        t?.closest?.('.ct-font-select-dropdown')
      ) {
        return;
      }
      closePanelMenu();
    };
    document.addEventListener('pointerdown', this._onPointerdown, { capture: true });

    // ── New Page ────────────────────────────────────────────────────────────
    document.querySelectorAll('#new-page-btn, #pwa-sidebar-newpage').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        PageTool.addNewPage(this);
        closeSidebar();
      });
    });

    // ── Centralized Export Hub ─────────────────────────────────────────────
    document.querySelectorAll('#pdf-btn, #export-btn, #pwa-sidebar-export, #pwa-header-export-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        closeSidebar();
        openPanelMenu();
        const { ExportTool } = await import('../tools/export/ExportTool.js');
        ExportTool.setup(this);
      });
    });

    const projPagesWrapper = this.querySelector<HTMLElement>('#pages-wrapper')!;
    const fileInput = document.getElementById('project-import-file') as HTMLInputElement;
    document.querySelectorAll('#pwa-sidebar-import-project').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        closeSidebar();
        fileInput?.click();
      });
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;

      const dismissLoading = Notify.toast(I18n.t('editor.generating') || 'Carregando projeto...', 'info', 60_000);
      try {
        const { ProjectSerializer } = await import('../utils/ProjectSerializer.js');
        const importedTitle = await ProjectSerializer.importProject(projPagesWrapper, file);

        // Populate the "Informações do projeto" tab's in-memory state from
        // the just-imported file's meta block (title/description/author/
        // notes) -- mirrors craftools.ts's _loadSampleProject() doing the
        // same for the sample-gallery import path.
        if (ProjectSerializer.lastImportedMeta) {
          const { ProjectMetaStore } = await import('../utils/ProjectMetaStore.js');
          ProjectMetaStore.setFromMeta(ProjectSerializer.lastImportedMeta);
        }

        // Re-attach page events to all new pages in projPagesWrapper
        this._reattachAllPageEvents(projPagesWrapper);

        // Force history snapshot and session autosave
        HistoryManager.seal();
        HistoryManager.snapshot(projPagesWrapper, { label: I18n.t('editor.historyImportProject') });
        SessionManager.markDirty();

        Notify.toast(I18n.t('editor.importSuccess').replace('{title}', importedTitle), 'success');
      } catch (err) {
        console.error('[Editor] Import project failed:', err);
        Notify.toast(I18n.t('editor.importError'), 'error');
      } finally {
        fileInput.value = '';
        dismissLoading?.();
      }
    });

    // ── Attach page events to initial page ─────────────────────────────────
    const mainPage = this.querySelector('#main-page') as HTMLElement;
    PageTool.attachPageEvents(this, mainPage);

    // Notify history of page add
    document.querySelectorAll('#new-page-btn, #pwa-sidebar-newpage').forEach(btn => {
      btn.addEventListener('click', () => {
        setTimeout(() => {
          const pagesWrapper = this.querySelector<HTMLElement>('#pages-wrapper');
          if (pagesWrapper) HistoryManager.snapshot(pagesWrapper);
          SessionManager.markDirty();
        }, 100);
      });
    });

    // ── Zoom ────────────────────────────────────────────────────────────────
    let zoomLevel = 1.0;
    window.craftoolsZoomLevel = 1.0;
    const zoomLevelLabel = this.querySelector('#zoom-level')!;
    const pagesWrapper   = this.querySelector('#pages-wrapper') as HTMLElement;

    const updateZoom = () => {
      if (pagesWrapper) {
        pagesWrapper.style.transform = `scale(${zoomLevel})`;
        zoomLevelLabel.textContent = Math.round(zoomLevel * 100) + '%';
        window.craftoolsZoomLevel = zoomLevel;
      }
    };

    (this.querySelector('#zoom-in-btn')  as HTMLButtonElement).addEventListener('click', () => { if (zoomLevel < 3.0) { zoomLevel += 0.1; updateZoom(); } });
    (this.querySelector('#zoom-out-btn') as HTMLButtonElement).addEventListener('click', () => { if (zoomLevel > 0.2) { zoomLevel -= 0.1; updateZoom(); } });
    (this.querySelector('#zoom-reset-btn') as HTMLButtonElement).addEventListener('click', () => { zoomLevel = 1.0; updateZoom(); });

    // Auto-fit large pages (e.g. 1080x1920 Stories, 1920x1080 photos) so the
    // canvas opens fully visible instead of clipped at 100%.
    requestAnimationFrame(() => {
      const page = this.querySelector<HTMLElement>('#main-page');
      const canvasArea = this.querySelector<HTMLElement>('#canvas-area');
      if (!page || !canvasArea) return;
      const pw = page.offsetWidth;
      const ph = page.offsetHeight;
      const cw = canvasArea.clientWidth - 64;
      const ch = canvasArea.clientHeight - 88;
      if (pw > 0 && ph > 0 && cw > 0 && ch > 0 && (pw > cw || ph > ch)) {
        zoomLevel = Math.max(0.25, Math.min(1.0, Math.floor(Math.min(cw / pw, ch / ph) * 20) / 20));
        updateZoom();
      }
    });

    // ── Pinch-to-zoom (mobile) ──────────────────────────────────────────────
    const canvas = this.querySelector('#canvas-area')!;
    let pinchStartDist: number | null = null;
    let pinchStartZoom = 1.0;

    canvas.addEventListener('touchstart', (e: Event) => {
      const te = e as TouchEvent;
      if (te.touches.length === 2) {
        const dx = te.touches[0].clientX - te.touches[1].clientX;
        const dy = te.touches[0].clientY - te.touches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartZoom = zoomLevel;
      }
    }, { passive: true });

    let isZooming = false;
    canvas.addEventListener('touchmove', (e: Event) => {
      const te = e as TouchEvent;
      if (te.touches.length === 2 && pinchStartDist) {
        if (isZooming) return;
        isZooming = true;
        requestAnimationFrame(() => {
          const dx = te.touches[0].clientX - te.touches[1].clientX;
          const dy = te.touches[0].clientY - te.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          const scale = dist / pinchStartDist!;
          zoomLevel = Math.min(3.0, Math.max(0.2, pinchStartZoom * scale));
          updateZoom();
          isZooming = false;
        });
      }
    }, { passive: true });

    canvas.addEventListener('touchend', () => {
      if (pinchStartDist) pinchStartDist = null;
    }, { passive: true });
  }

  static init() { customElements.define(Craftools_Editor.TAG_NAME, Craftools_Editor); }
}
