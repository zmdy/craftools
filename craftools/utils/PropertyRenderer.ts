/**
 * PropertyRenderer — the single engine that renders property panels.
 *
 * Takes a PropertySchema returned by a tool and renders (or updates) the UI
 * inside a container element. This is the ONLY place in the codebase that
 * produces panel HTML. Tools never call innerHTML or create DOM nodes directly.
 *
 * Design:
 *  - Sections and field wrappers are created once and reused across re-renders.
 *  - Field values are diffed: render() is only called when the value changes,
 *    which preserves focus state and avoids unnecessary reflows.
 *  - Events are bound once at field creation time (not on every re-render).
 */

import type { PropertySchema, Section, Field } from '../types/PropertySchema';
import { FieldRegistry } from './FieldRegistry';
import { tr } from './i18nLabel';
import { AppSettings } from './AppSettings.js';

export class PropertyRenderer {
  /**
   * Which schema section (its raw `Section.section` key, stable regardless
   * of locale) is currently shown "fully open" for a given element when the
   * ctx-bar is in 'panelShortcuts' mode (AppSettings.ctxBarPanelMode) --
   * see CtxBar.ts's _buildSectionClusters() (writes this on a button click)
   * and BaseTool.ts's _renderSinglePanelSection() (reads it to know which
   * section to render). A WeakMap keyes this purely in memory, per element
   * instance -- deliberately NOT persisted (like which accordion happens to
   * be open, this is ephemeral UI state, not project content) and
   * automatically forgotten once the element itself is garbage-collected.
   */
  private static _activeSections = new WeakMap<HTMLElement, string>();

  /** Returns the active single-section key for `element`, if one was set. */
  static getActiveSection(element: HTMLElement): string | undefined {
    return PropertyRenderer._activeSections.get(element);
  }

  /** Records which section key should render "fully open" for `element`. */
  static setActiveSection(element: HTMLElement, sectionKey: string): void {
    PropertyRenderer._activeSections.set(element, sectionKey);
  }

  /**
   * Renders (or updates) a full property panel inside `container`.
   *
   * Safe to call repeatedly — only changed fields are re-rendered.
   * The container is NOT cleared between calls; missing sections are appended,
   * existing ones are updated in-place.
   *
   * @param container  The panel root element.
   * @param schema     The schema returned by the tool's getPropertySchema().
   * @param element    The selected canvas element.
   * @param onChange   Called with (key, value) on every user interaction.
   */
  static render(
    container: HTMLElement,
    schema: PropertySchema,
    element: HTMLElement,
    onChange: (key: string, value: unknown) => void,
  ): void {
    // Parse element state once per render call
    const state = PropertyRenderer._readState(element);

    schema.forEach((section, index) => {
      PropertyRenderer._renderSection(container, section, index === 0, element, state, onChange);
    });
  }

  /**
   * Renders (or updates) a full property panel for a plain state object
   * (non-canvas element objects like AppSettings, Page settings, etc.).
   *
   * Creates or updates an in-memory synthetic element wrapper attached to
   * `container._ctSyntheticElement`, syncing its dataset.ctState automatically.
   *
   * @param container   The panel root element.
   * @param schema      The PropertySchema descriptor.
   * @param stateObject Plain key-value object containing the current state.
   * @param onChange    Called with (key, value) on every user interaction.
   */
  static renderStateObject<T extends Record<string, unknown>>(
    container: HTMLElement,
    schema: PropertySchema,
    stateObject: T,
    onChange: (key: string, value: unknown) => void,
  ): void {
    const tracked = container as unknown as { _ctSyntheticElement?: HTMLElement };
    if (!tracked._ctSyntheticElement) {
      tracked._ctSyntheticElement = document.createElement('div');
    }
    const fakeEl = tracked._ctSyntheticElement;
    fakeEl.dataset.ctState = JSON.stringify(stateObject);

    // Re-runs render() (diffed, safe to call repeatedly -- see render()'s own
    // doc comment) after every change, the same way an element's own
    // renderPropertiesPanel() gets re-invoked on its 'craftools-state-change'
    // (BaseTool.ts's panel-sync flow) elsewhere in the app. Without this, a
    // field whose "selected" visual only updates INSIDE its own render() call
    // -- pill-group.field.ts's `.active` class, e.g. Settings > Tela's ctx-bar
    // mode pickers -- never got its highlight refreshed after a click: bind()
    // only invokes `onChange`, it never touches the DOM itself, and nothing
    // here used to call render() again afterward. The underlying value was
    // always applied correctly (AppSettings.set() ran fine); only the
    // button's own highlight silently went stale, reading as "not working".
    const rerender = (key: string, value: unknown): void => {
      PropertyRenderer.applyChange(fakeEl, key, value);
      onChange(key, value);
      PropertyRenderer.render(container, schema, fakeEl, rerender);
    };

    PropertyRenderer.render(container, schema, fakeEl, rerender);
  }

