// Spec 14 AC14.16: every number an Ask answer quotes must appear, digit for digit, in the tool output it was given.
// Digits inside identifiers (BOQ-L1, G12, R4) are not quantities and are skipped; thousands separators are ignored.

const NUM = /(?<![\p{L}\d.,])\d[\d,]*(?:\.\d+)?/gu;

/**
 * Numbers in a text, thousands separators removed (Indian or Western grouping), trailing separators dropped.
 * @param {string} text answer or serialized tool result
 * @returns {string[]} numbers as digit strings, in order
 */
export function numbersIn(text) {
  return [...String(text ?? '').matchAll(NUM)].map(m => m[0].replace(/,+$/, '').replace(/,/g, ''));
}

/**
 * Numbers the answer quotes that no tool result contains exactly.
 * @param {string} answer final answer text
 * @param {unknown[]} results tool results the model read (any JSON)
 * @returns {string[]} unsourced numbers; empty when every number is tool output
 */
export function unsourcedNumbers(answer, results) {
  const known = new Set(results.flatMap(r => numbersIn(typeof r === 'string' ? r : JSON.stringify(r))));
  return numbersIn(answer).filter(n => !known.has(n));
}
