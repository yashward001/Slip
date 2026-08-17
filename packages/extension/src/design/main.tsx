import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@slip/shared/design/tokens.css';
import '../ui/ui.css';
import { TryOnStage } from '../ui/TryOnStage.js';
import { CartMasthead, StoreBag } from '../ui/StoreBag.js';
import {
  FIXTURE_GARMENT,
  FIXTURE_RESULT,
  FIXTURE_THUMB_BLAZER,
  FIXTURE_THUMB_JEANS,
  FIXTURE_THUMB_SHIRT,
} from './fixtures.js';

/**
 * The design gallery: every component, every state, fixture data only.
 *
 * No chrome.* APIs, no fetch, no YouCam units. Screenshot the product here;
 * iterate on visuals here; QA states here. Currently the two hero screens —
 * the rest of the states land as the components they belong to are rebuilt.
 */

function Section({
  title,
  width,
  children,
}: {
  title: string;
  width: number;
  children: React.ReactNode;
}) {
  return (
    <section className="gallery-section">
      <h3 className="gallery-label">{title}</h3>
      <div className="gallery-frame" style={{ width }}>
        {children}
      </div>
    </section>
  );
}

function Gallery() {
  return (
    <main className="gallery">
      <header className="gallery-head">
        <h1>Slip — design gallery</h1>
        <p>Fixture data only. Frames are panel-width (348px inner).</p>
      </header>

      <Section title="Try-on · dressing (the wait)" width={348}>
        <TryOnStage state="dressing" garmentImageUrl={FIXTURE_GARMENT} />
      </Section>

      <Section title="Try-on · revealed (the hero)" width={348}>
        <TryOnStage
          state="revealed"
          garmentImageUrl={FIXTURE_GARMENT}
          resultUrl={FIXTURE_RESULT}
          retailerLabel="Zara"
        />
      </Section>

      <Section title="Try-on · error" width={348}>
        <TryOnStage
          state="error"
          garmentImageUrl={null}
          errorMessage="This retailer won’t let us use its product photo for a try-on. The item can still be saved to your cart."
        />
      </Section>

      <Section title="Cart · three stores, one place" width={348}>
        <CartMasthead stores={['hm', 'zara', 'shein']} itemCount={4} />

        <StoreBag retailer="hm" label="H&M" itemCount={2} subtotal="79.80 SGD">
          <div className="bag-item">
            <img className="bag-thumb" src={FIXTURE_THUMB_SHIRT} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                Relaxed Fit Shirt
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">L</span> · fits well
              </p>
            </div>
          </div>
          <div className="bag-item">
            <img className="bag-thumb" src={FIXTURE_THUMB_JEANS} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                Loose Fit Jeans
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">32/32</span> · roomy at the waist
              </p>
            </div>
          </div>
        </StoreBag>

        <StoreBag retailer="zara" label="Zara" itemCount={1} subtotal="279.00 SGD">
          <div className="bag-item">
            <img className="bag-thumb" src={FIXTURE_THUMB_BLAZER} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                100% Wool Regular Fit Suit Blazer
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">50</span> · no size chart published
              </p>
            </div>
          </div>
        </StoreBag>

        <StoreBag retailer="shein" label="Shein" itemCount={1} subtotal="19.90 SGD">
          <div className="bag-item">
            <img className="bag-thumb" src={FIXTURE_THUMB_SHIRT} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                Oversized Graphic Tee
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">M</span> · snug across the chest
              </p>
            </div>
          </div>
        </StoreBag>
      </Section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
