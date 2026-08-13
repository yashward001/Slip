import { describe, expect, it } from 'vitest';
import {
  chartFromGuide,
  chartFromMeasureGuide,
  measureGuideUrl,
  resolveProductId,
  resolveStoreId,
} from '../src/adapters/zara.js';
import { resolveAdapter, supportedHostnames } from '../src/adapters/registry.js';
import { resolveGarmentReference } from '../src/vto/reference.js';
import { rankImages } from '../src/extract/images.js';
import {
  ZARA_BODY_GUIDE,
  ZARA_TOPS_MEASURE_GUIDE as ZARA_MEASURE_GUIDE,
} from './fixtures/zara-tee.js';

const SIZES = ['S', 'M', 'L', 'XL'];

describe('Zara — basis resolution', () => {
  it('reads garment basis from measureGuideInfo, never from the numbers', () => {
    const chart = chartFromMeasureGuide(ZARA_MEASURE_GUIDE, 'top')!;
    expect(chart.basis).toBe('garment');
    expect(chart.source).toBe('adapter');
  });

  it('reads body basis from sizeGuideInfo', () => {
    const chart = chartFromMeasureGuide(ZARA_BODY_GUIDE, 'top')!;
    expect(chart.basis).toBe('body');
  });

  it('prefers garment when both are published', () => {
    // A flat measurement is a fact about the cloth; a body chart already has
    // the retailer's own ease opinion baked in.
    const both = {
      sizeGuideInfo: ZARA_BODY_GUIDE.sizeGuideInfo,
      measureGuideInfo: ZARA_MEASURE_GUIDE.measureGuideInfo,
    };
    expect(chartFromMeasureGuide(both, 'top')!.basis).toBe('garment');
  });

  it('returns null when neither is present — never guesses', () => {
    expect(
      chartFromMeasureGuide({ sizeGuideInfo: null, measureGuideInfo: null }, 'top'),
    ).toBeNull();
  });
});

describe('Zara — measurement mapping', () => {
  const chart = chartFromMeasureGuide(ZARA_MEASURE_GUIDE, 'top')!;

  it('maps every observed zone to the right measurement', () => {
    const small = chart.measurements['S']!;
    expect(small.chest).toBeDefined();
    expect(small.length).toBeDefined();
    expect(small.sleeve).toBeDefined();
    expect(small.shoulder).toBeDefined();
  });

  it('doubles girth half-measures into circumferences', () => {
    // Observed flat chest S 56.0 cm is a half-measure.
    expect(chart.measurements['S']!.chest).toBe(112);
    expect(chart.measurements['M']!.chest).toBe(116);
    expect(chart.measurements['L']!.chest).toBe(120);
    expect(chart.measurements['XL']!.chest).toBe(124);
  });

  it('does NOT double linear measurements', () => {
    // Doubling back width or sleeve length would be worse than not doubling
    // at all — this is the assertion that catches a blanket-doubling bug.
    expect(chart.measurements['S']!.shoulder).toBe(49.0);
    expect(chart.measurements['S']!.sleeve).toBe(63.0);
    expect(chart.measurements['S']!.length).toBe(67.0);
  });

  it('does not double a body chart', () => {
    const body = chartFromMeasureGuide(ZARA_BODY_GUIDE, 'top')!;
    expect(body.measurements['S']!.chest).toBe(88);
  });

  it('drops zones with no body counterpart without warning about them', () => {
    const unknown: string[] = [];
    chartFromMeasureGuide(ZARA_MEASURE_GUIDE, 'top', (zone) => unknown.push(zone));
    // zone-name-arm-width is mapped to null: known, intentionally ignored.
    expect(unknown).toEqual([]);
  });

  it('reports genuinely unmapped zones so we can add them', () => {
    const unknown: string[] = [];
    chartFromGuide(
      {
        sizes: [
          {
            name: 'S',
            measures: [
              { tableTitleZone: 'zone-name-chest', dimensions: [{ unitId: 'cm', value: '56.0' }] },
              { tableTitleZone: 'zone-name-mystery', dimensions: [{ unitId: 'cm', value: '9.0' }] },
            ],
          },
        ],
      },
      'garment',
      'top',
      (zone) => unknown.push(zone),
    );
    expect(unknown).toEqual(['zone-name-mystery']);
  });

  it('reads cm and never converts from inches itself', () => {
    const chart2 = chartFromGuide(
      {
        sizes: [
          {
            name: 'S',
            measures: [
              {
                tableTitleZone: 'zone-name-back-width',
                dimensions: [
                  { unitId: 'in', value: '99.9' },
                  { unitId: 'cm', value: '43.0' },
                ],
              },
            ],
          },
        ],
      },
      'garment',
      'top',
    )!;
    expect(chart2.measurements['S']!.shoulder).toBe(43.0);
  });
});

