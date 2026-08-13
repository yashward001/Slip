import { create } from 'zustand';
import type { FitEstimate, Product, SizeChart, TryOnError, TryOnResult } from '@slip/shared';

/**
 * Side panel state.
 *
 * Deliberately holds no derived data — fit verdicts and try-on images arrive
 * from the backend already computed. This store is a cache of server responses
 * plus UI selection, nothing more.
 */

export type TryOnStatus = 'idle' | 'running' | 'done' | 'error';

interface SlipState {
  /** Null when the current tab is not a recognised product page. */
  product: Product | null;
  adapterId: string | null;
  sizeChart: SizeChart | null;
  /** True while the LLM fallback is parsing a chart the adapter missed. */
  parsingSizeChart: boolean;

  /** Set once onboarding completes. Null means the scan page must run first. */
  bodyProfileId: string | null;
  showScan: boolean;

  selectedSize: string | null;
  fitEstimates: FitEstimate[];
  recommendedSize: string | null;

  tryOnStatus: TryOnStatus;
  /**
   * The try-on image, still tagged with whether it is safe to keep.
   * `'ephemeral'` results can be shown but not saved — the cart rejects them.
   */
  tryOnResult: TryOnResult | null;
  tryOnError: TryOnError | null;
  error: string | null;

  setProduct: (product: Product | null, adapterId?: string | null) => void;
  setSizeChart: (sizeChart: SizeChart | null) => void;
  setParsingSizeChart: (parsing: boolean) => void;
  setBodyProfileId: (id: string | null) => void;
  setShowScan: (show: boolean) => void;
  selectSize: (size: string) => void;
  setFitEstimates: (estimates: FitEstimate[], recommendedSize: string | null) => void;
  setTryOn: (status: TryOnStatus, result?: TryOnResult | null) => void;
  setTryOnError: (error: TryOnError | null) => void;
  setError: (error: string | null) => void;
  reset: () => void;
}

const initialProductState = {
  product: null,
  adapterId: null,
  sizeChart: null,
  parsingSizeChart: false,
  selectedSize: null,
  fitEstimates: [],
  recommendedSize: null,
  tryOnStatus: 'idle' as TryOnStatus,
  tryOnResult: null,
  tryOnError: null,
  error: null,
};

export const useSlipStore = create<SlipState>((set) => ({
  ...initialProductState,
  bodyProfileId: null,
  showScan: false,

  setProduct: (product, adapterId = null) =>
    // A new product invalidates every downstream result, so this resets rather
    // than merges — a stale fit verdict on a new garment is worse than none.
    // The body profile survives: it is a property of the user, not the page.
    set({ ...initialProductState, product, adapterId }),

  setSizeChart: (sizeChart) => set({ sizeChart, parsingSizeChart: false }),
  setParsingSizeChart: (parsingSizeChart) => set({ parsingSizeChart }),
  setBodyProfileId: (bodyProfileId) => set({ bodyProfileId, showScan: false }),
  setShowScan: (showScan) => set({ showScan }),
  selectSize: (selectedSize) => set({ selectedSize }),
  setFitEstimates: (fitEstimates, recommendedSize) => set({ fitEstimates, recommendedSize }),
  setTryOn: (tryOnStatus, tryOnResult = null) => set({ tryOnStatus, tryOnResult }),
  setTryOnError: (tryOnError) => set({ tryOnError }),
  setError: (error) => set({ error }),
  reset: () => set({ ...initialProductState, bodyProfileId: null, showScan: false }),
}));
