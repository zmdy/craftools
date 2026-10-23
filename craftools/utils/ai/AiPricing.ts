/**
 * AiPricing.ts -- which model each provider uses, and what a call is
 * ESTIMATED to cost.
 *
 * The numbers below are the providers' public list prices at the time this was
 * written. They go stale, so every one of them can be overridden in
 * Configurações > Inteligência Artificial; an override is stored per model and
 * wins over the default. Costs are always shown as estimates: they are the
 * usage the API reported multiplied by this table, not what the provider
 * actually invoiced.
 *
 *  - Gemini / OpenAI bill per token, and report how many they used.
 *  - Magnific (Freepik) bills per request, by size; it reports no tokens.
 */

import type { AiAction, AiCost, AiCurrency, AiModelInfo, AiProviderId, AiUsage } from './AiTypes.js';

/** A price entry. Per-token prices are per 1,000,000 tokens. */
export interface AiPrice {
  inputPerM?: number;
  /** Image input, when billed apart from text input (OpenAI). Falls back to `inputPerM`. */
  imageInputPerM?: number;
  outputPerM?: number;
  /** Flat price per request (Magnific expand). */
  perCall?: number;
}

export const PROVIDER_CURRENCY: Record<AiProviderId, AiCurrency> = {
  gemini: 'USD',
  openai: 'USD',
  magnific: 'EUR',
};

export const PROVIDER_MODELS: Record<AiProviderId, AiModelInfo[]> = {
  gemini: [
    { id: 'gemini-nano-banana-2.1',      label: 'Nano Banana 2.1' },
    { id: 'gemini-3.1-flash-image',      label: 'Gemini 3.1 Flash Image' },
    { id: 'gemini-3.1-flash-lite-image', label: 'Gemini 3.1 Flash-Lite Image' },
    { id: 'gemini-3-pro-image',          label: 'Gemini 3 Pro Image' },
    { id: 'gemini-2.5-flash-image',      label: 'Gemini 2.5 Flash Image (descontinuado)' },
  ],
  openai: [
    { id: 'gpt-image-2.5-flare',    label: 'GPT Image 2.5 Flare (rápido)' },
    { id: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 Sunburst (precisão)' },
    { id: 'gpt-image-1',            label: 'GPT Image 1' },
  ],
  // One service, two endpoints -- priced per action rather than per model.
  magnific: [
    { id: 'magnific', label: 'Magnific (Freepik)' },
  ],
};

export const DEFAULT_MODEL: Record<AiProviderId, string> = {
  gemini: 'gemini-nano-banana-2.1',
  openai: 'gpt-image-2.5-flare',
  magnific: 'magnific',
};

const DEFAULT_PRICES: Record<string, AiPrice> = {
  'gemini-nano-banana-2.1':      { inputPerM: 1.50, outputPerM: 30 },
  'gemini-3.1-flash-image':      { inputPerM: 0.50, outputPerM: 60 },
  'gemini-3.1-flash-lite-image': { inputPerM: 0.25, outputPerM: 30 },
  'gemini-3-pro-image':          { inputPerM: 2.00, outputPerM: 120 },
  'gemini-2.5-flash-image':      { inputPerM: 0.30, outputPerM: 30 },

  'gpt-image-2.5-flare':    { inputPerM: 5, imageInputPerM: 8,  outputPerM: 30 },
  'gpt-image-2.5-sunburst': { inputPerM: 5, imageInputPerM: 8,  outputPerM: 30 },
  'gpt-image-1':            { inputPerM: 5, imageInputPerM: 10, outputPerM: 40 },

  // Magnific: the upscaler is priced by output size (see upscalerEur()); the
  // expand endpoint's price is not published in a form we can compute from,
  // so it is a flat per-request guess the user can correct.
  'magnific:expand': { perCall: 0.10 },
};

/** Approximate output tokens per generated image, for the "before you run it" preview. */
const GEMINI_OUTPUT_TOKENS: Record<'1K' | '2K' | '4K', number> = { '1K': 1120, '2K': 1680, '4K': 3780 };

const SETTINGS_KEY = 'craftools-ai-settings';

interface StoredSettings {
  models?: Partial<Record<AiProviderId, string>>;
  prices?: Record<string, AiPrice>;
  /** 1 USD / 1 EUR in BRL, to show a converted figure next to the original. 0/absent = off. */
  fx?: { USD?: number; EUR?: number };
}

function readSettings(): StoredSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as StoredSettings : {};
  } catch {
    return {};
  }
}

function writeSettings(next: StoredSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch (err) {
    console.error('[AiPricing] could not save the AI settings:', err);
  }
}

/** The price-table key for a provider/model/action. */
function priceKey(provider: AiProviderId, model: string, action: AiAction): string {
  return provider === 'magnific' ? `magnific:${action}` : model;
}

/**
 * Output of the Magnific creative upscaler costs by output size. The tiers are
 * read off the examples in its documentation (1.2MP -> 0.10, 4.9MP -> 0.20,
 * 14.7MP -> 0.40, 19.7MP -> 0.50), so this is an approximation between them.
 */
function upscalerEur(outputMegapixels: number): number {
  if (outputMegapixels <= 4.2) return 0.10;
  if (outputMegapixels <= 9) return 0.20;
  if (outputMegapixels <= 15) return 0.40;
  return 0.50;
}

