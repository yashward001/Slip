import { create } from 'zustand';
import type { FitEstimate, Product, SizeChart } from '@slip/shared';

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

  selectedSize: string | null;
  fitEstimates: FitEstimate[];
  recommendedSize: string | null;

  tryOnStatus: TryOnStatus;
  tryOnImageUrl: string | null;
  error: string | null;

  setProduct: (product: Product | null, adapterId?: string | null) => void;
  setSizeChart: (sizeChart: SizeChart | null) => void;
  setParsingSizeChart: (parsing: boolean) => void;
  selectSize: (size: string) => void;
  setFitEstimates: (estimates: FitEstimate[], recommendedSize: string | null) => void;
  setTryOn: (status: TryOnStatus, imageUrl?: string | null) => void;
  setError: (error: string | null) => void;
  reset: () => void;
}

const initialState = {
  product: null,
  adapterId: null,
  sizeChart: null,
  parsingSizeChart: false,
  selectedSize: null,
  fitEstimates: [],
  recommendedSize: null,
  tryOnStatus: 'idle' as TryOnStatus,
  tryOnImageUrl: null,
  error: null,
};

export const useSlipStore = create<SlipState>((set) => ({
  ...initialState,

  setProduct: (product, adapterId = null) =>
    // A new product invalidates every downstream result, so this resets rather
    // than merges — a stale fit verdict on a new garment is worse than none.
    set({ ...initialState, product, adapterId }),

  setSizeChart: (sizeChart) => set({ sizeChart, parsingSizeChart: false }),
  setParsingSizeChart: (parsingSizeChart) => set({ parsingSizeChart }),
  selectSize: (selectedSize) => set({ selectedSize }),
  setFitEstimates: (fitEstimates, recommendedSize) => set({ fitEstimates, recommendedSize }),
  setTryOn: (tryOnStatus, tryOnImageUrl = null) => set({ tryOnStatus, tryOnImageUrl }),
  setError: (error) => set({ error }),
  reset: () => set(initialState),
}));
