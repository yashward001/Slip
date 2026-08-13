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
  type ZaraMeasureGuideResponse,
} from './zara.js';
export { hmAdapter, findMeasurementTable, parseNextData, chartFromRenderedTable } from './hm.js';
export { sheinAdapter } from './shein.js';
