/**
 * AiSettingsPanel.ts -- the "Inteligência Artificial" section of the
 * Settings panel: the API keys (Gemini / OpenAI / Freepik-Magnific), which
 * model each one uses, the price table the cost estimates are computed from,
 * the running total of what has been spent, and the library of generated
 * images.
 *
 * Plain DOM, built with the same classes the schema-driven panels use
 * (.ct-field, .ct-sublabel, .craftools-input/-select/-pill) so it reads as one
 * more Settings section. Everything is saved the moment it is changed.
 */

import { I18n } from '../../settings/Translations.js';
import { PanelUI } from '../../utils/PanelUI.js';
import { Notify } from '../../utils/Notify.js';
import { AiKeyStore } from '../../utils/ai/AiKeyStore.js';
import { AiPricing, PROVIDER_MODELS, describeCost } from '../../utils/ai/AiPricing.js';
import { AI_LIBRARY_EVENT, AiLibrary, type AiPeriodStats } from '../../utils/ai/AiLibrary.js';
import { AiService } from '../../utils/ai/AiService.js';
import { renderAiGallery } from '../../utils/ai/AiGallery.js';
import { AiError, type AiCost, type AiProviderId } from '../../utils/ai/AiTypes.js';
import '../../utils/ai/AiTool_Translations.js';

const t = (key: string): string => I18n.t('aiTool.' + key);

const PROVIDERS: Array<{ id: AiProviderId; name: string; keyHelp: string }> = [
  { id: 'gemini',   name: 'Google Gemini',      keyHelp: 'aistudio.google.com/apikey' },
  { id: 'openai',   name: 'OpenAI (GPT Image)', keyHelp: 'platform.openai.com/api-keys' },
  { id: 'magnific', name: 'Freepik / Magnific', keyHelp: 'magnific.com/developers' },
];

const CUSTOM_MODEL = '__custom__';

// ── Small DOM helpers ───────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text) node.textContent = text;
  return node;
}

/** `.ct-sublabel` group header, same as the other Settings sections. */
function sublabel(icon: string, label: string): HTMLElement {
  const node = el('div');
  node.className = 'ct-sublabel';
  node.innerHTML = `<span class="material-symbols-outlined">${icon}</span>`;
  node.appendChild(document.createTextNode(label));
  return node;
}

function row(label: string, control: HTMLElement): HTMLElement {
  const node = el('div');
  node.className = 'ct-field';
  const l = el('span');
  l.className = 'craftools-label';
  l.textContent = label;
  node.append(l, control);
  return node;
}

function block(...children: HTMLElement[]): HTMLElement {
  const node = el('div');
  node.className = 'ct-field ct-field--block';
  node.append(...children);
  return node;
}

