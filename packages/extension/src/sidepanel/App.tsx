import { useEffect } from 'react';
import {
  garmentCategoryFor,
  isPersisted,
  resolveGarmentReference,
  type FitCaveat,
} from '@slip/shared';
import { onMessage, sendToTab } from '../lib/messages.js';
import { SCAN_URL, api } from '../lib/api.js';
import { useSlipStore } from './store.js';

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

/**
 * Side panel root.
 *
 * Renders the flow: scan (once) → detect → size → fit → try on → save.
 * The scan step is an iframe over the backend's `/scan` page, which is the
 * same page the mobile app loads in a WebView.
 */
export function App() {
  const {
    product,
    sizeChart,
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

  // Restore the body profile — onboarding is once per user, not per session.
  useEffect(() => {
    void chrome.storage.local.get('bodyProfileId').then((stored) => {
      if (typeof stored['bodyProfileId'] === 'string') setBodyProfileId(stored['bodyProfileId']);
    });
  }, [setBodyProfileId]);

  // The scan page reports completion by postMessage from its iframe.
  useEffect(() => {
    function handle(event: MessageEvent) {
      const data = event.data as { type?: string; profileId?: string } | null;
      if (data?.type === 'SLIP_SCAN_COMPLETE' && data.profileId) {
        void chrome.storage.local.set({ bodyProfileId: data.profileId });
        setBodyProfileId(data.profileId);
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
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id != null) sendToTab(tab.id, { type: 'REQUEST_RESCAN' });
    });
  }, []);

  async function handleEstimateFit() {
    if (!sizeChart || !bodyProfileId) return;
    try {
      const res = await api.estimateFit({
        bodyProfileId,
        sizeChart,
        ...(useSlipStore.getState().adapterId
          ? { retailerId: useSlipStore.getState().adapterId! }
          : {}),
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
      const started = await api.startTryOn({
        bodyProfileId,
        garmentImageUrl: product.imageUrls[0] ?? '',
        modelWornImageUrl: product.modelWornImageUrl,
        garmentCategory: category,
      });

      // Poll until terminal. The backend re-hosts the result on success.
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
      setError((e as Error).message);
      setTryOn('error');
    }
  }

  async function handleSaveToCart() {
    if (!product || !selectedSize) return;
    try {
      await api.addCartItem({
        product,
        selectedSize,
        // Only a persisted result may be saved. An ephemeral YouCam URL dies
        // in two hours, so the type refuses it and we simply save without the
        // image rather than storing something that will break.
        tryOnResult: tryOnResult && isPersisted(tryOnResult) ? tryOnResult : null,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // --- Onboarding gate ---------------------------------------------------
  if (showScan || !bodyProfileId) {
    return (
      <main className="slip">
        <h1>Slip</h1>
        {showScan ? (
          <iframe className="scan" src={SCAN_URL} title="Body scan" allow="camera; microphone" />
        ) : (
          <section>
            <p className="muted">
              Slip needs a quick body scan before it can estimate fit or run a try-on. It takes two
              photos and about a minute — the full-body one never leaves your device.
            </p>
            <button type="button" onClick={() => setShowScan(true)}>
              Start body scan
            </button>
          </section>
        )}
      </main>
    );
  }

  if (!product) {
    return (
      <main className="slip">
        <h1>Slip</h1>
        <p className="muted">
          Open a product page on a supported retailer and Slip will pick it up.
        </p>
      </main>
    );
  }

  const selectedEstimate = fitEstimates.find((e) => e.size === selectedSize);

  return (
    <main className="slip">
      <h1>Slip</h1>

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
        <button
          type="button"
          onClick={() => void handleTryOn()}
          disabled={tryOnStatus === 'running'}
        >
          {tryOnStatus === 'running' ? 'Working…' : 'Try it on'}
        </button>

        {tryOnResult && <img className="tryon" src={tryOnResult.url} alt="Virtual try-on result" />}

        {/* An ephemeral result is viewable but not savable — say so rather
            than letting the save button fail silently. */}
        {tryOnResult && !isPersisted(tryOnResult) && (
          <p className="caveat">
            Preview only — this image expires shortly and won&apos;t be saved with the item.
          </p>
        )}

        {tryOnError && <p className="error">{tryOnError.userMessage}</p>}
      </section>

      <section>
        <button type="button" onClick={() => void handleSaveToCart()} disabled={!selectedSize}>
          Save to universal cart
        </button>
      </section>

      {error && <p className="error">{error}</p>}
    </main>
  );
}
