/**
 * AiTypes.ts -- shared types of the AI image features (expand a photo /
 * improve its quality) and the providers that run them.
 *
 * Everything under utils/ai/ runs in the browser: the user's own API keys are
 * kept in this browser (AiKeyStore.ts), calls go straight to each provider,
 * and what comes back -- the generated images and what each one cost -- is
 * kept in this browser too (AiLibrary.ts).
 */

export type AiProviderId = 'gemini' | 'openai' | 'magnific';

export type AiAction = 'expand' | 'enhance';

export type AiCurrency = 'USD' | 'EUR';

/** What the provider reports it consumed. Providers that bill per call (Magnific) leave it empty. */
export interface AiUsage {
  /** Text + image input, in total. */
  inputTokens?: number;
  /** The share of `inputTokens` that was image (OpenAI bills it at its own rate). */
  imageInputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

/** An ESTIMATE: computed from the usage the API returned and the price table in AiPricing.ts. */
export interface AiCost {
  amount: number;
  currency: AiCurrency;
}

export interface AiModelInfo {
  id: string;
  label: string;
}

/** Where the original photo sits inside the expanded canvas: 0 = left/top, 0.5 = centered, 1 = right/bottom. */
export interface AiAnchor {
  x: number;
  y: number;
}

export interface AiContext {
  apiKey: string;
  model: string;
  signal?: AbortSignal;
  /** Human-readable progress ("Waiting for the result..."). */
  onStatus?: (message: string) => void;
}

export interface AiExpandInput {
  image: HTMLImageElement;
  /** width / height the expanded photo should end up with. */
  targetAspect: number;
  anchor: AiAnchor;
  /** Extra instruction from the user (what to continue into the new area). */
  prompt: string;
  /** Gemini only. */
  imageSize: '1K' | '2K' | '4K';
}

export interface AiEnhanceInput {
  image: HTMLImageElement;
  /** 2 or 4 -- how much bigger the result should be (providers that cannot choose pick their own size). */
  scale: 2 | 4;
  prompt: string;
  /** Gemini only. */
  imageSize: '1K' | '2K' | '4K';
}

export interface AiRawResult {
  blob: Blob;
  width: number;
  height: number;
  usage: AiUsage;
}

export interface AiProvider {
  readonly id: AiProviderId;
  readonly label: string;
  readonly models: AiModelInfo[];

  expand(ctx: AiContext, input: AiExpandInput): Promise<AiRawResult>;
  enhance(ctx: AiContext, input: AiEnhanceInput): Promise<AiRawResult>;

  /** Cheap check that the key is accepted (no image is generated). Throws AiError if not. */
  validateKey?(apiKey: string, signal?: AbortSignal): Promise<void>;
}

/** An error whose message is meant to be shown to the user as is. */
export class AiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'AiError';
  }
}

/** One finished generation, as stored in the library. */
export interface AiImageRecord {
  id: string;
  createdAt: number;
  provider: AiProviderId;
  model: string;
  action: AiAction;
  prompt: string;
  width: number;
  height: number;
  mime: string;
  blob: Blob;
  /** Small data URL for the gallery. */
  thumb: string;
  usage: AiUsage;
  cost: AiCost;
}

/** One line of the spend history -- kept even after its image is deleted. */
export interface AiLedgerEntry {
  id: string;
  createdAt: number;
  provider: AiProviderId;
  model: string;
  action: AiAction;
  usage: AiUsage;
  cost: AiCost;
  /** The library image it produced (may no longer exist). */
  imageId: string;
}
