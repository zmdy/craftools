/**
 * SplitSidebarUI.ts — Dual-sidebar UI layout inspired by ui.html.
 *
 * Separates the tool rail (fixed left sidebar, 68px icon + compact label)
 * from the properties inspector (dedicated right sidebar, resizable from its
 * left edge), leaving the canvas unobstructed in the center.
 *
 * Reuses the live `#panel-default-menu` / `#sidenav-nav-list` DOM node by
 * moving it into `#ct-split-rail` when active (and moving it back on
 * deactivate), so ALL existing click, drag-and-drop, search, and i18n
 * listeners continue working with zero duplication and instant live switching.
 */

import { BaseUI } from './BaseUI';
import type { PropertySchema } from '../types/PropertySchema';
import { PropertyRenderer } from '../utils/PropertyRenderer';
import type { ToolDefinition } from '../utils/ToolRegistry';
import {
  PanelShell,
  type PanelBodyElement,
  type PanelCloseOptions,
  type PanelOpenOptions,
  type PanelShellAdapter,
} from '../utils/PanelShell.js';
import { TOOL_MANIFEST, resolveManifestLabel } from '../utils/ToolManifest.js';
import { AppSettings } from '../utils/AppSettings.js';
import { I18n } from '../settings/Translations.js';

const RAIL_ID = 'ct-split-rail';
const EMPTY_STATE_ID = 'ct-split-empty-state';
const MOBILE_BREAKPOINT = 768;

function getEmptyStateCopy(): { title: string; subtitle: string } {
  const lang = I18n.currentLang;
  if (lang === 'en') {
    return {
      title: 'No selection',
      subtitle: 'Select an element on the canvas or pick a tool on the left rail.',
    };
  }
  if (lang === 'es') {
    return {
      title: 'Nada seleccionado',
      subtitle: 'Selecciona un elemento del lienzo o elige una herramienta a la izquierda.',
    };
  }
  return {
    title: 'Nada selecionado',
    subtitle: 'Selecione um elemento no canvas ou escolha uma ferramenta na barra à esquerda.',
  };
}

