import { useCallback, useEffect, useState } from 'react';
import type { CartListResponse } from '@slip/shared';
import { api } from '../lib/api.js';

/**
 * The universal cart.
 *
 * Grouped by retailer, with the span stated explicitly at the top. A flat list
 * of garments looks like any other wishlist — "3 stores, one cart" is the one
 * line that says what this actually is, so it leads.
 */
export function CartView({ accessToken }: { accessToken: string }) {
  const [cart, setCart] = useState<CartListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  /** Re-read after a mutation. Shows the spinner; the mount path does not. */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCart(await api.listCart(accessToken));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  // Initial fetch. Cancellation matters here: the side panel is destroyed the
  // moment the user closes it, which is easily mid-request.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const next = await api.listCart(accessToken);
        if (!cancelled) {
          setCart(next);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  async function remove(id: string) {
    try {
      await api.deleteCartItem(id, accessToken);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function changeSize(id: string, selectedSize: string) {
    try {
      await api.updateCartItemSize(id, selectedSize, accessToken);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (loading) return <p className="muted">Loading your cart…</p>;
  if (error) return <p className="error">{error}</p>;
  if (!cart || cart.items.length === 0) {
    return (
      <p className="muted">
        Nothing saved yet. Try something on, pick a size, and save it — items from every store end
        up here together.
      </p>
    );
  }

  return (
    <section>
      <h3>
        {cart.items.length} {cart.items.length === 1 ? 'item' : 'items'} · {cart.retailerCount}{' '}
        {cart.retailerCount === 1 ? 'store' : 'stores'}
      </h3>

      {cart.groups.map((group) => (
        <div key={group.retailer} className="retailer-group">
          <h4>
            {group.label}
            {group.subtotal !== null && (
              <span className="muted">
                {' '}
                · {group.subtotal.toFixed(2)} {group.currency ?? ''}
              </span>
            )}
          </h4>

          <ul className="cart-items">
            {group.items.map((item) => (
              <li key={item.id}>
                {item.tryOnImageUrl && (
                  <img className="cart-thumb" src={item.tryOnImageUrl} alt="" />
                )}
                <div className="cart-item-body">
                  <a href={item.product.productUrl} target="_blank" rel="noreferrer">
                    {item.product.title}
                  </a>
                  <p className="muted">
                    {item.selectedSize}
                    {item.fitEstimate && ` · ${item.fitEstimate.verdict}`}
                  </p>
                  <div className="sizes">
                    {item.product.availableSizes.map((size) => (
                      <button
                        key={size}
                        type="button"
                        className={size === item.selectedSize ? 'size selected' : 'size'}
                        onClick={() => void changeSize(item.id, size)}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="button" onClick={() => void remove(item.id)} aria-label="Remove">
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
