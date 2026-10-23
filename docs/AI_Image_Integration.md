# AI image integration (expand a photo / improve its quality)

The Image tool - and so every photo of the Album - has an **AI** tab (and a ctx-bar
button) with two actions:

- **Expandir foto** - grows the photo into another proportion (the frame's own, a
  preset like 4:5 / 9:16, or a custom one), inventing the new area.
- **Melhorar qualidade** - restores and upscales a low-quality photo.

Everything runs **in the browser, with the user's own API keys**. There is no
backend involved.

## Providers

| Provider | Expand | Improve | Billing |
|---|---|---|---|
| Google Gemini (`generateContent`, falls back to the Interactions API) | photo + gray margins + prompt | photo + prompt | per token (reported in `usageMetadata`) |
| OpenAI GPT Image (`/v1/images/edits`) | photo on a transparent canvas + mask | photo + prompt | per token (reported in `usage`) |
| Freepik / Magnific (`/v1/ai/image-expand/flux-pro`, `/v1/ai/image-upscaler`) | margins in px per side | creative upscaler 2x/4x | per request, no tokens |

Magnific's calls are asynchronous (a task id that is polled). Its error responses
carry no CORS headers, so the browser reports a rejected key as a network failure -
the message says so.

## Where things live

| What | Where |
|---|---|
| API keys | `localStorage`, key `craftools-ai-keys` (not encrypted, not in AppSettings) |
| Model per provider, price overrides, BRL rates | `localStorage`, key `craftools-ai-settings` |
| Generated images + spend history | IndexedDB `craftools-ai` (`images`, `ledger`) |

The `ledger` is separate from `images` on purpose: deleting images frees space
without erasing what they cost.

## Costs are estimates

`AiPricing.ts` holds the public list prices (editable per model in
Configurações > Inteligência Artificial). The cost of a generation is the usage
the API reported times that table; the "before you run it" figure uses typical
token counts. The Magnific upscaler is priced from output size tiers read off its
documentation; its expand price is a flat guess the user can correct.

## Code map

```
craftools/utils/ai/
  AiTypes.ts        shared types + AiError
  AiKeyStore.ts     the keys
  AiPricing.ts      models, price table, cost estimate, formatting
  AiLibrary.ts      IndexedDB: images + ledger, stats
  AiCanvas.ts       expand planning, canvas/mask drawing, output sizes
  AiService.ts      runs one job: key -> provider -> cost -> library
  AiGallery.ts      the shared image grid
  providers/        GeminiProvider, OpenAiProvider, MagnificProvider, AiHttp
craftools/tools/image/ImageAiPanel.ts       the "AI" tab
craftools/tools/settings/AiSettingsPanel.ts the Settings section
```

Adding a provider = one class implementing `AiProvider`, one entry in
`AiService`'s table and in `AiPricing`.

## Not verified against the live services

The request shapes follow each provider's current documentation, and the full
flow (request building, response parsing, cost, library, applying a result) was
exercised against simulated responses. It has **not** been run with real,
funded keys - the first real generation of each provider is the real test.
