/**
 * PanelShell.ts — UI-agnostic facade for accessing and controlling the active
 * properties panel container.
 *
 * Phase 1 of the multi-UI architecture:
 *   Previously, 25+ modules queried `#panel-body`, `#right-panel`,
 *   `#panel-title`, `#close-panel`, `#panel-default-menu`, and `#pwa-menu-icon`
 *   directly and toggled `.panel-open` / `.sidenav-collapsed` /
 *   `.mobile-modal-mode` by hand.
 *
 *   Routing all panel access through `PanelShell` keeps the current PWA
 *   sidebar layout 100% unchanged while allowing future UI drivers
 *   (`SplitSidebarUI`, `FloatingCanvasUI`, etc.) to register their own
 *   `PanelShellAdapter` without touching any tool file.
 */

export type PanelBodyElement = HTMLElement & {
  _ctRenderedElement?: HTMLElement;
};

export interface PanelOpenOptions {
  /** Whether to add mobile modal presentation when viewport is mobile (default: true). */
  mobileModal?: boolean;
  /** Whether to show the mobile backdrop overlay when opening (default: false). */
  showOverlay?: boolean;
  /** Whether to switch the shell menu toggle icon to "close" (default: true). */
  updateMenuIcon?: boolean;
  /** Whether to restore `dataset.expandedWidth` when expanding on desktop (default: true). */
  restoreWidth?: boolean;
}

export interface PanelCloseOptions {
  /** On desktop, collapse the sidebar to its icon rail instead of keeping it expanded (default: false). */
  collapseOnDesktop?: boolean;
  /** On mobile, remove `.panel-open` to hide the sheet (default: false). */
  hideOnMobile?: boolean;
  /** On mobile, hide the sidebar backdrop overlay (default: false). */
  hideOverlay?: boolean;
  /** Update the shell menu toggle icon back to "menu" (default: false). */
  updateMenuIcon?: boolean;
  /** Only update the icon/overlay on mobile viewports (default: false). */
  mobileOnlyChrome?: boolean;
  /** Reset the panel title text to empty string (default: true). */
  clearTitle?: boolean;
}

export interface PanelShellAdapter {
  /** Returns the container where tool property panels are rendered. */
  getBody(): PanelBodyElement | null;
  /** Returns the panel header title element (if present). */
  getTitleEl(): HTMLElement | null;
  /** Returns the panel close button element (if present). */
  getCloseButton(): HTMLElement | null;
  /** Returns the root container of the panel chrome (legacy `#right-panel`). */
  getContainer(): HTMLElement | null;
  /** Sets the panel header title text. */
  setTitle(title: string): void;
  /** Reveals the properties panel and hides the default tool menu (if shared). */
  open(opts?: PanelOpenOptions): void;
  /** Hides the properties panel and restores the default tool menu (if shared). */
  close(opts?: PanelCloseOptions): void;
  /** Collapses the sidebar (desktop icon-rail) or hides the sheet (mobile). */
  collapseSidebar(): void;
  /** Returns whether the panel container is currently marked open. */
  isOpen(): boolean;
  /** Returns whether the current viewport uses mobile shell layout. */
  isMobile(): boolean;
}

const MOBILE_BREAKPOINT = 768;

/**
 * Default adapter matching the current static PWA shell in `index.html`.
 * Preserves exact existing DOM classes, inline width restoration, and chrome
 * updates so Phase 1 produces zero visual or behavioral change.
 */