  /**
   * Renders a single section's fields directly into `container` — no accordion
   * wrapper. Used by MobileToolbar mini-panels to show one section at a time.
   *
   * Safe to call repeatedly; values are diffed like `render()`.
   *
   * @param container  The panel container to render fields into.
   * @param section    A single section from the tool's PropertySchema.
   * @param element    The selected canvas element.
   * @param onChange   Called with (key, value) on every user interaction.
   */
  static renderSectionFields(
    container: HTMLElement,
    section: Section,
    element: HTMLElement,
    onChange: (key: string, value: unknown) => void,
  ): void {
    const state = PropertyRenderer._readState(element);
    section.fields.forEach(field => {
      PropertyRenderer._renderField(container, field, element, state, onChange);
    });
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private static _renderSection(
    container: HTMLElement,
    section: Section,
    isFirst: boolean,
    element: HTMLElement,
    state: Record<string, unknown>,
    onChange: (key: string, value: unknown) => void,
  ): void {
    const sectionId = `ct-section-${PropertyRenderer._slug(section.section)}`;
    let sectionEl = container.querySelector<HTMLElement>(`[data-ct-section="${sectionId}"]`);

    if (!sectionEl) {
      sectionEl = PropertyRenderer._createSectionEl(section, sectionId, isFirst);
      container.appendChild(sectionEl);
      // Bind accordion toggle once at creation
      PropertyRenderer._bindAccordion(sectionEl);
    }

    const bodyEl = sectionEl.querySelector<HTMLElement>('.ct-accordion-content');
    if (!bodyEl) return;

    section.fields.forEach(field => {
      PropertyRenderer._renderField(bodyEl, field, element, state, onChange);
    });
  }

  private static _createSectionEl(section: Section, sectionId: string, isFirst: boolean): HTMLElement {
    const collapsible = section.collapsible !== false;
    // Only the first section opens automatically -- several tools' schemas
    // mark more than one section `defaultOpen: true` (e.g. TextTool.ts's
    // Text AND Color sections, ShapeTool.ts's first two), which used to open
    // all of them simultaneously on selection. `defaultOpen: true` is now a
    // no-op (every tool's actual first section already opens via `isFirst`);
    // `defaultOpen: false` is still honored so a tool can force a section
    // closed even if schema ordering ever made it first. Users can still
    // expand any other section by hand -- this only changes the default.
    const open = section.defaultOpen === false ? false : isFirst;

    const el = document.createElement('div');
    el.className    = `ct-accordion${open ? ' open' : ''}`;
    el.dataset.ctSection = sectionId;

    // Icon span mirrors PanelUI.accordion()'s markup exactly (same
    // ct-accordion-icon class) so panels built by PropertyRenderer look
    // identical to the still-legacy panel-only tools (Album, Agenda, etc.)
    // Falls back to a generic icon rather than omitting the span, so a
    // schema that hasn't been given a real icon yet still lines up visually.
    const iconHtml = `
          <span class="ct-accordion-icon">
            <span class="material-symbols-outlined">${section.icon || 'tune'}</span>
          </span>`;

    const title = tr(section.i18nKey, section.section);

    if (collapsible) {
      el.innerHTML = `
        <button class="ct-accordion-header" type="button" data-toggle-accordion="${sectionId}">${iconHtml}
          <span class="ct-accordion-title">${title}</span>
          <span class="ct-accordion-chevron">
            <span class="material-symbols-outlined">expand_more</span>
          </span>
        </button>
        <div class="ct-accordion-body">
          <div class="ct-accordion-content"></div>
        </div>`;
    } else {
      // Non-collapsible: always visible
      el.innerHTML = `
        <div class="ct-accordion-body" style="display:block;">
          <div class="ct-accordion-content"></div>
        </div>`;
    }

    return el;
  }

  private static _bindAccordion(sectionEl: HTMLElement): void {
    const btn = sectionEl.querySelector<HTMLElement>('[data-toggle-accordion]');
    if (!btn) return;

    btn.addEventListener('click', () => {
      const opening = !sectionEl.classList.contains('open');

      // AppSettings.allowMultipleAccordions is read LIVE (not captured at
      // bind time) so flipping the Configurações toggle takes effect on
      // already-rendered panels immediately. Default true: sections stay
      // fully independent, same as before this setting existed.
      if (opening && !AppSettings.get('allowMultipleAccordions')) {
        const parent = sectionEl.parentElement;
        parent?.querySelectorAll<HTMLElement>('[data-ct-section].open').forEach(el => {
          if (el !== sectionEl) el.classList.remove('open');
        });
      }

      sectionEl.classList.toggle('open', opening);
    });
  }

  private static _renderField(
    bodyEl: HTMLElement,
    field: Field,
    element: HTMLElement,
    state: Record<string, unknown>,
    onChange: (key: string, value: unknown) => void,
  ): void {
    const fieldId = `ct-field-${field.key}`;

    // Evaluate hidden condition. A plain early-return here used to be fine
    // when this only ran once per element (on select), but tools that
    // force a re-render in response to their OWN panel-originated changes
    // (see ShapeTool.ts's _refreshPanelIfShowing(), added for the
    // fillMode/fillPaperType "papel personalizado" controls) can now hit
    // this a second time for the SAME element with a field that just
    // flipped from visible to hidden -- without explicitly hiding its
    // already-created wrapper here, it would just sit there forever
    // showing stale controls, since nothing else ever revisits it.
    const hidden = typeof field.hidden === 'function' ? field.hidden(element) : field.hidden;

    let wrapper = bodyEl.querySelector<HTMLElement>(`[data-ct-field="${fieldId}"]`);
    if (hidden && wrapper) {
      wrapper.style.display = 'none';
      return;
    }
    // A field that's hidden AND has never been created yet still needs to
    // be built now (just immediately hidden below) instead of skipped --
    // every field in a section is visited in schema order on EVERY render
    // pass, but a wrapper only gets its DOM position the moment it's first
    // created, via `bodyEl.appendChild()`, which always appends at the
    // CURRENT end of the body. A field hidden on its first few passes (e.g.
    // gated behind a toggle that starts off) would otherwise only get
    // created once that toggle flips on, by which point every OTHER field
    // below it in the schema has typically already been created (their own
    // `hidden` was false from the start) -- appendChild() then tacks it
    // onto the very END of the section, after all of them, regardless of
    // where it actually belongs. This is exactly what silently broke
    // CalendarStyleSchema.ts's "Uma cor por mês" palette editor: hidden by
    // default behind its own toggle, it rendered at the bottom of the
    // whole "Estilos Rápidos" accordion instead of right underneath that
    // toggle, reading as "the control does nothing" since nothing visible
    // changed in the place the user was actually looking.

    const handler = FieldRegistry.get(field.type);
    if (!handler) {
      console.warn(`[PropertyRenderer] No handler for field type: "${field.type}"`);
      return;
    }

    // Clear a previous hide (a field toggling from hidden back to shown --
    // the mirror image of the branch above).
    if (wrapper) wrapper.style.display = '';

    // Most fields watch a single state key (field.key). A field can opt
    // into watching several at once via `watchKeys` (see
    // fields/font-style.field.ts) -- its rendered value becomes an ARRAY
    // in the same order as watchKeys, and the diff below re-renders if ANY
    // watched key changed, not just field.key.
    const watchKeys   = field.watchKeys ?? [field.key];
    const readValue   = (): unknown => watchKeys.length > 1 ? watchKeys.map(k => state[k]) : state[field.key];
    const serialize   = (v: unknown): string => Array.isArray(v) ? JSON.stringify(v) : String(v ?? '');

    if (!wrapper) {
      // First creation: render structure, then bind events
      wrapper = document.createElement('div');
      wrapper.dataset.ctField = fieldId;
      bodyEl.appendChild(wrapper);

      const currentValue = readValue();
      handler.render(wrapper, field, currentValue, element);
      // keyOverride lets a multi-key field route a change to a state key
      // OTHER than field.key -- see FieldRegistry.ts's bind() doc comment.
      handler.bind(wrapper, field, (value, keyOverride) => onChange(keyOverride ?? field.key, value), element);
      wrapper.dataset.renderedValue = serialize(currentValue);
      if (hidden) wrapper.style.display = 'none';
    } else {
      // Update: only re-render if value changed (preserves focus)
      const currentValue = readValue();
      const rendered     = wrapper.dataset.renderedValue;
      if (rendered !== serialize(currentValue)) {
        handler.render(wrapper, field, currentValue, element);
        wrapper.dataset.renderedValue = serialize(currentValue);
      }
    }

    // Apply disabled state
    const disabled = typeof field.disabled === 'function' ? field.disabled(element) : field.disabled;
    wrapper.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      'input, select, textarea, button',
    ).forEach(el => { el.disabled = !!disabled; });
  }

