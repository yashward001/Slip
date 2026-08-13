import type { Product } from './product.js';
import type { FitEstimate } from './fit.js';

/**
 * An item in the universal cart.
 *
 * The cart spans retailers and syncs between the extension and the mobile app,
 * so it stores a full `Product` snapshot rather than a reference — the source
 * page may be gone or changed by the time the user opens the app.
 */
export interface CartItem {
  id: string;
  userId: string;
  /** Snapshot of the product as scraped, not a live reference. */
  product: Product;
  /** The size the user picked, matching `product.availableSizes`. */
  selectedSize: string;
  /** Fit estimate for `selectedSize`. Null if the user had no body profile yet. */
  fitEstimate: FitEstimate | null;
  /**
   * URL of the try-on image in **our** storage. Never a YouCam result URL —
   * those expire two hours after the task completes, which would turn every
   * saved item into a broken image. `AddCartItemRequest` enforces this at the
   * type level by accepting only a persisted `TryOnResult`.
   */
  tryOnImageUrl: string | null;
  /** ISO 8601 timestamp. */
  addedAt: string;
}
