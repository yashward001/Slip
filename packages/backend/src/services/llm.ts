import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import type { SizeChart, SizeMeasurements } from '@slip/shared';
import { env, hasLlmCredentials } from '../env.js';

/**
 * LLM size-chart parser — the tier-3 fallback.
 *
 * Runs when `resolveAdapter()` returns null (a retailer nobody has written an
 * adapter for) or when a matched adapter's chart lookup comes back empty. The
 * content script ships the HTML it believes holds the chart; this turns it into
 * a normalised `SizeChart`.
 *
 * ## The rule this module exists to respect
 *
 * **It returns `null` rather than inventing a chart.** That sounds obvious and
 * is exactly what the stub got wrong: it returned a hardcoded t-shirt chart
 * labelled `source: 'llm-fallback'` with `confidence: 0.5`, so a jeans page at
 * an unsupported retailer produced fit verdicts computed against a completely
 * unrelated garment. Every guard elsewhere in this project — basis handling,
 * confidence penalties, caveats — exists to prevent confidently wrong verdicts,
 * and a route that fabricates its input defeats all of them at once.
 *
 * So: no key configured → null. Nothing chart-like in the HTML → null. Model
 * unsure → low confidence, and the fit engine discounts it further.
 */

export interface ParseSizeChartInput {
  html: string;
  productUrl: string;
  garmentTypeHint?: string;
}

export interface ParseSizeChartResult {
  sizeChart: SizeChart | null;
  /** 0–1. Low confidence surfaces in the UI rather than being trusted. */
  confidence: number;
  /** Why there is no chart, when there isn't one. Diagnostic. */
  reason?: string;
}

/** True when an LLM key is configured. */
export function isConfigured(): boolean {
  return hasLlmCredentials;
}

let client: Anthropic | null = null;

function getClient(): Anthropic {
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY! });
  return client;
}

// ---------------------------------------------------------------------------
// HTML reduction
// ---------------------------------------------------------------------------

/**
 * Strip a product page down to the text and table structure a chart lives in.
 *
 * Raw PDP HTML is mostly `<script>` — inline JSON, analytics, framework
 * hydration payloads. Sending it whole would blow both the context window and
 * the bill on content that cannot contain a size chart.
 *
 * Table structure is preserved as delimiters rather than discarded, because a
 * size chart *is* a table: losing the row and cell boundaries would leave a
 * run of numbers with no way to tell which size they belong to.
 */
export function reduceHtml(html: string, maxChars = 24_000): string {
  const text = html
    // Anything that cannot hold a visible chart.
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    // Keep the grid shape the numbers hang off.
    .replace(/<\/(tr|p|div|li|h[1-6])>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    // Entities a chart actually uses.
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

  if (text.length <= maxChars) return text;

  /**
   * Over budget: keep the regions that mention sizing rather than the first N
   * characters. A chart is usually well below the fold, so a naive head-slice
   * is the one truncation guaranteed to cut it off.
   */
  const lines = text.split('\n');
  /**
   * Word-bounded on purpose. Without `\b`, "hip" matches inside "shipping" —
   * so a page footer full of "Free shipping" scores as interesting and eats
   * the entire budget before the reduction ever reaches the chart.
   */
  const interesting =
    /\b(sizes?|sizing|chest|bust|waist|hips?|inseam|length|shoulder|sleeve|cm|in|inch(es)?)\b|"/i;

  const kept: string[] = [];
  let budget = maxChars;

  for (let i = 0; i < lines.length && budget > 0; i++) {
    const line = lines[i]!;
    // Keep a little context either side — headers name the units.
    const nearInteresting =
      interesting.test(line) ||
      interesting.test(lines[i - 1] ?? '') ||
      interesting.test(lines[i + 1] ?? '');

    if (nearInteresting) {
      kept.push(line);
      budget -= line.length + 1;
    }
  }

  return kept.join('\n').slice(0, maxChars);
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

/**
 * The response schema.
 *
 * `basis` and `unit` are required and have no default, so the model must make
 * an explicit call rather than letting an omission quietly become a guess.
 * `'unknown'` is a first-class option precisely so it can say it doesn't know.
 */
const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    found: {
      type: 'boolean',
      description: 'Whether the page actually contains a per-size measurement table.',
    },
    reason: {
      type: 'string',
      description: 'If found is false, one short sentence saying why.',
    },
    garmentType: { type: 'string', enum: ['top', 'bottom', 'dress', 'outerwear', 'unknown'] },
    unit: {
      type: 'string',
      enum: ['cm', 'in'],
      description: 'The unit the numbers are published in. Do not convert.',
    },
    basis: {
      type: 'string',
      enum: ['body', 'garment', 'unknown'],
      description:
        "'body' if the chart states the wearer's measurements, 'garment' if it states the garment measured flat, 'unknown' if the page does not say. Never guess from the numbers.",
    },
    confidence: {
      type: 'number',
      description: '0-1, how sure you are the extraction is correct.',
    },
    sizes: {
      type: 'array',
      description: 'One entry per size row.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'The size label exactly as written.' },
          chest: { type: 'number' },
          waist: { type: 'number' },
          hip: { type: 'number' },
          shoulder: { type: 'number' },
          length: { type: 'number' },
          inseam: { type: 'number' },
          sleeve: { type: 'number' },
        },
        required: ['label'],
        additionalProperties: false,
      },
    },
  },
  required: ['found', 'garmentType', 'unit', 'basis', 'confidence', 'sizes'],
  additionalProperties: false,
} as const;

