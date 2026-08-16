import { resolveAdapterForUrl } from '@slip/shared';
import type { AuthRequest, AuthResponse, AuthState } from '../lib/messages.js';
import { isAuthConfigured } from '../lib/supabase.js';
import { currentSession, signInWithGoogle, signInWithPassword, signOut } from './auth.js';

/**
 * MV3 service worker.
 *
 * Owns two things: side-panel lifecycle, and the auth session.
 *
 * The session lives here rather than in the side panel because panels are
 * destroyed when closed — a session held there would vanish every time the
 * user looked away. It is not a proxy for API calls; the panel talks to our
 * backend directly, using a token it asks the worker for.
 */

// Clicking the toolbar icon opens the side panel for that tab.
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

/** Enable the panel only on retailers we have an adapter for. */
async function syncPanelForTab(tabId: number, url: string | undefined): Promise<void> {
  const supported = Boolean(url && resolveAdapterForUrl(url));

  await chrome.sidePanel.setOptions({
    tabId,
    path: 'src/sidepanel/index.html',
    enabled: supported,
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' || changeInfo.url) {
    void syncPanelForTab(tabId, changeInfo.url ?? tab.url);
  }
});

// Retailer SPAs change route without a tab update event.
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  void syncPanelForTab(details.tabId, details.url);
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

async function describeSession(): Promise<AuthState> {
  const session = await currentSession();

  return {
    signedIn: Boolean(session),
    userId: session?.user.id ?? null,
    email: session?.user.email ?? null,
    accessToken: session?.access_token ?? null,
    configured: isAuthConfigured(),
  };
}

async function handleAuth(message: AuthRequest): Promise<AuthResponse> {
  try {
    switch (message.type) {
      case 'AUTH_SIGN_IN_GOOGLE':
        await signInWithGoogle();
        break;
      case 'AUTH_SIGN_IN_PASSWORD':
        await signInWithPassword(message.email, message.password);
        break;
      case 'AUTH_SIGN_OUT':
        await signOut();
        break;
      case 'AUTH_GET_SESSION':
        break;
    }

    return { ok: true, state: await describeSession() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Auth messages are request/response, so this listener returns `true` to keep
 * the channel open for the async reply. Content-script messages are
 * fire-and-forget and fall through.
 */
chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const type = (message as { type?: string } | null)?.type;
  if (typeof type !== 'string' || !type.startsWith('AUTH_')) return undefined;

  void handleAuth(message as AuthRequest).then(sendResponse);
  return true;
});
