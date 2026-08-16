export type { RetailerAdapter, AdapterContext } from './types.js';
export {
  adapters,
  resolveAdapter,
  resolveAdapterForUrl,
  supportedHostnames,
  matchesProductPage,
  extractProduct,
  type ExtractionResult,
} from './registry.js';
export {
  zaraAdapter,
  chartFromGuide,
  chartFromMeasureGuide,
  measureGuideUrl,
  resolveStoreId,
  resolveProductId,
  setRelayedZaraGlobals,
  type ZaraMeasureGuideResponse,
  type RelayedZaraGlobals,
} from './zara.js';
export {
  hmAdapter,
  chartFromSizeGuide,
  sizeGuideUrl,
  garmentTypeFromGuideType,
  looksLikeBodyChart,
  type HmSizeGuideResponse,
} from './hm.js';
export { sheinAdapter } from './shein.js';
