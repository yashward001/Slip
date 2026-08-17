export { extractModelHeightCm } from './model-height.js';
export {
  parseJsonLdBlocks,
  findProductGroup,
  hasProductGroup,
  typeOf,
  imagesOf,
  offersOf,
  isAvailable,
  priceOf,
  brandOf,
  type JsonLdNode,
  type JsonLdProductGroup,
  type JsonLdVariant,
  type JsonLdOffer,
} from './jsonld.js';

export {
  extractProductFromDocument,
  productFromProductGroup,
  groupByColor,
  withSelectedColor,
  withSelectedColorway,
  type ExtractOptions,
} from './product-group.js';

export {
  articleIdOf,
  articleIdFromUrl,
  articleIdFromSku,
  colorIdOf,
  colorwayKeyOf,
} from './article.js';

export {
  isRange,
  minOf,
  maxOf,
  midpointOf,
  scaleValue,
  parseMeasurementCell,
  formatMeasurement,
} from './measurement.js';

export { rankImages, scoreImage, bestModelWornImage, MODEL_WORN_MIN_CONFIDENCE } from './images.js';

export {
  parseNumericSize,
  isNumericSizing,
  sizeChartFromNumericSizes,
  guessGarmentType,
  type NumericSize,
} from './sizes.js';
