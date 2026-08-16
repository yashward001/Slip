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

/**
 * Make the toolbar icon open the side panel.
 *
 * Set at module scope, not inside `onInstalled`. MV3 terminates this worker
 * whenever it feels like it and restarts it on the next event, so anything
 * that must be true for the extension to work at all belongs on the startup
 * path — an `onInstalled`-only call runs once and leaves no way to recover if
 * it failed.
 */
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

/**
 * The panel is never disabled per-tab.
 *
 * It used to be: `setOptions({tabId, enabled: resolveAdapterForUrl(url) !== null})`
 * greyed the icon out on unsupported sites. Two things were wrong with that.
 *
 * The race: on `changeInfo.status === 'loading'` the URL is often still the
 * *previous* page, so the panel was disabled for the tab — and the follow-up
 * `{status: 'complete'}` event carries no `url`, so the listener's guard
 * skipped it and nothing ever re-enabled it. The panel stayed dead for that
 * tab until a navigation happened to fire the one event shape that worked.
 *
 * The failure mode: a disabled side panel makes clicking the toolbar icon do
 * *nothing at all*. No panel, no error, no feedback — indistinguishable from a
 * broken extension. That is far worse than opening a panel that explains it
 * doesn't recognise the page, which is what `App.tsx` already renders.
 *
 * So the panel always opens. Whether the page is a supported product page is a
 * question the panel answers, not a reason to withhold the panel.
 */
void chrome.sidePanel
  .setOptions({ path: 'src/sidepanel/index.html', enabled: true })
  .catch(console.error);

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
