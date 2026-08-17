import { useEffect, useState } from 'react';
import {
  garmentCategoryFor,
  isPersisted,
  resolveGarmentReference,
  type FitCaveat,
  type MyBodyProfileResponse,
  type TryOnError,
} from '@slip/shared';
import { onMessage, sendToTab } from '../lib/messages.js';
import { SCAN_URL, api } from '../lib/api.js';
import { useSlipStore } from './store.js';
import { useAuth } from './useAuth.js';
import { CartView } from './CartView.js';

/** Copy for the caveats the fit engine can raise. */
const CAVEAT_COPY: Record<FitCaveat, string> = {
  basis_unknown:
    "This retailer didn't say whether their size chart measures bodies or garments, so this is a rough read.",
  garment_type_unknown: "We couldn't tell what kind of garment this is, so the fit range is wide.",
  chart_from_llm_fallback: 'The size chart was read automatically off the page and may be off.',
  few_comparable_measurements: 'This chart only shares one measurement with your profile.',
  relies_on_estimated_circumference:
    'Chest, waist and hip are estimated from a photo rather than measured.',
  size_range_spans_verdicts:
    "You're right on the boundary of this retailer's published size range — it could go either way.",
};

type Tab = 'product' | 'cart';

/**
 * Side panel root.
 *
 * ## Where the sign-in wall is, and is not
 *
 * Scan, detect, fit, try on — all of it works signed out. The only thing that
 * asks for an account is *saving*, and it asks at the moment the user tries to
 * save rather than up front. Someone can see the entire point of the product
 * before deciding whether it is worth an account.
 */