describe('Zara — chart monotonicity', () => {
  it('increases across sizes for every measurement', () => {
    // A non-monotonic chart means the parse is wrong — sizes mismatched,
    // rows transposed, or units mixed.
    const chart = chartFromMeasureGuide(ZARA_MEASURE_GUIDE, 'top')!;

    for (const key of ['chest', 'length', 'sleeve', 'shoulder'] as const) {
      const series = SIZES.map((size) => chart.measurements[size]![key]!);
      expect(series.every((v) => typeof v === 'number')).toBe(true);

      for (let i = 1; i < series.length; i++) {
        expect(series[i]!).toBeGreaterThan(series[i - 1]!);
      }
    }
  });
});

describe('Zara — id derivation', () => {
  it('reads store id from clientAppConfig, where the live page carries it', () => {
    expect(resolveStoreId({ clientAppConfig: { store: { id: 11719 } } })).toEqual({
      storeId: '11719',
      derived: true,
    });
  });

  it('flags the fallback rather than pretending it derived one', () => {
    // Silently pinning every user to the US catalogue would produce
    // measurements for the wrong regional sizing.
    expect(resolveStoreId(null)).toEqual({ storeId: '11719', derived: false });
  });

  it('uses the COLOUR-level product id, not the parent', () => {
    // The parent id returns no chart. On the LOOSE FIT JEANS page the parent
    // is 556140702 while the four colourways carry their own ids.
    const payload = {
      product: {
        id: 556140702,
        detail: {
          colors: [
            { id: '250', productId: 556169732 },
            { id: '251', productId: 556169729 },
          ],
        },
      },
    };
    expect(resolveProductId(payload, 'https://x')).toBe('556169732');
    expect(resolveProductId(payload, 'https://x', [], '251')).toBe('556169729');
    // The parent must never be what we send.
    expect(resolveProductId(payload, 'https://x')).not.toBe('556140702');
  });

  it('falls back to the URL then a SKU prefix', () => {
    expect(resolveProductId(null, 'https://www.zara.com/p.html?v1=550329804')).toBe('550329804');
    expect(resolveProductId(null, 'https://www.zara.com/p.html', ['550329804-422-2'])).toBe(
      '550329804',
    );
    expect(resolveProductId(null, 'not a url', [])).toBeNull();
  });

  it('builds the documented endpoint URL', () => {
    expect(measureGuideUrl('11719', '550329804')).toBe(
      'https://www.zara.com/itxrest/4/catalog/store/11719/product/550329804/size-measure-guide?locale=en_US',
    );
  });
});

describe('registry', () => {
  it('matches subdomains and ignores www', () => {
    expect(resolveAdapter('www.zara.com')?.id).toBe('zara');
    expect(resolveAdapter('m.zara.com')?.id).toBe('zara');
    expect(resolveAdapter('www2.hm.com')?.id).toBe('hm');
    expect(resolveAdapter('us.shein.com')?.id).toBe('shein');
  });

  it('returns null for an unknown host — tier 1 still handles it', () => {
    expect(resolveAdapter('example.com')).toBeNull();
  });

  it('keeps Shein registered so its host permission survives', () => {
    // Deleting the entry would leave Slip unable to run on Shein at all,
    // which is strictly worse than running generically.
    expect(supportedHostnames()).toContain('shein.com');
    expect(resolveAdapter('shein.com')?.fetchSizeChart).toBeUndefined();
  });
});

describe('lower-body guard', () => {
  const flatOnly = {
    imageUrls: ['https://cdn.example/packshot.jpg'],
    modelWornImageUrl: null,
    imageCandidates: rankImages(['https://cdn.example/packshot.jpg']),
  };

  const modelShot = {
    imageUrls: ['https://cdn.example/model-front.jpg'],
    modelWornImageUrl: 'https://cdn.example/model-front.jpg',
    imageCandidates: rankImages(['https://cdn.example/model-front.jpg']),
  };

  it('refuses lower_body when only a flat shot exists', () => {
    const result = resolveGarmentReference(flatOnly, 'lower_body');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('lower_body_requires_worn_image');
      expect(result.error.retryable).toBe(false);
    }
  });

  it('refuses full_body for the same reason', () => {
    expect(resolveGarmentReference(flatOnly, 'full_body').ok).toBe(false);
  });

  it('allows lower_body when a model-worn image is available', () => {
    const result = resolveGarmentReference(modelShot, 'lower_body');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.kind).toBe('model_worn');
  });

  it('allows upper_body on a flat shot but warns', () => {
    const result = resolveGarmentReference(flatOnly, 'upper_body');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.kind).toBe('flat_product');
      expect(result.warning).toBeDefined();
    }
  });

  it('reports the failing confidence so the refusal is debuggable', () => {
    const result = resolveGarmentReference(flatOnly, 'lower_body');
    if (!result.ok) expect(result.error.message).toMatch(/scored 0\.0/);
  });
});