interface ExtractionOutput {
  found: boolean;
  reason?: string;
  garmentType: SizeChart['garmentType'];
  unit: SizeChart['unit'];
  basis: SizeChart['basis'];
  confidence: number;
  sizes: Array<{ label: string } & Partial<Record<keyof SizeMeasurements, number>>>;
}

const SYSTEM_PROMPT = `You extract clothing size charts from retailer product pages.

The text you receive is a stripped-down product page. Find the per-size measurement table, if there is one, and report it.

Two things matter more than completeness:

1. Say when there is no chart. Many pages have none, or only a size *selector* (S, M, L with no measurements). Those are not size charts. Set found to false rather than assembling something from unrelated numbers on the page.

2. Never guess the measurement basis. A chart either states the body measurements a size is cut to fit, or the garment measured flat. Pages usually say which — "measure your waist at the narrowest point" is a body chart, "garment measurements, laid flat" is a garment chart. If the page does not say, report 'unknown'. Do not infer it from how large the numbers look: getting this wrong inverts every fit verdict downstream, and 'unknown' is handled safely.

Report numbers in the unit the page publishes. Do not convert. If a page gives both cm and inches, use cm.

Omit any measurement a row does not give. Do not interpolate a missing value from neighbouring sizes.`;

/**
 * Extract a size chart from product-page HTML.
 *
 * Returns `{sizeChart: null}` rather than throwing when the LLM is
 * unconfigured or the page has no chart — both are ordinary outcomes on the
 * tier-3 path, not errors.
 */
export async function parseSizeChartFromHtml(
  input: ParseSizeChartInput,
): Promise<ParseSizeChartResult> {
  if (!isConfigured()) {
    return {
      sizeChart: null,
      confidence: 0,
      reason: 'ANTHROPIC_API_KEY is not set; the size-chart fallback is unavailable.',
    };
  }

  const cacheKey = cacheKeyFor(input);
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const text = reduceHtml(input.html);

  // Nothing survived reduction — no point spending a call.
  if (text.length < 40) {
    return { sizeChart: null, confidence: 0, reason: 'No readable text in the supplied HTML.' };
  }

  const hint = input.garmentTypeHint
    ? `\n\nThe page suggests this is a: ${input.garmentTypeHint}`
    : '';

  const response = await getClient().messages.create({
    model: env.LLM_MODEL,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    output_config: { format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    messages: [
      {
        role: 'user',
        content: `Product page: ${input.productUrl}${hint}\n\n---\n\n${text}`,
      },
    ],
  });

  const block = response.content.find((b) => b.type === 'text');
  if (!block || block.type !== 'text') {
    return { sizeChart: null, confidence: 0, reason: 'Model returned no text content.' };
  }

  let parsed: ExtractionOutput;
  try {
    parsed = JSON.parse(block.text) as ExtractionOutput;
  } catch {
    return { sizeChart: null, confidence: 0, reason: 'Model returned unparseable JSON.' };
  }

  const result = toResult(parsed);
  remember(cacheKey, result);
  return result;
}

/** Convert the model's output into a chart, dropping empty rows. */
function toResult(parsed: ExtractionOutput): ParseSizeChartResult {
  if (!parsed.found || parsed.sizes.length === 0) {
    return {
      sizeChart: null,
      confidence: 0,
      reason: parsed.reason ?? 'No size chart found on this page.',
    };
  }

  const measurements: Record<string, SizeMeasurements> = {};
  const keys = ['chest', 'waist', 'hip', 'shoulder', 'length', 'inseam', 'sleeve'] as const;

  for (const size of parsed.sizes) {
    const label = size.label?.trim();
    if (!label) continue;

    const row: SizeMeasurements = {};
    for (const key of keys) {
      const value = size[key];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) row[key] = value;
    }

    // A label with no measurements is a size selector entry, not a chart row.
    if (Object.keys(row).length > 0) measurements[label] = row;
  }

  if (Object.keys(measurements).length === 0) {
    return {
      sizeChart: null,
      confidence: 0,
      reason: 'Found size labels but no measurements against them.',
    };
  }

  return {
    sizeChart: {
      garmentType: parsed.garmentType,
      unit: parsed.unit,
      basis: parsed.basis,
      source: 'llm-fallback',
      measurements,
    },
    confidence: Math.max(0, Math.min(1, parsed.confidence)),
  };
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

/**
 * Keyed on the reduced HTML, not the raw page.
 *
 * Charts are per product *line*, so two colourways of the same garment reduce
 * to the same text and share a cache entry. Analytics blobs and hydration
 * payloads differ per request and would defeat a raw-HTML key entirely —
 * which matters because this call is the expensive one on the whole path.
 */
const cache = new Map<string, ParseSizeChartResult>();
const CACHE_LIMIT = 500;

function cacheKeyFor(input: ParseSizeChartInput): string {
  const digest = createHash('sha256').update(reduceHtml(input.html)).digest('hex').slice(0, 32);
  return `${input.productUrl}::${digest}`;
}

/** Bounded FIFO — this runs in a long-lived process. */
function remember(key: string, value: ParseSizeChartResult): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}
