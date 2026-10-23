/**
 * ImageAiPanel.ts -- the "IA" tab of the Image tool (and so of every photo in
 * the Album): expand a photo into a different proportion, or improve its
 * quality, with the user's own Gemini / OpenAI / Freepik key.
 *
 * Presentation only. The work is AiService.ts; the image tool hands this panel
 * three things through `ImageAiHost` -- the current photo, the frame it sits in
 * and how to put a result back on the photo -- so this file knows nothing of
 * how the tool stores its state.
 *
 * A result is shown first and applied on request: a generation costs money and
 * the result can differ from what was hoped for, so nothing replaces the photo
 * behind the user's back. Every result is kept in the library either way.
 */

import { I18n } from '../../settings/Translations.js';
import { AiService } from '../../utils/ai/AiService.js';
import { AiKeyStore } from '../../utils/ai/AiKeyStore.js';
import { AiPricing, describeCost } from '../../utils/ai/AiPricing.js';
import { AiError, type AiAction, type AiImageRecord, type AiProviderId } from '../../utils/ai/AiTypes.js';
import { blobToDataUrl, loadImage } from '../../utils/ai/AiCanvas.js';
import { download, renderAiGallery } from '../../utils/ai/AiGallery.js';
import { Notify } from '../../utils/Notify.js';
import '../../utils/ai/AiTool_Translations.js';

const t = (key: string): string => I18n.t('aiTool.' + key);

export interface ImageAiHost {
  /** The photo as it is now (data URL / URL). */
  getSrc(): string;
  /** False while the element still shows its placeholder. */
  hasPhoto(): boolean;
  /** width / height of the frame the photo sits in. */
  getFrameAspect(): number;
  /** Whether the frame may be resized to the new proportion (not inside an album cell). */
  canResizeFrame(): boolean;
  /** Puts a result on the photo; `resizeFrame` asks to reshape the frame to `aspect`. */
  apply(src: string, options: { aspect: number; resizeFrame: boolean }): void;
}

const PROVIDERS: Array<{ id: AiProviderId; label: string }> = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'magnific', label: 'Freepik / Magnific' },
];

/** Fixed target proportions for "expand" (besides the frame's own and a custom one). */
const RATIOS: Array<{ value: string; label: string; aspect: number }> = [
  { value: '1:1',  label: '1:1',  aspect: 1 },
  { value: '4:5',  label: '4:5',  aspect: 4 / 5 },
  { value: '5:4',  label: '5:4',  aspect: 5 / 4 },
  { value: '9:16', label: '9:16', aspect: 9 / 16 },
  { value: '16:9', label: '16:9', aspect: 16 / 9 },
  { value: '3:2',  label: '3:2',  aspect: 3 / 2 },
  { value: '2:3',  label: '2:3',  aspect: 2 / 3 },
];

// What the user picked last, kept for the session so reopening the tab does not reset it.
const remembered = {
  action: 'expand' as AiAction,
  provider: '' as AiProviderId | '',
  ratio: 'frame',
  customW: 4,
  customH: 5,
  anchor: { x: 0.5, y: 0.5 },
  scale: 2 as 2 | 4,
  imageSize: '1K' as '1K' | '2K' | '4K',
  fitFrame: true,
};

