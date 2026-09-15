/**
 * CalendarRenderer.ts
 */

import { BrazilianHolidays } from "./BrazilianHolidays.js";
import { BrazilianCommemorativeDates } from "./BrazilianCommemorativeDates.js";
import { MoonPhases } from "./MoonPhases.js";
import { normalizeValue, cssFromValue } from "./ColorPickerUI.js";

const MONTH_NAMES_PT = [
  'JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO',
  'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO',
];
const WEEKDAY_LETTERS_PT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

const MOON_SYMBOLS: Record<string, string> = {
  nova: '●',
  crescente: '◑',
  cheia: '○',
  minguante: '◐',
};
const MOON_LABELS_PT: Record<string, string> = { nova: 'NOVA', crescente: 'CRESC.', cheia: 'CHEIA', minguante: 'MING.' };

/**
 * Independent per-corner radius (top-left/top-right/bottom-right/
 * bottom-left) -- CSS `border-radius` shorthand order is TL TR BR BL, NOT
 * clockwise starting top-left (BR and BL are swapped vs. what "reading
 * order" would suggest), so `_radiusCss()` below is the one place that
 * ordering needs to be gotten right; every field/schema in this codebase
 * that produces a RadiusCorners value can just use tl/tr/br/bl in any order
 * without worrying about CSS's own quirky shorthand ordering.
 */
export interface RadiusCorners { tl?: number; tr?: number; br?: number; bl?: number; }

/**
 * Independent per-side inner padding (top/right/bottom/left) -- mirrors
 * RadiusCorners' shape/rationale above, but for `padding` instead of
 * `border-radius`: CSS's own `padding` shorthand order (top right bottom
 * left, clockwise from the top) is unambiguous, unlike border-radius, so
 * `_paddingCss()` below just emits the 4 values in that order directly.
 *
 * Replaces every section's old single `padding?: number` (uniform on all 4
 * sides) -- `mergeTheme()`'s `_normalizePadding()` accepts a legacy bare
 * number (or a partial object) and expands it to a full PaddingSides,
 * so every previously-saved CalendarState/theme (page-stashed JSON,
 * MiniCalendarTool.ts's `_craftoolsMeta.theme`, VariablePanel.ts's
 * miniCalendar binding) keeps rendering with the same visual weight it
 * always had, just now individually editable per side.
 */
export interface PaddingSides { top?: number; right?: number; bottom?: number; left?: number; }

/**
 * `titleBar.bg`, `cellBg`, `weekendBg`, `weekHeader.letterBg`,
 * `dayNumbers.cellBg`, `holidays.bg` and `moonPhases.bg` are all
 * "resolvable" fields: they accept anything utils/ColorPickerUI.ts's
 * `normalizeValue()` understands (a bare hex string, a JSON
 * `ColorPickerValue` string, or a `ColorPickerValue` object) --
 * buildCardHtml() below resolves each via `cssFromValue(normalizeValue(...))`
 * right before painting, so a gradient picked in the standardized
 * color-picker UI renders as a real CSS gradient here, since all of these
 * use the `background` shorthand (which, unlike `background-color`, happily
 * accepts a `linear-gradient(...)` / `radial-gradient(...)` string). Every
 * other color field here (text/border colors) stays solid-only -- CSS has no
 * gradient `color`/`border-color` without extra tricks (background-clip:text,
 * border-image) this HTML-string-based renderer doesn't attempt -- so those
 * are always plain hex strings, used as-is.
 */
