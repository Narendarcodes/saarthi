/**
 * Spec 04: plain-language lines for what Saarthi could and could not read from a standard (AC4.2), and the
 * import form check (AC4.1). Pure functions only (Node-testable).
 */
export type ParseReport = {issuer: string; clauses: number; tables: number; equations_text_layer: number; equations_need_extraction: number;
  pages: number; pages_with_text: number; figure_pages: number; passages: number; embedder: string | null; embedder_is_mock: boolean};
export type KbEdition = {id: string; edition: string; issuer: string; parse_report: ParseReport | null};
export type MissingCode = {code: string; page: number; doc: string};

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export function readLines(r: ParseReport | null, activeEmbed: string | null = null): {ok: string[]; gaps: string[]} {
  if (!r) return {ok: ['Imported before Spec 04: clauses and passages are in the library.'], gaps: ['No read report for this edition. Re-import to get one.']};
  const ok = [`${n(r.clauses, 'clause')} and ${n(r.tables, 'table')} read from the text layer (${r.pages_with_text} of ${r.pages} pages have text).`];
  if (r.equations_text_layer) ok.push(`${n(r.equations_text_layer, 'equation')} readable in the text layer.`);
  const gaps: string[] = [];
  if (r.equations_need_extraction) gaps.push(`${n(r.equations_need_extraction, 'equation')} not in the text layer, flagged for extraction.`);
  if (r.figure_pages) gaps.push(`${n(r.figure_pages, 'page')} with figures or images: not read. Values in charts need an expert.`);
  if (r.pages_with_text < r.pages) gaps.push(`${n(r.pages - r.pages_with_text, 'page')} without a text layer (scanned): not read.`);
  if (r.embedder_is_mock) gaps.push('Search vectors are a mock (keyword hashing), not a real embedding model.');
  else if (!activeEmbed) gaps.push(`Stored with ${r.embedder}, but searches now use a mock because no embedding model is set for this server.`);
  else ok.push(`Search vectors: ${r.embedder}.`);
  return {ok, gaps};
}

export function importErrors(f: {issuer: string; edition: string; pdf: string}): string[] {
  const out: string[] = [];
  if (f.issuer !== 'IRC' && f.issuer !== 'MoRTH') out.push('Choose IRC or MoRTH');
  if (!f.edition.trim()) out.push('Enter the edition you expect, e.g. IRC:58-2015');
  else if (f.issuer === 'IRC' && !/^IRC:(SP:)?\d+-\d{4}$/.test(f.edition.trim())) out.push('IRC editions look like IRC:58-2015 or IRC:SP:73-2018');
  if (!f.pdf.trim().toLowerCase().endsWith('.pdf')) out.push('Enter the path of the standard PDF');
  return out;
}

export const APPROVAL: Record<string, string> = {pending_expert_verification: 'Awaiting expert', expert_confirmed: 'Approved', rejected: 'Rejected'};
