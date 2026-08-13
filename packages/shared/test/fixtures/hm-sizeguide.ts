import type { HmSizeGuideResponse } from '../../src/adapters/hm.js';
import guide from './captured/hm-sizeguide-1348295003.json' with { type: 'json' };

/**
 * Captured verbatim from
 * `https://www2.hm.com/pxa/v1/en_us/hm/sizeguide/1348295003`.
 *
 * 11 rows × 15 size columns. A **body**-measurement chart — the intro copy
 * says "Measure your waist at the narrowest point" — which puts H&M on the
 * opposite side of `SizeChart.basis` from Zara's flat-garment guides.
 */
export const HM_SIZE_GUIDE = guide as unknown as HmSizeGuideResponse;
