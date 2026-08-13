import type {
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
  ParseSizeChartRequest,
  ParseSizeChartResponse,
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

const BASE_URL = import.meta.env['VITE_API_BASE_URL'] ?? 'http://localhost:8787';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(
      body?.error.message ?? response.statusText,
      response.status,
      body?.error.code ?? 'unknown_error',
    );
  }

  return (await response.json()) as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/** URL of the shared scan page. Loaded in an iframe by the side panel. */
export const SCAN_URL = `${BASE_URL}/scan`;

export const api = {
  health: () => request<HealthResponse>('/health'),

  createBodyProfile: (body: CreateBodyProfileRequest) =>
    post<CreateBodyProfileResponse>('/body-profile', body),

  startTryOn: (body: VtoRequest) => post<VtoResponse>('/vto', body),
  getTryOn: (taskId: string) => request<VtoStatusResponse>(`/vto/${taskId}`),

  estimateFit: (body: FitRequest) => post<FitResponse>('/fit', body),

  parseSizeChart: (body: ParseSizeChartRequest) =>
    post<ParseSizeChartResponse>('/parse-size-chart', body),

  listCart: () => request<CartListResponse>('/cart'),
  addCartItem: (body: AddCartItemRequest) => post<AddCartItemResponse>('/cart', body),
  deleteCartItem: (id: string) =>
    request<DeleteCartItemResponse>(`/cart/${id}`, { method: 'DELETE' }),
};
