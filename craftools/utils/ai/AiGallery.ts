/**
 * AiGallery.ts -- the grid of AI-generated images kept in the library, shared
 * by the image panel (where one can be put back on a photo) and the Settings
 * panel (where they can be reviewed, downloaded or deleted).
 *
 * It re-renders itself whenever the library changes. Click a thumbnail to
 * select it; the bar under the grid then shows what it cost and offers the
 * actions.
 */

import { I18n } from '../../settings/Translations.js';
import { AI_LIBRARY_EVENT, AiLibrary } from './AiLibrary.js';
import { describeCost } from './AiPricing.js';
import type { AiImageRecord } from './AiTypes.js';
import './AiTool_Translations.js';

const t = (key: string): string => I18n.t('aiTool.' + key);

export interface AiGalleryOptions {
  /** Shows a "use on this photo" button; called with the chosen image. */
  onUse?: (record: AiImageRecord) => void;
  /** How many of the newest images to show (all if omitted). */
  limit?: number;
}

const PROVIDER_NAME = { gemini: 'Gemini', openai: 'OpenAI', magnific: 'Freepik' } as const;

export function download(record: AiImageRecord): void {
  const url = URL.createObjectURL(record.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `craftools-ai-${record.id}.${record.mime.includes('jpeg') ? 'jpg' : record.mime.includes('webp') ? 'webp' : 'png'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderAiGallery(options: AiGalleryOptions = {}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex; flex-direction:column; gap:8px;';

  let selected: string | null = null;

  const paint = async (): Promise<void> => {
    let records: AiImageRecord[] = [];
    try {
      records = await AiLibrary.images();
    } catch {
      records = [];
    }
    if (options.limit) records = records.slice(0, options.limit);

    wrap.innerHTML = '';

    if (!records.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:11px; color:var(--text-muted); padding:4px 0;';
      empty.textContent = t('libraryEmpty');
      wrap.appendChild(empty);
      return;
    }

    if (selected && !records.some(r => r.id === selected)) selected = null;

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid; grid-template-columns:repeat(4, 1fr); gap:6px;';
    records.forEach(rec => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.title = `${PROVIDER_NAME[rec.provider]} · ${rec.model} · ${rec.width}×${rec.height}`;
      cell.style.cssText = `
        position:relative; aspect-ratio:1; padding:0; overflow:hidden; cursor:pointer; border-radius:6px;
        background:var(--bg-input) center/cover no-repeat url("${rec.thumb}");
        border:2px solid ${rec.id === selected ? 'var(--accent, #f97316)' : 'var(--border)'};`;
      const badge = document.createElement('span');
      badge.className = 'material-symbols-outlined';
      badge.textContent = rec.action === 'expand' ? 'open_in_full' : 'auto_fix_high';
      badge.style.cssText = 'position:absolute; left:2px; bottom:2px; font-size:13px; color:#fff; background:rgba(0,0,0,.55); border-radius:4px; padding:1px;';
      cell.appendChild(badge);
      cell.addEventListener('click', () => { selected = rec.id === selected ? null : rec.id; void paint(); });
      grid.appendChild(cell);
    });
    wrap.appendChild(grid);

    const rec = records.find(r => r.id === selected);
    if (!rec) return;

    const tokens = rec.usage.inputTokens !== undefined || rec.usage.outputTokens !== undefined
      ? t('tokens').replace('{input}', String(rec.usage.inputTokens ?? 0)).replace('{output}', String(rec.usage.outputTokens ?? 0))
      : '';

    const detail = document.createElement('div');
    detail.className = 'ct-field ct-field--block';
    detail.style.cssText = 'gap:6px; border:1px solid var(--border); border-radius:8px; padding:8px;';
    detail.innerHTML = `
      <div style="font-size:11px; line-height:1.5; color:var(--text-secondary);">
        <strong>${PROVIDER_NAME[rec.provider]}</strong> · ${rec.model}<br>
        ${rec.action === 'expand' ? t('actionExpand') : t('actionEnhance')} · ${rec.width}×${rec.height} · ${new Date(rec.createdAt).toLocaleString()}<br>
        ${tokens ? `${tokens}<br>` : ''}${t('cost').replace('{cost}', describeCost(rec.cost))}
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;"></div>`;
    const actions = detail.lastElementChild as HTMLElement;

    const button = (label: string, icon: string, onClick: () => void, danger = false): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'craftools-pill';
      b.style.cssText = `font-size:11px; padding:6px 9px; gap:4px; ${danger ? 'color:var(--danger, #dc2626);' : ''}`;
      b.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">${icon}</span>${label}`;
      b.addEventListener('click', onClick);
      actions.appendChild(b);
    };

    if (options.onUse) button(t('useOnPhoto'), 'check', () => options.onUse!(rec));
    button(t('download'), 'download', () => download(rec));
    button(t('delete'), 'delete', () => { void AiLibrary.removeImage(rec.id); }, true);
    wrap.appendChild(detail);
  };

  const onChange = (): void => {
    // The panel this lives in gets rebuilt often; stop listening once it is gone.
    if (!wrap.isConnected) {
      document.removeEventListener(AI_LIBRARY_EVENT, onChange);
      return;
    }
    void paint();
  };
  document.addEventListener(AI_LIBRARY_EVENT, onChange);

  void paint();
  return wrap;
}
