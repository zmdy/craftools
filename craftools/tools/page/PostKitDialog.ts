/**
 * PostKitDialog.ts -- the picker behind "Criar kits de postagem" (Page
 * Settings): which social formats to create, and how to re-compose the art
 * for them. Resolves with the user's choice, or `null` if they cancel.
 *
 * Purely presentational -- the actual adaptation is PostKitBuilder.ts.
 */

import { I18n } from '../../settings/Translations.js';
import { SafeStorage } from '../../utils/SafeStorage.js';
import { SOCIAL_FORMATS, SOCIAL_PLATFORMS } from '../../utils/SocialFormats.js';
import { PostKitBuilder, type KitLayoutMode, type KitTarget } from '../../utils/PostKitBuilder.js';

export interface PostKitChoice {
  targets: KitTarget[];
  mode: KitLayoutMode;
}

const STORAGE_KEY = 'craftools-post-kit-choice';
const CUSTOM_KEY  = 'custom';

interface StoredChoice {
  keys: string[];
  mode: KitLayoutMode;
  customW?: number;
  customH?: number;
}

function loadStored(): StoredChoice {
  try {
    const raw = SafeStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredChoice>;
      return {
        keys: Array.isArray(parsed.keys) ? parsed.keys.filter(k => typeof k === 'string') : [],
        mode: parsed.mode === 'center' ? 'center' : 'spread',
        customW: Number(parsed.customW) || undefined,
        customH: Number(parsed.customH) || undefined,
      };
    }
  } catch { /* fall through to defaults */ }
  return { keys: [], mode: 'spread' };
}

export class PostKitDialog {

