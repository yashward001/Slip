import type { Product, SizeChart } from '@slip/shared';

/**
 * Typed message contract between content script, background worker, and side panel.
 *
 * Discriminated on `type` so a `switch` over it is exhaustive-checked. Keep
 * every payload structurally cloneable — `chrome.runtime.sendMessage` serialises,
 * so class instances, functions, and DOM nodes will not survive the trip.
 */

/** Content script → background/side panel. */
export type ContentMessage =
  | { type: 'PRODUCT_DETECTED'; product: Product; adapterId: string }
  | { type: 'PRODUCT_CLEARED' }
  | { type: 'SIZE_CHART_FOUND'; sizeChart: SizeChart }
  | { type: 'SIZE_CHART_MISSING'; html: string; productUrl: string };

/** Side panel → content script. */
export type PanelMessage =
  | { type: 'REQUEST_RESCAN' }
  | { type: 'REQUEST_SIZE_CHART' }
  | { type: 'HIGHLIGHT_SIZE'; size: string };

/**
 * Side panel → service worker.
 *
 * Auth lives in the worker, not the panel: the panel is destroyed on close and
 * would lose the session. These are request/response, so they use
 * `sendMessage`'s promise rather than the fire-and-forget helpers below.
 */
export type AuthRequest =
  | { type: 'AUTH_SIGN_IN_GOOGLE' }
  | { type: 'AUTH_SIGN_IN_PASSWORD'; email: string; password: string }
  | { type: 'AUTH_SIGN_OUT' }
  | { type: 'AUTH_GET_SESSION' };

export interface AuthState {
  signedIn: boolean;
  userId: string | null;
  email: string | null;
  accessToken: string | null;
  /** False when this build has no Supabase config; the UI hides sign-in. */
  configured: boolean;
}

export type AuthResponse = { ok: true; state: AuthState } | { ok: false; error: string };

export type SlipMessage = ContentMessage | PanelMessage;

/** Ask the service worker to do something with the session. */
export async function requestAuth(message: AuthRequest): Promise<AuthResponse> {
  try {
    return (await chrome.runtime.sendMessage(message)) as AuthResponse;
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Send to the background worker / side panel. Fire-and-forget. */
export function sendToRuntime(message: SlipMessage): void {
  void chrome.runtime.sendMessage(message).catch(() => {
    // No receiver — the side panel is closed. Normal, not an error.
  });
}

/** Send to the content script in a specific tab. */
export function sendToTab(tabId: number, message: SlipMessage): void {
  void chrome.tabs.sendMessage(tabId, message).catch(() => {
    // No content script on this tab (unsupported retailer). Normal.
  });
}

/** Subscribe to messages. Returns an unsubscribe function. */
export function onMessage(
  handler: (message: SlipMessage, sender: chrome.runtime.MessageSender) => void,
): () => void {
  const listener = (message: unknown, sender: chrome.runtime.MessageSender) => {
    handler(message as SlipMessage, sender);
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}