export interface CalendarTheme {
  titleBar?: {
    bg?: string; color?: string; font?: string; fontSize?: number;
    /** Bold/italic/underline toggles -- see quickStyleSection()'s
     * "quickBold"/"quickItalic"/"quickUnderline" fan-out (CalendarThemeKeyPaths.ts)
     * for the one-toggle-for-all-5-sections version of these. `bold`
     * defaults to true here specifically (see defaultTheme() below) to
     * preserve the month bar's original always-bold look, now that it's a
     * real user-editable toggle instead of a fixed `fontWeight: 700`. */
    bold?: boolean; italic?: boolean; underline?: boolean;
    /** Horizontal alignment of the "MÊS ANO" text -- ignored (overridden by
     * `splitMonthYear`'s own space-between layout) when that's on. */
    align?: 'left' | 'center' | 'right';
    /**
     * Splits the month name and year to opposite ends of the title bar
     * (`justify-content:space-between`) instead of one centered
     * "JANEIRO 2027" string -- lets a template put the month on the left
     * and the year on the right (or vice-versa via CSS `direction`, not
     * exposed here).
     */
    splitMonthYear?: boolean;
    /** When false, only the month name is shown ("JANEIRO" instead of
     * "JANEIRO 2027") -- ignored (the year is always hidden) if `false`;
     * defaults to true, matching the original always-shows-year look.
     * Independent of `splitMonthYear`, which just changes HOW month+year
     * are laid out when both are shown, not whether the year shows at all. */
    showYear?: boolean;
    radius?: RadiusCorners;
    /** Inner padding (px), independently per side -- see PaddingSides'
     * own doc comment. */
    padding?: PaddingSides;
  };
  weekHeader?: {
    bg?: string; color?: string; font?: string; fontSize?: number;
    bold?: boolean; italic?: boolean; underline?: boolean;
    /** Horizontal alignment of each weekday letter inside its own cell. */
    align?: 'left' | 'center' | 'right';
    innerBorderWidth?: number; innerBorderStyle?: string; innerBorderColor?: string;
    radius?: RadiusCorners;
    /** Inner padding (px), independently per side -- see PaddingSides'
     * own doc comment. */
    padding?: PaddingSides;
    /**
     * When true, each weekday letter (D/S/T/Q/Q/S/S) paints inside its own
     * fixed-size inner box (`letterBg`/`letterRadius`/`letterSize`) instead
     * of sitting bare in its flex cell -- setting `letterRadius` to a large
     * value (defaultTheme() below defaults to 999, i.e. a full pill/circle)
     * produces a "circle around each weekday initial" look.
     */
    letterShape?: boolean;
    letterBg?: string;
    letterRadius?: RadiusCorners;
    /** Width/height (px) of the per-letter shape box. */
    letterSize?: number;
    /**
     * Distinct look for the weekend letter(s) in this row (independent of
     * the days-GRID's own `weekendBg`, further down) -- `weekendEnabled`
     * gates the whole group, `weekendTarget` picks which day(s) count as
     * "weekend" for this override (matches this row's own letter order,
     * which already accounts for `CalendarOptions.weekStart`), and
     * `weekendColor`/`weekendBg` paint over the matching letter's own text
     * color / background (or its circle background, when `letterShape` is
     * on) -- everything else about that letter (font, size, bold, etc.)
     * stays whatever the row's own fields already say.
     */
    weekendEnabled?: boolean;
    weekendTarget?: 'saturday' | 'sunday' | 'both';
    weekendColor?: string;
    weekendBg?: string;
  };
  /**
   * `cellStyleEnabled` gates the whole per-day-cell background/border/radius
   * group below (`cellBg`/`innerBorder*`/`radius`) -- off by default so a
   * freshly-created calendar keeps the original plain-grid look even though
   * the underlying values may already be non-zero (e.g. right after toggling
   * it on and back off without touching the individual fields). Saturday/
   * Sunday's `weekendBg` and a single-day `CalendarOptions.highlight` are
   * independent of this toggle and always apply on top when set.
   */
  dayNumbers?: {
    color?: string; sundayColor?: string; font?: string; fontSize?: number; rowGap?: number;
    bold?: boolean; italic?: boolean; underline?: boolean;
    /** Horizontal gap (px) between the 7 day columns of the grid -- 0 (default)
     * keeps the original edge-to-edge columns. Pairs with `rowGap`. */
    colGap?: number;
    /** Horizontal alignment of the day number inside its own cell. */
    align?: 'left' | 'center' | 'right';
    cellStyleEnabled?: boolean;
    cellBg?: string;
    innerBorderWidth?: number; innerBorderStyle?: string; innerBorderColor?: string;
    radius?: RadiusCorners;
    /**
     * When true, the leading/trailing grid cells that belong to the PREVIOUS
     * and NEXT months (the ones normally left blank) render their real day
     * numbers, styled with `otherMonthColor` + the `otherMonthBorder*` trio.
     * When false (default), those cells are truly empty spacers with NO border
     * or background -- so a per-day cell border (the "circle around each day"
     * look) is not drawn on cells that aren't real days of this month.
     */
    otherMonthShow?: boolean;
    otherMonthColor?: string;
    otherMonthBorderWidth?: number; otherMonthBorderStyle?: string; otherMonthBorderColor?: string;
    /** Inner padding (px), independently per side -- see PaddingSides'
     * own doc comment. */
    padding?: PaddingSides;
  };
  /** `padding` -- see titleBar/weekHeader/dayNumbers' own `padding` fields
   * above, extended here to cover this box too (quickPadding's fan-out --
   * see CalendarThemeKeyPaths.ts's QUICK_STYLE_TARGETS -- now includes it). */
  holidays?: { color?: string; font?: string; fontSize?: number; bold?: boolean; italic?: boolean; underline?: boolean; align?: 'left' | 'center' | 'right'; bg?: string; radius?: RadiusCorners; padding?: PaddingSides };
  moonPhases?: {
    color?: string; font?: string; fontSize?: number; bold?: boolean; italic?: boolean; underline?: boolean; align?: 'left' | 'center' | 'right'; bg?: string; radius?: RadiusCorners; padding?: PaddingSides;
    /**
     * Where the moon-phases list renders: `'below'` (default) keeps it in
     * its own box under the days grid, same as always. `'grid'` instead
     * tries to tuck it into the days grid's OWN leading/trailing blank
     * cells (the empty spacers before day 1 / after the month's last day)
     * by merging them into one wide cell -- only when that run of blanks
     * is at least 4 cells long (see buildCardHtml()'s own MIN_BLANK_RUN_
     * FOR_MOONS), and only when "other month days" (`dayNumbers.
     * otherMonthShow`) is off, since those blanks show real prev/next
     * -month day numbers instead when it's on. Falls back to `'below'`
     * silently whenever no eligible run of blanks exists (e.g. every month
     * whose blank runs are all under 4 cells), so turning this on never
     * risks losing the moon phases entirely.
     */
    position?: 'below' | 'grid';
  };
  cellBg?: string;
  cellBorder?: { width?: number; style?: string; color?: string };
  /** Radius of the outer card (the whole `.cal-month-card` container). */
  cardRadius?: RadiusCorners;
  /**
   * Background painted on Saturday/Sunday day-number cells (in addition to
   * the ambient grid border), independent of `dayNumbers.sundayColor`'s
   * text-color-only styling. Empty/unset = no special weekend background
   * (matches the original, pre-Theme-fix visual). A highlighted day (see
   * CalendarOptions.highlight) always takes priority over this.
   */
  weekendBg?: string;
  /**
   * Vertical gap (px) between the card's direct sections (title bar, week
   * header, days grid, holidays box, moon-phases box) -- 0 (default)
   * matches the original stacked-with-no-gap look.
   */
  sectionGap?: number;
  /**
   * "Uma cor por mês" (quickStyleSection()'s "Cor do Calendário" toggle):
   * when `monthColorsEnabled` is true and `monthColors` has at least one
   * entry, buildCardHtml() below picks `monthColors[(month - 1) %
   * monthColors.length]` and uses IT (instead of the theme's own static
   * titleBar.bg/dayNumbers.sundayColor/holidays.color) for month bar
   * background, holiday colour in the days grid, and holiday-box text
   * colour -- the exact same 3 targets "Cor do Calendário" already
   * controls, just cycling through a palette by calendar month number
   * (January always gets `monthColors[0]`, and so on) instead of one flat
   * value. `month` is always passed into buildCardHtml()/buildCardElement()
   * already, so every existing caller (CalendarTool.ts's multi-slot sheets,
   * MiniCalendarTool.ts's multi-month cards, VariableEngine.ts's
   * miniCalendar format) gets this for free with no changes of their own.
   */
  monthColorsEnabled?: boolean;
  monthColors?: string[];
}

export interface CalendarOptions {
  model?: 'simples' | 'completo';
  theme?: CalendarTheme;
  parts?: {
      header?: boolean;
      week?: boolean;
      days?: boolean;
      holidaysBox?: boolean;
      moonBox?: boolean;
  };
  /**
   * Highlights a single chosen day-of-month in the days grid with its own
   * background/text/border, independent of the sunday/holiday color logic
   * in buildCardHtml()'s day loop -- same "highlight one cell out of a
   * grid, with a configurable color+border" idea as VariableEngine.ts's
   * DAYS_BOX date format (daysBoxHighlightColor/daysBoxBorderColor/
   * daysBoxBorderStyle/daysBoxBorderWidth), applied here to a month grid
   * instead of a week-letters row. `day` is 1-based (day-of-month); no
   * effect if it falls outside the rendered month's actual day count.
   */
  highlight?: {
      enabled?: boolean;
      day?: number;
      bg?: string;
      textColor?: string;
      borderWidth?: number;
      borderStyle?: string;
      borderColor?: string;
      borderRadius?: number;
  };
  /**
   * Which day starts the week's column order -- 'sunday' (default, matches
   * the original hardcoded behavior) or 'monday'. Only affects the leading
   * blank-cell count in the days grid and the weekHeader letter order;
   * `isSunday`'s red-highlight logic in buildCardHtml()'s day loop always
   * stays keyed to the standard 0=Sunday JS `Date.getDay()` reference frame
   * regardless of this option, since a Monday-start grid still needs to
   * know which cell is *actually* a Sunday to color it correctly.
   */
  weekStart?: 'sunday' | 'monday';
}

