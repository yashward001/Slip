/**
 * Fixture data for the design gallery. Inline SVG stand-ins, no network.
 *
 * The people and garments are deliberately illustrations, not photos: the
 * gallery exists to judge the chrome around the content, and a drawn figure
 * makes it obvious at a glance that nothing here is a live render.
 */

const svg = (body: string, w = 600, h = 800) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`;

/** A flat product shot: a tee on a hanger against seamless paper. */
export const FIXTURE_GARMENT = svg(`
  <rect width="600" height="800" fill="#f1e8db"/>
  <ellipse cx="300" cy="700" rx="260" ry="60" fill="#e7dccc"/>
  <path d="M210 190 L262 160 Q300 186 338 160 L390 190 L442 260 L392 300 L380 268
           L380 560 Q300 588 220 560 L220 268 L208 300 L158 260 Z"
        fill="#ce4770"/>
  <path d="M262 160 Q300 186 338 160 L330 176 Q300 198 270 176 Z" fill="#b23a5f"/>
`);

/** The composite: the same tee, worn. */
export const FIXTURE_RESULT = svg(`
  <rect width="600" height="800" fill="#efe4d3"/>
  <circle cx="300" cy="160" r="58" fill="#c98a63"/>
  <path d="M300 218 q-10 26 0 40 q10 -14 0 -40" fill="#b3785a"/>
  <path d="M212 292 L268 252 Q300 272 332 252 L388 292 L428 372 L384 400 L376 356
           L376 560 Q300 586 224 560 L224 356 L216 400 L172 372 Z" fill="#ce4770"/>
  <path d="M268 252 Q300 272 332 252 L326 268 Q300 286 274 268 Z" fill="#b23a5f"/>
  <rect x="238" y="560" width="52" height="190" rx="24" fill="#3b3f52"/>
  <rect x="310" y="560" width="52" height="190" rx="24" fill="#3b3f52"/>
  <path d="M172 372 l-8 96 26 6 22 -78 Z" fill="#c98a63"/>
  <path d="M428 372 l8 96 -26 6 -22 -78 Z" fill="#c98a63"/>
`);

/** Small thumbs for cart rows. */
export const FIXTURE_THUMB_SHIRT = svg(
  `<rect width="200" height="260" fill="#f1e8db"/>
   <path d="M62 66 L84 54 Q100 64 116 54 L138 66 L156 96 L136 112 L132 96 L132 200
            Q100 212 68 200 L68 96 L64 112 L44 96 Z" fill="#7a94b8"/>`,
  200,
  260,
);

export const FIXTURE_THUMB_BLAZER = svg(
  `<rect width="200" height="260" fill="#efe4d3"/>
   <path d="M60 64 L100 50 L140 64 L158 100 L138 116 L134 98 L134 204 L100 214 L66 204
            L66 98 L62 116 L42 100 Z" fill="#3b2f27"/>
   <path d="M100 50 L84 92 L100 214 L116 92 Z" fill="#efe4d3"/>
   <path d="M84 60 L100 50 L100 86 Z" fill="#57493d"/>
   <path d="M116 60 L100 50 L100 86 Z" fill="#57493d"/>`,
  200,
  260,
);

export const FIXTURE_THUMB_JEANS = svg(
  `<rect width="200" height="260" fill="#f1e8db"/>
   <path d="M64 48 L136 48 L142 118 L118 226 L104 226 L100 132 L96 226 L82 226 L58 118 Z"
         fill="#5c7291"/>
   <rect x="64" y="48" width="72" height="14" fill="#4c6079"/>`,
  200,
  260,
);
