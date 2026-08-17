import { useCallback, useEffect, useState } from 'react';
import {
  garmentCategoryForProduct,
  type CartListResponse,
  type OutfitRunResponse,
} from '@slip/shared';
import { api } from '../lib/api.js';
import { CartMasthead, StoreBag } from '../ui/StoreBag.js';
import { VERDICT_LABEL } from '../ui/FitDial.js';

/**
 * The universal cart.
 *
 * The cross-store claim is carried visually: each retailer's slice is a paper
 * shopping bag with its own accent and monogram, stacked in one place under a
 * masthead of overlapping store dots. Three bags, one cart — no caption.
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

  if (loading) {
    return (
      <div className="empty">
        <div className="skeleton" style={{ width: 180, margin: '0 auto 10px' }} />
        <div className="skeleton" style={{ width: 120, margin: '0 auto' }} />
      </div>
    );
  }
  if (error) return <p className="note note--error">{error}</p>;
  if (!cart || cart.items.length === 0) {
    return (
      <div className="empty">
        <span className="empty-art" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
            <path
              d="M8 12 h18 l-2 16 a3 3 0 0 1 -3 3 h-8 a3 3 0 0 1 -3 -3 Z"
              stroke="var(--berry)"
              strokeWidth="2.2"
              strokeLinejoin="round"
              fill="var(--berry-tint)"
            />
            <path
              d="M12 12 v-3 a5 5 0 0 1 10 0 v3"
              stroke="var(--berry)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </span>
        <h2 className="empty-title">Your bags are empty</h2>
        <p className="empty-copy">
          Try something on, pick a size, and save it — items from every store end up here together.
        </p>
      </div>
    );
  }

  const stores = cart.groups.map((group) => group.retailer);

  return (
    <section>
      <CartMasthead stores={stores} itemCount={cart.items.length} />

      {/*
        The cross-shop try-on. Sits above the bags because it acts on a
        selection spanning all of them, and it shows whenever there is more
        than one item — the ticks alone would never explain themselves.
      */}
      {cart.items.length > 1 && (
        <div className="outfit-card" style={{ marginBottom: 16 }}>
          <h4 className="outfit-title">
            {selected.size > 0
              ? `Try on ${selected.size} ${selected.size === 1 ? 'item' : 'items'} together`
              : 'Wear them together'}
          </h4>

          {selected.size === 0 ? (
            <p className="note">
              Tick items from any bags — a shirt from one shop under a jacket from another — and
              Slip renders them in the order they&apos;d be worn.
            </p>
          ) : (
            <p className="note">
              Each garment is rendered in turn and layered onto the last, so this takes a few
              seconds per item.
            </p>
          )}

          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void tryOnTogether()}
            disabled={selected.size === 0 || outfit?.status === 'processing'}
          >
            {outfit?.status === 'processing'
              ? `Dressing ${outfit.completed + 1} of ${outfit.steps.length}…`
              : 'Try these on together'}
          </button>

          {selected.size > 0 && (
            <button type="button" className="btn--ghost" onClick={() => setSelected(new Set())}>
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
            <figure className="polaroid">
              <div className="polaroid-window">
                <img
                  className="polaroid-after"
                  src={outfit.result.url}
                  alt="Everything worn together"
                />
              </div>
              <figcaption className="polaroid-caption">
                <span className="polaroid-caption-main">Worn together</span>
                <span className="polaroid-caption-store">
                  {outfit.completed} of {outfit.steps.length}
                </span>
              </figcaption>
            </figure>
          )}

          {/*
            A partial image is worth showing: the garments before the failure
            were rendered and paid for.
          */}
          {outfitError && <p className="note note--error">{outfitError}</p>}
        </div>
      )}

      {cart.groups.map((group) => (
        <StoreBag
          key={group.retailer}
          retailer={group.retailer}
          label={group.label}
          itemCount={group.items.length}
          subtotal={
            group.subtotal !== null
              ? `${group.subtotal.toFixed(2)} ${group.currency ?? ''}`.trim()
              : null
          }
        >
          {group.items.map((item) => (
            <div key={item.id} className="bag-item">
              {/*
                Selection lives on the item itself: the point of the cart is
                that it spans shops, so an outfit is assembled by ticking
                across bags rather than within one.
              */}
              <input
                type="checkbox"
                className="pick"
                checked={selected.has(item.id)}
                onChange={() => toggle(item.id)}
                aria-label={`Include ${item.product.title} in the outfit`}
              />
              {item.tryOnImageUrl && <img className="bag-thumb" src={item.tryOnImageUrl} alt="" />}
              <div className="bag-item-body">
                <a
                  className="bag-item-title"
                  href={item.product.productUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.product.title}
                </a>
                <p className="bag-item-meta">
                  <span className="size-chip">{item.selectedSize}</span>
                  {item.fitEstimate && ` · ${VERDICT_LABEL[item.fitEstimate.verdict]}`}
                </p>
                <div className="chips" style={{ marginTop: 6 }}>
                  {item.product.availableSizes.map((size) => (
                    <button
                      key={size}
                      type="button"
                      className={
                        size === item.selectedSize
                          ? 'chip chip--selected chip--small'
                          : 'chip chip--small'
                      }
                      onClick={() => void changeSize(item.id, size)}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="bag-remove"
                onClick={() => void remove(item.id)}
                aria-label={`Remove ${item.product.title}`}
              >
                ×
              </button>
            </div>
          ))}
        </StoreBag>
      ))}
    </section>
  );
}
