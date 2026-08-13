import { useCallback, useEffect, useState } from 'react';
import { requestAuth, type AuthState } from '../lib/messages.js';
import { api } from '../lib/api.js';

/**
 * Auth state for the side panel.
 *
 * The session itself lives in the service worker — see `background/auth.ts` —
 * so this hook is a thin view over it rather than a second source of truth.
 * The panel is destroyed on close; anything it held would be gone.
 *
 * Signed out is a first-class state here, not an error. The whole try-on flow
 * works without an account; only saving needs one.
 */

const SIGNED_OUT: AuthState = {
  signedIn: false,
  userId: null,
  email: null,
  accessToken: null,
  configured: false,
};

/** Where a signed-out body profile lives until there is an account to move it to. */
const LOCAL_PROFILE_KEY = 'anonymousBodyProfile';

export interface LocalBodyProfile {
  clientProfileId: string;
  heightCm: number;
  poseLandmarks: unknown[];
  poseWorldLandmarks: unknown[];
  tryOnPortraitDataUrl?: string;
}

export function useAuth() {
  const [state, setState] = useState<AuthState>(SIGNED_OUT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await requestAuth({ type: 'AUTH_GET_SESSION' });
    if (response.ok) setState(response.state);
  }, []);

  // Read the worker's session once on mount. Guarded against the panel being
  // closed mid-flight — panels are destroyed freely, and a setState afterwards
  // is a leak warning at best.
  useEffect(() => {
    let cancelled = false;

    void requestAuth({ type: 'AUTH_GET_SESSION' }).then((response) => {
      if (!cancelled && response.ok) setState(response.state);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Move a signed-out scan into the account.
   *
   * Runs on every successful sign-in, not just the first: the endpoint is
   * idempotent on `clientProfileId`, and a migration that only fired once
   * would silently skip a user who signed in before scanning.
   */
  const migrateLocalProfile = useCallback(async (accessToken: string) => {
    const stored = await chrome.storage.local.get(LOCAL_PROFILE_KEY);
    const local = stored[LOCAL_PROFILE_KEY] as LocalBodyProfile | undefined;
    if (!local) return;

    try {
      await api.migrateBodyProfile(local as never, accessToken);
      // Keep the local copy. It costs nothing, the endpoint is idempotent, and
      // deleting it would strand the user if they later sign out.
    } catch (e) {
      // A failed migration must not block sign-in — the user keeps working
      // from the local profile and the next sign-in retries.
      console.warn('[slip] body profile migration failed:', e);
    }
  }, []);

  const run = useCallback(
    async (action: Parameters<typeof requestAuth>[0]) => {
      setBusy(true);
      setError(null);

      const response = await requestAuth(action);

      if (!response.ok) {
        setError(response.error);
        setBusy(false);
        return false;
      }

      setState(response.state);
      if (response.state.accessToken) await migrateLocalProfile(response.state.accessToken);

      setBusy(false);
      return true;
    },
    [migrateLocalProfile],
  );

  return {
    ...state,
    busy,
    error,
    refresh,
    signInWithGoogle: () => run({ type: 'AUTH_SIGN_IN_GOOGLE' }),
    signInWithPassword: (email: string, password: string) =>
      run({ type: 'AUTH_SIGN_IN_PASSWORD', email, password }),
    signOut: () => run({ type: 'AUTH_SIGN_OUT' }),
  };
}

/** Persist a scan locally so a signed-out user keeps it across sessions. */
export async function saveLocalBodyProfile(profile: LocalBodyProfile): Promise<void> {
  await chrome.storage.local.set({ [LOCAL_PROFILE_KEY]: profile });
}
