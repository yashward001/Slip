export {
  GARMENT_TYPES,
  MEASUREMENT_UNITS,
  SIZE_CHART_BASES,
  SIZE_CHART_SOURCES,
  type SizeChartBasis,
  type SizeChartSource,
} from './product.js';
export type {
  Product,
  Colorway,
  ImageCandidate,
  SizeChart,
  SizeMeasurements,
  MeasurementValue,
  MeasurementRange,
  GarmentType,
  MeasurementUnit,
} from './product.js';

export type {
  BodyProfile,
  BodyMeasurements,
  PoseLandmark,
  PoseLandmarks,
  PoseWorldLandmarks,
} from './body.js';

export type {
  FitEstimate,
  FitVerdict,
  FitCaveat,
  MeasurementDelta,
  MeasurementKey,
} from './fit.js';
export { FIT_VERDICTS } from './fit.js';

export type { GarmentCategory, TryOnResult, TryOnError, TryOnErrorCode } from './vto.js';
export { GARMENT_CATEGORIES, isPersisted } from './vto.js';

export type { CartItem } from './cart.js';

export type {
  ApiError,
  HealthResponse,
  CreateBodyProfileRequest,
  CreateBodyProfileResponse,
  MyBodyProfileResponse,
  OutfitRunResponse,
  OutfitStepStatus,
  StartOutfitRequest,
  VtoRequest,
  VtoResponse,
  VtoStatusResponse,
  FitRequest,
  FitResponse,
  ParseSizeChartRequest,
  ParseSizeChartResponse,
  CartListResponse,
  UpdateCartItemRequest,
  UpdateCartItemResponse,
  MigrateBodyProfileRequest,
  MigrateBodyProfileResponse,
  AddCartItemRequest,
  AddCartItemResponse,
  DeleteCartItemResponse,
} from './api.js';
