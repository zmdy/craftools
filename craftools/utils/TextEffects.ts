/**
 * TextEffects.ts — shared CSS engine for the Text tool's "Efeitos de Texto"
 * section (TextTool.ts), and the `text-effect-style` field's own preview
 * thumbnails (utils/fields/text-effect-style.field.ts).
 *
 * Every preset renders through plain CSS `text-shadow` / `-webkit-text-
 * stroke` -- no extra DOM layers, no canvas/SVG -- so it keeps working
 * through html2canvas/print-to-PDF export exactly like the rest of this
 * app's text styling. `buildTextEffectCss()` is the single source of truth
 * for what CSS a given effect state produces; both the real
 * TextTool.ts._applyProperty() and the picker's own preview thumbnails call
 * through it, so a thumbnail always shows EXACTLY what selecting it will
 * actually look like.
 */

export type TextEffectStyle =
  | 'none' | 'shadow' | 'lift' | 'hollow' | 'outline' | 'splice'
  | 'echo' | 'glitch' | 'neon' | 'glow' | '3d';

/** Flat state keys stored on dataset.ctState -- see TextTool.ts's schema/_applyProperty(). */
export interface TextEffectState {
  effectStyle?: string;
  effectColor?: string;
  effectOffsetX?: number;
  effectOffsetY?: number;
  effectBlur?: number;
  effectThickness?: number;
  effectIntensity?: number;
  effectOpacity?: number;
}

type EffectDefaults = Required<Omit<TextEffectState, 'effectStyle'>>;

export interface TextEffectPreset {
  id: TextEffectStyle;
  labelKey: string;
  label: string;
  defaults: EffectDefaults;
  /** Preview thumbnail renders on a dark chip (neon/glow/glitch read better
   * against dark, like Canva's own style picker) instead of the default
   * light one. */
  previewOnDark?: boolean;
}

const NONE_DEFAULTS: EffectDefaults = {
  effectColor: '#000000', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 0,
  effectThickness: 0, effectIntensity: 1, effectOpacity: 1,
};

export const TEXT_EFFECT_PRESETS: TextEffectPreset[] = [
  { id: 'none', labelKey: 'textTool.effectNone', label: 'Nenhum', defaults: NONE_DEFAULTS },
  { id: 'shadow', labelKey: 'textTool.effectShadow', label: 'Sombra', defaults: {
    effectColor: '#000000', effectOffsetX: 4, effectOffsetY: 4, effectBlur: 4,
    effectThickness: 0, effectIntensity: 1, effectOpacity: 0.6,
  } },
  { id: 'lift', labelKey: 'textTool.effectLift', label: 'Elevação', defaults: {
    effectColor: '#000000', effectOffsetX: 0, effectOffsetY: 8, effectBlur: 20,
    effectThickness: 0, effectIntensity: 1, effectOpacity: 0.35,
  } },
  { id: 'hollow', labelKey: 'textTool.effectHollow', label: 'Vazado', defaults: {
    effectColor: '#1a1a1a', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 0,
    effectThickness: 2, effectIntensity: 1, effectOpacity: 1,
  } },
  { id: 'outline', labelKey: 'textTool.effectOutline', label: 'Contorno', defaults: {
    effectColor: '#1a1a1a', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 0,
    effectThickness: 2, effectIntensity: 1, effectOpacity: 1,
  } },
  { id: 'splice', labelKey: 'textTool.effectSplice', label: 'Recorte', defaults: {
    effectColor: '#1a1a1a', effectOffsetX: 5, effectOffsetY: 5, effectBlur: 0,
    effectThickness: 2, effectIntensity: 1, effectOpacity: 1,
  } },
  { id: 'echo', labelKey: 'textTool.effectEcho', label: 'Eco', defaults: {
    effectColor: '#9ca3af', effectOffsetX: 6, effectOffsetY: 6, effectBlur: 0,
    effectThickness: 0, effectIntensity: 1, effectOpacity: 1,
  } },
  { id: 'glitch', labelKey: 'textTool.effectGlitch', label: 'Glitch', previewOnDark: true, defaults: {
    effectColor: '#22d3ee', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 0,
    effectThickness: 0, effectIntensity: 3, effectOpacity: 0.85,
  } },
  { id: 'neon', labelKey: 'textTool.effectNeon', label: 'Neon', previewOnDark: true, defaults: {
    effectColor: '#ff2fd1', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 6,
    effectThickness: 0, effectIntensity: 4, effectOpacity: 0.9,
  } },
  { id: 'glow', labelKey: 'textTool.effectGlow', label: 'Brilho', previewOnDark: true, defaults: {
    effectColor: '#facc15', effectOffsetX: 0, effectOffsetY: 0, effectBlur: 14,
    effectThickness: 0, effectIntensity: 2, effectOpacity: 0.75,
  } },
  { id: '3d', labelKey: 'textTool.effect3d', label: '3D', defaults: {
    effectColor: '#5b21b6', effectOffsetX: 2, effectOffsetY: 2, effectBlur: 0,
    effectThickness: 0, effectIntensity: 6, effectOpacity: 1,
  } },
];