export function App() {
  const [tab, setTab] = useState<Tab>('product');
  const auth = useAuth();

  const {
    product,
    sizeChart,
    parsingSizeChart,
    selectedSize,
    fitEstimates,
    recommendedSize,
    bodyProfileId,
    showScan,
    tryOnStatus,
    tryOnResult,
    tryOnError,
    error,
    setProduct,
    setSizeChart,
    setParsingSizeChart,
    setBodyProfileId,
    setShowScan,
    selectSize,
    setFitEstimates,
    setTryOn,
    setTryOnError,
    setError,
  } = useSlipStore();

  /**
   * Whether a try-on photo has been added.
   *
   * Cached next to the profile id rather than fetched: the panel is destroyed
   * every time it closes, and a round trip on every open to answer "do we have
   * a photo" would show a flash of the wrong UI each time.
   */
  const [hasPortrait, setHasPortrait] = useState(false);
  const [portraitBusy, setPortraitBusy] = useState(false);
  /**
   * The just-uploaded photo, shown in preference to the stored URL.
   *
   * The stored path is stable by design — one portrait per profile, upserted —
   * so replacing a photo does not change its URL and the browser keeps serving
   * the cached original. Nothing looked like it had happened. Holding the data
   * URL we already read sidesteps the cache entirely and updates instantly,
   * with no refetch.
   */
  const [portraitPreview, setPortraitPreview] = useState<string | null>(null);
  /** What the account holds, once a signed-in session has fetched it. */
  const [account, setAccount] = useState<MyBodyProfileResponse['profile']>(null);
  /**
   * The token whose lookup has finished, rather than a boolean "loading".
   *
   * Keyed on the token so signing out and back in re-enters the loading state
   * on its own, and so nothing has to call setState synchronously inside the
   * effect to reset a flag — which cascades renders.
   */
  const [checkedToken, setCheckedToken] = useState<string | null>(null);
  const loadingAccount = Boolean(auth.accessToken) && checkedToken !== auth.accessToken;

  // Restore the body profile — onboarding is once per user, not per session.
  useEffect(() => {
    void chrome.storage.local.get(['bodyProfileId', 'hasPortrait']).then((stored) => {
      if (typeof stored['bodyProfileId'] === 'string') setBodyProfileId(stored['bodyProfileId']);
      if (stored['hasPortrait'] === true) setHasPortrait(true);
    });
  }, [setBodyProfileId]);

  /**
   * Adopt the account's profile whenever there is a session.
   *
   * This is what makes signing in restore someone's measurements. The local
   * `bodyProfileId` is per-browser, so a second machine — or a cleared
   * extension storage — would otherwise show the onboarding prompt to a user
   * who has already measured themselves.
   *
   * The account wins over the local id when both exist. Sign-in also replays
   * any local profile into the account first (see useAuth), so by this point
   * the server copy is the more complete of the two.
   */
  useEffect(() => {
    if (!auth.accessToken) return;

    let cancelled = false;
    const token = auth.accessToken;

    void api
      .myBodyProfile(auth.accessToken)
      .then(({ profile }) => {
        if (cancelled || !profile) return;
        setAccount(profile);
        setBodyProfileId(profile.id);
        setHasPortrait(profile.hasPortrait);
        // Mirror locally so the next panel open renders instantly, before any
        // request completes.
        void chrome.storage.local.set({
          bodyProfileId: profile.id,
          hasPortrait: profile.hasPortrait,
        });
      })
      .catch((e: Error) => {
        // A failed lookup must not strand someone who has a working local
        // profile — it is a restore, not a precondition.
        console.warn('[slip] could not load the account profile:', e);
      })
      .finally(() => {
        if (!cancelled) setCheckedToken(token);
      });

    return () => {
      cancelled = true;
    };
  }, [auth.accessToken, setBodyProfileId]);

  // The scan page reports completion by postMessage from its iframe.
  useEffect(() => {
    function handle(event: MessageEvent) {
      const data = event.data as { type?: string; profileId?: string } | null;
      if (data?.type === 'SLIP_SCAN_COMPLETE' && data.profileId) {
        // A new profile has no photo yet. Carrying the old flag over would
        // enable a try-on that immediately fails on the server.
        void chrome.storage.local.set({ bodyProfileId: data.profileId, hasPortrait: false });
        setBodyProfileId(data.profileId);
        setHasPortrait(false);
      }
    }
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, [setBodyProfileId]);

  // Subscribe to the content script.
  useEffect(() => {
    return onMessage((message) => {
      switch (message.type) {
        case 'PRODUCT_DETECTED':
          setProduct(message.product, message.adapterId);
          break;
        case 'PRODUCT_CLEARED':
          setProduct(null);
          break;
        case 'SIZE_CHART_FOUND':
          setSizeChart(message.sizeChart);
          break;
        case 'SIZE_CHART_MISSING':
          setParsingSizeChart(true);
          api
            .parseSizeChart({ html: message.html, productUrl: message.productUrl })
            .then((res) => setSizeChart(res.sizeChart))
            .catch((e: Error) => {
              setParsingSizeChart(false);
              setError(e.message);
            });
          break;
        default:
          break;
      }
    });
  }, [setProduct, setSizeChart, setParsingSizeChart, setError]);

  // The panel can open long after the content script scanned, and MV3 gives us
  // no reliable place to cache that scan — so ask for a fresh one on mount.
  useEffect(() => {
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab_]) => {
      if (tab_?.id != null) sendToTab(tab_.id, { type: 'REQUEST_RESCAN' });
    });
  }, []);

  async function handleEstimateFit() {
    if (!sizeChart || !bodyProfileId) return;
    try {
      const adapterId = useSlipStore.getState().adapterId;
      const res = await api.estimateFit({
        bodyProfileId,
        sizeChart,
        ...(adapterId ? { retailerId: adapterId } : {}),
      });
      setFitEstimates(res.estimates, res.recommendedSize);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleTryOn() {
    if (!product || !bodyProfileId) return;

    const category = garmentCategoryFor(sizeChart?.garmentType ?? 'unknown', Boolean(sizeChart));

    // Refuse before spending a credit if this page can't support the category.
    const reference = resolveGarmentReference(product, category);
    if (!reference.ok) {
      setTryOnError(reference.error);
      setTryOn('error');
      return;
    }

    setTryOn('running');
    setTryOnError(null);

    try {
      // No token: try-on is deliberately reachable signed out.
      const started = await api.startTryOn({
        bodyProfileId,
        garmentImageUrl: product.imageUrls[0] ?? '',
        modelWornImageUrl: product.modelWornImageUrl,
        garmentCategory: category,
        // Lets the backend send a truthful Referer when it fetches the image.
        ...(product.productUrl ? { productUrl: product.productUrl } : {}),
        // Siblings to fall back to. Retailers serve assets inconsistently, and
        // the best-ranked image is not necessarily the fetchable one.
        alternateImageUrls: product.imageUrls.slice(0, 6),
      });

      let state = started;
      while (state.status === 'pending' || state.status === 'processing') {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        state = await api.getTryOn(started.taskId);
      }

      if (state.status === 'succeeded' && state.result) {
        setTryOn('done', state.result);
      } else {
        setTryOnError(state.error);
        setTryOn('error');
      }
    } catch (e) {
      /**
       * Prefer the structured error. A 422 from /vto carries a TryOnError with
       * a message written for a person; falling through to `Error.message`
       * showed the diagnostic one instead — a bare error code in the panel.
       */
      const apiError = e as { tryOnError?: TryOnError; message: string };
      if (apiError.tryOnError) {
        setTryOnError(apiError.tryOnError);
      } else {
        setError(apiError.message);
      }
      setTryOn('error');
    }
  }

  /**
   * Add the photo the try-on renders onto.
   *
   * A file input asks the OS for a file; it never asks for camera access, so it
   * works in a side panel where getUserMedia cannot. The image is sent as the
   * same data URL shape the scan page's capture produces, so the server path is
   * identical either way.
   */
  async function handlePortraitFile(file: File) {
    if (!bodyProfileId) return;

    setPortraitBusy(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('That image could not be read.'));
        reader.onerror = () => reject(new Error('That image could not be read.'));
        reader.readAsDataURL(file);
      });

      await api.setPortrait(bodyProfileId, dataUrl);
      await chrome.storage.local.set({ hasPortrait: true });
      setHasPortrait(true);
      setPortraitPreview(dataUrl);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPortraitBusy(false);
    }
  }

  async function handleSaveToCart() {
    if (!product || !selectedSize || !auth.accessToken) return;
    try {
      await api.addCartItem(
        {
          product,
          selectedSize,
          // Only a persisted result may be saved — an ephemeral YouCam URL dies
          // in two hours, so the type refuses it and we save without the image
          // rather than storing something that will break.
          tryOnResult: tryOnResult && isPersisted(tryOnResult) ? tryOnResult : null,
        },
        auth.accessToken,
      );
      setTab('cart');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // --- Onboarding gate ---------------------------------------------------
  if (showScan || (!bodyProfileId && tab === 'product')) {
    return (
      <main className="slip">
        <Header auth={auth} tab={tab} setTab={setTab} />
        {showScan ? (
          <iframe
            className="scan"
            src={auth.accessToken ? `${SCAN_URL}?token=${auth.accessToken}` : SCAN_URL}
            title="Body scan"
            allow="camera"
          />
        ) : loadingAccount ? (
          // Say nothing about onboarding until the account has been checked.
          // Telling a returning user to measure themselves and then replacing
          // it a second later reads as the extension having forgotten them.
          <p className="muted">Checking your account…</p>
        ) : (
          <section>
            <p className="muted">
              Set up once and Slip sizes every product page you open. Three steps —
              account, measurements, and a photo to see clothes on.
            </p>

            {/*
              Sign-up opens in a tab rather than this panel.
              A panel is ~310px wide and gets torn down every time it loses
              focus, which is a poor place to fill in a multi-step form. A tab
              also gives the photo step a usable preview.
            */}
            <button
              type="button"
              onClick={() => void chrome.tabs.create({ url: SCAN_URL })}
            >
              Create an account
            </button>

            {/*
              The returning user's path. Their profile lives on the account, so
              signing in restores measurements and photo rather than making
              them redo this on every new machine.
            */}
            {!auth.signedIn && auth.configured && (
              <>
                <p className="muted">Already have an account? Sign in and it comes back.</p>
                <SignIn auth={auth} compact />
              </>
            )}
          </section>
        )}
      </main>
    );
  }

  if (tab === 'cart') {
    return (
      <main className="slip">
        <Header auth={auth} tab={tab} setTab={setTab} />
        {auth.accessToken ? <CartView accessToken={auth.accessToken} /> : <SignIn auth={auth} />}
      </main>
    );
  }

  if (!product) {
    return (
      <main className="slip">
        <Header auth={auth} tab={tab} setTab={setTab} />
        <p className="muted">
          Open a product page on a supported retailer and Slip will pick it up.
        </p>
      </main>
    );
  }

  const selectedEstimate = fitEstimates.find((e) => e.size === selectedSize);

  return (
    <main className="slip">
      <Header auth={auth} tab={tab} setTab={setTab} />

      {/*
        What Slip is sizing you against. Kept visible because a verdict from
        numbers the user cannot see is not something they can sanity-check —
        and a wrong height silently skews every measurement derived from it.
      */}
      {account && (
        <section className="profile-summary">
          <h3>Your measurements</h3>
          <p className="muted">
            {Math.round(account.heightCm)}cm · chest {Math.round(account.measurements.chestCm)} ·
            waist {Math.round(account.measurements.waistCm)} · hip{' '}
            {Math.round(account.measurements.hipCm)}
            {account.source === 'manual' ? ' · measured' : ' · from a scan'}
          </p>
          <button type="button" className="link" onClick={() => setShowScan(true)}>
            Update measurements
          </button>
        </section>
      )}

      <section>
        <h2>{product.title}</h2>
        <p className="muted">
          {product.brand ?? 'Unknown brand'}
          {product.price != null && ` · ${product.price} ${product.currency ?? ''}`}
        </p>
      </section>

      <section>
        <h3>Size</h3>
        <div className="sizes">
          {product.availableSizes.map((size) => (
            <button
              key={size}
              type="button"
              className={size === selectedSize ? 'size selected' : 'size'}
              onClick={() => selectSize(size)}
            >
              {size}
            </button>
          ))}
        </div>
        {recommendedSize && <p className="muted">Recommended: {recommendedSize}</p>}
      </section>

      <section>
        <h3>Fit</h3>

        {/*
          A disabled button with no explanation reads as broken. There are two
          honest reasons to have no chart here, and they mean different things
          to the user: one resolves on its own, the other never will.
        */}
        {!sizeChart &&
          (parsingSizeChart ? (
            <p className="muted">Reading this page&apos;s size chart…</p>
          ) : (
            <p className="muted">
              This retailer publishes no measurements for this item, and its size labels
              don&apos;t state any either — so there&apos;s nothing to compare you against.
              Try-on still works.
            </p>
          ))}

        <button type="button" onClick={() => void handleEstimateFit()} disabled={!sizeChart}>
          Estimate fit
        </button>
        <ul>
          {fitEstimates.map((estimate) => (
            <li key={estimate.size}>
              {estimate.size}: {estimate.verdict} ({Math.round(estimate.confidence * 100)}%)
            </li>
          ))}
        </ul>
        {selectedEstimate && (
          <>
            <p className="muted">{selectedEstimate.rationale}</p>
            {selectedEstimate.caveats.map((caveat) => (
              <p key={caveat} className="caveat">
                {CAVEAT_COPY[caveat]}
              </p>
            ))}
          </>
        )}
      </section>

      <section>
        <h3>Try on</h3>

        {/*
          The photo is asked for here, at the moment it is needed, rather than
          during onboarding. Measurements alone already produce a fit verdict —
          demanding a photo up front would gate the useful part of the product
          behind the optional part.
        */}
        {/*
          Show what is on file. A photo the user cannot see is a photo they
          cannot tell is wrong, or out of date, or someone else's.
        */}
        {(portraitPreview ?? account?.portraitUrl) && (
          <img
            className="portrait"
            src={portraitPreview ?? account?.portraitUrl ?? ''}
            alt="Your try-on photo"
          />
        )}

        <label className="portrait-picker">
          <input
            type="file"
            accept="image/*"
            disabled={portraitBusy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handlePortraitFile(file);
              // Clear it, so picking the same file twice still fires onChange.
              e.target.value = '';
            }}
          />
          <span>
            {portraitBusy
              ? 'Uploading…'
              : hasPortrait
                ? 'Replace your photo'
                : 'Add a photo of yourself'}
          </span>
        </label>

        {!hasPortrait && (
          <p className="muted">
            Chest up, shoulders and face clearly visible. This is the photo garments get
            rendered onto — fit advice above works without it.
          </p>
        )}

        <button
          type="button"
          onClick={() => void handleTryOn()}
          disabled={tryOnStatus === 'running' || !hasPortrait}
        >
          {tryOnStatus === 'running' ? 'Working…' : 'Try it on'}
        </button>

        {tryOnResult && <img className="tryon" src={tryOnResult.url} alt="Virtual try-on result" />}

        {tryOnResult && !isPersisted(tryOnResult) && (
          <p className="caveat">
            Preview only — this image expires shortly and won&apos;t be saved with the item.
          </p>
        )}

        {tryOnError && <p className="error">{tryOnError.userMessage}</p>}
      </section>

      <section>
        {auth.signedIn ? (
          <button type="button" onClick={() => void handleSaveToCart()} disabled={!selectedSize}>
            Save to universal cart
          </button>
        ) : (
          // The wall appears here and nowhere earlier.
          <>
            <p className="muted">Sign in to keep this in your cart across every store.</p>
            <SignIn auth={auth} compact />
          </>
        )}
      </section>

      {error && <p className="error">{error}</p>}
    </main>
  );
}