function pill(label: string, onClick: () => void, extra = ''): HTMLButtonElement {
  const b = el('button', `justify-content:center; font-size:11px; padding:6px 10px; ${extra}`);
  b.type = 'button';
  b.className = 'craftools-pill';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function numberInput(value: number | undefined, placeholder = ''): HTMLInputElement {
  const input = el('input', 'width:90px;');
  input.type = 'number';
  input.min = '0';
  input.step = '0.01';
  input.className = 'craftools-input';
  input.placeholder = placeholder;
  if (value !== undefined) input.value = String(value);
  return input;
}

const MODEL_PLAIN = (id: AiProviderId, model: string): boolean => PROVIDER_MODELS[id].some(m => m.id === model);

// ── Sections ────────────────────────────────────────────────────────────────

/** One provider: key (save / test / remove), model, and the prices behind its estimates. */
function providerBlock(provider: { id: AiProviderId; name: string; keyHelp: string }, refresh: () => void): HTMLElement {
  const id = provider.id;
  const wrap = el('div');

  // Key ─────────────────────────────────────────────────────────────────────
  const has = AiKeyStore.has(id);
  const head = sublabel('key', provider.name);
  const badge = el('span', `margin-left:auto; font-size:10px; font-weight:600; text-transform:none; letter-spacing:normal; color:${has ? 'var(--success, #16a34a)' : 'var(--text-muted)'};`,
    has ? `${t('keyConfigured')} ${AiKeyStore.mask(id)}` : t('keyMissing'));
  head.appendChild(badge);
  wrap.appendChild(head);

  const input = el('input', 'flex:1; min-width:0;');
  input.type = 'password';
  input.className = 'craftools-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = t('keyPlaceholder');

  const eye = el('button', 'padding:4px 8px;');
  eye.type = 'button';
  eye.className = 'craftools-pill';
  eye.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px;">visibility</span>';
  eye.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; });

  const inputRow = el('div', 'display:flex; gap:6px; width:100%;');
  inputRow.append(input, eye);

  const hint = el('div', 'font-size:10px; color:var(--text-muted);', provider.keyHelp);

  const save = pill(t('save'), () => {
    if (!input.value.trim()) return;
    AiKeyStore.set(id, input.value);
    Notify.toast(t('keySaved'), 'success');
    refresh();
  });

  const test = pill(t('test'), async () => {
    const key = input.value.trim() || AiKeyStore.get(id);
    if (!key) return;
    const original = test.textContent;
    test.textContent = t('testing');
    test.disabled = true;
    try {
      const checked = await AiService.validateKey(id, key);
      Notify.toast(checked ? t('testOk') : t('testUnavailable'), checked ? 'success' : 'info', 6000);
    } catch (err) {
      Notify.toast(err instanceof AiError ? err.message : t('errGeneric'), 'error', 7000);
    } finally {
      test.textContent = original;
      test.disabled = false;
    }
  });

  const remove = pill(t('remove'), () => {
    AiKeyStore.remove(id);
    Notify.toast(t('keyRemoved'), 'info');
    refresh();
  }, 'color:var(--danger, #dc2626);');
  remove.style.display = has ? '' : 'none';

  const buttons = el('div', 'display:flex; gap:6px; flex-wrap:wrap;');
  buttons.append(save, test, remove);

  wrap.appendChild(block(inputRow, hint, buttons));

  // Model ───────────────────────────────────────────────────────────────────
  if (id !== 'magnific') {
    const current = AiPricing.model(id);
    const custom = !MODEL_PLAIN(id, current);

    const select = el('select');
    select.className = 'craftools-select';
    PROVIDER_MODELS[id].forEach(m => {
      const opt = el('option');
      opt.value = m.id;
      opt.textContent = m.label;
      opt.selected = !custom && m.id === current;
      select.appendChild(opt);
    });
    const other = el('option');
    other.value = CUSTOM_MODEL;
    other.textContent = t('modelCustom');
    other.selected = custom;
    select.appendChild(other);

    const customInput = el('input', `width:100%; margin-top:6px; display:${custom ? 'block' : 'none'}; box-sizing:border-box;`);
    customInput.className = 'craftools-input';
    customInput.placeholder = t('modelCustomPlaceholder');
    customInput.value = custom ? current : '';

    select.addEventListener('change', () => {
      if (select.value === CUSTOM_MODEL) {
        customInput.style.display = 'block';
        customInput.focus();
      } else {
        customInput.style.display = 'none';
        AiPricing.setModel(id, select.value);
        refresh();
      }
    });
    customInput.addEventListener('change', () => {
      if (customInput.value.trim()) { AiPricing.setModel(id, customInput.value); refresh(); }
    });

    const modelControl = el('div', 'flex:1; min-width:0;');
    modelControl.append(select, customInput);
    wrap.appendChild(row(t('model'), modelControl));
  }

  wrap.appendChild(priceBlock(id));
  return wrap;
}

