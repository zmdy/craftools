/**
 * CalendarMonthColorsField.ts — the color-palette editor for "Estilos
 * Rápidos"' "Uma cor por mês" toggle (quickStyleSection() in
 * CalendarStyleSchema.ts): a small, ordered list of hex colors the user
 * builds up, later cycled one-per-month by CalendarRenderer.ts (month N
 * -> `colors[(N - 1) % colors.length]`) instead of the single flat
 * "Cor do Calendário" value.
 *
 * A `type:'custom'` field (see types/PropertySchema.ts's CustomField) --
 * self-contained and self-repainting on its own interaction, same
 * convention LetteringFontPoolField.ts documents for this app's other
 * non-trivial custom fields (PropertyRenderer never re-invokes a custom
 * field's render() after creation, so it must manage its own DOM updates).
 */

import { I18n } from '../settings/Translations.js';

const t = (key: string, fallback: string): string => I18n.t('calendarStyle.' + key) || fallback;

/**
 * @param readValue  Returns the CURRENT color list (hex strings), read
 *   fresh each time this needs to know the latest value.
 * @param onChange   Called with the FULL new list whenever a color is
 *   added or removed.
 */
export function renderMonthColorPaletteField(
  readValue: () => string[],
  onChange: (colors: string[]) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px; align-items:center;';

  const repaint = (): void => {
    wrap.innerHTML = '';
    const colors = readValue();

    colors.forEach((color, idx) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.title = t('monthColorRemove', 'Remover') + ` (${color})`;
      swatch.style.cssText = `
        position:relative; width:26px; height:26px; border-radius:7px;
        background:${color}; border:1px solid var(--border); cursor:pointer;
        flex-shrink:0; padding:0;
      `;
      // Small "x" badge, same overlay convention SettingsTool.ts's
      // reference-image thumbnails already use for "click to remove".
      const badge = document.createElement('span');
      badge.textContent = '×';
      badge.style.cssText = `
        position:absolute; top:-5px; right:-5px; width:14px; height:14px;
        border-radius:50%; background:rgba(0,0,0,0.7); color:#fff;
        display:flex; align-items:center; justify-content:center;
        font-size:10px; line-height:1; pointer-events:none;
      `;
      swatch.appendChild(badge);
      swatch.addEventListener('click', () => {
        const next = readValue().filter((_, i) => i !== idx);
        onChange(next);
        repaint();
      });
      wrap.appendChild(swatch);
    });

    // "+" add button -- a hidden native <input type="color"> triggered via
    // .click(), same "let the OS picker do the work" trick used elsewhere
    // in this app (e.g. SettingsTool.ts's reference-image upload button).
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.title = t('monthColorAdd', 'Adicionar cor');
    addBtn.style.cssText = `
      width:26px; height:26px; border-radius:7px; flex-shrink:0;
      border:1px dashed var(--border); background:transparent;
      color:var(--text-secondary); cursor:pointer;
      display:flex; align-items:center; justify-content:center; font-size:16px; line-height:1;
    `;
    addBtn.textContent = '+';
    const hiddenInput = document.createElement('input');
    hiddenInput.type = 'color';
    hiddenInput.value = '#f97316';
    hiddenInput.style.cssText = 'position:absolute; width:0; height:0; opacity:0; pointer-events:none;';
    hiddenInput.addEventListener('input', () => {
      onChange([...readValue(), hiddenInput.value]);
      repaint();
    });
    addBtn.appendChild(hiddenInput);
    addBtn.addEventListener('click', () => hiddenInput.click());
    wrap.appendChild(addBtn);
  };

  repaint();
  return wrap;
}