function Header({
  auth,
  tab,
  setTab,
}: {
  auth: ReturnType<typeof useAuth>;
  tab: Tab;
  setTab: (tab: Tab) => void;
}) {
  return (
    <header className="slip-header">
      <h1>Slip</h1>
      <nav>
        <button
          type="button"
          className={tab === 'product' ? 'tab active' : 'tab'}
          onClick={() => setTab('product')}
        >
          This item
        </button>
        <button
          type="button"
          className={tab === 'cart' ? 'tab active' : 'tab'}
          onClick={() => setTab('cart')}
        >
          Cart
        </button>
      </nav>
      {auth.signedIn && (
        <button type="button" className="link" onClick={() => void auth.signOut()}>
          Sign out
        </button>
      )}
    </header>
  );
}

function SignIn({
  auth,
  compact = false,
}: {
  auth: ReturnType<typeof useAuth>;
  compact?: boolean;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (!auth.configured) {
    return (
      <p className="muted">
        Accounts aren&apos;t configured in this build, so nothing can be saved. Try-on still works.
      </p>
    );
  }

  /**
   * Email and password first, Google second.
   *
   * Sign-up happens on the onboarding page and issues an email/password
   * account, so that is the credential a returning user actually has. Putting
   * Google on top and hiding the matching form behind a link asked people to
   * hunt for the one method that would work for them.
   */
  return (
    <section>
      {!compact && <h3>Sign in</h3>}

      <input
        type="email"
        placeholder="Email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        type="password"
        placeholder="Password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        // Enter is what people press in a two-field login form.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !auth.busy) void auth.signInWithPassword(email, password);
        }}
      />
      <button
        type="button"
        onClick={() => void auth.signInWithPassword(email, password)}
        disabled={auth.busy || !email || !password}
      >
        {auth.busy ? 'Working…' : 'Sign in'}
      </button>

      {showPassword ? (
        <button type="button" onClick={() => void auth.signInWithGoogle()} disabled={auth.busy}>
          Continue with Google
        </button>
      ) : (
        <button type="button" className="link" onClick={() => setShowPassword(true)}>
          Use Google instead
        </button>
      )}

      {auth.error && <p className="error">{auth.error}</p>}
    </section>
  );
}
