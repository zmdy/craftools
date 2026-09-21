import { FieldRegistry } from '../FieldRegistry';
import { tr } from '../i18nLabel';
import { TEXT_EFFECT_PRESETS, buildTextEffectCss } from '../TextEffects';

const THUMB_FONT_CSS = "font-size:19px; font-weight:800; font-family:'DM Sans', sans-serif; line-height:1;";

/** Renders one preset's "Ag" thumbnail through the EXACT SAME CSS builder
 * the real element uses (buildTextEffectCss()), so the preview never
 * drifts out of sync with what picking it actually produces. */
function thumbInnerHtml(preset: typeof TEXT_EFFECT_PRESETS[number]): string {
  if (preset.id === 'none') {
    return `<span style="${THUMB_FONT_CSS} color:var(--text-primary);">Ag</span>`;
  }
  const { textShadow, webkitTextStroke, forceTransparentFill, frameBorders } =
    buildTextEffectCss({ effectStyle: preset.id, ...preset.defaults });
  const fill = forceTransparentFill ? 'transparent' : (preset.previewOnDark ? '#ffffff' : '#1a1a1a');
  const parts: string[] = [];
  if (textShadow) parts.push(`text-shadow:${textShadow};`);
  if (webkitTextStroke) parts.push(`-webkit-text-stroke:${webkitTextStroke};`);

  if (frameBorders.length) {
    // 'frame': mirrors TextTool.ts's real border-clone technique -- one
    // stacked "Ag" per border BEHIND this one, each carrying its own
    // (already-doubled) stroke, since an element only gets ONE native
    // -webkit-text-stroke of its own and a real stroke on the FRONT "Ag"
    // itself would visibly erode its fill (see TextEffectCss.frameBorders'
    // own doc comment).
    const layers = frameBorders.map(b =>
      `<span style="position:absolute; inset:0; color:transparent; -webkit-text-stroke:${b.width}px ${b.color};">Ag</span>`
    ).join('');
    return `
      <span style="position:relative; display:inline-block; ${THUMB_FONT_CSS}">
        ${layers}
        <span style="position:relative; color:${fill};">Ag</span>
      </span>`;
  }
  return `<span style="${THUMB_FONT_CSS} color:${fill}; ${parts.join(' ')}">Ag</span>`;
}

FieldRegistry.register('text-effect-style', {
  render(container, field, value) {
    const active = String(value ?? 'none');
    const label = tr(field.i18nKey, field.label ?? '');

    const renderGrid = (): string => TEXT_EFFECT_PRESETS.map(p => {
      const chipBg = p.previewOnDark ? 'background:#18181b;' : 'background:var(--bg-input);';
      const isActive = p.id === active;
      return `
        <button type="button" class="ct-effect-style-btn" data-effect-style="${p.id}"
          title="${tr(p.labelKey, p.label)}"
          style="display:flex; flex-direction:column; align-items:center; gap:4px; padding:8px 2px;
            border-radius:8px; cursor:pointer; box-sizing:border-box;
            border:2px solid ${isActive ? 'var(--accent, #6366f1)' : 'var(--border)'};
            ${chipBg}">
          ${thumbInnerHtml(p)}
          <span style="font-size:9px; color:${p.previewOnDark ? '#e4e4e7' : 'var(--text-secondary)'};
            white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%;">
            ${tr(p.labelKey, p.label)}
          </span>
        </button>`;
    }).join('');

    let grid = container.querySelector<HTMLElement>('.ct-effect-style-grid');
    if (!grid) {
      container.innerHTML = `
        <div class="ct-field ct-field--block">
          ${label ? `<div class="craftools-label">${label}</div>` : ''}
          <div class="ct-effect-style-grid" style="display:grid; grid-template-columns:repeat(3, 1fr); gap:6px;">
            ${renderGrid()}
          </div>
        </div>`;
    } else {
      grid.innerHTML = renderGrid();
    }
  },

  bind(container, _field, onChange) {
    container.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('.ct-effect-style-btn');
      if (!btn) return;
      onChange(btn.dataset.effectStyle ?? 'none');
    });
  },
});