export function renderImageAiPanel(host: ImageAiHost): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex; flex-direction:column; gap:10px; padding:4px 12px 10px;';

  let abort: AbortController | null = null;
  let result: AiImageRecord | null = null;
  let resultUrl = '';

  const configured = AiKeyStore.configured();
  if (!remembered.provider || !configured.includes(remembered.provider)) {
    remembered.provider = configured[0] ?? 'gemini';
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  const field = (label: string, control: HTMLElement): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'ct-field ct-field--block';
    const l = document.createElement('span');
    l.className = 'craftools-label';
    l.textContent = label;
    row.append(l, control);
    return row;
  };

  const pills = <T extends string | number>(
    options: Array<{ value: T; label: string }>,
    current: T,
    onPick: (value: T) => void,
  ): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'ct-field-row';
    row.style.gap = '6px';
    options.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'craftools-pill' + (o.value === current ? ' active' : '');
      b.style.cssText = 'flex:1; justify-content:center; padding:7px 8px;';
      b.textContent = o.label;
      b.addEventListener('click', () => onPick(o.value));
      row.appendChild(b);
    });
    return row;
  };

  // ── No key yet ──────────────────────────────────────────────────────────

  if (!configured.length) {
    const box = document.createElement('div');
    box.className = 'ct-field ct-field--block';
    box.style.cssText = 'border:1px dashed var(--border); border-radius:8px; padding:10px; gap:8px;';
    box.innerHTML = `
      <div style="font-size:12px; font-weight:700;">${t('noKeyTitle')}</div>
      <div style="font-size:11px; color:var(--text-muted); line-height:1.45;">${t('noKeyHint')}</div>`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'craftools-topbtn';
    open.style.cssText = 'justify-content:center; gap:6px;';
    open.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">settings</span>${t('openSettings')}`;
    // The sidebar's own Settings entry does everything (opens the panel, marks the tool active).
    open.addEventListener('click', () => document.querySelector<HTMLElement>('[data-tool="settings"], #pwa-sidebar-settings')?.click());
    box.appendChild(open);
    wrap.appendChild(box);
  }

  // ── Controls ────────────────────────────────────────────────────────────

  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex; flex-direction:column; gap:10px;';
  wrap.appendChild(controls);

  const status = document.createElement('div');
  status.style.cssText = 'font-size:11px; color:var(--text-muted); min-height:14px;';

  const estimate = document.createElement('div');
  estimate.style.cssText = 'font-size:11px; color:var(--text-secondary); line-height:1.4;';

  const generateBtn = document.createElement('button');
  generateBtn.type = 'button';
  generateBtn.className = 'craftools-topbtn';
  generateBtn.style.cssText = 'width:100%; justify-content:center; gap:6px; background:var(--accent, #f97316); color:#fff; border:none; font-weight:700;';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'craftools-pill';
  cancelBtn.style.cssText = 'width:100%; justify-content:center; display:none;';
  cancelBtn.textContent = t('cancel');
  cancelBtn.addEventListener('click', () => abort?.abort());

  const resultBox = document.createElement('div');
  wrap.append(estimate, generateBtn, cancelBtn, status, resultBox);

  const promptInput = document.createElement('textarea');
  promptInput.className = 'craftools-input';
  promptInput.rows = 2;
  promptInput.style.cssText = 'width:100%; resize:vertical; box-sizing:border-box;';

  const customW = document.createElement('input');
  const customH = document.createElement('input');

  // ── Derived values ──────────────────────────────────────────────────────

  const targetAspect = (): number => {
    if (remembered.ratio === 'frame') return host.getFrameAspect();
    if (remembered.ratio === 'custom') return Math.max(0.1, remembered.customW) / Math.max(0.1, remembered.customH);
    return RATIOS.find(r => r.value === remembered.ratio)?.aspect ?? 1;
  };

  let photoPixels = 0;
  loadImage(host.getSrc()).then(img => {
    photoPixels = img.naturalWidth * img.naturalHeight;
    refreshEstimate();
  }).catch(() => { /* the placeholder has no useful size */ });

  const refreshEstimate = (): void => {
    const provider = remembered.provider as AiProviderId;
    const model = AiPricing.model(provider);
    // Output size guess: an expanded canvas is ~1.5 MP; an enhance is the photo x scale squared.
    const megapixels = remembered.action === 'expand'
      ? 1.5
      : Math.min(25, Math.max(1, photoPixels * remembered.scale * remembered.scale / 1e6));
    const cost = AiPricing.preview(provider, model, remembered.action, { imageSize: remembered.imageSize, outputMegapixels: megapixels });
    estimate.innerHTML = `<strong>${t('estimate').replace('{cost}', `~${describeCost(cost)}`)}</strong><br>
      <span style="color:var(--text-muted);">${t('estimateNote')}</span>`;
  };

  // ── (Re)build the controls ──────────────────────────────────────────────

  const rebuild = (): void => {
    controls.innerHTML = '';

    controls.appendChild(pills<AiAction>(
      [{ value: 'expand', label: t('tabExpand') }, { value: 'enhance', label: t('tabEnhance') }],
      remembered.action,
      value => { remembered.action = value; rebuild(); },
    ));

    // Provider
    const providerSelect = document.createElement('select');
    providerSelect.className = 'craftools-select';
    PROVIDERS.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      const has = AiKeyStore.has(p.id);
      opt.textContent = has ? p.label : `${p.label} (${t('providerNoKey')})`;
      opt.disabled = !has;
      opt.selected = p.id === remembered.provider;
      providerSelect.appendChild(opt);
    });
    providerSelect.addEventListener('change', () => {
      remembered.provider = providerSelect.value as AiProviderId;
      rebuild();
    });
    controls.appendChild(field(t('provider'), providerSelect));

    if (remembered.action === 'expand') buildExpandOptions(); else buildEnhanceOptions();

    // Gemini picks its own output resolution.
    if (remembered.provider === 'gemini') {
      const size = pills<'1K' | '2K' | '4K'>(
        (['1K', '2K', '4K'] as const).map(v => ({ value: v, label: v })),
        remembered.imageSize,
        value => { remembered.imageSize = value; rebuild(); },
      );
      controls.appendChild(field(t('outputSize'), size));
    }

    promptInput.placeholder = remembered.action === 'expand' ? t('promptPlaceholderExpand') : t('promptPlaceholderEnhance');
    controls.appendChild(field(t('promptLabel'), promptInput));

    generateBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">auto_awesome</span>${t('generate')}`;
    generateBtn.disabled = !configured.length;
    generateBtn.style.opacity = configured.length ? '1' : '.5';

    refreshEstimate();
  };

  const buildExpandOptions = (): void => {
    const ratio = document.createElement('select');
    ratio.className = 'craftools-select';
    const choices = [
      { value: 'frame', label: t('ratioBox') },
      ...RATIOS.map(r => ({ value: r.value, label: r.label })),
      { value: 'custom', label: t('ratioCustom') },
    ];
    choices.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.value;
      opt.textContent = c.label;
      opt.selected = c.value === remembered.ratio;
      ratio.appendChild(opt);
    });
    ratio.addEventListener('change', () => { remembered.ratio = ratio.value; rebuild(); });
    controls.appendChild(field(t('expandRatio'), ratio));

    if (remembered.ratio === 'custom') {
      const row = document.createElement('div');
      row.className = 'ct-field-row';
      row.style.gap = '6px';
      [customW, customH].forEach((input, i) => {
        input.type = 'number';
        input.min = '1';
        input.max = '99';
        input.className = 'craftools-input';
        input.style.width = '64px';
        input.value = String(i === 0 ? remembered.customW : remembered.customH);
        input.oninput = () => {
          remembered.customW = Number(customW.value) || 1;
          remembered.customH = Number(customH.value) || 1;
          refreshEstimate();
        };
      });
      const colon = document.createElement('span');
      colon.textContent = ':';
      row.append(customW, colon, customH);
      controls.appendChild(row);
    }

    // Where the original photo sits in the bigger canvas.
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid; grid-template-columns:repeat(3, 28px); gap:4px;';
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        const on = remembered.anchor.x === col / 2 && remembered.anchor.y === row / 2;
        cell.style.cssText = `width:28px; height:28px; border-radius:5px; cursor:pointer; border:1px solid var(--border);
          background:${on ? 'var(--accent, #f97316)' : 'var(--bg-input)'};`;
        cell.addEventListener('click', () => { remembered.anchor = { x: col / 2, y: row / 2 }; rebuild(); });
        grid.appendChild(cell);
      }
    }
    controls.appendChild(field(t('anchor'), grid));

    if (host.canResizeFrame() && remembered.ratio !== 'frame') {
      const label = document.createElement('label');
      label.style.cssText = 'display:flex; align-items:center; gap:8px; font-size:12px; cursor:pointer;';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = remembered.fitFrame;
      check.addEventListener('change', () => { remembered.fitFrame = check.checked; });
      label.append(check, document.createTextNode(t('fitFrame')));
      controls.appendChild(label);
    }
  };

  const buildEnhanceOptions = (): void => {
    controls.appendChild(field(t('scale'), pills<2 | 4>(
      [{ value: 2, label: '2×' }, { value: 4, label: '4×' }],
      remembered.scale,
      value => { remembered.scale = value; rebuild(); },
    )));
  };

  // ── Generate ────────────────────────────────────────────────────────────

  const setBusy = (busy: boolean): void => {
    generateBtn.disabled = busy || !configured.length;
    generateBtn.style.opacity = generateBtn.disabled ? '.5' : '1';
    cancelBtn.style.display = busy ? 'flex' : 'none';
    if (busy) {
      generateBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">hourglass_top</span>${t('generating')}`;
    } else {
      generateBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:16px;">auto_awesome</span>${t('generate')}`;
    }
  };

  generateBtn.addEventListener('click', async () => {
    if (!host.hasPhoto()) {
      Notify.toast(t('errNoPhoto'), 'warning');
      return;
    }

    abort = new AbortController();
    setBusy(true);
    status.textContent = '';
    discard();

    try {
      const { record, saved } = await AiService.run({
        action: remembered.action,
        provider: remembered.provider as AiProviderId,
        src: host.getSrc(),
        prompt: promptInput.value.trim(),
        targetAspect: targetAspect(),
        anchor: remembered.anchor,
        scale: remembered.scale,
        imageSize: remembered.imageSize,
        signal: abort.signal,
        onStatus: message => { status.textContent = message; },
      });
      status.textContent = '';
      showResult(record);
      if (!saved) Notify.toast(t('notSaved'), 'warning', 8000);
    } catch (err) {
      status.textContent = '';
      const message = err instanceof AiError ? err.message : t('errGeneric');
      if (!(err instanceof AiError && abort.signal.aborted)) console.error('[ImageAiPanel]', err);
      Notify.toast(message, abort.signal.aborted ? 'info' : 'error', 8000);
    } finally {
      abort = null;
      setBusy(false);
    }
  });

  // ── Result ──────────────────────────────────────────────────────────────

  function discard(): void {
    result = null;
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = '';
    resultBox.innerHTML = '';
  }

  const applyRecord = async (record: AiImageRecord): Promise<void> => {
    const src = await blobToDataUrl(record.blob);
    const aspect = record.width / record.height;
    const reshape = record.action === 'expand' && host.canResizeFrame() && remembered.ratio !== 'frame' && remembered.fitFrame;
    host.apply(src, { aspect, resizeFrame: reshape });
    Notify.toast(t('applied'), 'success');
  };

  function showResult(record: AiImageRecord): void {
    result = record;
    resultUrl = URL.createObjectURL(record.blob);

    const tokens = record.usage.inputTokens !== undefined || record.usage.outputTokens !== undefined
      ? `${t('tokens').replace('{input}', String(record.usage.inputTokens ?? 0)).replace('{output}', String(record.usage.outputTokens ?? 0))}<br>`
      : '';

    resultBox.className = 'ct-field ct-field--block';
    resultBox.style.cssText = 'gap:8px; border:1px solid var(--border); border-radius:8px; padding:8px;';
    resultBox.innerHTML = `
      <div style="font-size:11px; font-weight:700;">${t('resultTitle')} · ${record.width}×${record.height}</div>
      <img src="${resultUrl}" alt="" style="width:100%; max-height:220px; object-fit:contain; border-radius:6px; background:var(--bg-input);">
      <div style="font-size:11px; color:var(--text-secondary); line-height:1.5;">${tokens}${t('cost').replace('{cost}', describeCost(record.cost))}</div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;"></div>`;
    const actions = resultBox.lastElementChild as HTMLElement;

    const add = (label: string, icon: string, onClick: () => void, primary = false): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'craftools-pill';
      b.style.cssText = `font-size:11px; padding:7px 10px; gap:4px; ${primary ? 'background:var(--accent, #f97316); color:#fff; border-color:transparent;' : ''}`;
      b.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px;">${icon}</span>${label}`;
      b.addEventListener('click', onClick);
      actions.appendChild(b);
    };

    add(t('apply'), 'check', () => { void applyRecord(record).then(discard); }, true);
    add(t('download'), 'download', () => download(record));
    add(t('discard'), 'close', discard);
  }

  // ── Library ─────────────────────────────────────────────────────────────

  const libraryTitle = document.createElement('div');
  libraryTitle.className = 'ct-sublabel';
  libraryTitle.innerHTML = `<span class="material-symbols-outlined">photo_library</span>${t('libraryTitle')}`;
  wrap.append(libraryTitle, renderAiGallery({ limit: 12, onUse: record => { void applyRecord(record); } }));

  rebuild();
  return wrap;
}