const PRESET_BY_ID: Record<string, TextEffectPreset> = {};
for (const p of TEXT_EFFECT_PRESETS) PRESET_BY_ID[p.id] = p;

export function getEffectPreset(style: string): TextEffectPreset {
  return PRESET_BY_ID[style] ?? PRESET_BY_ID.none;
}

/**
 * Which of the tunable fields actually matter for a given style -- drives
 * each field's `hidden` condition in TextTool.ts's schema, so only the
 * knobs that do something for the CURRENT preset show up (no "Espessura"
 * slider for "Sombra", no "Desfoque" for "Contorno", etc).
 */
export const EFFECT_FIELD_VISIBILITY: Record<'effectColor' | 'effectOffsetX' | 'effectOffsetY' | 'effectBlur' | 'effectThickness' | 'effectIntensity' | 'effectOpacity', TextEffectStyle[]> = {
  effectColor:     ['shadow', 'lift', 'hollow', 'outline', 'splice', 'echo', 'neon', 'glow', '3d'],
  effectOffsetX:   ['shadow', 'lift', 'splice', 'echo', '3d'],
  effectOffsetY:   ['shadow', 'lift', 'splice', 'echo', '3d'],
  effectBlur:      ['shadow', 'lift', 'neon', 'glow'],
  effectThickness: ['hollow', 'outline', 'splice'],
  effectIntensity: ['neon', 'glow', '3d', 'glitch'],
  effectOpacity:   ['shadow', 'lift', 'hollow', 'outline', 'splice', 'echo', 'neon', 'glow', '3d', 'glitch'],
};

/** #rrggbb (+ optional #rrggbbaa) -> `rgba(r,g,b,a)`, `alpha` multiplies
 * whatever alpha the hex itself already carries. Passes any other CSS
 * color syntax (named colors, existing rgb()/rgba()) straight through. */
