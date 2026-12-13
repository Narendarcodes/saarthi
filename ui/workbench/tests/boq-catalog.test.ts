// Owner 13 Dec 2026: the BOQ cost workbook is a catalogue document (dpr_catalog, format xlsx, page_count = sheets);
// Overview > Sources and Documents read it from the catalogue and open it on the BOQ tab; GET /boq is the fallback only.
// node --experimental-strip-types --test tests/boq-catalog.test.ts   (synthetic data only)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {boqFallbackDoc, groupSources, kindOf, openHref, sourceTotals, totalsText, withFallback} from '../src/review/sources.ts';

const SRC = join(import.meta.dirname, '..', 'src');
const pdf = {id: 'p1', filename: 'Reports__Main Report-R1.pdf', doc_type: 'main_report', revision_label: 'R0', page_count: 77, processing_status: 'ingested'};
const book = {id: 'x1', filename: 'Cost Estimate - Road works (R4) (15.09.2026).xlsx', doc_type: 'cost_estimate', format: 'xlsx',
  revision_label: 'R0', page_count: 74, processing_status: 'registered'};

test('the catalogue workbook sits in Cost with sheets, revision and a BOQ-tab link; sheets are not counted as pages', () => {
  const g = groupSources([pdf, book]);
  const cost = g.find(x => x.id === 'cost')!;
  assert.equal(cost.docs.length, 1);
  const d = cost.docs[0];
  assert.deepEqual({id: d.id, name: d.name, kind: d.kind, pages: d.pages, unit: d.unit, revision: d.revision, status: d.status},
    {id: 'x1', name: 'Cost Estimate - Road works (R4) (15.09.2026)', kind: 'xlsx', pages: 74, unit: 'sheets', revision: 'R0', status: 'Registered, BOQ check not run yet'});
  assert.equal(cost.pages, 0);
  assert.equal(openHref('NH753B', d), '#/p/NH753B/evaluation-centre/boq');
  assert.equal(openHref('NH753B', g.find(x => x.id === 'main')!.docs[0]), null);  // PDFs keep the page viewer
  const t = sourceTotals(g);
  assert.deepEqual(t, {documents: 2, pdfs: 1, pages: 77, workbooks: 1, sheets: 74});
  assert.equal(totalsText(t), '2 documents registered: 77 pages in 1 PDF, 74 sheets in 1 workbook');
  assert.equal(totalsText({documents: 3, pdfs: 3, pages: 10, workbooks: 0, sheets: 0}), '3 documents registered, 10 pages');
  assert.equal(groupSources([{...book, processing_status: 'ingested'}])[5].docs[0].status, 'Checked on the BOQ tab');
});

test('format falls back to the extension for catalogues without the column', () => {
  assert.equal(kindOf({filename: 'a.XLSX'}), 'xlsx');
  assert.equal(kindOf({filename: 'a.pdf'}), 'pdf');
  assert.equal(kindOf({format: 'pptx', filename: 'deck'}), 'pptx');
});

test('GET /boq fallback fills Cost only when the catalogue has no cost document', () => {
  const findings = {workbook: {path: 'Cost Estimate.xlsx', sheets: 74, sha256: 'abc'}, run_at: 't'};
  const withBook = groupSources([pdf, book]);
  assert.equal(boqFallbackDoc(withBook, findings), null);
  const without = groupSources([pdf]);
  const fb = boqFallbackDoc(without, findings)!;
  assert.deepEqual({kind: fb.kind, pages: fb.pages, fallback: fb.fallback, name: fb.name}, {kind: 'xlsx', pages: 74, fallback: true, name: 'Cost Estimate'});
  assert.equal(withFallback(without, fb).find(g => g.id === 'cost')!.docs.length, 1);
  assert.equal(boqFallbackDoc(without, {workbook: null}), null);
  assert.equal(boqFallbackDoc(null, findings), null);
});

test('screens read the catalogue; /boq is fetched only through the fallback hook', () => {
  const home = readFileSync(join(SRC, 'screens/ProjectHome.tsx'), 'utf8');
  const docs = readFileSync(join(SRC, 'screens/Documents.tsx'), 'utf8');
  const hook = readFileSync(join(SRC, 'data/useBoqFallback.ts'), 'utf8');
  for (const s of [home, docs]) {
    assert.match(s, /groupSources\(catalog\.documents\)/);
    assert.match(s, /useBoqFallback\(projectId, !!\w+ && !\w+\.find\(g => g\.id === 'cost'\)\?\.docs\.length\)/);
    assert.match(s, /openHref\(projectId, d\)/);
    assert.doesNotMatch(s, /dprUrl\('\/boq'/);
    assert.doesNotMatch(s, /evaluation-centre\/boq/);  // the link is built by openHref, not typed
  }
  assert.match(hook, /if \(!needed\) return;/);
});

test('IRC checks name the edition from the data, not a typed "IRC:37"', () => {
  const irc = readFileSync(join(SRC, 'screens/IrcChecks.tsx'), 'utf8');
  assert.doesNotMatch(irc, />IRC:37 cl\./);
  assert.match(irc, /\{data\.edition\} cl\. \{r\.clause_no\}/);
});
