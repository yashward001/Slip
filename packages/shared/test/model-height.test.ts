import { describe, expect, it } from 'vitest';
import { extractModelHeightCm } from '../src/extract/model-height.js';

/**
 * The number turns the product photo into a calibrated reference — so a
 * mis-parse is worse than a miss. These pin both the phrasings retailers
 * actually use and the traps that must not match.
 */
describe('extractModelHeightCm', () => {
  it('reads the phrasings retailers actually print', () => {
    expect(extractModelHeightCm('Model height: 189 cm')).toBe(189);
    expect(extractModelHeightCm('model height 178cm')).toBe(178);
    expect(extractModelHeightCm('The model is 187 cm tall and wears a size M')).toBe(187);
    expect(extractModelHeightCm('Height of the model: 175 cm')).toBe(175);
    // H&M puts the height before the size, with feet-and-inches in between.
    expect(extractModelHeightCm(`The model is 189cm/6'2" and wears a size L`)).toBe(189);
  });

  it('never reads a bare measurement as a person', () => {
    // "189 cm" out of a size table must not become a model.
    expect(extractModelHeightCm('Length: 189 cm · Chest: 112 cm')).toBeNull();
    expect(extractModelHeightCm('Free shipping over 100 cm of ribbon')).toBeNull();
  });

  it('rejects implausible heights as mis-parses', () => {
    expect(extractModelHeightCm('Model height: 989 cm')).toBeNull();
    // Two-digit numbers never match: adult models are three-digit cm.
    expect(extractModelHeightCm('Model height: 89 cm')).toBeNull();
  });

  it('returns null when the page simply does not say', () => {
    expect(extractModelHeightCm('Regular fit blazer in a fabric blend.')).toBeNull();
  });
});
