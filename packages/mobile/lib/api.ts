import type {
  AddCartItemRequest,
  AddCartItemResponse,
  ApiError,
  CartListResponse,
  DeleteCartItemResponse,
  FitRequest,
  FitResponse,
  HealthResponse,
  VtoRequest,
  VtoResponse,
  VtoStatusResponse,
} from '@slip/shared';

/**
 * Typed client for the Slip backend.
 *
 * Same rule as the extension: the app talks only to our backend. No YouCam
 * key, no Supabase service-role key, no LLM key ever reaches this bundle —
 * EXPO_PUBLIC_* variables are inlined into the shipped app and are readable
 * by anyone who downloads it.
 *
 * On a physical device `localhost` points at the phone, not your laptop, so
 * EXPO_PUBLIC_API_BASE_URL must be your machine's LAN IP during development.
 */

const BASE_URL = process.env['EXPO_PUBLIC_API_BASE_URL'] ?? 'http://localhost:8787';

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
    headers: { 'Content-Type': 'application/json', ...init?.headers },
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

export const api = {
  health: () => request<HealthResponse>('/health'),
  startTryOn: (body: VtoRequest) => post<VtoResponse>('/vto', body),
  getTryOn: (taskId: string) => request<VtoStatusResponse>(`/vto/${taskId}`),
  estimateFit: (body: FitRequest) => post<FitResponse>('/fit', body),
  listCart: () => request<CartListResponse>('/cart'),
  addCartItem: (body: AddCartItemRequest) => post<AddCartItemResponse>('/cart', body),
  deleteCartItem: (id: string) =>
    request<DeleteCartItemResponse>(`/cart/${id}`, { method: 'DELETE' }),
};