function getSplitPanelAdapter(): PanelShellAdapter {
  return {
    getBody(): PanelBodyElement | null {
      return document.getElementById('panel-body') as PanelBodyElement | null;
    },

    getTitleEl(): HTMLElement | null {
      return document.getElementById('panel-title');
    },

    getCloseButton(): HTMLElement | null {
      return document.getElementById('close-panel');
    },

    getContainer(): HTMLElement | null {
      return document.getElementById('right-panel');
    },

    setTitle(title: string): void {
      const titleEl = this.getTitleEl();
      if (titleEl) titleEl.textContent = title;
      const emptyEl = document.getElementById(EMPTY_STATE_ID);
      if (emptyEl && title) emptyEl.classList.add('d-none');
    },

    open(opts: PanelOpenOptions = {}): void {
      const {
        mobileModal = true,
        showOverlay = false,
        updateMenuIcon = true,
        restoreWidth = true,
      } = opts;

      const panelBody  = this.getBody();
      const closePanel = this.getCloseButton();
      const emptyEl    = document.getElementById(EMPTY_STATE_ID);
      const rightPanel = this.getContainer();
      const mobile     = this.isMobile();

      emptyEl?.classList.add('d-none');
      panelBody?.classList.remove('d-none');
      closePanel?.classList.remove('d-none');

      if (rightPanel) {
        rightPanel.classList.remove('hidden', 'ct-split-props-hidden', 'sidenav-collapsed');
        rightPanel.classList.add('panel-open');
        rightPanel.style.marginLeft = '';
        if (restoreWidth) {
          rightPanel.style.removeProperty('width');
          if (rightPanel.dataset.expandedWidth) {
            rightPanel.style.width = rightPanel.dataset.expandedWidth;
          }
        }
        if (mobileModal && mobile) {
          rightPanel.classList.add('mobile-modal-mode');
        }
      }

      // On mobile the tool rail behaves as the sheet inside #right-panel, so
      // keep it hidden while properties are shown. On desktop it stays visible.
      if (mobile) {
        document.getElementById('panel-default-menu')?.classList.add('d-none');
      } else {
        document.getElementById('panel-default-menu')?.classList.remove('d-none');
      }

      if (updateMenuIcon) {
        const menuIcon = document.getElementById('pwa-menu-icon');
        if (menuIcon && menuIcon.textContent !== 'close') {
          menuIcon.textContent = 'close';
        }
      }

      if (showOverlay && mobile) {
        document.querySelector('.craftools-sidebar-overlay')?.classList.add('visible');
      }
    },

    close(opts: PanelCloseOptions = {}): void {
      const {
        hideOnMobile = false,
        hideOverlay = false,
        updateMenuIcon = false,
        mobileOnlyChrome = false,
        clearTitle = true,
      } = opts;

      const panelBody  = this.getBody();
      const closePanel = this.getCloseButton();
      const emptyEl    = document.getElementById(EMPTY_STATE_ID);
      const rightPanel = this.getContainer();
      const mobile     = this.isMobile();

      panelBody?.classList.add('d-none');
      closePanel?.classList.add('d-none');
      emptyEl?.classList.remove('d-none');
      if (clearTitle) this.setTitle('');

      if (rightPanel) {
        if (mobile && hideOnMobile) {
          rightPanel.classList.remove('panel-open');
        }
        rightPanel.classList.remove('mobile-modal-mode', 'sidenav-collapsed');
        rightPanel.style.marginLeft = '';
      }

      // Always keep the desktop tool rail visible.
      document.getElementById('panel-default-menu')?.classList.remove('d-none');

      const applyChrome = !mobileOnlyChrome || mobile;
      if (applyChrome && hideOverlay) {
        document.querySelector('.craftools-sidebar-overlay')?.classList.remove('visible');
      }
      if (applyChrome && updateMenuIcon) {
        const menuIcon = document.getElementById('pwa-menu-icon');
        if (menuIcon) menuIcon.textContent = 'menu';
      }
    },

    collapseSidebar(): void {
      const rightPanel = this.getContainer();
      if (this.isMobile()) {
        rightPanel?.classList.remove('panel-open', 'mobile-modal-mode');
        document.querySelector('.craftools-sidebar-overlay')?.classList.remove('visible');
        const menuIcon = document.getElementById('pwa-menu-icon');
        if (menuIcon) menuIcon.textContent = 'menu';
        return;
      }
      // On desktop split mode, "collapsing" just clears back to the empty
      // inspector state rather than hiding the tool rail.
      this.close();
    },

    isOpen(): boolean {
      const rightPanel = this.getContainer();
      return !!rightPanel?.classList.contains('panel-open')
        && !rightPanel.classList.contains('ct-split-props-hidden');
    },

    isMobile(): boolean {
      return window.innerWidth <= MOBILE_BREAKPOINT;
    },
  };
}

export function mountSharedToolRail(): {
  rail: HTMLElement;
  emptyEl: HTMLElement;
  rightPanel: HTMLElement;
  panelContainer: HTMLElement;
  defaultMenu: HTMLElement;
  panelBody: HTMLElement | null;
} | null {
  const layoutWrap = document.querySelector<HTMLElement>('.main-layout-wrapper');
  const rightPanel = document.getElementById('right-panel');
  const panelContainer = rightPanel?.querySelector<HTMLElement>('.craftools-panel-body-container');
  const defaultMenu = document.getElementById('panel-default-menu');
  const panelBody = document.getElementById('panel-body');

  if (!layoutWrap || !rightPanel || !panelContainer || !defaultMenu) {
    return null;
  }

  let rail = document.getElementById(RAIL_ID);
  if (!rail) {
    rail = document.createElement('aside');
    rail.id = RAIL_ID;
    rail.className = 'ct-split-rail';
    rail.setAttribute('aria-label', 'Ferramentas');
    layoutWrap.insertBefore(rail, layoutWrap.firstChild);
  }

  let emptyEl = document.getElementById(EMPTY_STATE_ID);
  if (!emptyEl) {
    emptyEl = document.createElement('div');
    emptyEl.id = EMPTY_STATE_ID;
    emptyEl.className = 'ct-split-empty';
    panelContainer.appendChild(emptyEl);
  }

  return { rail, emptyEl, rightPanel, panelContainer, defaultMenu, panelBody };
}