/** The editable prices behind one provider's estimates. A field left at its default is not stored as an override. */
function priceBlock(id: AiProviderId): HTMLElement {
  const details = el('details', 'width:100%;');
  details.className = 'ct-field ct-field--block';
  const summary = el('summary', 'cursor:pointer; font-size:11px; font-weight:600; color:var(--text-secondary);', t('pricesTitle'));
  details.appendChild(summary);

  const body = el('div', 'display:flex; flex-direction:column; gap:6px; margin-top:8px;');
  details.appendChild(body);

  const model = AiPricing.model(id);

  if (id === 'magnific') {
    const expand = AiPricing.price(id, model, 'expand');
    const enhance = AiPricing.price(id, model, 'enhance');
    const expandInput = numberInput(expand.perCall);
    const enhanceInput = numberInput(enhance.perCall, 'auto');

    const save = (): void => {
      AiPricing.resetPrice(id, model, 'expand');
      AiPricing.resetPrice(id, model, 'enhance');
      if (expandInput.value !== '') AiPricing.setPrice(id, model, 'expand', { perCall: Number(expandInput.value) });
      if (enhanceInput.value !== '') AiPricing.setPrice(id, model, 'enhance', { perCall: Number(enhanceInput.value) });
    };
    [expandInput, enhanceInput].forEach(i => i.addEventListener('change', save));

    body.append(row(t('priceExpandCall'), expandInput), row(t('priceEnhanceCall'), enhanceInput));
  } else {
    const defaults = AiPricing.defaultPrice(id, model, 'expand');
    const price = AiPricing.price(id, model, 'expand');
    const inputs = {
      inputPerM: numberInput(price.inputPerM),
      imageInputPerM: numberInput(price.imageInputPerM),
      outputPerM: numberInput(price.outputPerM),
    };

    const save = (): void => {
      AiPricing.resetPrice(id, model, 'expand');
      const patch: Record<string, number> = {};
      (Object.keys(inputs) as Array<keyof typeof inputs>).forEach(key => {
        const raw = inputs[key].value;
        if (raw !== '' && Number(raw) !== defaults[key]) patch[key] = Number(raw);
      });
      if (Object.keys(patch).length) AiPricing.setPrice(id, model, 'expand', patch);
    };
    Object.values(inputs).forEach(i => i.addEventListener('change', save));

    body.appendChild(el('div', 'font-size:10px; color:var(--text-muted);', t('pricesUnitTokens')));
    body.append(row(t('priceInput'), inputs.inputPerM));
    if (id === 'openai') body.append(row(t('priceImageInput'), inputs.imageInputPerM));
    body.append(row(t('priceOutput'), inputs.outputPerM));
  }

  const reset = pill(t('priceReset'), () => {
    AiPricing.resetPrice(id, model, 'expand');
    AiPricing.resetPrice(id, model, 'enhance');
    details.replaceWith(priceBlock(id));
  });
  reset.style.alignSelf = 'flex-start';
  body.append(reset, el('div', 'font-size:10px; color:var(--text-muted); line-height:1.4;', t('priceHint')));

  return details;
}

function fxBlock(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(sublabel('currency_exchange', t('fxTitle')));

  const fx = AiPricing.fx();
  const usd = numberInput(fx.USD || undefined, '—');
  const eur = numberInput(fx.EUR || undefined, '—');
  const save = (): void => AiPricing.setFx({ USD: Number(usd.value) || 0, EUR: Number(eur.value) || 0 });
  [usd, eur].forEach(i => i.addEventListener('change', () => { save(); document.dispatchEvent(new CustomEvent(AI_LIBRARY_EVENT)); }));

  wrap.append(row(t('fxUsd'), usd), row(t('fxEur'), eur));
  return wrap;
}

