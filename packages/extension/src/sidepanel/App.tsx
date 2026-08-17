import { useCallback, useEffect, useRef, useState } from 'react';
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
import { TryOnStage } from '../ui/TryOnStage.js';
import { FitDial, verdictTone } from '../ui/FitDial.js';
import { storeAccent } from '../ui/StoreBag.js';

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

/** A drawn hanger for empty states — crafted, not a stock emoji. */
function HangerArt() {
  return (
    <span className="empty-art" aria-hidden="true">
      <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
        <path
          d="M17 6a3 3 0 1 1 3-3"
          stroke="var(--berry)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M17 8 L4 21 q-1.5 2 1 3 h24 q2.5 -1 1 -3 Z"
          stroke="var(--berry)"
          strokeWidth="2.2"
          strokeLinejoin="round"
          fill="var(--berry-tint)"
        />
      </svg>
    </span>
  );
}

/**
 * One honest sentence comparing the product photo's model to the user.
 *
 * Within a few cm the photo simply is the answer; beyond that, say which way
 * the garment will move and stop — no invented centimetres of hem.
 */
function modelHeightCopy(modelCm: number, userCm: number): string {
  const diff = Math.round(userCm - modelCm);
  if (Math.abs(diff) <= 3) {
    return `Shown on a ${modelCm}cm model — about your height, so it'll fall as pictured.`;
  }
  if (diff < 0) {
    return `Shown on a ${modelCm}cm model — you're ${Math.abs(diff)}cm shorter, so expect it to sit a touch longer on you.`;
  }
  return `Shown on a ${modelCm}cm model — you're ${diff}cm taller, so expect it to sit a touch shorter on you.`;
}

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

  /** The save beat: true for the brief butter flash before the cart opens. */
  const [justSaved, setJustSaved] = useState(false);
  /** "Copy link" flips to "Copied" for a beat. */
  const [copied, setCopied] = useState(false);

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

  const handleEstimateFit = useCallback(async () => {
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
  }, [sizeChart, bodyProfileId, setFitEstimates, setError]);

  /**
   * Zero-click sizing: run the estimate the moment chart and profile exist.
   *
   * The fit engine is our own math — no vendor call, no credit — so making a
   * user ask for it was pure friction. Open a product page and your size is
   * already starred. The ref stops a failed estimate from being retried in a
   * loop: one attempt per product, and the button stays as the manual retry.
   */
  const autoFitAttempted = useRef<string | null>(null);
  useEffect(() => {
    const key = product?.id ?? null;
    if (!key || !sizeChart || !bodyProfileId) return;
    if (fitEstimates.length > 0 || autoFitAttempted.current === key) return;
    autoFitAttempted.current = key;
    void handleEstimateFit();
  }, [product?.id, sizeChart, bodyProfileId, fitEstimates.length, handleEstimateFit]);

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
      // The success beat: a butter flash with a little weight, then the cart.
      setJustSaved(true);
      setTimeout(() => {
        setJustSaved(false);
        setTab('cart');
      }, 900);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // --- Onboarding gate ---------------------------------------------------
  if (showScan || (!bodyProfileId && tab === 'product')) {
    return (
      <main className="panel">
        <Header auth={auth} tab={tab} setTab={setTab} />
        {showScan ? (
          <iframe
            className="scan-frame"
            src={auth.accessToken ? `${SCAN_URL}?token=${auth.accessToken}` : SCAN_URL}
            title="Body scan"
            allow="camera"
          />
        ) : loadingAccount ? (
          // Say nothing about onboarding until the account has been checked.
          // Telling a returning user to measure themselves and then replacing
          // it a second later reads as the extension having forgotten them.
          <div className="empty">
            <div className="skeleton" style={{ width: 160, margin: '0 auto' }} />
          </div>
        ) : (
          <div className="card card--tint" style={{ textAlign: 'center' }}>
            <HangerArt />
            <h2 className="empty-title">Your size, everywhere</h2>
            <p className="note">
              Set up once and Slip sizes every product page you open. Three steps — account,
              measurements, and a photo to see clothes on.
            </p>

            {/*
              Sign-up opens in a tab rather than this panel.
              A panel is ~380px wide and gets torn down every time it loses
              focus, which is a poor place to fill in a multi-step form. A tab
              also gives the photo step a usable preview.
            */}
            <button
              type="button"
              className="btn btn--primary"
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
                <p className="note">Already have an account? Sign in and it comes back.</p>
                <SignIn auth={auth} compact />
              </>
            )}
          </div>
        )}
      </main>
    );
  }

  if (tab === 'cart') {
    return (
      <main className="panel">
        <Header auth={auth} tab={tab} setTab={setTab} />
        {auth.accessToken ? <CartView accessToken={auth.accessToken} /> : <SignIn auth={auth} />}
      </main>
    );
  }

  if (!product) {
    return (
      <main className="panel">
        <Header auth={auth} tab={tab} setTab={setTab} />
        <div className="empty">
          <HangerArt />
          <h2 className="empty-title">Nothing to size yet</h2>
          <p className="empty-copy">
            Open a product page on Zara, H&amp;M or Shein and Slip wakes up on its own.
          </p>
        </div>
      </main>
    );
  }

  const selectedEstimate = fitEstimates.find((e) => e.size === selectedSize);
  /** What the dial shows: the picked size, else the recommendation. */
  const shownEstimate =
    selectedEstimate ?? fitEstimates.find((e) => e.size === recommendedSize) ?? fitEstimates[0];
  const verdictFor = (size: string) => fitEstimates.find((e) => e.size === size)?.verdict;

  return (
    <main className="panel">
      <Header auth={auth} tab={tab} setTab={setTab} />

      {/*
        What Slip is sizing you against. Kept visible because a verdict from
        numbers the user cannot see is not something they can sanity-check —
        and a wrong height silently skews every measurement derived from it.
      */}
      {account && (
        <div className="measure-strip">
          <p className="measure-strip-copy">
            <strong>{Math.round(account.heightCm)}cm</strong> · chest{' '}
            {Math.round(account.measurements.chestCm)} · waist{' '}
            {Math.round(account.measurements.waistCm)} · hip{' '}
            {Math.round(account.measurements.hipCm)}
            <span className="measure-strip-source">
              {account.source === 'manual' ? 'measured' : 'scanned'}
            </span>
          </p>
          <button type="button" className="btn--ghost" onClick={() => setShowScan(true)}>
            Update
          </button>
        </div>
      )}

      {/* The panel waking up: the recognised product pops in. */}
      <section className="card card--detected" key={product.id}>
        <p className="product-meta">
          <span
            className="store-mark"
            style={{ background: storeAccent(product.retailer) }}
            aria-hidden="true"
          />
          {product.brand ?? product.retailer}
          {product.price != null && ` · ${product.price} ${product.currency ?? ''}`}
        </p>
        <h2 className="product-title">{product.title}</h2>

        <div>
          <p className="section-label">Size</p>
          <div className="chips" style={{ marginTop: 8 }}>
            {product.availableSizes.map((size) => {
              const verdict = verdictFor(size);
              return (
                <button
                  key={size}
                  type="button"
                  className={[
                    'chip',
                    size === selectedSize && 'chip--selected',
                    verdict && `chip--${verdictTone(verdict)}`,
                    size === recommendedSize && 'chip--star',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => selectSize(size)}
                >
                  {size}
                </button>
              );
            })}
          </div>
          {recommendedSize && (
            <p className="note" style={{ marginTop: 12 }}>
              ★ {recommendedSize} looks like your size
            </p>
          )}
          {/*
            The page's own photo, turned into a calibrated reference. Retailers
            print the model's height because drape depends on the wearer;
            comparing it against the user's height is the one sentence no size
            chart can say.
          */}
          {product.modelHeightCm !== null && account && (
            <p className="note note--model" style={{ marginTop: 12 }}>
              {modelHeightCopy(product.modelHeightCm, account.heightCm)}
            </p>
          )}
        </div>
      </section>

      <section className="card">
        <p className="section-label">Fit</p>

        {/*
          A disabled button with no explanation reads as broken. There are two
          honest reasons to have no chart here, and they mean different things
          to the user: one resolves on its own, the other never will.
        */}
        {!sizeChart &&
          (parsingSizeChart ? (
            <div>
              <p className="note">Reading this page&apos;s size chart…</p>
              <div className="skeleton" style={{ marginTop: 8 }} />
            </div>
          ) : (
            <p className="note">
              This retailer publishes no measurements for this item, and its size labels don&apos;t
              state any either — so there&apos;s nothing to compare you against. Try-on still works.
            </p>
          ))}

        {sizeChart && fitEstimates.length === 0 && (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => void handleEstimateFit()}
          >
            How would this fit me?
          </button>
        )}

        {shownEstimate && (
          <FitDial
            verdict={shownEstimate.verdict}
            confidence={shownEstimate.confidence}
            size={shownEstimate.size}
            rationale={shownEstimate.rationale}
          />
        )}

        {selectedEstimate?.caveats.map((caveat) => (
          <p key={caveat} className="note note--caveat">
            {CAVEAT_COPY[caveat]}
          </p>
        ))}
      </section>

      <section className="card">
        <p className="section-label">Try on</p>

        {/*
          The photo is asked for at the moment it is needed, not during
          onboarding. Show what is on file: a photo the user cannot see is a
          photo they cannot tell is wrong, or out of date, or someone else's.
        */}
        <div className="portrait-row">
          {(portraitPreview ?? account?.portraitUrl) && (
            <img
              className="portrait-avatar"
              src={portraitPreview ?? account?.portraitUrl ?? ''}
              alt="Your try-on photo"
            />
          )}
          <p className="portrait-row-copy">
            {hasPortrait
              ? 'Clothes are rendered onto this photo.'
              : 'Add a chest-up photo and see clothes on you. Fit advice works without it.'}
          </p>
          <label className="btn--ghost" style={{ cursor: 'pointer' }}>
            <input
              type="file"
              accept="image/*"
              disabled={portraitBusy}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handlePortraitFile(file);
                // Clear it, so picking the same file twice still fires onChange.
                e.target.value = '';
              }}
            />
            {portraitBusy ? 'Uploading…' : hasPortrait ? 'Replace' : 'Add photo'}
          </label>
        </div>

        {tryOnStatus === 'running' && (
          <TryOnStage state="dressing" garmentImageUrl={product.imageUrls[0] ?? null} />
        )}

        {tryOnStatus === 'done' && tryOnResult && (
          <TryOnStage
            state="revealed"
            garmentImageUrl={product.imageUrls[0] ?? null}
            resultUrl={tryOnResult.url}
            retailerLabel={product.brand ?? product.retailer}
          />
        )}

        {tryOnStatus === 'error' && tryOnError && (
          <TryOnStage state="error" garmentImageUrl={null} errorMessage={tryOnError.userMessage} />
        )}

        {tryOnStatus !== 'running' && (
          <button
            type="button"
            className={tryOnStatus === 'done' ? 'btn btn--secondary' : 'btn btn--primary'}
            onClick={() => void handleTryOn()}
            disabled={!hasPortrait}
          >
            {tryOnStatus === 'done' ? 'Try again' : 'Try it on'}
          </button>
        )}

        {/*
          The polaroid is the thing people want to send to someone — "should I
          buy this?" is a two-person decision. Only a persisted URL is offered:
          sharing an ephemeral one hands a friend a link that dies in two hours.
        */}
        {tryOnStatus === 'done' && tryOnResult && isPersisted(tryOnResult) && (
          <div className="share-row">
            <button
              type="button"
              className="btn--ghost"
              onClick={() => {
                void navigator.clipboard.writeText(tryOnResult.url).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                });
              }}
            >
              {copied ? 'Copied ✓' : 'Copy link'}
            </button>
            <button
              type="button"
              className="btn--ghost"
              onClick={() => void chrome.tabs.create({ url: tryOnResult.url })}
            >
              Open full size
            </button>
          </div>
        )}

        {tryOnResult && !isPersisted(tryOnResult) && (
          <p className="note note--caveat">
            Preview only — this image expires shortly and won&apos;t be saved with the item.
          </p>
        )}
      </section>

      <section className="card card--tint">
        {auth.signedIn ? (
          <button
            type="button"
            className={justSaved ? 'btn btn--saved' : 'btn btn--primary'}
            onClick={() => void handleSaveToCart()}
            disabled={!selectedSize || justSaved}
          >
            {justSaved ? '✓ In your cart' : 'Save to universal cart'}
          </button>
        ) : (
          // The wall appears here and nowhere earlier.
          <>
            <p className="note">Sign in to keep this in your cart across every store.</p>
            <SignIn auth={auth} compact />
          </>
        )}
      </section>

      {error && <p className="note note--error">{error}</p>}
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
    <header className="panel-header">
      <h1 className="wordmark">Slip</h1>
      <nav className="panel-tabs" aria-label="Panel sections">
        <button
          type="button"
          className={tab === 'product' ? 'panel-tab panel-tab--active' : 'panel-tab'}
          onClick={() => setTab('product')}
        >
          This item
        </button>
        <button
          type="button"
          className={tab === 'cart' ? 'panel-tab panel-tab--active' : 'panel-tab'}
          onClick={() => setTab('cart')}
        >
          Cart
        </button>
      </nav>
      {auth.signedIn && (
        <button type="button" className="btn--ghost" onClick={() => void auth.signOut()}>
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
      <p className="note">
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
    <div className="card" style={compact ? { boxShadow: 'none', padding: 0 } : undefined}>
      {!compact && <p className="section-label">Sign in</p>}

      <input
        className="field"
        type="email"
        placeholder="Email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        className="field"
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
        className="btn btn--primary"
        onClick={() => void auth.signInWithPassword(email, password)}
        disabled={auth.busy || !email || !password}
      >
        {auth.busy ? 'Working…' : 'Sign in'}
      </button>

      {showPassword ? (
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => void auth.signInWithGoogle()}
          disabled={auth.busy}
        >
          Continue with Google
        </button>
      ) : (
        <button type="button" className="btn--ghost" onClick={() => setShowPassword(true)}>
          Use Google instead
        </button>
      )}

      {/* The seeded judge account, findable without a README. */}
      <button
        type="button"
        className="btn--ghost"
        disabled={auth.busy}
        onClick={() => void auth.signInWithPassword('judge@slip.demo', 'TryItOn2026!')}
      >
        Judging Slip? Use the demo account
      </button>

      {auth.error && <p className="note note--error">{auth.error}</p>}
    </div>
  );
}
