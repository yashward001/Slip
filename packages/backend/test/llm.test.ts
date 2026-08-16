import { describe, expect, it } from 'vitest';
import { isConfigured, parseSizeChartFromHtml, reduceHtml } from '../src/services/llm.js';

/**
 * The tier-3 size-chart fallback.
 *
 * The headline test is the last describe block: **this route must never invent
 * a chart.** It shipped doing exactly that — a hardcoded t-shirt chart tagged
 * `source: 'llm-fallback'`, so a jeans page at an unsupported retailer got fit
 * verdicts computed against a completely unrelated garment. Every other guard
 * in the project exists to prevent confidently wrong verdicts; fabricating the
 * input defeats all of them at once.
 */

describe('HTML reduction', () => {
  it('drops scripts, styles, and comments', () => {
    const html = `
      <script>window.__DATA__ = {"tracking": "noise"}</script>
      <style>.size-table { color: red }</style>
      <!-- a comment -->
      <p>Chest 94cm</p>
    `;
    const text = reduceHtml(html);

    expect(text).toContain('Chest 94cm');
    expect(text).not.toContain('tracking');
    expect(text).not.toContain('color: red');
    expect(text).not.toContain('a comment');
  });

  it('preserves table structure — a chart IS a table', () => {
    // Without cell boundaries the numbers become an undifferentiated run and
    // there is no way to tell which size each belongs to.
    const html = '<table><tr><td>M</td><td>94</td><td>76</td></tr></table>';
    const text = reduceHtml(html);

    expect(text).toContain('M |');
    expect(text).toContain('94 |');
  });

  it('decodes the entities a chart actually uses', () => {
    expect(reduceHtml('<p>34&quot; waist</p>')).toContain('34" waist');
    expect(reduceHtml('<p>S&nbsp;M</p>')).toContain('S M');
  });

  it('keeps sizing regions when over budget, not the first N characters', () => {
    // A chart sits well below the fold, so a naive head-slice is the one
    // truncation guaranteed to cut it off.
    const filler = '<p>Free shipping on orders over fifty pounds.</p>'.repeat(400);
    const chart = '<p>Chest cm | 94 | 100 | 106</p>';
    const text = reduceHtml(filler + chart, 2000);

    expect(text).toContain('Chest cm');
    expect(text.length).toBeLessThanOrEqual(2000);
  });

  it('stays within budget', () => {
    const html = '<p>waist 80cm</p>'.repeat(5000);
    expect(reduceHtml(html, 1000).length).toBeLessThanOrEqual(1000);
  });
});

describe('never fabricates a chart', () => {
  it('reports unconfigured rather than pretending', () => {
    // Both matter: isConfigured() drives the /health readout, and the parser
    // must not answer with a chart it did not read from anywhere.
    expect(isConfigured()).toBe(Boolean(process.env['ANTHROPIC_API_KEY']));
  });

  it('returns null with no key — never a placeholder chart', async () => {
    const original = process.env['ANTHROPIC_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];

    try {
      const result = await parseSizeChartFromHtml({
        html: '<div>a jeans page with no chart</div>',
        productUrl: 'https://example.com/jeans',
      });

      expect(result.sizeChart).toBeNull();
      expect(result.confidence).toBe(0);
      expect(result.reason).toMatch(/ANTHROPIC_API_KEY/);
    } finally {
      if (original !== undefined) process.env['ANTHROPIC_API_KEY'] = original;
    }
  });

  it('returns null for HTML with nothing readable in it', async () => {
    const result = await parseSizeChartFromHtml({
      html: '<script>var x = 1</script><style>.a{}</style>',
      productUrl: 'https://example.com/p',
    });

    expect(result.sizeChart).toBeNull();
    expect(result.confidence).toBe(0);
  });
});
