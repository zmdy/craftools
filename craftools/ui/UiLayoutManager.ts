/**
 * UiLayoutManager.ts — Coordinates active UI layout driver (`classic`,
 * `split`, `floating`), accent palette (`orange`, `indigo`), and surface
 * style (`glass-grid`, `glass-clean`) from `AppSettings`.
 */

import { AppSettings } from '../utils/AppSettings.js';
import { SplitSidebarUI } from './SplitSidebarUI.js';
import { FloatingCanvasUI } from './FloatingCanvasUI.js';

export function applyUiFromSettings(): void {
  const { uiLayout, uiTheme, uiSurface } = AppSettings.getAll();
  const root = document.documentElement;

  root.setAttribute('data-ui-theme', uiTheme);
  root.setAttribute('data-ui-surface', uiSurface);

  if (uiLayout === 'floating') {
    if (SplitSidebarUI.isActive()) SplitSidebarUI.deactivate();
    FloatingCanvasUI.activate();
  } else if (uiLayout === 'split') {
    if (FloatingCanvasUI.isActive()) FloatingCanvasUI.deactivate();
    SplitSidebarUI.activate();
  } else {
    if (FloatingCanvasUI.isActive()) FloatingCanvasUI.deactivate();
    SplitSidebarUI.deactivate();
  }
}
