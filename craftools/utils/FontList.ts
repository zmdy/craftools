/**
 * FontList — shared font catalog + Google Fonts loader + "local font by
 * name" persistence, used by the font-select field handler.
 *
 * Ports three things that existed only in legacy/.js code and were never
 * reachable from the new schema-driven panel (TextTool.ts's 'font-select'
 * field had no font list at all until this file existed -- see
 * font-select.field.ts):
 *
 *  - FONTS / SYSTEM_FONTS: the base catalog (TextTool.js / VariableContentTool.js).
 *  - loadGoogleFonts(): injects the Google Fonts <link>, so non-system fonts
 *    in the list actually render in their own typeface (this existed in
 *    TextTool.js too, but was dead code -- defined, never called, since the
 *    legacy renderPropertiesPanel that used to call it was deleted).
 *  - getSavedLocalFonts()/saveLocalFont(): the "type the name of a font
 *    already installed on your device" feature from MobileToolbar.js's
 *    _renderTextFont() -- desktop never had an equivalent.
 */

import { loadFontCatalog, getCachedFontCatalog, type ApiFontFamily } from './ApiDataLoader.ts';

/**
 * Base font catalog fallback -- used verbatim whenever loadFontCatalog()
 * can't reach craftools_api (see loadCraftoolsFonts()'s own doc comment),
 * so every name here needs to actually resolve on Google Fonts (the
 * automatic fallback that kicks in for the SAME reason) to render in its
 * real typeface with the API down; it isn't just cosmetic.
 *
 * The last 20 (Afacad through Unbounded) mirror the families physically
 * staged in C:\xampp\htdocs\Fontes Default -- most are ALSO already
 * registered in craftools_api's own catalog (added across earlier import
 * passes), but 4 (Afacad, Matemasie, Parkinsans, Playfair Display) were
 * not, and have since been imported there too so both lists stay in sync.
 */
export const FONTS: string[] = [
  'DM Sans', 'DM Serif Display', 'DM Mono', 'Open Sans', 'Pacifico', 'Lobster',
  'Georgia', 'Arial', 'Times New Roman', 'Courier New', 'Impact',
  'Parisienne', 'Dancing Script', 'Quicksand', 'Quintessential', 'Grenze Gotisch',
  'Afacad', 'Annie Use Your Telescope', 'Baloo 2', 'Barriecito', 'Barrio',
  'Bricolage Grotesque', 'Caprasimo', 'Cherry Bomb One', 'Cherry Swash',
  'Crafty Girls', 'Crimson Pro', 'DynaPuff', 'Lexend', 'Matemasie',
  'Momo Signature', 'Nunito', 'Outfit', 'Parkinsans', 'Playfair Display',
  'Unbounded',
];

/** Fonts assumed to be pre-installed (OS-provided) -- never fetched remotely. */
export const SYSTEM_FONTS = new Set(['Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Impact']);

const LOCAL_FONTS_KEY = 'craftools-local-fonts';
const DYNAMIC_FONTS_LINK_ID = 'craftools-dynamic-fonts';
const DYNAMIC_FONTS_FALLBACK_LINK_ID = 'craftools-dynamic-fonts-fallback';

let _apiFontCatalog: ApiFontFamily[] | null = null;

/**
 * Retorna os nomes das fontes disponíveis (carregadas da API ou fallback local).
 */
export async function getActiveFonts(): Promise<string[]> {
  const catalog = await loadFontCatalog();
  if (catalog && catalog.length > 0) {
    _apiFontCatalog = catalog;
    return catalog.map(f => f.name);
  }
  return FONTS;
}

/**
 * Every font name this app can offer RIGHT NOW: the static catalog, then any
 * family craftools_api has registered (only once that catalog has actually
 * been fetched -- see loadAllFontNames()), then the fonts the user typed in
 * or listed from their own device. Deduped, static order first so the
 * catalog's own ordering stays stable as the rest arrives.
 */
export function getAllFontNames(): string[] {
  const names = [...FONTS];
  const seen = new Set(names);

  const add = (name: string | undefined): void => {
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  };

  getCachedFontCatalog()?.forEach(family => add(family.name));
  getSavedLocalFonts().forEach(add);

  return names;
}

