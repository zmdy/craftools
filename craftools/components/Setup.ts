import { Craftools_Settings } from '../settings/Settings.js';
import { I18n } from '../settings/Translations.js';
import type { ProjectMeta } from '../utils/ProjectSerializer.js';

/**
 * Every `.craftools` sample file bundled under assets/samples/ (any depth),
 * resolved to its build URL by Vite -- same enumerate-a-folder-via-glob
 * pattern ShapeAssetLoader.ts uses for assets/shapes/. `{ query: '?url' }`
 * forces asset (URL) treatment for this non-standard extension instead of
 * Vite trying to parse it as a JS module; the file itself is an opaque
 * gzip blob (ProjectSerializer's container format), fetched and decompressed
 * lazily in renderHome() below, not inlined into the bundle.
 */
const SAMPLE_PROJECT_URLS: Record<string, string> = import.meta.glob(
  '/assets/samples/**/*.craftools',
  { eager: true, query: '?url', import: 'default' },
);

interface SampleEntry {
  url:  string;
  meta: ProjectMeta;
}

/**
 * How many sample cards renderHome() shows before requiring "Ver mais".
 * Combined with the always-shown "Criar projeto novo" tile, this is what
 * fills out the initial 3-per-row grid (see #samples-grid's
 * grid-template-columns below): 5 sample cards + 1 "Criar projeto novo"
 * tile = 6 grid cells (2 full rows of 3), plus the "Ver mais" button in
 * its own row underneath when there are more samples to reveal.
 */
const SAMPLES_PAGE_SIZE = 5;

/**
 * Setup.ts — Initial screen shown when the app boots with no active/
 * recovered session: a home screen offering ready-made sample projects
 * (assets/samples/*.craftools) plus "Criar projeto novo", followed by the
 * pre-existing two-step media-type + size wizard:
 *  Home  — Pick a bundled sample, or "Criar projeto novo"
 *  Step 1 — Choose media type (post, card, poster, etc.)
 *  Step 2 — Choose canvas size within that media type
 *
 * Dispatches `craftools-start` (CustomEvent) on the element either when
 * the user finishes the size wizard (`detail: { media, size }`) or picks a
 * sample project (`detail: { sampleBlob }`) -- craftools.ts's listener
 * handles both shapes (see the comment on that handler).
 */
export class Craftools_Setup extends HTMLElement {
  // See the matching comment on Craftools_Editor.TAG_NAME in Editor.ts --
  // craftools.ts's _renderComponent() must not derive the custom-element tag
  // name from this.screen.name (the runtime class name), since a minified
  // production build mangles it, silently creating the wrong element.
  static readonly TAG_NAME = 'craftools-setup';

  /** All samples successfully read so far (populated once by _loadSamples()). */
  private _samples: SampleEntry[] = [];
  /** False until _loadSamples() has resolved -- distinguishes "still fetching" from "fetched, zero readable samples" (both start with an empty _samples array). */
  private _samplesLoaded = false;
  /** Lowercased search box value; '' means "no filter". */
  private _searchQuery = '';
  /** Active category filter pill (matched against `meta.notes`). '' means "all". */
  private _activeCategory = '';
  /** How many of the (filtered) samples _renderSampleCards() currently shows. */
  private _visibleCount = SAMPLES_PAGE_SIZE;

  constructor() { super(); }

  connectedCallback(): void {
    this.renderHome();
  }