  static open(source: HTMLElement): Promise<PostKitChoice | null> {
    const src    = PostKitBuilder.pageSize(source);
    const stored = loadStored();
    const t      = (key: string): string => I18n.t(`pageTool.${key}`);

    return new Promise<PostKitChoice | null>(resolve => {
      const overlay = document.createElement('div');
      overlay.style.cssText = `
        position: fixed; inset: 0; z-index: 99999; padding: 16px;
        background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center;
        font-family: 'DM Sans', sans-serif;`;

      const box = document.createElement('div');
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.style.cssText = `
        background: var(--bg-panel, #fff); color: var(--text-primary, #18181b);
        border: 1px solid var(--border, #e4e4e7); border-radius: 12px;
        width: 100%; max-width: 520px; max-height: min(86vh, 720px);
        display: flex; flex-direction: column;
        box-shadow: var(--shadow-xl, 0 8px 48px rgba(0,0,0,.16));`;

      const sameSize = (w: number, h: number): boolean =>
        Math.round(w) === Math.round(src.width) && Math.round(h) === Math.round(src.height);

      const formatRow = (key: string, label: string, w: number, h: number): string => {
        const disabled = sameSize(w, h);
        const checked  = !disabled && stored.keys.includes(key);
        return `
          <label class="pk-row" style="display:flex; align-items:center; gap:10px; padding:7px 8px; border-radius:8px; cursor:${disabled ? 'default' : 'pointer'}; opacity:${disabled ? '.5' : '1'};">
            <input type="checkbox" class="pk-check" data-key="${key}" data-w="${w}" data-h="${h}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
            <span style="flex:1; font-size:13px;">${label}${disabled ? ` <em style="color:var(--text-muted); font-size:11px;">· ${t('kitsSameSize')}</em>` : ''}</span>
            <span style="font-size:11px; color:var(--text-muted); font-variant-numeric:tabular-nums;">${w} × ${h}</span>
          </label>`;
      };

      const platformsHtml = SOCIAL_PLATFORMS.map(p => {
        const formats = SOCIAL_FORMATS.filter(f => f.platform === p.key);
        if (!formats.length) return '';
        return `
          <div style="margin-bottom:10px;">
            <div style="font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--text-muted); padding:0 8px 4px;">${p.name}</div>
            ${formats.map(f => formatRow(f.key, f.label, f.width, f.height)).join('')}
          </div>`;
      }).join('');

      const customW = stored.customW ?? 1080;
      const customH = stored.customH ?? 1080;
      const customChecked = stored.keys.includes(CUSTOM_KEY);

      const pill = (mode: KitLayoutMode, title: string, hint: string): string => `
        <button type="button" class="pk-mode" data-mode="${mode}" style="
          flex:1; text-align:left; padding:8px 10px; border-radius:8px; cursor:pointer; font-family:inherit;
          border:2px solid ${stored.mode === mode ? 'var(--accent, #f97316)' : 'var(--border, #e4e4e7)'};
          background:var(--bg-input, #f4f4f5); color:var(--text-primary, #18181b);">
          <span style="display:block; font-size:12px; font-weight:700;">${title}</span>
          <span style="display:block; font-size:11px; color:var(--text-muted); margin-top:2px; line-height:1.35;">${hint}</span>
        </button>`;

      box.innerHTML = `
        <div style="padding:18px 20px 12px; border-bottom:1px solid var(--border, #e4e4e7);">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="material-symbols-outlined" style="font-size:20px; color:var(--accent, #f97316);">dynamic_feed</span>
            <h3 style="margin:0; font-size:15px;">${t('kitsDialogTitle')}</h3>
          </div>
          <p style="margin:6px 0 0; font-size:12px; color:var(--text-muted); line-height:1.45;">
            ${t('kitsDialogHint')} <strong>${Math.round(src.width)} × ${Math.round(src.height)} px</strong>.
          </p>
        </div>

        <div style="padding:12px 12px 4px; overflow-y:auto; flex:1;">
          <div style="padding:0 8px 10px;">
            <div style="font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--text-muted); margin-bottom:6px;">${t('kitsModeLabel')}</div>
            <div style="display:flex; gap:8px;">
              ${pill('spread', t('kitsModeSpread'), t('kitsModeSpreadHint'))}
              ${pill('center', t('kitsModeCenter'), t('kitsModeCenterHint'))}
            </div>
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; padding:0 8px 6px;">
            <span style="font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--text-muted);">${t('kitsFormats')}</span>
            <span style="font-size:12px;">
              <a href="#" class="pk-all" style="color:var(--accent, #f97316); text-decoration:none;">${t('kitsSelectAll')}</a>
              &nbsp;·&nbsp;
              <a href="#" class="pk-none" style="color:var(--accent, #f97316); text-decoration:none;">${t('kitsSelectNone')}</a>
            </span>
          </div>

          ${platformsHtml}

          <div style="margin-bottom:8px;">
            <div style="font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--text-muted); padding:0 8px 4px;">${t('kitsCustom')}</div>
            <label class="pk-row" style="display:flex; align-items:center; gap:10px; padding:7px 8px; border-radius:8px; cursor:pointer;">
              <input type="checkbox" class="pk-check" id="pk-custom-check" data-key="${CUSTOM_KEY}" ${customChecked ? 'checked' : ''}>
              <span style="flex:1; font-size:13px;">${t('kitsCustomSize')}</span>
              <input type="number" id="pk-custom-w" class="craftools-input" style="width:72px;" min="16" max="8000" value="${customW}">
              <span style="color:var(--text-muted);">×</span>
              <input type="number" id="pk-custom-h" class="craftools-input" style="width:72px;" min="16" max="8000" value="${customH}">
            </label>
          </div>
        </div>

        <div style="display:flex; gap:8px; justify-content:flex-end; padding:12px 20px; border-top:1px solid var(--border, #e4e4e7);">
          <button type="button" data-action="cancel" style="
            padding:7px 14px; border-radius:7px; border:1px solid var(--border, #e4e4e7);
            background:var(--bg-input, #f4f4f5); color:var(--text-primary, #18181b);
            font-size:13px; cursor:pointer; font-family:inherit;">${I18n.t('common.cancel')}</button>
          <button type="button" data-action="create" style="
            padding:7px 14px; border-radius:7px; border:none;
            background:var(--accent, #f97316); color:#fff;
            font-size:13px; cursor:pointer; font-family:inherit;"></button>
        </div>
      `;

      overlay.appendChild(box);
      document.body.appendChild(overlay);

      // ── State ────────────────────────────────────────────────────────────
      let mode: KitLayoutMode = stored.mode;

      const checks   = (): HTMLInputElement[] => Array.from(box.querySelectorAll<HTMLInputElement>('.pk-check'));
      const createBtn = box.querySelector<HTMLButtonElement>('[data-action="create"]')!;
      const customW$  = box.querySelector<HTMLInputElement>('#pk-custom-w')!;
      const customH$  = box.querySelector<HTMLInputElement>('#pk-custom-h')!;

      const customSize = (): { w: number; h: number } => ({
        w: Math.round(Math.min(8000, Math.max(16, Number(customW$.value) || 0))),
        h: Math.round(Math.min(8000, Math.max(16, Number(customH$.value) || 0))),
      });

      const selectedTargets = (): KitTarget[] => {
        const out: KitTarget[] = [];
        checks().forEach(chk => {
          if (!chk.checked || chk.disabled) return;
          const key = chk.dataset.key!;
          if (key === CUSTOM_KEY) {
            const { w, h } = customSize();
            if (w >= 16 && h >= 16) out.push({ key: `custom-${w}x${h}`, width: w, height: h });
          } else {
            out.push({ key, width: Number(chk.dataset.w), height: Number(chk.dataset.h) });
          }
        });
        return out;
      };

      const refresh = (): void => {
        const n = selectedTargets().length;
        createBtn.disabled = n === 0;
        createBtn.style.opacity = n === 0 ? '.5' : '1';
        createBtn.style.cursor  = n === 0 ? 'not-allowed' : 'pointer';
        createBtn.textContent   = n === 0
          ? t('kitsButton')
          : (n === 1 ? t('kitsCreateOne') : t('kitsCreateMany')).replace('{n}', String(n));

        box.querySelectorAll<HTMLButtonElement>('.pk-mode').forEach(b => {
          b.style.borderColor = b.dataset.mode === mode ? 'var(--accent, #f97316)' : 'var(--border, #e4e4e7)';
        });
      };

      const close = (result: PostKitChoice | null): void => {
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        resolve(result);
      };

      const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      };
      document.addEventListener('keydown', onKey, true);

      // ── Events ───────────────────────────────────────────────────────────
      box.addEventListener('change', e => {
        if ((e.target as HTMLElement).classList.contains('pk-check')) refresh();
      });

      // Typing a custom size means they want it: tick its row for them.
      [customW$, customH$].forEach(input => input.addEventListener('input', () => {
        (box.querySelector('#pk-custom-check') as HTMLInputElement).checked = true;
        refresh();
      }));

      box.querySelectorAll<HTMLButtonElement>('.pk-mode').forEach(btn => {
        btn.addEventListener('click', () => {
          mode = btn.dataset.mode === 'center' ? 'center' : 'spread';
          refresh();
        });
      });

      box.querySelector('.pk-all')?.addEventListener('click', e => {
        e.preventDefault();
        checks().forEach(c => { if (!c.disabled) c.checked = true; });
        refresh();
      });
      box.querySelector('.pk-none')?.addEventListener('click', e => {
        e.preventDefault();
        checks().forEach(c => { c.checked = false; });
        refresh();
      });

      box.querySelector('[data-action="cancel"]')!.addEventListener('click', () => close(null));
      overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(null); });

      createBtn.addEventListener('click', () => {
        const targets = selectedTargets();
        if (!targets.length) return;

        const { w, h } = customSize();
        SafeStorage.setItem(STORAGE_KEY, JSON.stringify({
          keys: checks().filter(c => c.checked && !c.disabled).map(c => c.dataset.key!),
          mode,
          customW: w,
          customH: h,
        } satisfies StoredChoice));

        close({ targets, mode });
      });

      refresh();
    });
  }
}