/** Same as getAllFontNames(), but waits for the API catalog first. */
export async function loadAllFontNames(): Promise<string[]> {
  await loadFontCatalog().catch(() => null);
  return getAllFontNames();
}

/** Creates (once) or reuses a `<link rel="stylesheet">` by id and points it at `href`. */
function setFontLinkHref(id: string, href: string): void {
  let link = document.getElementById(id) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  link.href = href;
}

/**
 * Carrega as folhas de estilo das fontes dinâmicas.
 * Tenta carregar do endpoint fonts.css.php da API; se não houver base de API configurada,
 * utiliza o Google Fonts diretamente.
 *
 * craftools_api's fonts.css.php only emits an `@font-face` for a family that's
 * actually registered in ITS OWN catalog (font_families/font_files) -- any
 * requested family missing from that catalog is silently skipped, with no
 * fallback of its own (see that file's own loop: `if (!isset($catalogByName
 * [$lookupKey])) { continue; }`). So whenever the API is configured but its
 * catalog doesn't (yet) cover every family this app might ask for -- the
 * static FONTS list growing, a "fonte personalizada" name a user just typed
 * in (see font-select.field.ts's addCustomFont flow), or the API's catalog
 * simply being incomplete/freshly installed -- those fonts would otherwise
 * render in a generic fallback typeface forever, with no visible error.
 * Fetching the API response here and diffing it against what was actually
 * requested catches exactly that gap, and requests whatever's missing from
 * Google Fonts instead, in a second stylesheet.
 */
export function loadCraftoolsFonts(fonts: string[]): void {
  const nonSystemFonts = fonts.filter(f => !SYSTEM_FONTS.has(f));
  if (nonSystemFonts.length === 0) return;

  const fontQuery = nonSystemFonts.map(f => f.replace(/\s+/g, '+')).join('|');
  const apiBase = (window as any).CRAFTOOLS_CONFIG?.apiBase?.replace(/\/$/, '');

  if (!apiBase) {
    setFontLinkHref(DYNAMIC_FONTS_LINK_ID, `https://fonts.googleapis.com/css?family=${fontQuery}&display=swap`);
    return;
  }

  const apiUrl = `${apiBase}/v1/fonts.css.php?family=${fontQuery}`;
  setFontLinkHref(DYNAMIC_FONTS_LINK_ID, apiUrl);

  fetch(apiUrl)
    .then(res => (res.ok ? res.text() : ''))
    .catch(() => '')
    .then(css => {
      const covered = new Set<string>();
      const familyRe = /font-family:\s*['"]([^'"]+)['"]/gi;
      let match: RegExpExecArray | null;
      while ((match = familyRe.exec(css))) covered.add(match[1]);

      const missing = nonSystemFonts.filter(f => !covered.has(f));
      if (missing.length === 0) {
        document.getElementById(DYNAMIC_FONTS_FALLBACK_LINK_ID)?.remove();
        return;
      }
      const missingQuery = missing.map(f => f.replace(/\s+/g, '+')).join('|');
      setFontLinkHref(DYNAMIC_FONTS_FALLBACK_LINK_ID, `https://fonts.googleapis.com/css?family=${missingQuery}&display=swap`);
    });
}

/** Legacy alias */
export const loadGoogleFonts = loadCraftoolsFonts;

/** Reads the user's saved "local font" names (typed, not uploaded files) from localStorage. */
export function getSavedLocalFonts(): string[] {
  try {
    const stored = localStorage.getItem(LOCAL_FONTS_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Persists a new local font name, if not already saved. */
export function saveLocalFont(name: string): void {
  const saved = getSavedLocalFonts();
  if (saved.includes(name)) return;
  saved.push(name);
  try {
    localStorage.setItem(LOCAL_FONTS_KEY, JSON.stringify(saved));
  } catch {
    // localStorage unavailable (private mode, quota, etc.) -- non-fatal,
    // the font still applies for this session, just won't persist.
  }
}
