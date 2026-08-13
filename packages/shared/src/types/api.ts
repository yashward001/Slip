import type { Product, SizeChart } from './product.js';
import type { BodyMeasurements, PoseLandmarks } from './body.js';
import type { FitEstimate } from './fit.js';
import type { CartItem } from './cart.js';

/**
 * Request/response contracts for *our own* backend.
 *
 * These are ours to define, so they are concrete. Contrast with
 * `services/youcam.ts` on the backend, which stays stubbed because we do not
 * have the vendor's docs yet.
 */

/** Uniform error body for every non-2xx response. */
export interface ApiError {
  error: {
    code: string;
    message: string;
  };
}

// --- GET /health -----------------------------------------------------------

export interface HealthResponse {
  status: 'ok';
  version: string;
  uptimeSeconds: number;
  /** Whether each downstream dependency is *configured* — not that it works. */
  dependencies: {
    youcam: 'configured' | 'missing_key';
    supabase: 'configured' | 'missing_key';
    llm: 'configured' | 'missing_key';
  };
}

// --- POST /vto -------------------------------------------------------------

export interface VtoRequest {
  /** Data URL or Storage URL of the user's full-body photo. */
  personImageUrl: string;
  /** Garment image, normally `product.imageUrls[0]`. */
  garmentImageUrl: string;
  /** Hint for the VTO model about what kind of garment this is. */
  garmentCategory: 'upper_body' | 'lower_body' | 'full_body';
}

/**
 * VTO is asynchronous — the vendor returns a task handle, and the client polls.
 * Clients should treat `status` as the only source of truth and never assume
 * `resultImageUrl` is present unless status is 'succeeded'.
 */
export interface VtoResponse {
  taskId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  resultImageUrl: string | null;
  /** Present only when status is 'failed'. */
  error: string | null;
}

// --- GET /vto/:taskId ------------------------------------------------------

export type VtoStatusResponse = VtoResponse;

// --- POST /fit -------------------------------------------------------------

export interface FitRequest {
  /**
   * Either an existing profile id, or landmarks + height for a one-shot
   * estimate before the user has saved a profile.
   */
  bodyProfileId?: string;
  poseLandmarks?: PoseLandmarks;
  heightCm?: number;
  sizeChart: SizeChart;
  /** Omit to score every size in the chart. */
  sizes?: string[];
}

export interface FitResponse {
  /** One estimate per requested size, best fit first. */
  estimates: FitEstimate[];
  /** The measurements the estimates were computed against. */
  measurements: BodyMeasurements;
  /** Size the engine would pick, or null if nothing scored acceptably. */
  recommendedSize: string | null;
}

// --- POST /parse-size-chart ------------------------------------------------

/**
 * The adapter-miss path. When no `RetailerAdapter` matches the hostname, the
 * content script ships raw HTML here and the backend's LLM service tries to
 * read a chart out of it.
 */
export interface ParseSizeChartRequest {
  /** Raw outerHTML of the region the content script believes holds the chart. */
  html: string;
  productUrl: string;
  /** Hint from the page, if any. */
  garmentTypeHint?: string;
}

export interface ParseSizeChartResponse {
  sizeChart: SizeChart | null;
  /** 0–1 confidence that the parse is correct. */
  confidence: number;
}

// --- /cart -----------------------------------------------------------------

export interface CartListResponse {
  items: CartItem[];
}

export interface AddCartItemRequest {
  product: Product;
  selectedSize: string;
  fitEstimate?: FitEstimate | null;
  tryOnImageUrl?: string | null;
}

export interface AddCartItemResponse {
  item: CartItem;
}

export interface DeleteCartItemResponse {
  deleted: true;
  id: string;
}
