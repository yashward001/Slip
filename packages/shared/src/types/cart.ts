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
  /** Supabase Storage URL of the VTO result. Null until a try-on has been run. */
  tryOnImageUrl: string | null;
  /** ISO 8601 timestamp. */
  addedAt: string;
}
