/**
 * Read the model's height off the page, when the retailer states it.
 *
 * Zara prints "Model height: 189 cm"; H&M variants include "The model is
 * 189cm/6'2" and wears a size L". The number is the useful part: shown next
 * to the user's own height, the product photo becomes a calibrated reference
 * — "the model is 2cm taller than you" says how the garment will actually
 * fall, which no size chart can.
 *
 * Deliberately conservative: a match must name the model AND carry a
 * plausible cm value. Matching bare numbers would read "189 cm" out of a
 * measurement table and attribute it to a person.
 */

const PATTERNS: RegExp[] = [
  // "Model height: 189 cm" / "model height 189cm"
  /model\s*height\s*:?\s*(\d{3})\s*cm/i,
  // "The model is 189cm" / "model is 189 cm tall"
  /model\s+is\s+(\d{3})\s*cm/i,
  // "Height of model: 189 cm"
  /height\s+of\s+(?:the\s+)?model\s*:?\s*(\d{3})\s*cm/i,
  // "189cm/6'2" and wears size L" — H&M puts the height first.
  /(\d{3})\s*cm[^.]{0,30}wears\s+(?:a\s+)?size/i,
];

/** Adult-model bounds. Anything outside is a mis-parse, not a person. */
const MIN_CM = 140;
const MAX_CM = 220;

export function extractModelHeightCm(text: string): number | null {
  for (const pattern of PATTERNS) {
    const match = pattern.exec(text);
    const value = match?.[1] ? Number.parseInt(match[1], 10) : null;
    if (value !== null && value >= MIN_CM && value <= MAX_CM) return value;
  }
  return null;
}
