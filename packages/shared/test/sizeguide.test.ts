import { describe, expect, it } from 'vitest';
import {
  chartFromSizeGuide,
  garmentTypeFromGuideType,
  looksLikeBodyChart,
  sizeGuideUrl,
} from '../src/adapters/hm.js';
import { chartFromMeasureGuide } from '../src/adapters/zara.js';
import { isRange, maxOf, minOf, parseMeasurementCell } from '../src/extract/measurement.js';
import { estimateFit } from '../src/fit/estimate.js';
import { HM_SIZE_GUIDE } from './fixtures/hm-sizeguide.js';
import { HM_SIZES } from './fixtures/hm-jeans.js';
import {
  ZARA_BOTTOMS_MEASURE_GUIDE,
  ZARA_BOTTOMS_SIZES,
  ZARA_TOPS_MEASURE_GUIDE,
} from './fixtures/zara-tee.js';

describe('measurement cell parsing', () => {
  it('parses ranges', () => {
    expect(parseMeasurementCell('73-75')).toEqual({ min: 73, max: 75 });
    expect(parseMeasurementCell('100-104')).toEqual({ min: 100, max: 104 });
  });

  it('parses scalars and comma decimals', () => {
    expect(parseMeasurementCell('81')).toBe(81);
    expect(parseMeasurementCell('81,5')).toBe(81.5);
    expect(parseMeasurementCell('56.0 cm')).toBe(56);
  });

  it('returns null rather than guessing', () => {
    expect(parseMeasurementCell('')).toBeNull();
    expect(parseMeasurementCell('n/a')).toBeNull();
  });

  it('does not attempt vulgar fractions', () => {
    // These only appear in inch rows, which we never read. A fraction reaching
    // the parser means we are reading the wrong row.
    expect(parseMeasurementCell('½')).toBeNull();
  });
});

describe('H&M size guide — captured payload', () => {
  const chart = chartFromSizeGuide(HM_SIZE_GUIDE, HM_SIZES)!;

  it('builds the endpoint URL from the article id', () => {
    expect(sizeGuideUrl('1348295003')).toBe(
      'https://www2.hm.com/pxa/v1/en_us/hm/sizeguide/1348295003',
    );
  });

  it('reads garment family from sizeGuideType rather than guessing', () => {
    expect(garmentTypeFromGuideType('lowerbodyinch')).toBe('bottom');
    expect(garmentTypeFromGuideType('upperbody')).toBe('top');
    expect(garmentTypeFromGuideType(undefined)).toBe('unknown');
    expect(chart.garmentType).toBe('bottom');
  });

  it('is a BODY chart — the opposite of Zara', () => {
    // Two retailers, opposite sides of the distinction. This assertion pair is
    // the whole argument for modelling `basis` instead of picking a convention.
    expect(chart.basis).toBe('body');
    expect(chartFromMeasureGuide(ZARA_TOPS_MEASURE_GUIDE, 'top')!.basis).toBe('garment');
  });

  it('detects the body-chart wording in the guide copy', () => {
    expect(looksLikeBodyChart(HM_SIZE_GUIDE[0]!)).toBe(true);
    expect(looksLikeBodyChart({ introComponentItems: [{ description: 'Laid flat' }] })).toBe(false);
  });

  it('keys the chart by the page size labels so it joins to availableSizes', () => {
    expect(Object.keys(chart.measurements).sort()).toEqual([...HM_SIZES].sort());
  });

  it('reads cm rows and never the inch rows', () => {
    // "28\"" column of "Waist cm" is 73-75. The inch row says 28½-29½, and if
    // that leaked through, waist would be ~29 rather than ~74.
    const waist = chart.measurements['28/30']!.waist!;
    expect(waist).toEqual({ min: 73, max: 75 });
  });

  it('preserves ranges instead of collapsing to a midpoint', () => {
    const hip = chart.measurements['32/32']!.hip!;
    expect(isRange(hip)).toBe(true);
    expect(minOf(hip)).toBe(99);
    expect(maxOf(hip)).toBe(101);
  });

  it('joins the length rows on the inseam half of the size label', () => {
    // Same waist (32), different inseam — must pull from different length rows.
    // The captured product stocks only 30 and 32 inseams; the guide's 34" row
    // exists but no size uses it, which is fine and must not break the join.
    const l30 = chart.measurements['32/30']!.inseam!;
    const l32 = chart.measurements['32/32']!.inseam!;

    expect(l30).toEqual({ min: 79, max: 80 });
    expect(l32).toEqual({ min: 82, max: 84 });
    expect(l30).not.toEqual(l32);
  });

  it('reads the 34-inseam row when a size actually asks for it', () => {
    const withLong = chartFromSizeGuide(HM_SIZE_GUIDE, ['32/34'])!;
    expect(withLong.measurements['32/34']!.inseam).toEqual({ min: 86, max: 88 });
  });

  it('increases waist monotonically across sizes', () => {
    const byWaist = ['28/32', '30/32', '32/32', '33/32', '34/32', '36/32'];
    const series = byWaist.map((size) => minOf(chart.measurements[size]!.waist!));
    for (let i = 1; i < series.length; i++) {
      expect(series[i]!).toBeGreaterThan(series[i - 1]!);
    }
  });

  it('returns null on a guide with no usable table', () => {
    expect(chartFromSizeGuide([])).toBeNull();
    expect(chartFromSizeGuide([{ sizeGuideOne: [] }])).toBeNull();
  });
});

