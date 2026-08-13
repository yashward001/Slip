import { useEffect } from 'react';
import { onMessage, sendToTab } from '../lib/messages.js';
import { api } from '../lib/api.js';
import { useSlipStore } from './store.js';

/**
 * Side panel root.
 *
 * Wiring only — this renders the shape of the flow (detect → size → fit →
 * try on → save) against stubbed backend responses. Visual design comes later;
 * what matters here is that every state the real UI needs has somewhere to live.
 */
export function App() {
  const {
    product,
    sizeChart,
    selectedSize,
    fitEstimates,
    recommendedSize,
    tryOnStatus,
    tryOnImageUrl,
    error,
    setProduct,
    setSizeChart,
    setParsingSizeChart,
    selectSize,
    setFitEstimates,
    setTryOn,
    setError,
  } = useSlipStore();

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
    if (!sizeChart) return;
    try {
      // TODO(fit): pass the real body profile once onboarding stores one.
      const res = await api.estimateFit({ bodyProfileId: 'mock-user-profile', sizeChart });
      setFitEstimates(res.estimates, res.recommendedSize);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleTryOn() {
    if (!product) return;
    setTryOn('running');
    try {
      // TODO(vto): personImageUrl comes from the stored body photo.
      const started = await api.startTryOn({
        personImageUrl: 'TODO-user-photo',
        garmentImageUrl: product.imageUrls[0] ?? '',
        garmentCategory: 'upper_body',
      });
      const result = await api.getTryOn(started.taskId);
      setTryOn(result.status === 'succeeded' ? 'done' : 'error', result.resultImageUrl);
    } catch (e) {
      setTryOn('error');
      setError((e as Error).message);
    }
  }

  async function handleSaveToCart() {
    if (!product || !selectedSize) return;
    try {
      await api.addCartItem({ product, selectedSize, tryOnImageUrl });
    } catch (e) {
      setError((e as Error).message);
    }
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
        {tryOnImageUrl && <img className="tryon" src={tryOnImageUrl} alt="Virtual try-on result" />}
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
