import { FIT_VERDICTS, type FitVerdict } from '@slip/shared';

/**
 * The verdict, drawn as a position rather than a badge.
 *
 * `FIT_VERDICTS` is ordered smallest → largest and its own doc comment says a
 * UI can map it to a slider — so this is that slider: five stops from rust
 * through amber to sage and back, with the marker sitting on the outcome.
 * "Snug" being *one stop away* from "just right" is information a coloured
 * pill can't carry.
 *
 * ## Honesty rules
 *
 * Low confidence (< 0.5) hollows the marker and prefixes the label with
 * "Rough read" — it never fakes precision with a confident-looking dot. The
 * numeric percentage is deliberately not shown: "62%" implies a calibration
 * the engine doesn't claim. Words and the marker treatment carry it.
 */

export const VERDICT_LABEL: Record<FitVerdict, string> = {
  too_small: 'Runs tight',
  snug: 'Snug',
  good: 'Just right',
  loose: 'Relaxed',
  too_large: 'Runs big',
};

/** Which colour family each stop belongs to. */
const VERDICT_TONE: Record<FitVerdict, 'off' | 'near' | 'good'> = {
  too_small: 'off',
  snug: 'near',
  good: 'good',
  loose: 'near',
  too_large: 'off',
};

export function verdictTone(verdict: FitVerdict): 'off' | 'near' | 'good' {
  return VERDICT_TONE[verdict];
}

export function FitDial({
  verdict,
  confidence,
  size,
  rationale,
}: {
  verdict: FitVerdict;
  /** 0–1, from the fit engine. Below 0.5 the dial declares itself rough. */
  confidence: number;
  /** The size this verdict is for, e.g. "M". */
  size: string;
  rationale?: string | null;
}) {
  const position = FIT_VERDICTS.indexOf(verdict);
  const rough = confidence < 0.5;
  const tone = VERDICT_TONE[verdict];

  return (
    <div className={`dial dial--${tone} ${rough ? 'dial--rough' : ''}`}>
      <div className="dial-verdict">
        <span className="dial-size">{size}</span>
        <span className="dial-word">
          {rough && <span className="dial-rough-note">Rough read — </span>}
          {VERDICT_LABEL[verdict]}
        </span>
      </div>

      <div
        className="dial-track"
        role="img"
        aria-label={`Fit: ${VERDICT_LABEL[verdict]}${rough ? ' (low confidence)' : ''}`}
      >
        {FIT_VERDICTS.map((stop, index) => (
          <span
            key={stop}
            className={`dial-stop dial-stop--${VERDICT_TONE[stop]} ${
              index === position ? 'dial-stop--here' : ''
            }`}
          />
        ))}
      </div>
      <div className="dial-ends" aria-hidden="true">
        <span>tight</span>
        <span>roomy</span>
      </div>

      {rationale && <p className="dial-rationale">{rationale}</p>}
    </div>
  );
}
