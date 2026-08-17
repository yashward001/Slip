import { useCallback, useEffect, useState } from 'react';
import {
  garmentCategoryForProduct,
  type CartListResponse,
  type OutfitRunResponse,
} from '@slip/shared';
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

  /**
   * Cross-retailer try-on.
   *
   * The cart is the only place that holds garments from different shops at
   * once, which makes it the only place an outfit can be assembled — a shirt
   * from one store under a blazer from another. YouCam renders one garment per
   * task, so the backend chains them; this just picks what goes in.
   */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [outfit, setOutfit] = useState<OutfitRunResponse | null>(null);
  const [outfitError, setOutfitError] = useState<string | null>(null);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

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

  async function tryOnTogether() {
    const bodyProfileId = (await chrome.storage.local.get('bodyProfileId'))['bodyProfileId'];
    if (typeof bodyProfileId !== 'string') {
      setOutfitError('Add your measurements first.');
      return;
    }

    const items = (cart?.items ?? [])
      .filter((item) => selected.has(item.id))
      .map((item) => ({
        id: item.id,
        garmentImageUrl: item.product.imageUrls[0] ?? '',
        // Chart first, then the title. `auto` is refused by the planner, and a
        // blazer with no published chart would otherwise be uncombinable.
        garmentCategory: garmentCategoryForProduct(item.product),
        productUrl: item.product.productUrl,
        alternateImageUrls: item.product.imageUrls.slice(0, 6),
        label: item.product.title,
      }));

    setOutfitError(null);
    setOutfit(null);

    try {
      const started = await api.startOutfit({ bodyProfileId, items }, accessToken);

      // Each garment is a separate render, so this is tens of seconds, not one.
      let state = started;
      while (state.status === 'processing') {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        state = await api.getOutfit(started.outfitId, accessToken);
        setOutfit(state);
      }
      setOutfit(state);
      if (state.error) setOutfitError(state.error.userMessage);
    } catch (e) {
      setOutfitError((e as Error).message);
    }
  }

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

      {/*
        The cross-shop try-on. Sits above the groups because it acts on a
        selection spanning all of them.

        Shown whenever there is more than one item, not only once something is
        ticked. Gating it on a selection meant the checkboxes were the only
        clue the feature existed: an unlabelled square beside each row,
        explaining nothing, enabling something invisible.
      */}
      {cart.items.length > 1 && (
        <section className="outfit">
          <h4>
            {selected.size > 0
              ? `Try on ${selected.size} ${selected.size === 1 ? 'item' : 'items'} together`
              : 'Try several on at once'}
          </h4>

          {selected.size === 0 ? (
            <p className="muted">
              Tick the items you want to see worn together — a shirt from one shop under a jacket
              from another. Slip renders them in the order they&apos;d be worn.
            </p>
          ) : (
            <p className="muted">
              Each garment is rendered in turn and layered onto the last, so this takes a few
              seconds per item.
            </p>
          )}

          <button
            type="button"
            onClick={() => void tryOnTogether()}
            disabled={selected.size === 0 || outfit?.status === 'processing'}
          >
            {outfit?.status === 'processing'
              ? `Rendering ${outfit.completed + 1} of ${outfit.steps.length}…`
              : 'Try these on together'}
          </button>

          {selected.size > 0 && (
            <button type="button" className="link" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          )}

          {/*
            The order is shown because it is not the order they were picked —
            it is the order they are worn, which is what the chain renders.
          */}
          {outfit && (
            <ol className="outfit-steps">
              {outfit.steps.map((step) => (
                <li key={step.id} className={`step-${step.status}`}>
                  {step.label}
                  {step.status === 'running' && ' — rendering…'}
                  {step.status === 'succeeded' && ' ✓'}
                  {step.status === 'failed' && ' — failed'}
                </li>
              ))}
            </ol>
          )}

          {outfit?.result && (
            <img className="tryon" src={outfit.result.url} alt="Everything worn together" />
          )}

          {/*
            A partial image is worth showing: the garments before the failure
            were rendered and paid for.
          */}
          {outfitError && <p className="error">{outfitError}</p>}
        </section>
      )}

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
                {/*
                  Selection lives on the item itself: the point of the cart is
                  that it spans shops, so an outfit is assembled by ticking
                  across groups rather than within one.
                */}
                <input
                  type="checkbox"
                  className="pick"
                  checked={selected.has(item.id)}
                  onChange={() => toggle(item.id)}
                  aria-label={`Include ${item.product.title} in the outfit`}
                />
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