export function unmountSharedToolRail(): void {
  const rightPanel = document.getElementById('right-panel');
  const panelContainer = rightPanel?.querySelector<HTMLElement>('.craftools-panel-body-container');
  const defaultMenu = document.getElementById('panel-default-menu');
  const panelBody = document.getElementById('panel-body');
  const rail = document.getElementById(RAIL_ID);
  const emptyEl = document.getElementById(EMPTY_STATE_ID);

  if (panelContainer && defaultMenu && defaultMenu.parentElement !== panelContainer) {
    panelContainer.insertBefore(defaultMenu, panelBody ?? panelContainer.firstChild);
  }

  rail?.remove();
  emptyEl?.remove();
}

export class SplitSidebarUI extends BaseUI {
  private static _active = false;
  private static _resizeBound = false;

  static isActive(): boolean {
    return this._active;
  }

  /**
   * Synchronizes the document layout attribute, theme palette, and DOM
   * placement with the persisted `AppSettings` values. Safe to call on
   * boot, on language changes, and live when the user flips settings.
   */
  static syncFromSettings(): void {
    const { uiLayout, uiTheme, uiSurface } = AppSettings.getAll();
    document.documentElement.setAttribute('data-ui-theme', uiTheme);
    document.documentElement.setAttribute('data-ui-surface', uiSurface);

    if (uiLayout === 'split') {
      this.activate();
    } else {
      this.deactivate();
    }
  }

  /** Activates the dual-sidebar split layout (left tool rail + right properties panel). */
  static activate(): void {
    document.documentElement.setAttribute('data-ui-layout', 'split');

    const mounted = mountSharedToolRail();
    if (!mounted) return;
    const { rail, emptyEl, rightPanel, panelContainer, defaultMenu, panelBody } = mounted;

    this._updateEmptyStateCopy(emptyEl);

    // Move live tool menu to the left rail on desktop, back into #right-panel on mobile
    this._placeMenuForViewport(rail, panelContainer, defaultMenu);

    // Refresh compact labels and hover tooltips from ToolManifest
    this.refreshRailLabels();

    // Register split adapter
    PanelShell.setAdapter(getSplitPanelAdapter());

    // Ensure right panel is ready & not stuck in classic collapsed 68px width
    rightPanel.classList.remove('sidenav-collapsed', 'ct-float-closed');
    rightPanel.classList.add('panel-open');
    rightPanel.style.marginLeft = '';
    if (rightPanel.style.width === '68px') {
      rightPanel.style.removeProperty('width');
      if (rightPanel.dataset.expandedWidth) {
        rightPanel.style.width = rightPanel.dataset.expandedWidth;
      }
    }

    const hasContent = panelBody && !panelBody.classList.contains('d-none') && panelBody.children.length > 0;
    emptyEl.classList.toggle('d-none', !!hasContent);

    if (!this._resizeBound) {
      this._resizeBound = true;
      window.addEventListener('resize', () => {
        if (!this._active) return;
        const r = document.getElementById(RAIL_ID);
        const rp = document.getElementById('right-panel');
        const pc = rp?.querySelector<HTMLElement>('.craftools-panel-body-container');
        const dm = document.getElementById('panel-default-menu');
        if (r && pc && dm) this._placeMenuForViewport(r, pc, dm);
      });
    }

    this._active = true;
  }

