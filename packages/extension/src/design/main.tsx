import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@slip/shared/design/tokens.css';
import '../ui/ui.css';
import { FIT_VERDICTS } from '@slip/shared';
import { TryOnStage } from '../ui/TryOnStage.js';
import { CartMasthead, StoreBag, storeAccent } from '../ui/StoreBag.js';
import { FitDial } from '../ui/FitDial.js';
import {
  FIXTURE_GARMENT,
  FIXTURE_RESULT,
  FIXTURE_THUMB_BLAZER,
  FIXTURE_THUMB_JEANS,
  FIXTURE_THUMB_SHIRT,
} from './fixtures.js';

/**
 * The design gallery: every component in every state, fixture data only.
 *
 * No chrome.* APIs, no fetch, no YouCam units. Screenshot the product here;
 * iterate on visuals here; QA states here.
 */

function Section({
  title,
  width = 348,
  children,
}: {
  title: string;
  width?: number;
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

function PanelHeaderFixture({ activeTab }: { activeTab: 'product' | 'cart' }) {
  return (
    <header className="panel-header">
      <h1 className="wordmark">Slip</h1>
      <nav className="panel-tabs">
        <button
          type="button"
          className={activeTab === 'product' ? 'panel-tab panel-tab--active' : 'panel-tab'}
        >
          This item
        </button>
        <button
          type="button"
          className={activeTab === 'cart' ? 'panel-tab panel-tab--active' : 'panel-tab'}
        >
          Cart
        </button>
      </nav>
      <button type="button" className="btn--ghost">
        Sign out
      </button>
    </header>
  );
}

function Gallery() {
  return (
    <main className="gallery">
      <header className="gallery-head">
        <h1>Slip — design gallery</h1>
        <p>Fixture data only. Frames are panel-width (348px inner).</p>
      </header>

      <Section title="Panel · header">
        <PanelHeaderFixture activeTab="product" />
      </Section>

      <Section title="Panel · idle (no product detected)">
        <div className="empty">
          <span className="empty-art" aria-hidden="true">
            🧵
          </span>
          <h2 className="empty-title">Nothing to size yet</h2>
          <p className="empty-copy">
            Open a product page on Zara, H&amp;M or Shein and Slip wakes up on its own.
          </p>
        </div>
      </Section>

      <Section title="Panel · product detected (the wake-up)">
        <div className="card card--detected">
          <p className="product-meta">
            <span className="store-mark" style={{ background: storeAccent('zara') }} />
            Zara · 169 SGD
          </p>
          <h2 className="product-title">Comfort Suit Blazer</h2>
          <div>
            <p className="section-label">Size</p>
            <div className="chips" style={{ marginTop: 8 }}>
              {['44', '46', '48', '50', '52', '54'].map((size) => (
                <button
                  key={size}
                  type="button"
                  className={[
                    'chip',
                    size === '50' && 'chip--selected',
                    size === '48' && 'chip--near chip--star',
                    (size === '46' || size === '44') && 'chip--off',
                    size === '50' && 'chip--good',
                    (size === '52' || size === '54') && 'chip--near',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {size}
                </button>
              ))}
            </div>
            <p className="note" style={{ marginTop: 12 }}>
              ★ 48 looks like your size
            </p>
            <p className="note note--model" style={{ marginTop: 12 }}>
              Shown on a 189cm model — you&apos;re 2cm shorter, so expect it to sit a touch longer
              on you.
            </p>
          </div>
        </div>
      </Section>

      <Section title="Fit dial · all five verdicts">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {FIT_VERDICTS.map((verdict, index) => (
            <FitDial
              key={verdict}
              verdict={verdict}
              confidence={0.8}
              size={['XS', 'S', 'M', 'L', 'XL'][index]!}
              rationale={
                verdict === 'good'
                  ? 'Chest and waist both sit inside this cut’s comfortable range.'
                  : undefined
              }
            />
          ))}
        </div>
      </Section>

      <Section title="Fit dial · low confidence & unknown basis">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <FitDial
            verdict="good"
            confidence={0.31}
            size="M"
            rationale="Only one measurement to compare, so treat this loosely."
          />
          <p className="note note--caveat">
            This retailer didn&apos;t say whether their size chart measures bodies or garments, so
            this is a rough read.
          </p>
        </div>
      </Section>

      <Section title="Fit · chart still being read / none published">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card">
            <p className="section-label">Fit</p>
            <p className="note">Reading this page&apos;s size chart…</p>
            <div className="skeleton" />
          </div>
          <div className="card">
            <p className="section-label">Fit</p>
            <p className="note">
              This retailer publishes no measurements for this item, and its size labels don&apos;t
              state any either — so there&apos;s nothing to compare you against. Try-on still works.
            </p>
          </div>
        </div>
      </Section>

      <Section title="Try-on · dressing (the wait)">
        <TryOnStage state="dressing" garmentImageUrl={FIXTURE_GARMENT} />
      </Section>

      <Section title="Try-on · revealed (the hero)">
        <TryOnStage
          state="revealed"
          garmentImageUrl={FIXTURE_GARMENT}
          resultUrl={FIXTURE_RESULT}
          retailerLabel="Zara"
        />
      </Section>

      <Section title="Try-on · errors, in plain warm language">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <TryOnStage
            state="error"
            garmentImageUrl={null}
            errorMessage="This retailer won’t let us use its product photo for a try-on. The item can still be saved to your cart."
          />
          <TryOnStage
            state="error"
            garmentImageUrl={null}
            errorMessage="That photo didn’t work as a try-on subject — it needs your face and shoulders clearly visible. Add a different one and retry."
          />
        </div>
      </Section>

      <Section title="Save · the success beat">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button type="button" className="btn btn--primary">
            Save to universal cart
          </button>
          <button type="button" className="btn btn--saved">
            ✓ In your cart
          </button>
        </div>
      </Section>

      <Section title="Cart · three stores, one place">
        <CartMasthead stores={['hm', 'zara', 'shein']} itemCount={4} />

        <StoreBag retailer="hm" label="H&M" itemCount={2} subtotal="79.80 SGD">
          <div className="bag-item">
            <input type="checkbox" className="pick" defaultChecked aria-label="Include" />
            <img className="bag-thumb" src={FIXTURE_THUMB_SHIRT} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                Relaxed Fit Shirt
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">L</span> · Just right
              </p>
            </div>
            <button type="button" className="bag-remove" aria-label="Remove">
              ×
            </button>
          </div>
          <div className="bag-item">
            <input type="checkbox" className="pick" aria-label="Include" />
            <img className="bag-thumb" src={FIXTURE_THUMB_JEANS} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                Loose Fit Jeans
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">32/32</span> · Relaxed
              </p>
            </div>
            <button type="button" className="bag-remove" aria-label="Remove">
              ×
            </button>
          </div>
        </StoreBag>

        <StoreBag retailer="zara" label="Zara" itemCount={1} subtotal="279.00 SGD">
          <div className="bag-item">
            <input type="checkbox" className="pick" defaultChecked aria-label="Include" />
            <img className="bag-thumb" src={FIXTURE_THUMB_BLAZER} alt="" />
            <div className="bag-item-body">
              <a className="bag-item-title" href="#0">
                100% Wool Regular Fit Suit Blazer
              </a>
              <p className="bag-item-meta">
                <span className="size-chip">50</span> · no size chart published
              </p>
            </div>
            <button type="button" className="bag-remove" aria-label="Remove">
              ×
            </button>
          </div>
        </StoreBag>
      </Section>

      <Section title="Cart · outfit builder (two ticked, mid-render)">
        <div className="outfit-card">
          <h4 className="outfit-title">Try on 2 items together</h4>
          <p className="note">
            Each garment is rendered in turn and layered onto the last, so this takes a few seconds
            per item.
          </p>
          <button type="button" className="btn btn--primary" disabled>
            Dressing 2 of 2…
          </button>
          <ol className="outfit-steps">
            <li className="step-succeeded">Relaxed Fit Shirt ✓</li>
            <li className="step-running">100% Wool Regular Fit Suit Blazer — rendering…</li>
          </ol>
        </div>
      </Section>

      <Section title="Cart · empty">
        <div className="empty">
          <span className="empty-art" aria-hidden="true">
            🛍
          </span>
          <h2 className="empty-title">Your bags are empty</h2>
          <p className="empty-copy">
            Try something on, pick a size, and save it — items from every store end up here
            together.
          </p>
        </div>
      </Section>

      <Section title="Signed out · the wall, where saving happens">
        <div className="card card--tint">
          <p className="note">Sign in to keep this in your cart across every store.</p>
          <input className="field" type="email" placeholder="Email" />
          <input className="field" type="password" placeholder="Password" />
          <button type="button" className="btn btn--primary">
            Sign in
          </button>
          <button type="button" className="btn--ghost">
            Use Google instead
          </button>
        </div>
      </Section>

      <Section title="Onboarding gate · first open">
        <div className="card card--tint" style={{ textAlign: 'center' }}>
          <span className="empty-art" aria-hidden="true">
            👋
          </span>
          <h2 className="empty-title">Your size, everywhere</h2>
          <p className="note">
            Set up once and Slip sizes every product page you open. Three steps — account,
            measurements, and a photo to see clothes on.
          </p>
          <button type="button" className="btn btn--primary">
            Create an account
          </button>
        </div>
      </Section>

      <Section title="Error note · plain language">
        <p className="note note--error">
          We couldn&apos;t check your session just now. Try again in a moment.
        </p>
      </Section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