  // ── State helpers ───────────────────────────────────────────────────────────

  /** Reads the element state from data-ct-state (JSON). */
  static _readState(element: HTMLElement): Record<string, unknown> {
    try {
      return element.dataset.ctState ? JSON.parse(element.dataset.ctState) : {};
    } catch {
      return {};
    }
  }

  /**
   * True while synchronously inside a properties-panel field's onChange ->
   * _applyProperty call chain -- see runFromPanel()'s doc comment for what
   * this drives and why it exists.
   */
  private static _fromPanel = false;

  /**
   * Runs `fn` (a panel field's onChange -> tool._applyProperty() call
   * chain) with `_fromPanel` set, so every 'craftools-state-change' event
   * dispatched during it (however many `PropertyRenderer.applyChange()`
   * calls happen inside, directly or via helpers like _applyBackground())
   * carries `detail.fromPanel = true`.
   *
   * Editor.ts's `_panelSyncHandler` uses that flag to skip re-rendering
   * the properties panel for changes the panel ITSELF just caused --
   * without this, every single keystroke/click in ANY panel field
   * (color picker, date picker, text input, ...) triggered a full,
   * synchronous `tool.renderPropertiesPanel()` re-render as a side effect
   * of its own change, which re-diffed and re-rendered that very field
   * again. Most field handlers are idempotent on their own re-render (they
   * patch `.value` in place), but the color-picker field (and native
   * `<input type="date">` rendering) always fully rebuilds its DOM via
   * `innerHTML =`, which destroyed the native color/date picker's own
   * input element WHILE the user still had the OS-native popup open on
   * it -- closing that popup after the very first pick, before the user
   * could interact further. Wrapped only around the panel's own onChange
   * (see BaseTool.ts's renderPropertiesPanel() and MobileToolbar.ts's
   * mini-panel) -- ctx-bar-originated changes (CtxBar.ts calls
   * `PropertyRenderer.applyChange()` directly, and per-tool ctx-bar
   * options usually call `_applyProperty()` too, but never through this
   * wrapper) still dispatch `fromPanel: false/undefined`, so
   * `_panelSyncHandler`'s ORIGINAL intended purpose -- resyncing the panel
   * when the ctx-bar changes state -- is preserved untouched.
   */
  static runFromPanel(fn: () => void): void {
    const prev = PropertyRenderer._fromPanel;
    PropertyRenderer._fromPanel = true;
    try {
      fn();
    } finally {
      PropertyRenderer._fromPanel = prev;
    }
  }