  /** Restores the classic single-sidebar PWA layout cleanly. */
  static deactivate(): void {
    const rightPanel = document.getElementById('right-panel');
    const defaultMenu = document.getElementById('panel-default-menu');
    const panelBody = document.getElementById('panel-body');

    document.documentElement.setAttribute('data-ui-layout', 'classic');

    unmountSharedToolRail();
    PanelShell.resetAdapter();

    if (rightPanel) {
      rightPanel.classList.remove('ct-split-props-hidden', 'ct-float-closed');
      const hasOpenTool = panelBody && !panelBody.classList.contains('d-none') && panelBody.children.length > 0;
      if (defaultMenu) defaultMenu.classList.toggle('d-none', !!hasOpenTool);
    }

    this._active = false;
  }

  static placeMenuForViewport(
    rail: HTMLElement,
    panelContainer: HTMLElement,
    defaultMenu: HTMLElement,
  ): void {
    this._placeMenuForViewport(rail, panelContainer, defaultMenu);
  }

  static updateEmptyStateCopy(emptyEl: HTMLElement): void {
    this._updateEmptyStateCopy(emptyEl);
  }

  /**
   * Annotates every `#sidenav-nav-list a` link with `data-tip` (full label for
   * hover tooltip) and a compact `.ct-split-short` label for the 68px rail.
   * Safe to call repeatedly after `renderClassicSidebarList()` or language changes.
   */
  static refreshRailLabels(): void {
    const list = document.getElementById('sidenav-nav-list');
    if (!list) return;

    TOOL_MANIFEST.forEach(item => {
      const link = document.getElementById(item.id);
      if (!link) return;

      const fullLabel = resolveManifestLabel(item, key => I18n.t(key));
      link.setAttribute('data-tip', fullLabel);
      link.setAttribute('title', fullLabel);

      let shortEl = link.querySelector<HTMLElement>('.ct-split-short');
      if (!shortEl) {
        shortEl = document.createElement('span');
        shortEl.className = 'ct-split-short';
        link.appendChild(shortEl);
      }
      shortEl.textContent = item.shortLabel ?? fullLabel.split(' ')[0];
    });

    const emptyEl = document.getElementById(EMPTY_STATE_ID);
    if (emptyEl) this._updateEmptyStateCopy(emptyEl);
  }

  private static _placeMenuForViewport(
    rail: HTMLElement,
    panelContainer: HTMLElement,
    defaultMenu: HTMLElement,
  ): void {
    const isMobile = window.innerWidth <= MOBILE_BREAKPOINT;
    const panelBody = document.getElementById('panel-body');

    if (isMobile) {
      if (defaultMenu.parentElement !== panelContainer) {
        panelContainer.insertBefore(defaultMenu, panelBody ?? panelContainer.firstChild);
      }
    } else {
      if (defaultMenu.parentElement !== rail) {
        rail.appendChild(defaultMenu);
      }
      defaultMenu.classList.remove('d-none');
    }
  }

  private static _updateEmptyStateCopy(emptyEl: HTMLElement): void {
    const copy = getEmptyStateCopy();
    emptyEl.innerHTML = `
      <span class="material-symbols-outlined ct-split-empty-icon">tune</span>
      <div class="ct-split-empty-title">${copy.title}</div>
      <div class="ct-split-empty-sub">${copy.subtitle}</div>
    `;
  }

  // ── BaseUI contract implementation ────────────────────────────────────────

  buildShell(_tools: ToolDefinition[]): void {
    SplitSidebarUI.activate();
  }

  showPropertiesPanel(
    schema: PropertySchema,
    element: HTMLElement,
    onChange: (key: string, value: unknown) => void,
  ): void {
    const container = PanelShell.getBody();
    if (!container) return;
    PropertyRenderer.render(container, schema, element, onChange);
    PanelShell.open();
  }

  hidePropertiesPanel(): void {
    const container = PanelShell.getBody();
    if (container) container.innerHTML = '';
    PanelShell.close();
  }

  showToolPicker(): void {
    const rail = document.getElementById(RAIL_ID);
    rail?.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