export class CalendarRenderer {

  /** Minimum length of a leading/trailing blank-cell run in the days grid
   * for CalendarTheme.moonPhases.position:'grid' to use it -- see that
   * field's own doc comment and buildCardHtml()'s `moonPlacement` logic. */
  static readonly MIN_BLANK_RUN_FOR_MOONS = 4;

  static defaultTheme(): CalendarTheme {
      return {
          titleBar: {
              bg: '#e11d2e', color: '#ffffff', font: 'DM Sans', fontSize: 7,
              // bold: true preserves the title bar's original always-bold
              // `fontWeight: 700` look now that it's a real toggle instead
              // of a fixed value.
              bold: true, italic: false, underline: false,
              align: 'center', splitMonthYear: false, showYear: true, radius: {},
              // padding defaults to 2 on all sides (not 0, unlike
              // weekHeader/dayNumbers below) -- the title bar always had a
              // small hardcoded `padding:2px 6px` before this field
              // existed; keeping a non-zero default here means every
              // EXISTING saved calendar (whose theme has no titleBar.padding
              // of its own, so mergeTheme() falls back to this default)
              // still shows text pulled in from the bar's edge instead of
              // suddenly sitting flush against it.
              padding: { top: 2, right: 2, bottom: 2, left: 2 },
          },
          weekHeader: {
              bg: '#1a1a1a', color: '#ffffff', font: 'DM Sans', fontSize: 5, align: 'center',
              bold: false, italic: false, underline: false,
              innerBorderWidth: 0, innerBorderStyle: 'solid', innerBorderColor: '#ffffff',
              radius: {}, letterShape: false, letterBg: '#ffffff',
              letterRadius: { tl: 999, tr: 999, br: 999, bl: 999 }, letterSize: 18,
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              weekendEnabled: false, weekendTarget: 'both', weekendColor: '#e11d2e', weekendBg: '',
          },
          dayNumbers: {
              color: '#1a1a1a', sundayColor: '#e11d2e', font: 'DM Sans', fontSize: 5.5, rowGap: 0, colGap: 0, align: 'center',
              bold: false, italic: false, underline: false,
              cellStyleEnabled: false, cellBg: '',
              innerBorderWidth: 0, innerBorderStyle: 'solid', innerBorderColor: '#cccccc', radius: {},
              otherMonthShow: false, otherMonthColor: '#c0c0c0',
              otherMonthBorderWidth: 0, otherMonthBorderStyle: 'solid', otherMonthBorderColor: '#e0e0e0',
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
          // padding defaults to 2 on all sides, preserving the original
          // hardcoded `padding:1px 2px` box's visual weight (see the
          // `padding` field's own doc comment above).
          holidays: { color: '#e11d2e', font: 'DM Sans', fontSize: 3.2, bold: false, italic: false, underline: false, align: 'center', bg: '', radius: {}, padding: { top: 2, right: 2, bottom: 2, left: 2 } },
          moonPhases: { color: '#1a1a1a', font: 'DM Sans', fontSize: 3.2, bold: false, italic: false, underline: false, align: 'center', bg: '', radius: {}, padding: { top: 2, right: 2, bottom: 2, left: 2 }, position: 'below' },
          cellBg: '#ffffff',
          cellBorder: { width: 1, style: 'dashed', color: '#cccccc' },
          cardRadius: {},
          weekendBg: '',
          sectionGap: 0,
          monthColorsEnabled: false,
          monthColors: [],
      };
  }

  /**
   * Expands a section's `padding` field to a full PaddingSides object,
   * accepting a legacy bare `number` (every value saved before this field
   * became per-side) by applying it to all 4 sides, a partial object
   * (missing sides fall back to `def`'s own matching side), or `undefined`
   * (falls back to `def` entirely).
   */
  private static _normalizePadding(value: unknown, def: PaddingSides = {}): PaddingSides {
      if (typeof value === 'number') return { top: value, right: value, bottom: value, left: value };
      if (value && typeof value === 'object') return { ...def, ...(value as PaddingSides) };
      return def;
  }

  static mergeTheme(theme?: CalendarTheme): Required<CalendarTheme> {
      const base = this.defaultTheme() as Required<CalendarTheme>;
      if (!theme) return base;
      return {
          titleBar: {
              ...base.titleBar, ...(theme.titleBar || {}),
              radius: { ...base.titleBar.radius, ...(theme.titleBar?.radius || {}) },
              padding: this._normalizePadding(theme.titleBar?.padding, base.titleBar.padding),
          },
          weekHeader: {
              ...base.weekHeader, ...(theme.weekHeader || {}),
              radius: { ...base.weekHeader.radius, ...(theme.weekHeader?.radius || {}) },
              letterRadius: { ...base.weekHeader.letterRadius, ...(theme.weekHeader?.letterRadius || {}) },
              padding: this._normalizePadding(theme.weekHeader?.padding, base.weekHeader.padding),
          },
          dayNumbers: {
              ...base.dayNumbers, ...(theme.dayNumbers || {}),
              radius: { ...base.dayNumbers.radius, ...(theme.dayNumbers?.radius || {}) },
              padding: this._normalizePadding(theme.dayNumbers?.padding, base.dayNumbers.padding),
          },
          holidays: {
              ...base.holidays, ...(theme.holidays || {}),
              radius: { ...base.holidays.radius, ...(theme.holidays?.radius || {}) },
              padding: this._normalizePadding(theme.holidays?.padding, base.holidays.padding),
          },
          moonPhases: {
              ...base.moonPhases, ...(theme.moonPhases || {}),
              radius: { ...base.moonPhases.radius, ...(theme.moonPhases?.radius || {}) },
              padding: this._normalizePadding(theme.moonPhases?.padding, base.moonPhases.padding),
          },
          cellBg: theme.cellBg || base.cellBg,
          cellBorder: { ...base.cellBorder, ...(theme.cellBorder || {}) },
          cardRadius: { ...base.cardRadius, ...(theme.cardRadius || {}) },
          weekendBg: theme.weekendBg || base.weekendBg,
          sectionGap: typeof theme.sectionGap === 'number' ? theme.sectionGap : base.sectionGap,
          monthColorsEnabled: theme.monthColorsEnabled ?? base.monthColorsEnabled,
          monthColors: theme.monthColors ?? base.monthColors,
      } as Required<CalendarTheme>;
  }

  static buildCardHtml(year: number, month: number, options: CalendarOptions = {}): string {
      const model = options.model === 'completo' ? 'completo' : 'simples';
      const t = this.mergeTheme(options.theme) as any;

      // "Uma cor por mês" (CalendarTheme.monthColorsEnabled/monthColors,
      // see their own doc comment) -- overrides the SAME 3 targets "Cor do
      // Calendário" (quickColor) already controls, cycled by calendar month
      // number instead of one flat value. Mutating `t` here (a fresh object
      // from mergeTheme() above, never the caller's own theme) is safe and
      // means every one of THIS card's downstream reads of these 3 fields
      // (below, and the day-loop's isSunday/isHoliday branch further down)
      // automatically picks up the cycled colour with no other changes.
      if (t.monthColorsEnabled && Array.isArray(t.monthColors) && t.monthColors.length > 0) {
          const cycled = t.monthColors[(month - 1) % t.monthColors.length];
          t.titleBar = { ...t.titleBar, bg: cycled };
          t.dayNumbers = { ...t.dayNumbers, sundayColor: cycled };
          t.holidays = { ...t.holidays, color: cycled };
      }

      // Resolve gradient-capable fields (see CalendarTheme's own doc comment)
      // to real CSS once, up front -- idempotent for plain hex strings
      // (normalizeValue()/cssFromValue() just pass them through unchanged),
      // so this is safe even for legacy themes that never went through the
      // color-picker UI at all.
      const titleBarBg = cssFromValue(normalizeValue(t.titleBar.bg));
      // Day-header (weekday letters row) background -- was emitted RAW, so any
      // colour picked through the gradient-capable color-picker (stored as a
      // JSON ColorPickerValue string) produced invalid CSS and silently showed
      // no background. Resolved here like every other background field;
      // idempotent for the plain-hex default ('#1a1a1a').
      const weekHeaderBgResolved = cssFromValue(normalizeValue(t.weekHeader.bg));
      const cellBgResolved = cssFromValue(normalizeValue(t.cellBg));
      const weekendBgResolved = t.weekendBg ? cssFromValue(normalizeValue(t.weekendBg)) : '';
      // Per-day-cell background applies as soon as one is set (no longer gated
      // behind the separate Cell Style toggle) -- an empty default still paints
      // nothing, so the plain grid is unchanged. 'transparent' counts as unset.
      const dayCellBgResolved = (t.dayNumbers.cellBg && t.dayNumbers.cellBg !== 'transparent')
          ? cssFromValue(normalizeValue(t.dayNumbers.cellBg)) : '';
      const letterBgResolved = t.weekHeader.letterShape && t.weekHeader.letterBg
          ? cssFromValue(normalizeValue(t.weekHeader.letterBg)) : 'transparent';
      const holidaysBgResolved = t.holidays.bg ? cssFromValue(normalizeValue(t.holidays.bg)) : '';
      const moonBgResolved = t.moonPhases.bg ? cssFromValue(normalizeValue(t.moonPhases.bg)) : '';

      const parts = Object.assign({
          header: true,
          week: true,
          days: true,
          holidaysBox: true,
          moonBox: model === 'completo',
      }, options.parts || {});

      const firstDay = new Date(year, month - 1, 1);
      const daysInMonth = new Date(year, month, 0).getDate();
      const startWeekday = firstDay.getDay();
      const weekStartsMonday = options.weekStart === 'monday';
      // Leading blank cells before day 1: with a Sunday-first grid this is
      // just `startWeekday` (0 blanks if the month starts on a Sunday).
      // With a Monday-first grid, Sunday (0) is now the LAST column, so a
      // month starting on Sunday needs 6 leading blanks instead of 0 --
      // shift the 0-6 range by -1 (mod 7) to re-anchor it on Monday=0.
      const leadingEmpty = weekStartsMonday ? (startWeekday + 6) % 7 : startWeekday;
      // Trailing blank cells after the month's last day -- computed
      // regardless of `otherMonthShow` (unlike before, where this was only
      // ever computed inside the `if (otherShow)` branch further down)
      // since deciding whether the moon phases can use this blank space
      // (see `moonPlacement` below) needs to know its size either way.
      const trailingEmpty = (7 - ((leadingEmpty + daysInMonth) % 7)) % 7;
      // See CalendarTheme.dayNumbers.otherMonthShow's own doc comment --
      // hoisted above the "other month" cell-building block further down
      // since `moonPlacement` (right below) needs it first: the days
      // grid's leading/trailing blanks can only host the moon phases when
      // they're actually blank, i.e. when "other month" days are OFF.
      const otherShow = !!t.dayNumbers.otherMonthShow;

      const holidays = BrazilianHolidays.getHolidaysForMonth(year, month);
      const holidayByDay = new Map(holidays.map((h: any) => [h.day, h.name]));

      // "Feriados" box: real national holidays PLUS the main commercial/
      // cultural dates (Dia das Mães, Dia dos Pais, Black Friday, ...) --
      // built by _buildHolidayBoxEntries() below, deliberately a SEPARATE
      // list from `holidays`/`holidayByDay` above, which keep driving the
      // days-grid's Sunday/holiday red-bold highlight on their own: a
      // commercial date isn't a day off, so it shouldn't make that day's
      // number turn red the way a real holiday does, only show up in this
      // text callout.
      const holidayBoxEntries = this._buildHolidayBoxEntries(
          holidays,
          BrazilianCommemorativeDates.getMainCommemorationsForMonth(year, month),
      );

      // Moon phases: computed here (rather than inline further down, where
      // it used to live inside `if (parts.moonBox)`) because deciding WHERE
      // they render (below the card, as always, vs. tucked into the days
      // grid's own leading/trailing blank run -- CalendarTheme.moonPhases
      // .position) has to happen before the days-grid cells are built, so
      // the leading/trailing loops below know whether to collapse their
      // blanks into one moon-hosting cell instead of plain empty spacers.
      //
      // Only ONE side hosts the full moon list (never split across both) --
      // whichever eligible run is bigger, so the symbols have the most
      // room to lay out without wrapping awkwardly. "Eligible" requires
      // BOTH `otherMonthShow` being off (those blanks show real prev/next
      // -month day numbers when it's on, so they're not actually blank)
      // and the run being at least MIN_BLANK_RUN_FOR_MOONS cells long --
      // shorter runs fall back to the normal below-the-card box instead of
      // squeezing 4 moon-phase entries into 1-3 narrow cells.
      const moonPhasesList = parts.moonBox ? MoonPhases.getMoonPhasesForMonth(year, month) : [];
      const wantMoonInGrid = t.moonPhases.position === 'grid' && moonPhasesList.length > 0 && !otherShow;
      const eligibleLeadingForMoons = wantMoonInGrid && leadingEmpty >= this.MIN_BLANK_RUN_FOR_MOONS;
      const eligibleTrailingForMoons = wantMoonInGrid && trailingEmpty >= this.MIN_BLANK_RUN_FOR_MOONS;
      const moonPlacement: 'below' | 'leading' | 'trailing' =
          eligibleLeadingForMoons && eligibleTrailingForMoons
              ? (leadingEmpty >= trailingEmpty ? 'leading' : 'trailing')
              : eligibleLeadingForMoons ? 'leading' : eligibleTrailingForMoons ? 'trailing' : 'below';

      // Per-day-cell border/radius/background. Previously ALL of these were
      // gated behind the `cellStyleEnabled` toggle, so setting a cell
      // background/border/radius did nothing until the user also found and
      // flipped that separate switch -- the controls read as broken. They now
      // self-enable: a set background or a >0 border width (or the explicit
      // toggle) turns cell styling on, while a pristine theme (empty bg, 0
      // border) still renders a plain grid exactly as before.
      const hasCellBorder = t.dayNumbers.innerBorderWidth > 0;
      const cellStyleOn = !!t.dayNumbers.cellStyleEnabled || !!dayCellBgResolved || hasCellBorder;
      const dayCellRadiusCss = cellStyleOn ? this._radiusCss(t.dayNumbers.radius) : '';
      const dayCellBorderCss = hasCellBorder
          ? `border:${t.dayNumbers.innerBorderWidth}px ${this._esc(t.dayNumbers.innerBorderStyle)} ${this._esc(t.dayNumbers.innerBorderColor)}; box-sizing:border-box;`
          : '';
      const dayCellBase = [dayCellBorderCss, dayCellRadiusCss].filter(Boolean).join(' ');

      // Previous/next-month "other month" cells (see CalendarTheme.dayNumbers
      // .otherMonthShow). When shown they render the real prev/next-month day
      // number styled with otherMonthColor + its own border; when hidden they
      // are blank spacers with NO styling -- so a per-day cell border isn't
      // painted on cells that aren't real days of this month. (`otherShow`
      // itself is computed earlier, above `moonPlacement`, which needs it too.)
      const otherColor = t.dayNumbers.otherMonthColor || '#c0c0c0';
      const otherBorderCss = (t.dayNumbers.otherMonthBorderWidth > 0)
          ? `border:${t.dayNumbers.otherMonthBorderWidth}px ${this._esc(t.dayNumbers.otherMonthBorderStyle)} ${this._esc(t.dayNumbers.otherMonthBorderColor)}; box-sizing:border-box;`
          : '';
      const otherCellExtra = [otherBorderCss, dayCellRadiusCss].filter(Boolean).join(' ');
      const otherCell = (n: number): string =>
          `<span style="display:flex; align-items:center; justify-content:${this._justify(t.dayNumbers.align)}; box-sizing:border-box; color:${this._esc(otherColor)}; font-weight:400; ${otherCellExtra}">${n}</span>`;

      // Renders the moon-phases list as ONE grid item spanning `span`
      // columns -- used by the leading/trailing blank-run branches below
      // when `moonPlacement` picked one of them (CalendarTheme.moonPhases
      // .position:'grid'). Deliberately mirrors the below-the-card
      // `.cal-moons` box's own styling (same color/font/padding/background/
      // radius fields) so switching `position` back and forth looks like
      // the same content just relocated, not a different style.
      const moonGridCellHtml = (span: number): string => {
          const moonBgCss = moonBgResolved ? `background:${this._esc(moonBgResolved)};` : '';
          return `<div style="grid-column:span ${span}; display:flex; align-items:center; justify-content:${this._justify(t.moonPhases.align)}; flex-wrap:wrap; gap:2px; overflow:hidden; color:${this._esc(t.moonPhases.color)}; font-family:'${this._esc(t.moonPhases.font)}', sans-serif; ${this._fontStyleCss(t.moonPhases)} font-size:${t.moonPhases.fontSize}pt; ${this._paddingCss(t.moonPhases.padding)} box-sizing:border-box; ${moonBgCss} ${this._radiusCss(t.moonPhases.radius)}">
              ${moonPhasesList.map((p: any) => `<span style="white-space:nowrap;">${MOON_SYMBOLS[p.phase] || ''} ${String(p.day).padStart(2, '0')} <span style="font-size:0.8em;">${MOON_LABELS_PT[p.phase] || ''}</span></span>`).join('')}
          </div>`;
      };

      const highlight = options.highlight;
      let cells = '';
      // Leading cells: trailing days of the previous month -- collapsed
      // into ONE moon-hosting cell instead when `moonPlacement === 'leading'`
      // (see its own doc comment above); otherwise unchanged.
      const prevMonthDays = new Date(year, month - 1, 0).getDate();
      if (moonPlacement === 'leading') {
          cells += moonGridCellHtml(leadingEmpty);
      } else {
          for (let i = 0; i < leadingEmpty; i++) {
              cells += otherShow
                  ? otherCell(prevMonthDays - leadingEmpty + 1 + i)
                  : `<span style="display:flex;"></span>`;
          }
      }
      for (let day = 1; day <= daysInMonth; day++) {
          const weekday = (startWeekday + day - 1) % 7;
          const isSunday = weekday === 0;
          const isHoliday = holidayByDay.has(day);
          const isHighlighted = !!highlight?.enabled && highlight.day === day;

          const color = isHighlighted && highlight!.textColor
              ? highlight!.textColor
              : (isSunday || isHoliday) ? t.dayNumbers.sundayColor : t.dayNumbers.color;
          const weight = (isSunday || isHoliday || isHighlighted || t.dayNumbers.bold) ? '700' : '400';

          // The highlighted cell's own background/border REPLACE the
          // ambient grid's `dayCellBase` entirely (rather than combining
          // with it) -- a highlighted day is meant to stand out as its own
          // distinct cell, not inherit the plain grid-line look every other
          // cell has.
          let cellExtra = dayCellBase;
          if (dayCellBgResolved) cellExtra = `${cellExtra} background:${this._esc(dayCellBgResolved)};`;
          if (isHighlighted) {
              const hlBg          = this._esc(highlight!.bg || 'var(--accent, #f97316)');
              const hlBorderWidth = highlight!.borderWidth ?? 1;
              const hlBorderStyle = this._esc(highlight!.borderStyle || 'solid');
              const hlBorderColor = this._esc(highlight!.borderColor || hlBg);
              const hlRadius      = highlight!.borderRadius ?? 0;
              const hlBorderCss   = hlBorderWidth > 0
                  ? `border:${hlBorderWidth}px ${hlBorderStyle} ${hlBorderColor}; box-sizing:border-box;`
                  : '';
              cellExtra = `background:${hlBg}; ${hlBorderCss} ${hlRadius ? `border-radius:${hlRadius}px;` : ''}`;
          } else if (weekendBgResolved && (weekday === 0 || weekday === 6)) {
              // Saturday/Sunday background (CalendarTheme.weekendBg) -- layers
              // on top of the ambient grid border/radius rather than
              // replacing it, unlike the highlight cell above (which is
              // meant to stand out as its own distinct cell).
              cellExtra = `background:${this._esc(weekendBgResolved)}; ${dayCellBase}`;
          }

          // Vertical + horizontal centering via flex (instead of the old
          // `display:block; text-align:center; padding:1px 0`) so the day
          // number always sits centered inside its span regardless of
          // whatever height the cell ends up at (taller cells from a
          // background/border/bigger font no longer leave the number glued
          // to the top).
          cells += `<span style="display:flex; align-items:center; justify-content:${this._justify(t.dayNumbers.align)}; box-sizing:border-box; color:${this._esc(color)}; font-weight:${weight}; ${cellExtra}">${day}</span>`;
      }

      // Trailing cells: leading days of the next month, only rendered when
      // "other month" days are shown (so the last week row is completed) --
      // or, when `moonPlacement === 'trailing'`, collapsed into ONE
      // moon-hosting cell instead (mutually exclusive with `otherShow`,
      // since `moonPlacement` is never 'trailing' when it's on -- see its
      // own doc comment above). Neither case adds anything otherwise,
      // matching the original look.
      if (otherShow) {
          for (let i = 1; i <= trailingEmpty; i++) cells += otherCell(i);
      } else if (moonPlacement === 'trailing') {
          cells += moonGridCellHtml(trailingEmpty);
      }

      const daysGridHtml = parts.days ? `
          <div class="cal-days-grid" style="display:grid; grid-template-columns:repeat(7, 1fr); font-family:'${this._esc(t.dayNumbers.font)}', sans-serif; ${t.dayNumbers.italic ? 'font-style:italic;' : ''} ${t.dayNumbers.underline ? 'text-decoration:underline;' : ''} font-size:${t.dayNumbers.fontSize}pt; line-height:1.25; flex:1; row-gap:${t.dayNumbers.rowGap || 0}px; column-gap:${t.dayNumbers.colGap || 0}px; ${this._paddingCss(t.dayNumbers.padding)} box-sizing:border-box;">
              ${cells}
          </div>
      ` : '';

      const holidaysBgCss = holidaysBgResolved ? `background:${this._esc(holidaysBgResolved)};` : '';
      const holidaysHtml = (parts.holidaysBox && holidayBoxEntries.length)
          ? `<div class="cal-holidays" style="color:${this._esc(t.holidays.color)}; font-family:'${this._esc(t.holidays.font)}', sans-serif; ${this._fontStyleCss(t.holidays)} font-size:${t.holidays.fontSize}pt; text-align:${this._esc(t.holidays.align || 'center')}; line-height:1.3; ${this._paddingCss(t.holidays.padding)} box-sizing:border-box; ${holidaysBgCss} ${this._radiusCss(t.holidays.radius)}">
              ${holidayBoxEntries.map((h: any) => this._esc(this._formatHolidayBoxEntry(h.days, h.name))).join(' &nbsp;&nbsp; ')}
             </div>`
          : '';

      // Only rendered below the card when `moonPlacement` stayed 'below'
      // (the default, and the automatic fallback whenever 'grid' has no
      // eligible blank run to use) -- 'leading'/'trailing' already spliced
      // the same content into the days grid itself, via `moonGridCellHtml()`
      // above.
      let moonHtml = '';
      if (parts.moonBox && moonPlacement === 'below' && moonPhasesList.length) {
          const moonBgCss = moonBgResolved ? `background:${this._esc(moonBgResolved)};` : '';
          moonHtml = `
              <div class="cal-moons" style="display:flex; justify-content:${this._justify(t.moonPhases.align)}; flex-wrap:wrap; color:${this._esc(t.moonPhases.color)}; font-family:'${this._esc(t.moonPhases.font)}', sans-serif; ${this._fontStyleCss(t.moonPhases)} font-size:${t.moonPhases.fontSize}pt; ${this._paddingCss(t.moonPhases.padding)} box-sizing:border-box; ${moonBgCss} ${this._radiusCss(t.moonPhases.radius)}">
                  ${moonPhasesList.map((p: any) => `<span style="white-space:nowrap;">${MOON_SYMBOLS[p.phase] || ''} ${String(p.day).padStart(2, '0')} <span style="font-size:0.8em;">${MOON_LABELS_PT[p.phase] || ''}</span></span>`).join('')}
              </div>
          `;
      }

      const titleBarInner = t.titleBar.showYear === false
          ? `${MONTH_NAMES_PT[month - 1]}`
          : t.titleBar.splitMonthYear
              ? `<div style="display:flex; justify-content:space-between; align-items:center; width:100%;"><span>${MONTH_NAMES_PT[month - 1]}</span><span>${year}</span></div>`
              : `${MONTH_NAMES_PT[month - 1]} ${year}`;

      const titleBarHtml = parts.header ? `
              <div class="cal-title-bar" style="background:${this._esc(titleBarBg)}; color:${this._esc(t.titleBar.color)}; font-family:'${this._esc(t.titleBar.font)}', sans-serif; ${this._fontStyleCss(t.titleBar)} font-size:${t.titleBar.fontSize}pt; text-align:${this._esc(t.titleBar.align || 'center')}; ${this._paddingCss(t.titleBar.padding)} letter-spacing:0.3px; box-sizing:border-box; ${this._radiusCss(t.titleBar.radius)}">
                  ${titleBarInner}
              </div>` : '';

      // Rotate the Sunday-first letters array left by 1 for a Monday-first
      // grid (S T Q Q S S D instead of D S T Q Q S S), matching the same
      // shift applied to `leadingEmpty` above.
      const weekHeaderLetters = weekStartsMonday
          ? [...WEEKDAY_LETTERS_PT.slice(1), WEEKDAY_LETTERS_PT[0]]
          : WEEKDAY_LETTERS_PT;

      const letterSize = t.weekHeader.letterSize || 18;

      // Weekend override (CalendarTheme.weekHeader.weekendEnabled/
      // weekendTarget/weekendColor/weekendBg) -- distinct look for
      // Saturday/Sunday/both's own letter, independent of the days-GRID's
      // own `weekendBg` further up. `weekdayForLetterIndex` maps each
      // rendered letter position back to a real 0=Sun..6=Sat weekday
      // number, honoring the same Sunday/Monday-first rotation as
      // `weekHeaderLetters` itself.
      const weekdayForLetterIndex = weekStartsMonday
          ? [1, 2, 3, 4, 5, 6, 0]
          : [0, 1, 2, 3, 4, 5, 6];
      const weekHeaderWeekendBgResolved = t.weekHeader.weekendBg ? cssFromValue(normalizeValue(t.weekHeader.weekendBg)) : '';
      const isWeekendLetter = (weekdayNum: number): boolean => {
          if (!t.weekHeader.weekendEnabled) return false;
          const target = t.weekHeader.weekendTarget || 'both';
          if (weekdayNum === 6) return target === 'saturday' || target === 'both';
          if (weekdayNum === 0) return target === 'sunday' || target === 'both';
          return false;
      };

      const weekHeaderHtml = parts.week ? `
              <div class="cal-week-header" style="display:flex; background:${this._esc(weekHeaderBgResolved)}; color:${this._esc(t.weekHeader.color)}; font-family:'${this._esc(t.weekHeader.font)}', sans-serif; ${this._fontStyleCss(t.weekHeader)} font-size:${t.weekHeader.fontSize}pt; box-sizing:border-box; ${this._paddingCss(t.weekHeader.padding)} ${this._radiusCss(t.weekHeader.radius)}">
                  ${weekHeaderLetters.map((l, i) => {
                      const isLast = i === weekHeaderLetters.length - 1;
                      const border = (t.weekHeader.innerBorderWidth > 0 && !isLast)
                          ? `border-right:${t.weekHeader.innerBorderWidth}px ${this._esc(t.weekHeader.innerBorderStyle)} ${this._esc(t.weekHeader.innerBorderColor)}; box-sizing:border-box;`
                          : '';
                      const isWeekend = isWeekendLetter(weekdayForLetterIndex[i]);
                      const weekendColorCss = isWeekend && t.weekHeader.weekendColor ? `color:${this._esc(t.weekHeader.weekendColor)};` : '';

                      let inner: string;
                      let cellBg = '';
                      if (t.weekHeader.letterShape) {
                          const shapeBg = isWeekend && weekHeaderWeekendBgResolved ? weekHeaderWeekendBgResolved : letterBgResolved;
                          const shapeCss = `display:inline-flex; align-items:center; justify-content:center; width:${letterSize}px; height:${letterSize}px; background:${this._esc(shapeBg)}; box-sizing:border-box; ${this._radiusCss(t.weekHeader.letterRadius)}`;
                          inner = `<span style="${shapeCss} ${weekendColorCss}">${l}</span>`;
                      } else {
                          inner = weekendColorCss ? `<span style="${weekendColorCss}">${l}</span>` : l;
                          if (isWeekend && weekHeaderWeekendBgResolved) cellBg = `background:${this._esc(weekHeaderWeekendBgResolved)};`;
                      }
                      return `<span style="flex:1; display:flex; align-items:center; justify-content:${this._justify(t.weekHeader.align)}; padding:1px 0; box-sizing:border-box; ${cellBg} ${border}">${inner}</span>`;
                  }).join('')}
              </div>` : '';

      return `
          <div class="cal-month-card" style="width:100%; height:100%; display:flex; flex-direction:column; overflow:hidden; box-sizing:border-box; background:${this._esc(cellBgResolved)}; border:${t.cellBorder.width}px ${this._esc(t.cellBorder.style)} ${this._esc(t.cellBorder.color)}; gap:${t.sectionGap || 0}px; ${this._radiusCss(t.cardRadius)}">
              ${titleBarHtml}
              ${weekHeaderHtml}
              ${daysGridHtml}
              ${holidaysHtml}
              ${moonHtml}
          </div>
      `.trim();
  }

  static buildCardElement(year: number, month: number, options: CalendarOptions = {}): HTMLElement {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = this.buildCardHtml(year, month, options);
      return wrapper.firstElementChild as HTMLElement;
  }

  /**
   * Grid column count per supported multi-month count -- single source of
   * truth shared by every "show N months at once" surface in the app
   * (MiniCalendarTool.ts's own element, and Variable Content's miniCalendar
   * binding via `buildMultiMonthHtml()` below), so their layouts can never
   * drift out of sync. Row count is always `count / cols` (every entry here
   * was chosen to divide evenly). 12/16/20 mirror CalendarTool.ts's (the
   * full-page Calendar generator) own GRID_PRESETS shapes (`grid12`:
   * 3x4, `grid20`: 4x5) for a consistent "yearly poster" look across tools.
   */
  static readonly MULTI_MONTH_COLS: Record<string, number> = {
      '1': 1, '2': 2, '3': 3, '6': 3, '12': 3, '16': 4, '20': 4,
  };

  /**
   * Lays `count` months out as an HTML string, in a CSS grid filling its
   * container (`width:100%; height:100%`) -- the shared building block
   * behind both MiniCalendarTool.ts's `_buildMultiCard()` (which wraps this
   * in a real DOM element via `buildMultiMonthElement()` below) and
   * VariableEngine.ts's `_formatMiniCalendar()` (which uses the HTML string
   * directly, same as every other format function in that file).
   *
   * Explicit `grid-template-rows: repeat(rows, 1fr)` (rather than leaving
   * rows `auto`) matters here: each card's own root is styled
   * `width:100%; height:100%` (buildCardHtml() above), and a percentage
   * height on a grid item only resolves against a track with a DEFINITE
   * size -- an `auto` row sized off its own 100%-height content is circular
   * and collapses unpredictably. `1fr` against the wrap's own (definite,
   * from its container) height avoids that.
   *
   * `singleMonthMode` freezes every card on `startYear`/`startMonth`
   * instead of advancing -- mirrors CalendarTool.ts's 'repetido1' fill mode
   * for the full-page Calendar generator. `count <= 1` just returns a
   * single plain `buildCardHtml()` call (no grid wrapper needed).
   */
  static buildMultiMonthHtml(startYear: number, startMonth: number, count: number, options: CalendarOptions = {}, singleMonthMode = false): string {
      if (count <= 1) return this.buildCardHtml(startYear, startMonth, options);

      const cols = this.MULTI_MONTH_COLS[String(count)] ?? count;
      const rows = Math.max(1, Math.ceil(count / cols));

      let y = startYear;
      let m = startMonth;
      const cards: string[] = [];
      for (let i = 0; i < count; i++) {
          cards.push(`<div style="min-width:0; min-height:0;">${this.buildCardHtml(y, m, options)}</div>`);
          if (!singleMonthMode) {
              m++;
              if (m > 12) { m = 1; y++; }
          }
      }

      return `<div class="mini-cal-multi-grid mini-cal-root" style="display:grid; grid-template-columns:repeat(${cols}, 1fr); grid-template-rows:repeat(${rows}, 1fr); gap:6px; width:100%; height:100%; box-sizing:border-box; user-select:none;">${cards.join('')}</div>`;
  }

  /** Element-returning twin of `buildMultiMonthHtml()` -- same relationship `buildCardElement()` has to `buildCardHtml()`. */
  static buildMultiMonthElement(startYear: number, startMonth: number, count: number, options: CalendarOptions = {}, singleMonthMode = false): HTMLElement {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = this.buildMultiMonthHtml(startYear, startMonth, count, options, singleMonthMode);
      return wrapper.firstElementChild as HTMLElement;
  }

  /**
   * CSS `border-radius` shorthand order is TL TR BR BL -- see
   * RadiusCorners's own doc comment for why that ordering matters here.
   * Returns '' (no declaration) when every corner is 0/unset, so callers
   * can splice this straight into a style string unconditionally.
   */
  static _radiusCss(r?: RadiusCorners): string {
      if (!r) return '';
      const tl = r.tl || 0, tr = r.tr || 0, br = r.br || 0, bl = r.bl || 0;
      if (!tl && !tr && !br && !bl) return '';
      return `border-radius:${tl}px ${tr}px ${br}px ${bl}px;`;
  }

  /**
   * CSS `padding` shorthand order (top right bottom left) needs no
   * reordering, unlike `border-radius` above -- unset sides default to 0,
   * same as every other numeric style field here. Never returns '' (unlike
   * `_radiusCss()`) since every section always renders SOME padding
   * declaration, even if all 4 sides are 0.
   */
  static _paddingCss(p?: PaddingSides): string {
      if (!p) return 'padding:0;';
      return `padding:${p.top || 0}px ${p.right || 0}px ${p.bottom || 0}px ${p.left || 0}px;`;
  }

  /** Maps a titleBar/weekHeader/dayNumbers/holidays `align` value to the
   * flex `justify-content` keyword used inside their own centered cells. */
  static _justify(align?: string): string {
      return align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  }

  /** `font-weight`/`font-style`/`text-decoration` CSS for a
   * titleBar/weekHeader/dayNumbers/holidays/moonPhases section's own
   * bold/italic/underline toggles -- see quickStyleSection()'s
   * "quickBold"/"quickItalic"/"quickUnderline" (CalendarThemeKeyPaths.ts)
   * for the one-toggle-for-all-5-sections version of these three flags. */
  static _fontStyleCss(section: { bold?: boolean; italic?: boolean; underline?: boolean }): string {
      return `font-weight:${section.bold ? 'bold' : 'normal'}; font-style:${section.italic ? 'italic' : 'normal'}; text-decoration:${section.underline ? 'underline' : 'none'};`;
  }

  static _esc(val: any): string {
      return String(val == null ? '' : val).replace(/"/g, '&quot;');
  }

  /**
   * Builds the "Feriados" box's actual entry list from the real national
   * holidays (`holidays`, BrazilianHolidays.getHolidaysForMonth()) and the
   * main commercial/cultural dates (`commemorations`,
   * BrazilianCommemorativeDates.getMainCommemorationsForMonth()) --
   * previously these were just concatenated as-is, which for a day that
   * has BOTH (12 de outubro: "Nossa Sr.ª Aparecida" the real holiday AND
   * "Dia das Crianças" the commemoration) showed both names, and for
   * Carnaval specifically showed FOUR entries for one 2-day event (the
   * holidays list's own bare "Carnaval" x2, used for the days-grid's red
   * highlight, PLUS the commemorations list's "Carnaval (segunda-feira)"/
   * "(terça-feira)").
   *
   * Two passes:
   *  1. A day with both a holiday and a commemoration keeps ONLY the
   *     commemoration (the shorter, more commonly-recognized name) --
   *     resolves the Oct-12 case, and (now that both lists use the same
   *     bare "Carnaval" name) makes Carnaval's holiday-list copies
   *     redundant with its commemoration-list copies, so they collapse
   *     into one via the same rule.
   *  2. Consecutive days sharing the exact same resulting name (Carnaval's
   *     Monday+Tuesday) are merged into ONE entry spanning both days,
   *     rendered by _formatHolidayBoxEntry() as "8 e 9 Carnaval" instead
   *     of two separate "08. Carnaval" / "09. Carnaval" lines.
   */
  static _buildHolidayBoxEntries(
      holidays: Array<{ day: number; name: string }>,
      commemorations: Array<{ day: number; name: string }>,
  ): Array<{ days: number[]; name: string }> {
      const commemorationDays = new Set(commemorations.map(c => c.day));
      const filteredHolidays = holidays.filter(h => !commemorationDays.has(h.day));
      const combined = [...filteredHolidays, ...commemorations].sort((a, b) => a.day - b.day);

      const merged: Array<{ days: number[]; name: string }> = [];
      for (const entry of combined) {
          const last = merged[merged.length - 1];
          const lastDay = last ? last.days[last.days.length - 1] : null;
          if (last && last.name === entry.name && entry.day === lastDay! + 1) {
              last.days.push(entry.day);
          } else {
              merged.push({ days: [entry.day], name: entry.name });
          }
      }
      return merged;
  }

  /** "08. Nome" for a single day, "8 e 9 Nome" / "8, 9 e 10 Nome" for a
   *  same-name run spanning consecutive days (see _buildHolidayBoxEntries()). */
  static _formatHolidayBoxEntry(days: number[], name: string): string {
      if (days.length === 1) return `${String(days[0]).padStart(2, '0')}. ${name}`;
      const last = days[days.length - 1];
      const rest = days.slice(0, -1).join(', ');
      return `${rest} e ${last} ${name}`;
  }
}