export const AiPricing = {
  // ── Selected model ──────────────────────────────────────────────────────

  model(provider: AiProviderId): string {
    return readSettings().models?.[provider] || DEFAULT_MODEL[provider];
  },

  setModel(provider: AiProviderId, model: string): void {
    const s = readSettings();
    writeSettings({ ...s, models: { ...s.models, [provider]: model.trim() || DEFAULT_MODEL[provider] } });
  },

  // ── Price table ─────────────────────────────────────────────────────────

  defaultPrice(provider: AiProviderId, model: string, action: AiAction): AiPrice {
    return DEFAULT_PRICES[priceKey(provider, model, action)] ?? {};
  },

  /** Default merged with the user's override. */
  price(provider: AiProviderId, model: string, action: AiAction): AiPrice {
    const key = priceKey(provider, model, action);
    return { ...(DEFAULT_PRICES[key] ?? {}), ...(readSettings().prices?.[key] ?? {}) };
  },

  /** Saves an override (a field left out keeps its default). */
  setPrice(provider: AiProviderId, model: string, action: AiAction, patch: AiPrice): void {
    const s = readSettings();
    const key = priceKey(provider, model, action);
    writeSettings({ ...s, prices: { ...s.prices, [key]: { ...(s.prices?.[key] ?? {}), ...patch } } });
  },

  resetPrice(provider: AiProviderId, model: string, action: AiAction): void {
    const s = readSettings();
    const prices = { ...(s.prices ?? {}) };
    delete prices[priceKey(provider, model, action)];
    writeSettings({ ...s, prices });
  },

  // ── Currency conversion ─────────────────────────────────────────────────

  fx(): { USD: number; EUR: number } {
    const fx = readSettings().fx ?? {};
    return { USD: Number(fx.USD) || 0, EUR: Number(fx.EUR) || 0 };
  },

  setFx(fx: { USD?: number; EUR?: number }): void {
    const s = readSettings();
    writeSettings({ ...s, fx: { ...s.fx, ...fx } });
  },

  /** `amount` in BRL if a rate is set for its currency, else null. */
  toBrl(cost: AiCost): number | null {
    const rate = AiPricing.fx()[cost.currency];
    return rate > 0 ? cost.amount * rate : null;
  },

  // ── Cost ────────────────────────────────────────────────────────────────

  /**
   * What a finished call cost, from the usage the API reported.
   * `outputMegapixels` is only used by the Magnific upscaler.
   */
  cost(provider: AiProviderId, model: string, action: AiAction, usage: AiUsage, outputMegapixels = 0): AiCost {
    const currency = PROVIDER_CURRENCY[provider];

    if (provider === 'magnific') {
      const price = AiPricing.price(provider, model, action);
      const amount = action === 'enhance' && price.perCall === undefined
        ? upscalerEur(outputMegapixels)
        : (price.perCall ?? 0);
      return { amount, currency };
    }

    const price = AiPricing.price(provider, model, action);
    const input  = usage.inputTokens ?? 0;
    const image  = Math.min(usage.imageInputTokens ?? 0, input);
    const textIn = input - image;

    const amount =
      textIn * (price.inputPerM ?? 0) / 1e6 +
      image  * (price.imageInputPerM ?? price.inputPerM ?? 0) / 1e6 +
      (usage.outputTokens ?? 0) * (price.outputPerM ?? 0) / 1e6;

    return { amount, currency };
  },

  /**
   * A rough figure to show BEFORE running, from typical token counts -- the
   * real number comes from the API's own usage afterwards.
   */
  preview(
    provider: AiProviderId,
    model: string,
    action: AiAction,
    opts: { imageSize: '1K' | '2K' | '4K'; outputMegapixels: number },
  ): AiCost {
    const currency = PROVIDER_CURRENCY[provider];

    if (provider === 'gemini') {
      return AiPricing.cost(provider, model, action, {
        inputTokens: 700,
        outputTokens: GEMINI_OUTPUT_TOKENS[opts.imageSize],
      });
    }

    if (provider === 'openai') {
      // High quality costs ~4,200 output tokens for a 1 MP image, scaling with area.
      return AiPricing.cost(provider, model, action, {
        inputTokens: 1100,
        imageInputTokens: 1000,
        outputTokens: Math.round(4200 * Math.max(0.5, opts.outputMegapixels)),
      });
    }

    return { ...AiPricing.cost(provider, model, action, {}, opts.outputMegapixels), currency };
  },
};

/** "US$ 0,041" / "€ 0,20" -- small amounts keep their significant digits. */
export function formatCost(cost: AiCost): string {
  const symbol = cost.currency === 'USD' ? 'US$' : '€';
  const digits = cost.amount > 0 && cost.amount < 0.1 ? 4 : 2;
  return `${symbol} ${cost.amount.toFixed(digits).replace('.', ',')}`;
}

export function formatBrl(amount: number): string {
  return `R$ ${amount.toFixed(amount > 0 && amount < 0.1 ? 3 : 2).replace('.', ',')}`;
}

/** "US$ 0,041" plus the BRL figure in parentheses when a rate is set. */
export function describeCost(cost: AiCost): string {
  const brl = AiPricing.toBrl(cost);
  return brl === null ? formatCost(cost) : `${formatCost(cost)} (≈ ${formatBrl(brl)})`;
}
