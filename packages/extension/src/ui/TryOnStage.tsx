import { useEffect, useState } from 'react';

/**
 * The try-on surface: the wait, the reveal, and the failure.
 *
 * ## Why the wait gets this much design
 *
 * A YouCam task takes seconds, which makes this the longest-dwell screen in
 * the product. A spinner says "computing"; a swaying hanger and fitting-room
 * patter say "your garment is being handled". Same wait, different feeling —
 * and it is the screen a judge will watch longest, because they have to.
 *
 * ## Why the reveal is a curtain lift
 *
 * The product's whole claim is flat photo → worn photo. The reveal plays that
 * claim: the garment shot sits on the stage, and the composite wipes up over
 * it like a curtain, so the transformation is *legible* rather than a swap
 * you might blink through. Reduced motion cuts straight to the end state via
 * the tokens layer zeroing animation durations.
 */

export type TryOnStageState = 'dressing' | 'revealed' | 'error';

const PATTER = [
  'Pinning the sleeves…',
  'Matching the light…',
  'Steaming out the wrinkles…',
  'Checking the drape…',
  'One last look in the mirror…',
];

/** Rotating fitting-room copy. Cycles slowly; never blocks anything. */
function Patter() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setIndex((i) => (i + 1) % PATTER.length), 2600);
    return () => clearInterval(timer);
  }, []);

  return (
    <p className="stage-patter" aria-live="polite">
      {PATTER[index]}
    </p>
  );
}

export function TryOnStage({
  state,
  garmentImageUrl,
  resultUrl,
  retailerLabel,
  errorMessage,
}: {
  state: TryOnStageState;
  /** The flat product shot — the "before". */
  garmentImageUrl: string | null;
  /** The composite — the "after". Required for `revealed`. */
  resultUrl?: string | null;
  /** e.g. "Zara". Printed on the polaroid caption. */
  retailerLabel?: string | null;
  errorMessage?: string | null;
}) {
  if (state === 'error') {
    return (
      <div className="stage stage--error" role="alert">
        <p className="stage-error-copy">{errorMessage ?? 'That one didn’t come out. Try again?'}</p>
      </div>
    );
  }

  if (state === 'dressing') {
    return (
      <div className="stage stage--dressing">
        <div className="stage-rail" aria-hidden="true">
          <div className="stage-hanger">
            {garmentImageUrl ? (
              <img className="stage-garment" src={garmentImageUrl} alt="" />
            ) : (
              <div className="stage-garment stage-garment--blank" />
            )}
          </div>
        </div>
        <div className="stage-shimmer" aria-hidden="true" />
        <Patter />
      </div>
    );
  }

  return (
    <figure className="polaroid">
      <div className="polaroid-window">
        {/* The before, underneath — what the shop showed. */}
        {garmentImageUrl && <img className="polaroid-before" src={garmentImageUrl} alt="" />}
        {/* The after, wiping up over it — what Slip made. */}
        {resultUrl && (
          <img className="polaroid-after" src={resultUrl} alt="The garment, worn by you" />
        )}
      </div>
      <figcaption className="polaroid-caption">
        <span className="polaroid-caption-main">Worn by you</span>
        {retailerLabel && <span className="polaroid-caption-store">{retailerLabel}</span>}
      </figcaption>
    </figure>
  );
}
