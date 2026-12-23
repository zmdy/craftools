/**
 * FloatingCanvasUI.ts — Glassmorphism "canvas-as-base" UI layout inspired by
 * ui2.html (grid backdrop) and ui3.html (clean radial backdrop).
 *
 * Every panel floats over the full-bleed canvas:
 *   - Floating pill topbar
 *   - Floating rounded left tool rail (reuses live `#panel-default-menu`)
 *   - Floating right properties card (slides off-screen when closed)
 *   - Floating pill bottom dock
 *
 * Surface styles (`glass-grid` vs `glass-clean`) are controlled independently
 * via `data-ui-surface` in CSS so ui2 and ui3 share this single layout driver.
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
import {
  SplitSidebarUI,
  mountSharedToolRail,
  unmountSharedToolRail,
} from './SplitSidebarUI.js';

const RAIL_ID = 'ct-split-rail';
const EMPTY_STATE_ID = 'ct-split-empty-state';
const MOBILE_BREAKPOINT = 768;

function getFloatingPanelAdapter(): PanelShellAdapter {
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
        rightPanel.classList.remove('hidden', 'ct-split-props-hidden', 'ct-float-closed', 'sidenav-collapsed');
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
        if (mobile) {
          if (hideOnMobile) rightPanel.classList.remove('panel-open');
        } else {
          // Slide floating properties card off-screen when nothing is active
          rightPanel.classList.add('ct-float-closed');
        }
        rightPanel.classList.remove('mobile-modal-mode', 'sidenav-collapsed');
        rightPanel.style.marginLeft = '';
      }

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
      this.close();
    },

    isOpen(): boolean {
      const rightPanel = this.getContainer();
      return !!rightPanel?.classList.contains('panel-open')
        && !rightPanel.classList.contains('ct-float-closed')
        && !rightPanel.classList.contains('ct-split-props-hidden');
    },

    isMobile(): boolean {
      return window.innerWidth <= MOBILE_BREAKPOINT;
    },
  };
}

export class FloatingCanvasUI extends BaseUI {
  private static _active = false;
  private static _resizeBound = false;

  static isActive(): boolean {
    return this._active;
  }

  /** Activates the floating glassmorphism canvas-as-base layout. */
  static activate(): void {
    document.documentElement.setAttribute('data-ui-layout', 'floating');

    const mounted = mountSharedToolRail();
    if (!mounted) return;
    const { rail, emptyEl, rightPanel, panelContainer, defaultMenu, panelBody } = mounted;

    SplitSidebarUI.updateEmptyStateCopy(emptyEl);
    SplitSidebarUI.placeMenuForViewport(rail, panelContainer, defaultMenu);
    SplitSidebarUI.refreshRailLabels();

    PanelShell.setAdapter(getFloatingPanelAdapter());

    const hasContent = !!(panelBody && !panelBody.classList.contains('d-none') && panelBody.children.length > 0);
    rightPanel.classList.remove('sidenav-collapsed', 'ct-split-props-hidden');
    rightPanel.classList.add('panel-open');
    rightPanel.classList.toggle('ct-float-closed', !hasContent && window.innerWidth > MOBILE_BREAKPOINT);
    rightPanel.style.marginLeft = '';
    if (rightPanel.style.width === '68px') {
      rightPanel.style.removeProperty('width');
      if (rightPanel.dataset.expandedWidth) {
        rightPanel.style.width = rightPanel.dataset.expandedWidth;
      }
    }
    emptyEl.classList.toggle('d-none', hasContent);

    if (!this._resizeBound) {
      this._resizeBound = true;
      window.addEventListener('resize', () => {
        if (!this._active) return;
        const r = document.getElementById(RAIL_ID);
        const rp = document.getElementById('right-panel');
        const pc = rp?.querySelector<HTMLElement>('.craftools-panel-body-container');
        const dm = document.getElementById('panel-default-menu');
        if (r && pc && dm) SplitSidebarUI.placeMenuForViewport(r, pc, dm);
      });
    }

    this._active = true;
  }

  /** Leaves floating mode and restores default DOM structure. */
  static deactivate(): void {
    const rightPanel = document.getElementById('right-panel');
    const defaultMenu = document.getElementById('panel-default-menu');
    const panelBody = document.getElementById('panel-body');

    unmountSharedToolRail();
    PanelShell.resetAdapter();

    if (rightPanel) {
      rightPanel.classList.remove('ct-split-props-hidden', 'ct-float-closed');
      const hasOpenTool = panelBody && !panelBody.classList.contains('d-none') && panelBody.children.length > 0;
      if (defaultMenu) defaultMenu.classList.toggle('d-none', !!hasOpenTool);
    }

    this._active = false;
  }

  // ── BaseUI contract implementation ────────────────────────────────────────

  buildShell(_tools: ToolDefinition[]): void {
    FloatingCanvasUI.activate();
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
