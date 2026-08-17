import type {
  MyBodyProfileResponse,
  OutfitRunResponse,
  StartOutfitRequest,
  TryOnError,
  AddCartItemRequest,
  AddCartItemResponse,
  ApiError,
  CartListResponse,
  CreateBodyProfileRequest,
  CreateBodyProfileResponse,
  DeleteCartItemResponse,
  FitRequest,
  FitResponse,
  HealthResponse,
  MigrateBodyProfileRequest,
  MigrateBodyProfileResponse,
  ParseSizeChartRequest,
  ParseSizeChartResponse,
  UpdateCartItemRequest,
  UpdateCartItemResponse,
  VtoRequest,
  VtoResponse,
  VtoStatusResponse,
} from '@slip/shared';

/**
 * Typed client for the Slip backend.
 *
 * The extension talks only to our own backend — never to YouCam, never to an
 * LLM, never to Supabase with a privileged key. Anything requiring a secret
 * happens on the other side of these calls.
 */

// `||`, not `??`: a blanked-out env line yields '' — which is not undefined,
// so `??` would keep it and every request would go to a relative URL. The
// startup config check learned this lesson server-side; same rule here.
const BASE_URL = import.meta.env['VITE_API_BASE_URL'] || 'http://localhost:8787';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    /**
     * The structured try-on error, when the response carried one.
     *
     * A failed try-on answers 422 with a `TryOnError`, which has both a
     * diagnostic `message` and a `userMessage` written for a person. Flattening
     * it to a string put the diagnostic one in front of the user — the panel
     * showed a bare "error_download_image" where it should have explained that
     * the product image could not be fetched.
     */
    readonly tryOnError?: TryOnError,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * The caller supplies a token when it has one.
 *
 * Deliberately a parameter rather than module state: most of this API is
 * reachable signed out, and a client that silently attached a stale token
 * would turn an anonymous try-on into a 401.
 */
export type AccessToken = string | null | undefined;

async function request<T>(path: string, init?: RequestInit, token?: AccessToken): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      (ApiError & { error?: TryOnError }) | null;

    // A try-on failure carries a userMessage; a plain API error does not.
    const asTryOn =
      body?.error && 'userMessage' in body.error ? (body.error as TryOnError) : undefined;

    throw new ApiRequestError(
      asTryOn?.userMessage ?? body?.error?.message ?? response.statusText,
      response.status,
      body?.error?.code ?? 'unknown_error',
      asTryOn,
    );
  }

  return (await response.json()) as T;
}

function post<T>(path: string, body: unknown, token?: AccessToken): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) }, token);
}

/** URL of the shared scan page. Loaded in an iframe by the side panel. */
export const SCAN_URL = `${BASE_URL}/scan`;

export const api = {
  health: () => request<HealthResponse>('/health'),

  /**
   * The account's profile, if it has one.
   *
   * Makes measurements follow the user rather than the browser: the local
   * `bodyProfileId` is per-device, so a second machine had no idea the account
   * had already onboarded.
   */
  myBodyProfile: (token: AccessToken) =>
    request<MyBodyProfileResponse>('/body-profile/me', undefined, token),

  createBodyProfile: (body: CreateBodyProfileRequest) =>
    post<CreateBodyProfileResponse>('/body-profile', body),

  /**
   * Attach or replace the photo the try-on renders garments onto.
   *
   * A file picker needs no permission, which is why the photo is collected
   * here rather than by the scan page's camera — Chrome will not show a camera
   * prompt over a side panel at all.
   */
  setPortrait: (profileId: string, tryOnPortraitDataUrl: string) =>
    request<{ ok: true; hasPortrait: true }>(`/body-profile/${profileId}/portrait`, {
      method: 'PUT',
      body: JSON.stringify({ tryOnPortraitDataUrl }),
    }),

  startTryOn: (body: VtoRequest) => post<VtoResponse>('/vto', body),

  /**
   * Try several garments on at once, chained by the backend.
   *
   * Answers 202 with an id: each garment is a separate render, so a full
   * outfit outlives any sensible request timeout.
   */
  startOutfit: (body: StartOutfitRequest, token: AccessToken) =>
    post<OutfitRunResponse>('/vto/outfit', body, token),

  getOutfit: (outfitId: string, token: AccessToken) =>
    request<OutfitRunResponse>(`/vto/outfit/${outfitId}`, undefined, token),
  getTryOn: (taskId: string) => request<VtoStatusResponse>(`/vto/${taskId}`),

  estimateFit: (body: FitRequest) => post<FitResponse>('/fit', body),

  parseSizeChart: (body: ParseSizeChartRequest) =>
    post<ParseSizeChartResponse>('/parse-size-chart', body),

  // --- Cart: the only surface that requires a session --------------------
  listCart: (token: AccessToken) => request<CartListResponse>('/cart', undefined, token),

  addCartItem: (body: AddCartItemRequest, token: AccessToken) =>
    post<AddCartItemResponse>('/cart', body, token),

  updateCartItemSize: (id: string, selectedSize: string, token: AccessToken) =>
    request<UpdateCartItemResponse>(
      `/cart/${id}`,
      { method: 'PATCH', body: JSON.stringify({ selectedSize } satisfies UpdateCartItemRequest) },
      token,
    ),

  deleteCartItem: (id: string, token: AccessToken) =>
    request<DeleteCartItemResponse>(`/cart/${id}`, { method: 'DELETE' }, token),

  migrateBodyProfile: (body: MigrateBodyProfileRequest, token: AccessToken) =>
    post<MigrateBodyProfileResponse>('/body-profile/migrate', body, token),
};
