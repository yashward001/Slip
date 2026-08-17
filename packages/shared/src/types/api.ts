import type { Product, SizeChart } from './product.js';
import type {
  BodyMeasurements,
  BodyProfile,
  BodyProfileSource,
  PoseLandmarks,
  PoseWorldLandmarks,
} from './body.js';
import type { FitEstimate } from './fit.js';
import type { CartItem } from './cart.js';
import type { RetailerGroup } from '../cart/grouping.js';
import type { GarmentCategory, TryOnError, TryOnResult } from './vto.js';

/**
 * Request/response contracts for *our own* backend.
 *
 * These are ours to define, so they are concrete. The vendor's shapes stay
 * inside `services/youcam.ts` and never leak out here.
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
    storage: 'configured' | 'missing_key';
    llm: 'configured' | 'missing_key';
    webhook: 'configured' | 'missing_secret';
  };
}

// --- POST /body-profile ----------------------------------------------------

/**
 * Submitted by the `/scan` page once, at onboarding.
 *
 * Carries two images' worth of work for two incompatible purposes: landmarks
 * from a full-body photo (which is never uploaded anywhere), and an upper-body
 * portrait for VTO (which is). See the README on why one photo cannot serve both.
 */
export interface CreateBodyProfileRequest {
  heightCm: number;
  poseLandmarks: PoseLandmarks;
  poseWorldLandmarks: PoseWorldLandmarks;
  /**
   * Base64 data URL of the upper-body portrait, for upload to YouCam.
   * Optional — a profile is useful for fit estimation without try-on.
   */
  tryOnPortraitDataUrl?: string;
}

export interface CreateBodyProfileResponse {
  profile: BodyProfile;
  measurements: BodyMeasurements;
}

// --- POST /vto -------------------------------------------------------------

/**
 * Start a try-on.
 *
 * The person image is not sent: the backend resolves it from the stored body
 * profile's `youcamFileId`, uploading once and reusing it for 30 days. The
 * garment is passed through as a URL and never uploaded at all.
 */
export interface VtoRequest {
  bodyProfileId: string;
  /** Flat product shot. Always required as the fallback reference. */
  garmentImageUrl: string;
  /** Model-worn shot when the adapter found one. Preferred over the flat shot. */
  modelWornImageUrl?: string | null;
  garmentCategory: GarmentCategory;
  /** `RetailerAdapter.id`, for diagnostics and per-brand tuning. */
  retailerId?: string;
  /** The page being viewed, sent as Referer when fetching the garment image. */
  productUrl?: string;
  /**
   * Other images from the same product, tried in order if the chosen one
   * cannot be fetched. Retailers serve assets inconsistently, and the
   * best-ranked image is not necessarily the one they will hand over.
   */
  alternateImageUrls?: string[];
}

/**
 * A try-on task's state.
 *
 * `result` is only ever populated when `status` is 'succeeded', and its `kind`
 * tells you whether it is safe to persist. See `TryOnResult`.
 */
export interface VtoResponse {
  taskId: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed';
  result: TryOnResult | null;
  error: TryOnError | null;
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
  poseWorldLandmarks?: PoseWorldLandmarks;
  heightCm?: number;
  sizeChart: SizeChart;
  /** Omit to score every size in the chart. */
  sizes?: string[];
  /** `RetailerAdapter.id`, enabling per-brand ease overrides. */
  retailerId?: string;
}

export interface FitResponse {
  /** One estimate per requested size, in chart order. */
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
  /**
   * The same items grouped by retailer, largest group first.
   *
   * Served pre-grouped so every client renders the cross-retailer span the
   * same way — it is the one idea in this product a viewer is most likely to
   * miss from a flat list.
   */
  groups: RetailerGroup[];
  /** Distinct retailers the cart spans. The headline number. */
  retailerCount: number;
}

export interface UpdateCartItemRequest {
  selectedSize: string;
}

export interface UpdateCartItemResponse {
  item: CartItem;
}

/**
 * Replay a signed-out body profile into the signed-in account.
 *
 * A signed-out scan lives only in `chrome.storage.local`. On first sign-in the
 * extension posts it here. Idempotent on `(user_id, client_profile_id)`, so
 * signing in twice — or on a second machine — cannot duplicate the scan.
 */
export interface MigrateBodyProfileRequest {
  /** The local profile's id, used as the idempotency key. */
  clientProfileId: string;
  heightCm: number;
  poseLandmarks: PoseLandmarks;
  poseWorldLandmarks: PoseWorldLandmarks;
  tryOnPortraitDataUrl?: string;
}

export interface MigrateBodyProfileResponse {
  profile: BodyProfile;
  /** False when this profile had already been migrated. */
  created: boolean;
}

/**
 * Add to the universal cart.
 *
 * `tryOnResult` accepts **only** a persisted result. An ephemeral YouCam URL
 * expires in two hours, so writing one here would look like success and read
 * as a broken image later. The type makes that unrepresentable rather than
 * relying on the caller to remember.
 */
export interface AddCartItemRequest {
  product: Product;
  selectedSize: string;
  fitEstimate?: FitEstimate | null;
  tryOnResult?: Extract<TryOnResult, { kind: 'persisted' }> | null;
}

export interface AddCartItemResponse {
  item: CartItem;
}

export interface DeleteCartItemResponse {
  deleted: true;
  id: string;
}

/**
 * The signed-in user's profile, as the panel needs it.
 *
 * Deliberately not the full `BodyProfile`: landmarks are large, useless to a
 * client, and are body data that need not travel. `portraitUrl` is included so
 * the panel can show the user the photo it holds for them.
 */
export interface MyBodyProfileResponse {
  profile: {
    id: string;
    userId: string;
    heightCm: number;
    measurements: BodyMeasurements;
    source: BodyProfileSource;
    hasPortrait: boolean;
    portraitUrl: string | null;
    createdAt: string;
  } | null;
}

/** One garment's place in a chained multi-garment try-on. */
export interface OutfitStepStatus {
  id: string;
  label: string;
  category: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
}

/**
 * Progress of a multi-garment try-on.
 *
 * `result` can be present alongside a failure: if the third garment fails, the
 * first two were rendered and paid for, and that image is worth keeping rather
 * than discarding along with the credits it cost.
 */
export interface OutfitRunResponse {
  outfitId: string;
  status: 'processing' | 'succeeded' | 'failed';
  steps: OutfitStepStatus[];
  /** How many garments made it on, so the UI can say "2 of 3". */
  completed: number;
  result?: TryOnResult | null;
  error?: TryOnError | null;
}

export interface StartOutfitRequest {
  bodyProfileId: string;
  items: Array<{
    id: string;
    garmentImageUrl: string;
    garmentCategory: GarmentCategory;
    productUrl?: string;
    label?: string;
  }>;
}