/** Totals for today / this month / ever, and per provider -- refreshed when the library changes. */
function usageBlock(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(sublabel('receipt_long', t('usageTitle')));
  const body = el('div', 'padding:0 12px;');
  wrap.appendChild(body);

  const costText = (stats: AiPeriodStats): string => {
    const parts = (Object.keys(stats.cost) as Array<keyof typeof stats.cost>).map(currency => {
      const cost: AiCost = { amount: stats.cost[currency] ?? 0, currency: currency as AiCost['currency'] };
      return describeCost(cost);
    });
    return parts.join(' + ') || '—';
  };

  const line = (label: string, stats: AiPeriodStats): HTMLElement => {
    const node = el('div', 'display:flex; flex-direction:column; gap:1px; padding:6px 0; border-bottom:1px solid var(--border);');
    node.innerHTML = `
      <div style="display:flex; justify-content:space-between; font-size:12px;">
        <strong>${label}</strong><span>${costText(stats)}</span>
      </div>
      <div style="font-size:10px; color:var(--text-muted);">
        ${t('usageCalls').replace('{n}', String(stats.calls))}${stats.inputTokens || stats.outputTokens
          ? ` · ${t('usageTokens').replace('{input}', stats.inputTokens.toLocaleString()).replace('{output}', stats.outputTokens.toLocaleString())}` : ''}
      </div>`;
    return node;
  };

  const paint = async (): Promise<void> => {
    let stats;
    try {
      stats = await AiLibrary.stats();
    } catch {
      return;
    }
    body.innerHTML = '';
    if (!stats.all.calls) {
      body.appendChild(el('div', 'font-size:11px; color:var(--text-muted); padding:4px 0;', t('usageNone')));
      return;
    }
    body.append(line(t('usageToday'), stats.today), line(t('usageMonth'), stats.month), line(t('usageAll'), stats.all));
    PROVIDERS.forEach(p => {
      if (stats.byProvider[p.id]?.calls) body.appendChild(line(`${p.name}`, stats.byProvider[p.id]));
    });
  };

  const onChange = (): void => {
    if (!wrap.isConnected) { document.removeEventListener(AI_LIBRARY_EVENT, onChange); return; }
    void paint();
  };
  document.addEventListener(AI_LIBRARY_EVENT, onChange);
  void paint();

  const clear = el('div', 'display:flex; gap:6px; flex-wrap:wrap; padding:8px 12px 0;');
  clear.append(
    pill(t('clearLedger'), async () => {
      if (await Notify.confirm(t('confirmClearLedger'), { danger: true, confirmLabel: t('clearLedger') })) {
        await AiLibrary.clearLedger();
        Notify.toast(t('clearedLedger'), 'info');
      }
    }),
    pill(t('clearImages'), async () => {
      if (await Notify.confirm(t('confirmClearImages'), { danger: true, confirmLabel: t('clearImages') })) {
        await AiLibrary.clearImages();
        Notify.toast(t('clearedImages'), 'info');
      }
    }),
  );
  wrap.appendChild(clear);

  return wrap;
}

// ── Entry point ─────────────────────────────────────────────────────────────

/**
 * Appends the AI section to the Settings panel body. `rerender` rebuilds the
 * whole panel (called after something the section's own look depends on
 * changed, e.g. a key was added so its badge must update).
 */
export function renderAiSettingsSection(panelBody: HTMLElement, rerender: () => void): void {
  const content = el('div');

  content.appendChild(block(el('p', 'margin:0; font-size:10px; color:var(--text-secondary); line-height:1.45;', t('keysNotice'))));
  PROVIDERS.forEach(p => content.appendChild(providerBlock(p, rerender)));
  content.appendChild(fxBlock());
  content.appendChild(usageBlock());

  content.appendChild(sublabel('photo_library', t('libraryTitle')));
  const gallery = el('div', 'padding:0 12px;');
  gallery.appendChild(renderAiGallery());
  content.append(gallery, block(el('p', 'margin:0; font-size:10px; color:var(--text-muted); line-height:1.45;', t('storageNote'))));

  const holder = el('div');
  holder.innerHTML = PanelUI.accordion('set-ai', 'auto_awesome', t('settingsTitle'), '', { open: false });
  const section = (holder.firstElementChild || holder) as HTMLElement;
  section.querySelector('.ct-accordion-content')!.appendChild(content);

  panelBody.appendChild(section);
  PanelUI.bindAccordions(panelBody);
}