  /**
   * Home screen: sample-projects gallery + trailing "Criar projeto novo"
   * tile. Renders immediately with just the "criar novo" tile (never blocks
   * on the network/decompression work below), then fills in sample cards
   * as their metadata resolves -- each sample is read independently so one
   * corrupted/unreadable file can't blank out the others or the whole
   * screen (see the per-sample try/catch below).
   */
  renderHome(): void {
    const sampleUrls = Object.values(SAMPLE_PROJECT_URLS);
    // Fresh entry into the home screen (first load, language switch, or
    // "Voltar" from the media-type wizard) always starts from a clean
    // slate -- an in-progress search/pagination state from a PRIOR visit
    // shouldn't silently survive a re-render the user didn't ask to filter.
    this._searchQuery   = '';
    this._activeCategory = '';
    this._visibleCount  = SAMPLES_PAGE_SIZE;

    this.innerHTML = `
    <div class="craftools-app" style="padding: 40px 20px; height: 100vh; overflow-y: auto; display: flex; flex-direction: column;">
        <div style="position: absolute; top: 20px; right: 20px; z-index: 10;">
            <select id="lang-select" style="padding: 6px 12px; border-radius: 8px; background: var(--bg-panel); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; cursor: pointer; font-size: 12px;">
                <option value="pt-br" ${I18n.currentLang === 'pt-br' ? 'selected' : ''}>PT-BR</option>
                <option value="en" ${I18n.currentLang === 'en' ? 'selected' : ''}>EN-US</option>
                <option value="es" ${I18n.currentLang === 'es' ? 'selected' : ''}>ES-ES</option>
            </select>
        </div>
        <div style="background: var(--bg-shell); padding: 36px 24px; border-radius: 18px; box-shadow: var(--shadow-xl); width: 100%; max-width: 1020px; text-align: center; margin: auto;">
            <h2 style="font-size: 26px; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; font-family: 'DM Serif Display', serif;">${I18n.t('setup.title')}</h2>
            <p style="color: var(--text-secondary); font-size: 14px; margin: 0;">${I18n.t('setup.samplesSubtitle')}</p>
            ${sampleUrls.length ? `
            <div style="position: relative; max-width: 400px; margin: 20px auto 0;">
                <span class="material-symbols-outlined" style="position: absolute; left: 14px; top: 50%; transform: translateY(-50%); font-size: 18px; color: var(--text-muted); pointer-events: none;">search</span>
                <input type="text" id="sample-search-input" placeholder="${I18n.t('setup.searchPlaceholder')}" style="width: 100%; padding: 10px 14px 10px 40px; border-radius: 999px; background: var(--bg-input); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; font-size: 13px; box-sizing: border-box;">
            </div>
            <div id="sample-category-chips" class="sample-category-chips"></div>` : ''}
            <div id="samples-grid" class="samples-grid" style="display: grid; gap: 18px; margin-top: 20px;">
                ${sampleUrls.length ? `<p id="samples-loading" style="grid-column: 1 / -1; color: var(--text-muted); font-size: 12px;">${I18n.t('setup.loadingSamples')}</p>` : ''}
            </div>
            <div id="samples-load-more-wrap" style="margin-top: 20px;"></div>
        </div>
    </div>
    <style>
        .media-btn:hover { border-color: var(--accent) !important; transform: translateY(-3px); box-shadow: var(--shadow-lg) !important; }
        .media-btn:hover .sample-thumb img { transform: scale(1.03); }
        .samples-grid { grid-template-columns: repeat(3, 1fr); }
        @media (max-width: 780px) { .samples-grid { grid-template-columns: repeat(2, 1fr); } }
        @media (max-width: 480px) { .samples-grid { grid-template-columns: 1fr; } }
        .sample-thumb {
            width: 100%; aspect-ratio: 4 / 3; border-radius: 10px; overflow: hidden;
            background: var(--bg-input); display: flex; align-items: center; justify-content: center;
            padding: 12px; box-sizing: border-box;
        }
        .sample-thumb img {
            max-width: 100%; max-height: 100%; width: auto; height: auto;
            object-fit: contain; display: block; border-radius: 4px;
            box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
            transition: transform 0.2s ease;
        }
        .sample-category-chips {
            display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 14px;
        }
        .sample-cat-chip {
            padding: 6px 14px; border-radius: 999px; border: 1px solid var(--border);
            background: var(--bg-panel); color: var(--text-secondary);
            font-family: 'DM Sans', sans-serif; font-size: 12px; font-weight: 600;
            cursor: pointer; transition: all 0.15s ease;
        }
        .sample-cat-chip:hover { border-color: var(--accent); color: var(--text-primary); }
        .sample-cat-chip.active {
            background: var(--accent); border-color: var(--accent); color: #ffffff;
        }
        .sample-card-badge {
            display: inline-block; align-self: flex-start;
            padding: 2px 8px; border-radius: 999px;
            background: var(--bg-input); color: var(--text-muted);
            font-size: 10px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase;
        }
        #sample-search-input:focus { outline: none; border-color: var(--accent); }
        .samples-load-more-btn {
            padding: 9px 20px; border-radius: 999px; border: 1px solid var(--border);
            background: var(--bg-input); color: var(--text-primary); font-family: 'DM Sans', sans-serif;
            font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.15s;
        }
        .samples-load-more-btn:hover { border-color: var(--accent); color: var(--accent); }
    </style>
    `;

    (this.querySelector('#lang-select') as HTMLSelectElement)
      .addEventListener('change', (e: Event) => {
        I18n.lang = (e.target as HTMLSelectElement).value;
        this.renderHome();
      });

    const searchInput = this.querySelector<HTMLInputElement>('#sample-search-input');
    searchInput?.addEventListener('input', () => {
      this._searchQuery  = searchInput.value.trim().toLowerCase();
      this._visibleCount = SAMPLES_PAGE_SIZE; // a new search always restarts pagination
      this._renderSampleCards();
    });

    this._renderSampleCards();

    if (sampleUrls.length) {
      this._loadSamples(sampleUrls);
    }
  }

