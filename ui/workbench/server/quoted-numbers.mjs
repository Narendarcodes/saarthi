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

/** Citation brackets ([S2], [Doc p.12], [Sheet!G12]) and page references (p. 12, pp. 3-4, page 7) are checked by the
 *  source chips, not here; they are removed before the number check. */
export const withoutCitations = text => String(text ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\b(?:pp?\.|pages?)\s*\d+(?:\s*[-–]\s*\d+)?/gi, ' ');

/**
 * R3 (owner 13 Dec 2026): number grounding on live Ask. Each answer line (EvidenceCard) whose numbers are not all in the
 * tool data (plus the question and scope the model was given) loses its sources, so every view renders it Unverified,
 * and carries `unverifiedNumbers` naming them. "VDF is 4.5 [S2]" when S2 says 4.2 -> unverifiedNumbers ['4.5'].
 * Components built from tool output (FindingCards, ValueCompare) are tool numbers by construction and pass through.
 * @param {object[]} parts answer parts
 * @param {unknown[]} results tool results the model read, and any given text (question, scope)
 * @returns {{parts: object[], flagged: string[]}}
 */
export function groundParts(parts, results) {
  const flagged = [];
  const out = parts.map(p => {
    if (p?.kind !== 'EvidenceCard' || !p.text) return p;
    const bad = [...new Set(unsourcedNumbers(withoutCitations(p.text), results))];
    if (!bad.length) return p;
    flagged.push(...bad);
    const {sources: _dropped, ...rest} = p;
    return {...rest, unverifiedNumbers: bad};
  });
  return {parts: out, flagged};
}