const classicPanelShellAdapter: PanelShellAdapter = {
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
  },

  open(opts: PanelOpenOptions = {}): void {
    const {
      mobileModal = true,
      showOverlay = false,
      updateMenuIcon = true,
      restoreWidth = true,
    } = opts;

    const panelBody   = this.getBody();
    const defaultMenu = document.getElementById('panel-default-menu');
    const closePanel  = this.getCloseButton();
    const panelLogo   = document.getElementById('panel-logo');
    const rightPanel  = this.getContainer();
    const mobile      = this.isMobile();

    defaultMenu?.classList.add('d-none');
    panelBody?.classList.remove('d-none');
    closePanel?.classList.remove('d-none');
    panelLogo?.classList.add('d-none');

    if (rightPanel) {
      rightPanel.classList.remove('hidden');
      rightPanel.classList.add('panel-open');
      rightPanel.classList.remove('sidenav-collapsed');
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

    if (updateMenuIcon) {
      const menuIcon = document.getElementById('pwa-menu-icon');
      if (menuIcon && menuIcon.textContent !== 'close') {
        menuIcon.textContent = 'close';
      }
    }

    if (showOverlay && mobile) {
      const sideOverlay = document.querySelector('.craftools-sidebar-overlay');
      if (sideOverlay) sideOverlay.classList.add('visible');
    }
  },

  close(opts: PanelCloseOptions = {}): void {
    const {
      collapseOnDesktop = false,
      hideOnMobile = false,
      hideOverlay = false,
      updateMenuIcon = false,
      mobileOnlyChrome = false,
      clearTitle = true,
    } = opts;

    const panelBody   = this.getBody();
    const defaultMenu = document.getElementById('panel-default-menu');
    const closePanel  = this.getCloseButton();
    const panelLogo   = document.getElementById('panel-logo');
    const rightPanel  = this.getContainer();
    const mobile      = this.isMobile();

    defaultMenu?.classList.remove('d-none');
    panelBody?.classList.add('d-none');
    closePanel?.classList.add('d-none');
    panelLogo?.classList.remove('d-none');
    if (clearTitle) this.setTitle('');

    if (rightPanel) {
      if (mobile) {
        if (hideOnMobile) rightPanel.classList.remove('panel-open');
      } else if (collapseOnDesktop) {
        rightPanel.classList.add('sidenav-collapsed');
        rightPanel.style.marginLeft = '';
      }
      rightPanel.classList.remove('mobile-modal-mode');
    }

    const applyChrome = !mobileOnlyChrome || mobile;
    if (applyChrome && hideOverlay) {
      const sideOverlay = document.querySelector('.craftools-sidebar-overlay');
      if (sideOverlay) sideOverlay.classList.remove('visible');
    }
    if (applyChrome && updateMenuIcon) {
      const menuIcon = document.getElementById('pwa-menu-icon');
      if (menuIcon) menuIcon.textContent = 'menu';
    }
  },

  collapseSidebar(): void {
    const rightPanel = this.getContainer();
    if (rightPanel) {
      if (this.isMobile()) {
        rightPanel.classList.remove('panel-open', 'mobile-modal-mode');
      } else {
        rightPanel.classList.add('sidenav-collapsed');
      }
    }
    const sideOverlay = document.querySelector('.craftools-sidebar-overlay');
    if (sideOverlay) sideOverlay.classList.remove('visible');
    const menuIcon = document.getElementById('pwa-menu-icon');
    if (menuIcon) menuIcon.textContent = 'menu';
  },

  isOpen(): boolean {
    const rightPanel = this.getContainer();
    return !!rightPanel?.classList.contains('panel-open');
  },

  isMobile(): boolean {
    return window.innerWidth <= MOBILE_BREAKPOINT;
  },
};

export class PanelShell {
  private static _adapter: PanelShellAdapter = classicPanelShellAdapter;

  /** Registers a custom UI adapter (used by future BaseUI implementations). */
  public static setAdapter(adapter: PanelShellAdapter): void {
    this._adapter = adapter;
  }

  /** Restores the default classic PWA sidebar adapter. */
  public static resetAdapter(): void {
    this._adapter = classicPanelShellAdapter;
  }

  public static getBody(): PanelBodyElement | null {
    return this._adapter.getBody();
  }

  public static getTitleEl(): HTMLElement | null {
    return this._adapter.getTitleEl();
  }

  public static getCloseButton(): HTMLElement | null {
    return this._adapter.getCloseButton();
  }

  public static getContainer(): HTMLElement | null {
    return this._adapter.getContainer();
  }

  public static setTitle(title: string): void {
    this._adapter.setTitle(title);
  }

  public static open(opts?: PanelOpenOptions): void {
    this._adapter.open(opts);
  }

  public static close(opts?: PanelCloseOptions): void {
    this._adapter.close(opts);
  }

  public static collapseSidebar(): void {
    this._adapter.collapseSidebar();
  }

  public static isOpen(): boolean {
    return this._adapter.isOpen();
  }

  public static isMobile(): boolean {
    return this._adapter.isMobile();
  }

  /**
   * Runs `renderFn` if the properties panel is currently displaying `element`.
   * Replaces the repeated `document.getElementById('panel-body')` +
   * `_ctRenderedElement === element` check across tools.
   */
  public static refreshIfShowing(
    element: HTMLElement,
    renderFn: (panelBody: PanelBodyElement) => void,
  ): void {
    const panelBody = this.getBody();
    if (panelBody && panelBody._ctRenderedElement === element) {
      renderFn(panelBody);
    }
  }
}