describe('Zara bottoms — captured payload', () => {
  const chart = chartFromMeasureGuide(ZARA_BOTTOMS_MEASURE_GUIDE, 'bottom')!;

  it('maps the bottoms zone vocabulary, which shares nothing with tops', () => {
    const size28 = chart.measurements['28 (US 28)']!;
    expect(size28.waist).toBeDefined();
    expect(size28.hip).toBeDefined();
    expect(size28.length).toBeDefined();
  });

  it('proves keying on tableTitleZone was right, not zoneId', () => {
    // zoneId "A" is chest on the tee and waist on the jean. Keying on the
    // letter would map a waist measurement into the chest field.
    const tops = chartFromMeasureGuide(ZARA_TOPS_MEASURE_GUIDE, 'top')!;
    expect(tops.measurements['S']!.chest).toBeDefined();
    expect(tops.measurements['S']!.waist).toBeUndefined();

    expect(chart.measurements['28 (US 28)']!.waist).toBeDefined();
    expect(chart.measurements['28 (US 28)']!.chest).toBeUndefined();
  });

  it('doubles waist and hips into circumferences', () => {
    // Flat waist 37.0 × 2 = 74 cm, against a 28in (71.1 cm) nominal body
    // waist — about 3 cm of ease, which is right for a jean.
    expect(chart.measurements['28 (US 28)']!.waist).toBe(74);
    expect(chart.measurements['36 (US 36)']!.waist).toBe(98);
    expect(chart.measurements['28 (US 28)']!.hip).toBe(96);
  });

  it('leaves absolute lengths alone', () => {
    // front-length-lower is 104.5 cm — obviously a full length, not a half.
    expect(chart.measurements['28 (US 28)']!.length).toBe(104.5);
  });

  it('excludes rises, which have no body counterpart', () => {
    const size28 = chart.measurements['28 (US 28)']!;
    expect(size28.sleeve).toBeUndefined();
    expect(size28.shoulder).toBeUndefined();
  });

  it('reports no unknown zones — every captured zone is mapped', () => {
    const unknown: string[] = [];
    chartFromMeasureGuide(ZARA_BOTTOMS_MEASURE_GUIDE, 'bottom', (z) => unknown.push(z));
    expect(unknown).toEqual([]);
  });

  it('is monotonic across all seven sizes', () => {
    const waists = ZARA_BOTTOMS_SIZES.map((s) => chart.measurements[s]!.waist as number);
    const hips = ZARA_BOTTOMS_SIZES.map((s) => chart.measurements[s]!.hip as number);

    for (let i = 1; i < waists.length; i++) {
      expect(waists[i]!).toBeGreaterThan(waists[i - 1]!);
      expect(hips[i]!).toBeGreaterThan(hips[i - 1]!);
    }
  });

  it('excludes arm width from tops verdicts pending resolution', () => {
    // 21.5 cm at S: a flat half-circumference would double to a 43 cm bicep,
    // plausible-but-large. Unresolved, so it stays out of the chart entirely
    // rather than feeding a guessed factor into a real verdict.
    const tops = chartFromMeasureGuide(ZARA_TOPS_MEASURE_GUIDE, 'top')!;
    for (const row of Object.values(tops.measurements)) {
      expect(Object.values(row)).not.toContain(21.5);
      expect(Object.values(row)).not.toContain(43);
    }
  });
});

describe('fit engine over ranges', () => {
  const body = {
    shoulderWidthCm: 41,
    chestCm: 95,
    waistCm: 80,
    hipCm: 98,
    inseamCm: 81,
    armLengthCm: 59,
    torsoLengthCm: 52,
  };

  const chart = chartFromSizeGuide(HM_SIZE_GUIDE, HM_SIZES)!;

  it('scores a real H&M body chart end to end', () => {
    const estimate = estimateFit(body, chart, '32/32');
    expect(estimate.perMeasurementDeltas.length).toBeGreaterThan(0);
    expect(estimate.confidence).toBeGreaterThan(0);
  });

  it('carries the range through to the delta rather than hiding it', () => {
    const estimate = estimateFit(body, chart, '32/32');
    const waist = estimate.perMeasurementDeltas.find((d) => d.measurement === 'waist')!;
    expect(waist.garmentRangeCm).toBeDefined();
    expect(waist.garmentRangeCm!.min).toBeLessThan(waist.garmentRangeCm!.max);
  });

  it('flags a range that straddles two verdicts instead of picking one', () => {
    // A body sitting on the boundary of the published interval is genuinely
    // ambiguous in the retailer's own data. That must cost confidence and be
    // stated, not resolved silently by taking a midpoint.
    const wideChart = {
      ...chart,
      measurements: { M: { waist: { min: 60, max: 120 } } },
    };
    const estimate = estimateFit(body, wideChart, 'M');
    expect(estimate.caveats).toContain('size_range_spans_verdicts');
  });

  it('does not flag a decisive range', () => {
    const tightChart = {
      ...chart,
      measurements: { M: { waist: { min: 79.5, max: 80.5 } } },
    };
    const estimate = estimateFit(body, tightChart, 'M');
    expect(estimate.caveats).not.toContain('size_range_spans_verdicts');
  });

  it('takes the tighter reading of an ambiguous range', () => {
    const estimate = estimateFit(
      body,
      {
        ...chart,
        measurements: { M: { waist: { min: 60, max: 120 } } },
      },
      'M',
    );
    // Not 'loose' — the low end says too small, and that is worth surfacing.
    expect(['too_small', 'snug']).toContain(estimate.verdict);
  });
});