export function hexToRgba(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec((hex || '').trim());
  if (!m) return hex || '#000000';
  let h = m[1];
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const baseAlpha = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  const a = Math.max(0, Math.min(1, baseAlpha * alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export interface TextEffectCss {
  textShadow: string;
  webkitTextStroke: string;
  /** true only for 'hollow' -- the caller must force the text's own fill
   * (color/-webkit-text-fill-color) to transparent, since that's what
   * "vazado" (hollow) actually means: no fill, outline only. */
  forceTransparentFill: boolean;
}

const EMPTY_CSS: TextEffectCss = { textShadow: '', webkitTextStroke: '', forceTransparentFill: false };

/**
 * Computes the CSS for one effect state. Every numeric field falls back to
 * its preset's own default when unset, so picking a style from the grid
 * looks complete immediately -- the sliders only need to be touched to
 * fine-tune, never just to make the effect show up at all.
 */
export function buildTextEffectCss(state: TextEffectState): TextEffectCss {
  const style = (state.effectStyle || 'none') as TextEffectStyle;
  if (style === 'none') return EMPTY_CSS;

  const d = getEffectPreset(style).defaults;
  const color     = state.effectColor ?? d.effectColor;
  const ox        = state.effectOffsetX ?? d.effectOffsetX;
  const oy         = state.effectOffsetY ?? d.effectOffsetY;
  const blur       = state.effectBlur ?? d.effectBlur;
  const thickness  = state.effectThickness ?? d.effectThickness;
  const intensity  = Math.max(1, Math.round(state.effectIntensity ?? d.effectIntensity));
  const opacity    = state.effectOpacity ?? d.effectOpacity;
  const rgba       = hexToRgba(color, opacity);

  switch (style) {
    case 'shadow':
    case 'lift':
      return { textShadow: `${ox}px ${oy}px ${blur}px ${rgba}`, webkitTextStroke: '', forceTransparentFill: false };

    case 'hollow':
      return { textShadow: '', webkitTextStroke: `${thickness}px ${rgba}`, forceTransparentFill: true };

    case 'outline':
      return { textShadow: '', webkitTextStroke: `${thickness}px ${rgba}`, forceTransparentFill: false };

    case 'splice':
      return {
        textShadow: `${ox}px ${oy}px 0 ${rgba}`,
        webkitTextStroke: `${thickness}px ${rgba}`,
        forceTransparentFill: false,
      };

    case 'echo':
      return { textShadow: `${ox}px ${oy}px 0 ${rgba}`, webkitTextStroke: '', forceTransparentFill: false };

    case 'glitch': {
      // Fixed cyan/magenta channel split (chromatic aberration) -- `color`
      // is deliberately ignored here, `intensity` is the separation in px.
      const sep = intensity;
      const cyan    = hexToRgba('#22d3ee', opacity);
      const magenta = hexToRgba('#ec4899', opacity);
      return { textShadow: `${sep}px 0 0 ${cyan}, ${-sep}px 0 0 ${magenta}`, webkitTextStroke: '', forceTransparentFill: false };
    }

    case 'neon':
    case 'glow': {
      const layers: string[] = [];
      for (let i = 1; i <= intensity; i++) {
        const radius = blur * i;
        const layerAlpha = Math.max(0.15, opacity / i);
        layers.push(`0 0 ${radius}px ${hexToRgba(color, layerAlpha)}`);
      }
      return { textShadow: layers.join(', '), webkitTextStroke: '', forceTransparentFill: false };
    }

    case '3d': {
      const layers: string[] = [];
      for (let i = 1; i <= intensity; i++) {
        layers.push(`${ox * i}px ${oy * i}px 0 ${rgba}`);
      }
      return { textShadow: layers.join(', '), webkitTextStroke: '', forceTransparentFill: false };
    }

    default:
      return EMPTY_CSS;
  }
}

/**
 * Applies an effect state directly onto a text element's own inline style.
 * Callers must run `BaseTool._paintTextColor(target, state.color)` (or
 * equivalent) FIRST every time -- this only overrides the fill when
 * `forceTransparentFill` is true (the 'hollow' preset); every other style
 * relies on the fill already being correct from that prior call, since
 * switching AWAY from 'hollow' needs the real fill color restored and this
 * function has no memory of what it was before.
 */
export function applyTextEffect(target: HTMLElement, state: TextEffectState): void {
  const { textShadow, webkitTextStroke, forceTransparentFill } = buildTextEffectCss(state);
  target.style.textShadow = textShadow;
  target.style.webkitTextStroke = webkitTextStroke;
  if (forceTransparentFill) {
    target.style.color = 'transparent';
    target.style.webkitTextFillColor = 'transparent';
  }
}
