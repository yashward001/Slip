export type {
  Product,
  SizeChart,
  SizeMeasurements,
  GarmentType,
  MeasurementUnit,
} from './product.js';

export type { BodyProfile, BodyMeasurements, PoseLandmark, PoseLandmarks } from './body.js';

export type { FitEstimate, FitVerdict, MeasurementDelta, MeasurementKey } from './fit.js';
export { FIT_VERDICTS } from './fit.js';

export type { CartItem } from './cart.js';

export type {
  ApiError,
  HealthResponse,
  VtoRequest,
  VtoResponse,
  VtoStatusResponse,
  FitRequest,
  FitResponse,
  ParseSizeChartRequest,
  ParseSizeChartResponse,
  CartListResponse,
  AddCartItemRequest,
  AddCartItemResponse,
  DeleteCartItemResponse,
} from './api.js';
