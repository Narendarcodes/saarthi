/**
 * Spec 02 AC2.6 / AC2.7. Pure, Node-testable.
 *  - checkSides: every check row names its two sides "DPR" (the values read from the DPR, with page) and
 *    "Standard" (the IRC/MoRTH clause it is judged against, or, for a consistency check, the other DPR document).
 *    Never "A" / "B".
 *  - missingStandards: codes cited in the check's clause, title or message that the Knowledge Base does not hold.
 *    A code with an edition (IRC:58-2015) must match an edition in the library; a bare code (IRC:58) matches any
 *    edition of that standard.
 */
import type {Check} from './areas.ts';
import type {EvidenceSource} from '../evidence/source.ts';

const CODE = /\b(IRC|MoRTH|MORTH)\s*:\s*((?:SP\s*:\s*)?\d+)(?:\s*[-–]\s*(\d{4}))?/gi;

/** Normalised code: "IRC:SP:84-2019", "IRC:37". */
export function normCode(issuer: string, num: string, year?: string): string {
  const i = /^morth$/i.test(issuer) ? 'MoRTH' : 'IRC';
  const n = num.replace(/\s+/g, '').toUpperCase().replace(/^SP:/, 'SP:');
  return `${i}:${n}${year ? `-${year}` : ''}`;
}

export function citedCodes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(CODE)) out.push(normCode(m[1], m[2], m[3]));
  return [...new Set(out)];
}

export type Library = {editions: string[]; standards: string[]};

/** Library from the catalogue: standard_id "IRC:37", edition "IRC:37-2018". */
export function libraryOf(standards: {standard_id: string; edition: string}[] | null | undefined): Library {
  const norm = (s: string) => citedCodes(s)[0] ?? s;
  return {editions: (standards ?? []).map(s => norm(s.edition)), standards: (standards ?? []).map(s => norm(s.standard_id).replace(/-\d{4}$/, ''))};
}

export function inLibrary(code: string, lib: Library): boolean {
  if (/-\d{4}$/.test(code)) return lib.editions.includes(code);
  return lib.standards.includes(code) || lib.editions.some(e => e.startsWith(`${code}-`));
}

/** basis: the governing-code line the register gives the rule (register.ts proposedSeverity), when there is one. */
export function missingStandards(c: Pick<Check, 'clause' | 'title' | 'message'>, lib: Library, basis = ''): string[] {
  return citedCodes([c.clause ?? '', c.title, c.message, basis].join(' ')).filter(code => !inLibrary(code, lib));
}

export type DprSide = {label: 'DPR'; items: {text: string; source: EvidenceSource}[]};
export type StandardSide = {label: 'Standard'; text: string; note?: string};

/**
 * The two sides of a check. DPR: the values read from the DPR (up to two, each with its page).
 * Standard: the code clause; a check with no clause tests the DPR against itself and says so.
 */
export function checkSides(c: Pick<Check, 'values' | 'clause'>, basis = '', max = 2): {dpr: DprSide; standard: StandardSide} {
  const dpr: DprSide = {label: 'DPR', items: c.values.slice(0, max).map(v => ({text: `${v.label}: ${v.value}`, source: v.source}))};
  const codes = citedCodes(basis);
  const agree = c.values.length > 1 ? 'the DPR values must agree with each other' : 'consistency check within the DPR';
  const standard: StandardSide = c.clause
    ? {label: 'Standard', text: c.clause}
    : codes.length
      ? {label: 'Standard', text: codes.join(' / '), note: `governing code, no clause linked yet; ${agree}`}
      : {label: 'Standard', text: 'No code clause', note: agree};
  return {dpr, standard};
}