  /** Writes a single key back to data-ct-state and dispatches a change event. */
  static applyChange(element: HTMLElement, key: string, value: unknown): void {
    const state = PropertyRenderer._readState(element);
    state[key] = value;
    element.dataset.ctState = JSON.stringify(state);
    // Same self-origin problem runFromPanel() solves for the properties
    // panel (see its own doc comment) also hits the floating ctx-bar, but
    // ctx-bar options aren't funneled through one shared onChange callback
    // the way panel fields are -- each tool's ctx-bar `render()` (e.g.
    // TextTool.ts's font-size/font-select inputs) wires its own inline
    // 'input'/'change' listener straight to `_applyProperty()`, so there's
    // no single call-stack choke point left to wrap with a flag the way
    // runFromPanel() does. Deriving the origin from document.activeElement
    // instead works for every case without touching each tool's ctx-bar
    // code individually: whatever the user is actively typing into or
    // just clicked is still focused at the exact moment its own 'input'/
    // 'change' handler runs this synchronously, before any focus can move.
    // CtxBar.ts's _stateChangeHandler uses this to skip rebuilding (and
    // thus destroying, mid-interaction) whatever ctx-bar input the user is
    // currently in -- e.g. typing a 2nd digit into the font-size box used
    // to close/reset it after the first, since the bar rebuilt itself via
    // innerHTML = '' as a synchronous side effect of its own 'input' event.
    const activeEl = document.activeElement;
    const fromCtxBar = !!(activeEl && activeEl.closest('.craftools-ctxbar'));
    element.dispatchEvent(
      new CustomEvent('craftools-state-change', {
        bubbles: true,
        detail: { key, value, fromPanel: PropertyRenderer._fromPanel, fromCtxBar },
      }),
    );
  }

  // ── Utilities ───────────────────────────────────────────────────────────────

  static sectionId(sectionName: string): string {
    return `ct-section-${PropertyRenderer._slug(sectionName)}`;
  }

  private static _slug(text: string): string {
    return text.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  }
}