  /**
   * Fetches + decompresses each sample's `meta` block (title, description,
   * thumbnail) in parallel via ProjectSerializer.readMeta(), stores the
   * successful ones on `this._samples`, then re-renders the grid. Kept as a
   * dynamic import (like every other heavy/optional module in this
   * codebase, e.g. ExportTool.ts's export actions) so the gzip/crypto
   * decompression path never loads for users who never see a sample
   * (assets/samples/ empty) or go straight to "Criar projeto novo". Each
   * sample is read independently (try/catch per URL) so one corrupted/
   * unreadable file can't blank out the others.
   */
  private async _loadSamples(urls: string[]): Promise<void> {
    const { ProjectSerializer } = await import('../utils/ProjectSerializer.js');

    const results = await Promise.all(urls.map(async (url): Promise<SampleEntry | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const meta = await ProjectSerializer.readMeta(blob);
        return { url, meta };
      } catch (err) {
        console.warn(`[Craftools_Setup] Failed to read sample project "${url}":`, err);
        return null;
      }
    }));

    if (!this.querySelector('#samples-grid')) return; // user already navigated away (e.g. clicked "Criar projeto novo")

    this._samples = results
      .filter((s): s is SampleEntry => s !== null)
      .sort((a, b) => a.url.localeCompare(b.url));
    this._samplesLoaded = true;
    this._renderCategoryChips();
    this._renderSampleCards();
  }

  private _renderCategoryChips(): void {
    const wrap = this.querySelector('#sample-category-chips');
    if (!wrap) return;
    const cats = [...new Set(this._samples.map(s => (s.meta.notes || '').trim()).filter(Boolean))];
    if (cats.length < 2) {
      wrap.innerHTML = '';
      return;
    }
    const items = [{ key: '', label: I18n.t('setup.allCategories') || 'Todos' }, ...cats.map(c => ({ key: c, label: c }))];
    wrap.innerHTML = '';
    items.forEach(item => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-cat-chip' + (this._activeCategory === item.key ? ' active' : '');
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        this._activeCategory = item.key;
        this._visibleCount = SAMPLES_PAGE_SIZE;
        this._renderCategoryChips();
        this._renderSampleCards();
      });
      wrap.appendChild(btn);
    });
  }

  /**
   * Rebuilds #samples-grid + the "Ver mais" button from current state
   * (`this._samples`, `this._searchQuery`, `this._visibleCount`). Cheap
   * enough to fully re-render on every keystroke/click rather than
   * diffing -- at most a couple dozen sample cards in practice, and this
   * only ever runs from user input (typing in the search box, clicking
   * "Ver mais"), never on a timer/animation frame.
   *
   * The "Criar projeto novo" tile is NOT part of the paginated/filterable
   * set -- it's always rendered last in the grid regardless of search text
   * or how many sample cards are currently visible, so it's never more than
   * one click away.
   */
  private _renderSampleCards(): void {
    const grid = this.querySelector('#samples-grid');
    const loadMoreWrap = this.querySelector('#samples-load-more-wrap');
    if (!grid) return;

    const q = this._searchQuery;
    const cat = this._activeCategory;
    const filtered = this._samples.filter(s => {
      if (cat && (s.meta.notes || '').trim() !== cat) return false;
      if (!q) return true;
      return (
        s.meta.title.toLowerCase().includes(q) ||
        (s.meta.notes || '').toLowerCase().includes(q) ||
        Craftools_Setup._localizedDescription(s.meta).toLowerCase().includes(q)
      );
    });

    const visible = filtered.slice(0, this._visibleCount);

    grid.innerHTML = '';

    if (!this._samplesLoaded && Object.keys(SAMPLE_PROJECT_URLS).length) {
      // Still loading (first call, before _loadSamples() resolves).
      grid.innerHTML = `<p id="samples-loading" style="grid-column: 1 / -1; color: var(--text-muted); font-size: 12px;">${I18n.t('setup.loadingSamples')}</p>`;
    } else if ((q || cat) && this._samples.length && !filtered.length) {
      // Only shown when there IS a search term filtering out otherwise-
      // present samples -- if every sample simply failed to load (or none
      // are bundled at all), there's no search to blame, so this stays
      // silent and just the "Criar projeto novo" tile below shows.
      grid.innerHTML = `<p style="grid-column: 1 / -1; color: var(--text-muted); font-size: 12px;">${I18n.t('setup.noSamplesFound')}</p>`;
    } else {
      visible.forEach(sample => {
        const card = document.createElement('a');
        card.href = '#';
        card.className = 'media-btn';
        card.style.cssText = 'background: var(--bg-panel); border: 1px solid var(--border); padding: 12px; border-radius: 12px; display: flex; flex-direction: column; align-items: stretch; gap: 10px; cursor: pointer; text-decoration: none; color: var(--text-primary); transition: all 0.2s; box-shadow: var(--shadow);';
        card.innerHTML = `
          <div class="sample-thumb">
            ${sample.meta.thumbnail
              ? `<img src="${sample.meta.thumbnail}" alt="">`
              : `<span class="material-symbols-outlined" style="font-size: 32px; color: var(--text-muted);">image</span>`}
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;text-align:left;padding:0 2px;">
            ${sample.meta.notes ? `<span class="sample-card-badge">${Craftools_Setup._escapeHtml(sample.meta.notes)}</span>` : ''}
            <h3 style="margin: 2px 0 0; font-size: 15px; font-weight: 700;">${Craftools_Setup._escapeHtml(sample.meta.title)}</h3>
            ${(() => {
              const desc = Craftools_Setup._localizedDescription(sample.meta);
              return desc ? `<p style="margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.4;">${Craftools_Setup._escapeHtml(desc)}</p>` : '';
            })()}
          </div>
        `;
        card.addEventListener('click', (e: Event) => {
          e.preventDefault();
          this._loadSample(sample);
        });
        grid.appendChild(card);
      });
    }

    // "Criar projeto novo" -- always last, always present, never paginated.
    const tile = document.createElement('a');
    tile.href = '#';
    tile.className = 'media-btn create-new-project-btn';
    tile.style.cssText = 'background: var(--bg-panel); border: 1.5px dashed var(--border); padding: 20px; border-radius: 12px; display: flex; flex-direction: column; align-items: center; gap: 10px; cursor: pointer; text-decoration: none; color: var(--text-primary); transition: all 0.2s; box-shadow: var(--shadow); justify-content: center;';
    tile.innerHTML = `
      <span class="material-symbols-outlined" style="font-size: 32px; color: var(--accent);">add_circle</span>
      <h3 style="margin: 0; font-size: 16px; font-weight: 600;">${I18n.t('setup.createNew')}</h3>
      <p style="margin: 0; font-size: 12px; color: var(--text-secondary); text-align: center;">${I18n.t('setup.createNewDesc')}</p>
    `;
    tile.addEventListener('click', (e: Event) => {
      e.preventDefault();
      this.renderMediaTypes();
    });
    grid.appendChild(tile);

    // "Ver mais" -- lives OUTSIDE the grid (its own row below), so it never
    // becomes a grid cell competing for a column with the sample/create-new
    // tiles. Reveals SAMPLES_PAGE_SIZE more filtered samples per click;
    // removed once every filtered sample is visible.
    if (loadMoreWrap) {
      loadMoreWrap.innerHTML = '';
      if (filtered.length > visible.length) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'samples-load-more-btn';
        btn.textContent = I18n.t('setup.loadMore');
        btn.addEventListener('click', () => {
          this._visibleCount += SAMPLES_PAGE_SIZE;
          this._renderSampleCards();
        });
        loadMoreWrap.appendChild(btn);
      }
    }
  }

  /**
   * Re-fetches the sample's blob (the earlier fetch in _loadSamples() only
   * kept its decompressed meta, not the original compressed bytes -- cheap
   * to redo, this only runs once per click) and hands it off to
   * craftools.ts via the same `craftools-start` event the size wizard uses,
   * carrying `sampleBlob` instead of `media`/`size`. See craftools.ts's
   * listener for how the two shapes are told apart and handled.
   */
  private async _loadSample(sample: SampleEntry): Promise<void> {
    try {
      const res = await fetch(sample.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const event = new CustomEvent('craftools-start', {
        bubbles: true,
        detail: { sampleBlob: blob },
      });
      this.dispatchEvent(event);
    } catch (err) {
      console.error('[Craftools_Setup] Failed to load sample project:', err);
      const { Notify } = await import('../utils/Notify.js');
      Notify.toast(I18n.t('setup.sampleLoadError'), 'error');
    }
  }

  private static _escapeHtml(str: string): string {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  /**
   * Resolves a sample's `meta.description` to the string matching
   * `I18n.currentLang`. Mirrors ProjectSerializer.getLocalizedDescription()
   * (fallback order: current lang -> 'pt-br' -> first available -> '') but
   * is reimplemented locally rather than imported, since ProjectSerializer
   * is only ever dynamic-imported in this file (it drags in html2canvas +
   * the gzip/crypto path, which the setup screen shouldn't pay for just to
   * render sample cards). Handles the legacy plain-string `description`
   * shape too, for any .craftools file not yet migrated to per-locale
   * descriptions.
   */
  private static _localizedDescription(meta: ProjectMeta): string {
    const description = meta.description;
    if (!description) return '';
    if (typeof description === 'string') return description;
    return description[I18n.currentLang] ?? description['pt-br'] ?? Object.values(description)[0] ?? '';
  }

  renderMediaTypes(): void {
    let mediaTypes = "<div style='display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-top: 20px;'>";
    for (const key in Craftools_Settings.mediaTypes) {
      const media = (Craftools_Settings.mediaTypes as Record<string, { icon: string }>)[key];
      mediaTypes += `
      <a href="#" data-media="${key}" class="media-btn" style="background: var(--bg-panel); border: 1px solid var(--border); padding: 20px; border-radius: 12px; display: flex; flex-direction: column; align-items: center; gap: 10px; cursor: pointer; text-decoration: none; color: var(--text-primary); transition: all 0.2s; box-shadow: var(--shadow);">
          <span class="material-symbols-outlined" style="font-size: 32px; color: var(--accent);">${media.icon}</span>
          <h3 style="margin: 0; font-size: 16px; font-weight: 600;">${I18n.t('mediaTypes.' + key)}</h3>
          <p style="margin: 0; font-size: 12px; color: var(--text-secondary); text-align: center;">${I18n.t('mediaTypes.' + key + 'Desc')}</p>
      </a>`;
    }
    mediaTypes += "</div>";

    this.innerHTML = `
    <div class="craftools-app" style="padding: 40px 20px; height: 100vh; overflow-y: auto; display: flex; flex-direction: column;">
        <div style="position: absolute; top: 20px; right: 20px; z-index: 10;">
            <select id="lang-select" style="padding: 6px 12px; border-radius: 8px; background: var(--bg-panel); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; cursor: pointer; font-size: 12px;">
                <option value="pt-br" ${I18n.currentLang === 'pt-br' ? 'selected' : ''}>PT-BR</option>
                <option value="en" ${I18n.currentLang === 'en' ? 'selected' : ''}>EN-US</option>
                <option value="es" ${I18n.currentLang === 'es' ? 'selected' : ''}>ES-ES</option>
            </select>
        </div>
        <div style="background: var(--bg-shell); padding: 40px 24px; border-radius: 16px; box-shadow: var(--shadow-xl); width: 100%; max-width: 860px; text-align: center; margin: auto;">
            <div style="text-align: left; margin-bottom: 18px;">
                <button id="back-home-btn" class="setup-back-btn">
                    <span class="material-symbols-outlined">arrow_back</span> ${I18n.t('setup.back')}
                </button>
            </div>
            <h2 style="font-size: 24px; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; font-family: 'DM Serif Display', serif;">${I18n.t('setup.title')}</h2>
            <p style="color: var(--text-secondary); font-size: 14px;">${I18n.t('setup.subtitle')}</p>
            ${mediaTypes}
        </div>
    </div>
    <style>
        .media-btn:hover { border-color: var(--accent) !important; transform: translateY(-2px); box-shadow: var(--shadow-lg) !important; }
        .setup-back-btn {
            display: inline-flex; align-items: center; gap: 4px; padding: 5px 8px;
            border: none; border-radius: 8px; background: transparent;
            color: var(--text-secondary); font-size: 12px; font-family: 'DM Sans', sans-serif;
            cursor: pointer; transition: background .15s, color .15s;
        }
        .setup-back-btn:hover { background: var(--bg-input); color: var(--text-primary); }
        .setup-back-btn .material-symbols-outlined { font-size: 16px; }
    </style>
    `;

    (this.querySelector('#lang-select') as HTMLSelectElement)
      .addEventListener('change', (e: Event) => {
        I18n.lang = (e.target as HTMLSelectElement).value;
        this.renderMediaTypes();
      });

    (this.querySelector('#back-home-btn') as HTMLButtonElement)
      .addEventListener('click', () => { this.renderHome(); });

    this.querySelectorAll<HTMLAnchorElement>('.media-btn').forEach(btn => {
      btn.addEventListener('click', (e: Event) => {
        e.preventDefault();
        const key = btn.getAttribute('data-media')!;
        if (key === 'custom') this.renderCustomSize();
        else this.renderSizes(key);
      });
    });
  }

  /** Inline form for entering an arbitrary width, height and unit (mm / px / cm). */
  renderCustomSize(): void {
    const media = (Craftools_Settings.mediaTypes as Record<string, { sizes: Array<{ key: string; name: string; size: string; sizeUnit: string; icon: string }> }>).custom;
    this.innerHTML = `
    <div class="craftools-app" style="padding: 40px 20px; height: 100vh; overflow-y: auto; display: flex; flex-direction: column;">
        <div style="position: absolute; top: 20px; right: 20px; z-index: 10;">
            <select id="lang-select" style="padding: 6px 12px; border-radius: 8px; background: var(--bg-panel); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; cursor: pointer; font-size: 12px;">
                <option value="pt-br" ${I18n.currentLang === 'pt-br' ? 'selected' : ''}>PT-BR</option>
                <option value="en" ${I18n.currentLang === 'en' ? 'selected' : ''}>EN-US</option>
                <option value="es" ${I18n.currentLang === 'es' ? 'selected' : ''}>ES-ES</option>
            </select>
        </div>
        <div style="background: var(--bg-shell); padding: 40px 28px; border-radius: 16px; box-shadow: var(--shadow-xl); width: 100%; max-width: 540px; text-align: center; margin: auto;">
            <div style="text-align: left; margin-bottom: 18px;">
                <button id="back-btn" class="setup-back-btn">
                    <span class="material-symbols-outlined">arrow_back</span> ${I18n.t('setup.back')}
                </button>
            </div>
            <h2 style="font-size: 24px; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; font-family: 'DM Serif Display', serif;">${I18n.t('mediaTypes.custom')}</h2>
            <p style="color: var(--text-secondary); font-size: 14px; margin: 0 0 24px;">${I18n.t('mediaTypes.customDesc')}</p>
            <div style="display:flex;align-items:center;justify-content:center;height:120px;margin-bottom:24px;">
                <div id="custom-preview-box" style="width:76px;height:108px;border:2px solid var(--accent);border-radius:6px;background:var(--bg-panel);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;color:var(--text-secondary);transition:width 0.15s,height 0.15s;">210×297 mm</div>
            </div>
            <form id="custom-size-form" style="display:grid;grid-template-columns:1fr 1fr 100px;gap:12px;text-align:left;">
                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${I18n.t('setup.customWidth')}
                    <input id="custom-w" type="number" min="10" max="10000" step="1" value="210" required style="padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input);color:var(--text-primary);font-size:14px;font-family:'DM Sans',sans-serif;">
                </label>
                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${I18n.t('setup.customHeight')}
                    <input id="custom-h" type="number" min="10" max="10000" step="1" value="297" required style="padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input);color:var(--text-primary);font-size:14px;font-family:'DM Sans',sans-serif;">
                </label>
                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${I18n.t('setup.customUnit')}
                    <select id="custom-unit" style="padding:10px 8px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input);color:var(--text-primary);font-size:14px;font-family:'DM Sans',sans-serif;">
                        <option value="mm" selected>mm</option>
                        <option value="px">px</option>
                        <option value="cm">cm</option>
                    </select>
                </label>
                <button type="submit" style="grid-column:1/-1;margin-top:8px;padding:12px 20px;border:none;border-radius:10px;background:var(--accent,#f97316);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;font-weight:600;cursor:pointer;">
                    ${I18n.t('setup.createNew')}
                </button>
            </form>
        </div>
    </div>
    <style>
        .setup-back-btn {
            display: inline-flex; align-items: center; gap: 4px; padding: 5px 8px;
            border: none; border-radius: 8px; background: transparent;
            color: var(--text-secondary); font-size: 12px; font-family: 'DM Sans', sans-serif;
            cursor: pointer; transition: background .15s, color .15s;
        }
        .setup-back-btn:hover { background: var(--bg-input); color: var(--text-primary); }
        .setup-back-btn .material-symbols-outlined { font-size: 16px; }
    </style>
    `;

    (this.querySelector('#lang-select') as HTMLSelectElement)
      .addEventListener('change', (e: Event) => {
        I18n.lang = (e.target as HTMLSelectElement).value;
        this.renderCustomSize();
      });

    (this.querySelector('#back-btn') as HTMLButtonElement)
      .addEventListener('click', () => { this.renderMediaTypes(); });

    const wInput = this.querySelector('#custom-w') as HTMLInputElement;
    const hInput = this.querySelector('#custom-h') as HTMLInputElement;
    const uSelect = this.querySelector('#custom-unit') as HTMLSelectElement;
    const preview = this.querySelector('#custom-preview-box') as HTMLElement;

    const updatePreview = () => {
      const w = Math.max(10, Number(wInput.value) || 100);
      const h = Math.max(10, Number(hInput.value) || 100);
      const u = uSelect.value;
      const ratio = w / h;
      const maxH = 108, maxW = 180;
      let pw = maxH * ratio, ph = maxH;
      if (pw > maxW) { pw = maxW; ph = maxW / ratio; }
      preview.style.width = `${Math.max(36, Math.round(pw))}px`;
      preview.style.height = `${Math.max(28, Math.round(ph))}px`;
      preview.textContent = `${w}×${h} ${u}`;
    };
    wInput.addEventListener('input', updatePreview);
    hInput.addEventListener('input', updatePreview);
    uSelect.addEventListener('change', updatePreview);

    (this.querySelector('#custom-size-form') as HTMLFormElement)
      .addEventListener('submit', (e: Event) => {
        e.preventDefault();
        const w = Math.max(10, Math.min(10000, Math.round(Number(wInput.value) || 210)));
        const h = Math.max(10, Math.min(10000, Math.round(Number(hInput.value) || 297)));
        const u = uSelect.value;
        this.dispatchEvent(new CustomEvent('craftools-start', {
          bubbles: true,
          detail: {
            media,
            size: { key: 'customSize', name: `${w}×${h} ${u}`, icon: 'aspect_ratio', size: `${w},${h}`, sizeUnit: u },
          },
        }));
      });
  }

  private static _renderAspectThumb(size: { size: string; icon: string }): string {
    if (size.size === '*' || !size.size.includes(',')) {
      return `<div class="setup-size-thumb"><span class="material-symbols-outlined" style="font-size: 32px; color: var(--accent);">${size.icon}</span></div>`;
    }
    const [rawW, rawH] = size.size.split(',').map(Number);
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
      return `<div class="setup-size-thumb"><span class="material-symbols-outlined" style="font-size: 32px; color: var(--accent);">${size.icon}</span></div>`;
    }
    const ratio = rawW / rawH;
    const maxW = 64, maxH = 48;
    let w = maxH * ratio, h = maxH;
    if (w > maxW) { w = maxW; h = maxW / ratio; }
    return `<div class="setup-size-thumb"><div class="setup-aspect-box" style="width:${Math.max(20, Math.round(w))}px;height:${Math.max(18, Math.round(h))}px;"><span class="material-symbols-outlined" style="font-size: 16px; color: var(--accent);">${size.icon}</span></div></div>`;
  }

  private _pickPhotoAndStart(
    media: { sizes: Array<{ key: string; size: string; sizeUnit: string; icon: string; action?: string }> },
    selectedSize: { key: string; size: string; sizeUnit: string; icon: string; action?: string },
  ): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    document.body.appendChild(input);

    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const dataUrl = typeof ev.target?.result === 'string' ? ev.target.result : '';
        if (!dataUrl) return;
        const img = new Image();
        img.onload = () => {
          const MAX_SIDE = 1400;
          let w = img.naturalWidth || 1080;
          let h = img.naturalHeight || 1080;
          const longest = Math.max(w, h);
          if (longest > MAX_SIDE) {
            const scale = MAX_SIDE / longest;
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          this.dispatchEvent(new CustomEvent('craftools-start', {
            bubbles: true,
            detail: {
              media,
              size: { ...selectedSize, size: `${w},${h}`, sizeUnit: 'px' },
              initialPhoto: { dataUrl, width: w, height: h, fileName: file.name },
            },
          }));
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });

    input.click();
  }

  renderSizes(mediaKey: string): void {
    const mediaTypes = Craftools_Settings.mediaTypes as Record<string, {
      sizes: Array<{ key: string; size: string; sizeUnit: string; icon: string; action?: string }>;
    }>;
    const media = mediaTypes[mediaKey];
    if (!media) return;

    let sizesHtml = "<div style='display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; margin-top: 20px;'>";
    media.sizes.forEach((size, index) => {
      const descSize = size.size !== '*' ? `${size.size.replace(',', '×')} ${size.sizeUnit}` : '';
      sizesHtml += `
      <a href="#" data-size="${index}" class="media-btn" style="background: var(--bg-panel); border: 1px solid var(--border); padding: 20px 16px; border-radius: 12px; display: flex; flex-direction: column; align-items: center; gap: 8px; cursor: pointer; text-decoration: none; color: var(--text-primary); transition: all 0.2s; box-shadow: var(--shadow);">
          ${Craftools_Setup._renderAspectThumb(size)}
          <h3 style="margin: 0; font-size: 15px; font-weight: 600;">${I18n.t('sizes.' + mediaKey + '.' + size.key)}</h3>
          ${descSize ? `<span style="font-size: 11px; font-weight: 600; color: var(--accent); background: var(--bg-input); padding: 2px 8px; border-radius: 999px;">${descSize}</span>` : ''}
          <p style="margin: 0; font-size: 12px; color: var(--text-secondary); text-align: center; line-height: 1.35;">${I18n.t('sizes.' + mediaKey + '.' + size.key + 'Desc')}</p>
      </a>`;
    });
    sizesHtml += "</div>";

    this.innerHTML = `
    <div class="craftools-app" style="padding: 40px 20px; height: 100vh; overflow-y: auto; display: flex; flex-direction: column;">
         <div style="position: absolute; top: 20px; right: 20px; z-index: 10;">
            <select id="lang-select" style="padding: 6px 12px; border-radius: 8px; background: var(--bg-panel); border: 1px solid var(--border); color: var(--text-primary); font-family: 'DM Sans', sans-serif; cursor: pointer; font-size: 12px;">
                <option value="pt-br" ${I18n.currentLang === 'pt-br' ? 'selected' : ''}>PT-BR</option>
                <option value="en" ${I18n.currentLang === 'en' ? 'selected' : ''}>EN-US</option>
                <option value="es" ${I18n.currentLang === 'es' ? 'selected' : ''}>ES-ES</option>
            </select>
        </div>
        <div style="background: var(--bg-shell); padding: 40px 24px; border-radius: 16px; box-shadow: var(--shadow-xl); width: 100%; max-width: 860px; text-align: center; position: relative; margin: auto;">
            <div style="text-align: left; margin-bottom: 18px;">
                <button id="back-btn" class="setup-back-btn">
                    <span class="material-symbols-outlined">arrow_back</span> ${I18n.t('setup.back')}
                </button>
            </div>
            <h2 style="font-size: 24px; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; font-family: 'DM Serif Display', serif;">${I18n.t('setup.chooseSize')}</h2>
            <p style="color: var(--text-secondary); font-size: 14px;">${I18n.t('setup.availableSizes')} ${I18n.t('mediaTypes.' + mediaKey)}</p>
            ${sizesHtml}
        </div>
    </div>
    <style>
        .media-btn:hover { border-color: var(--accent) !important; transform: translateY(-2px); box-shadow: var(--shadow-lg) !important; }
        .setup-size-thumb { height: 52px; display: flex; align-items: center; justify-content: center; }
        .setup-aspect-box {
            border: 2px solid var(--accent); border-radius: 5px; background: var(--bg-input);
            display: flex; align-items: center; justify-content: center;
        }
        .setup-back-btn {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 5px 8px;
            border: none;
            border-radius: 8px;
            background: transparent;
            color: var(--text-secondary);
            font-size: 12px;
            font-family: 'DM Sans', sans-serif;
            cursor: pointer;
            transition: background .15s, color .15s;
        }
        .setup-back-btn:hover { background: var(--bg-input); color: var(--text-primary); }
        .setup-back-btn .material-symbols-outlined { font-size: 16px; }
    </style>
    `;

    (this.querySelector('#lang-select') as HTMLSelectElement)
      .addEventListener('change', (e: Event) => {
        I18n.lang = (e.target as HTMLSelectElement).value;
        this.renderSizes(mediaKey);
      });

    (this.querySelector('#back-btn') as HTMLButtonElement)
      .addEventListener('click', () => { this.renderMediaTypes(); });

    this.querySelectorAll<HTMLAnchorElement>('.media-btn').forEach(btn => {
      btn.addEventListener('click', (e: Event) => {
        e.preventDefault();
        const sizeIndex  = Number(btn.getAttribute('data-size'));
        const selectedSize = media.sizes[sizeIndex];
        if (selectedSize.action === 'openPhoto') {
          this._pickPhotoAndStart(media, selectedSize);
          return;
        }
        if (selectedSize.action === 'customSize') {
          this.renderCustomSize();
          return;
        }
        const event = new CustomEvent('craftools-start', {
          bubbles: true,
          detail: {
            media,
            size: selectedSize,
            ...(selectedSize.action === 'startPhotoMask' ? { initialTool: 'photomask' } : {}),
          },
        });
        this.dispatchEvent(event);
      });
    });
  }

  static init(): void {
    customElements.define(Craftools_Setup.TAG_NAME, Craftools_Setup);
  }
}
