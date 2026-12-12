// node --experimental-strip-types --test tests/spec12.test.ts  (spec 12 / W3.5 side labels; synthetic data, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {SnapshotEvidence, SnapshotFinding} from '../src/data/lineage.ts';
import type {Check} from '../src/review/areas.ts';
import {COMPARED_WITH, DPR, IRC_COLUMNS, STANDARD, paneCaption} from '../src/review/sideLabels.ts';
import {checkSides} from '../src/review/standards.ts';
import {decisionPanes, paneSources} from '../src/review/decisions.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const src = (f: string) => readFileSync(join(SRC, f), 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

const v = (label: string, value: string, doc: string, page: number) => ({label, value, source: {doc, page}});
const CHK: Pick<Check, 'values' | 'clause'> = {values: [v('VDF', '2.1', 'Main Report (R1)', 120), v('VDF', '3.4', 'Pavement Design (R4)', 14)], clause: null};

test('AC12.1 side labels come from sideLabels.ts; no A/B side names anywhere in src/', () => {
  assert.deepEqual([DPR, STANDARD, COMPARED_WITH], ['DPR', 'Standard', 'Compared with']);
  const bad = /\b(source|side)\s+[ab]\b/i;
  const hits = walk(SRC).filter(f => /\.(tsx?|css|mjs|js)$/.test(f) && bad.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
  for (const f of ['review/standards.ts', 'review/decisions.ts', 'screens/EvaluationCentre.tsx', 'screens/IrcChecks.tsx']) {
    assert.match(src(f), /from '\.\.?\/(review\/)?sideLabels(\.ts)?'/, f);
  }
  // no label written as a literal in the screens or the model
  assert.ok(!/label: '(DPR|Standard)'/.test(src('review/standards.ts')));
  assert.ok(!/caption=\{[^}]*'(Standard|DPR)'/.test(src('screens/FindingDecision.tsx')));
});

test('AC12.2 consistency check: "Compared with" the second DPR value and page; clause or code stays "Standard"', () => {
  const none = checkSides(CHK);
  assert.equal(none.dpr.label, DPR);
  assert.deepEqual(none.dpr.items.map(i => [i.text, i.source.page]), [['VDF: 2.1', 120]]);
  assert.equal(none.standard.label, COMPARED_WITH);
  assert.ok(none.standard.label === COMPARED_WITH);
  assert.deepEqual(none.standard.items.map(i => [i.text, i.source.doc, i.source.page]), [['VDF: 3.4', 'Pavement Design (R4)', 14]]);
  assert.equal(none.standard.note, 'these DPR values must agree');
  assert.ok(!JSON.stringify(none).includes('No code clause'));

  const clause = checkSides({...CHK, clause: 'IRC:37-2018 cl. 4.6'});
  assert.equal(clause.standard.label, STANDARD);
  assert.equal(clause.standard.label === STANDARD && clause.standard.text, 'IRC:37-2018 cl. 4.6');
  assert.equal(clause.dpr.items.length, 2);

  const code = checkSides(CHK, 'IRC:37-2018: governing code');
  assert.equal(code.standard.label, STANDARD);
  assert.equal(code.standard.label === STANDARD && code.standard.text, 'IRC:37-2018');

  const one = checkSides({values: [CHK.values[0]], clause: null});
  assert.equal(one.standard.label, COMPARED_WITH);
  assert.equal(one.standard.label === COMPARED_WITH && one.standard.items.length, 0);
  const ec = src('screens/EvaluationCentre.tsx');
  assert.ok(!/No code clause/.test(ec + src('review/standards.ts')));
});

const ev = (document: string, revision: string, idx: number): SnapshotEvidence => ({document, doc_id: `id-${document}`, revision, revision_sha256: 'a'.repeat(64),
  pdf_page_index: idx, printed_page: null, label: 'Carriageway width', raw_value: '7.0', normalized_value: 7, unit: 'm', bbox: null, fact_status: 'verified',
  engine: 'synthetic', extraction_mode: 'replay', applicability: null});
const finding = (evidence: SnapshotEvidence[]): SnapshotFinding => ({id: 'f1', state: 'Failed', severity: 'warning', message: 'm', review_status: 'open', rule_id: 'XDOC-01',
  rule_version: '1', title: 't', module: 'T2P', approval_status: 'approved', internal_consistency: true, clause: null, evidence, lineage_problem: null});

test('AC12.3 pane captions come from evidence/clause data, never from the file name', () => {
  assert.equal(paneCaption({kind: 'dpr', evidence: ev('NH753B__Standard Drawings.pdf', 'R2', 4)}), 'DPR · Standard Drawings R2 · p. 5');
  assert.equal(paneCaption({kind: 'dpr', evidence: ev('IRC typical sections.pdf', 'R0', 0)}).split(' · ')[0], DPR);
  const f = finding([ev('Main Report.pdf', 'R1', 119), ev('Main Report.pdf', 'R1', 120), ev('Pavement Design.pdf', 'R4', 13)]);
  const panes = decisionPanes(f);
  assert.deepEqual(panes.map(p => p.caption), ['DPR · Main Report R1 · p. 120', 'DPR · Pavement Design R4 · p. 14']);
  assert.notEqual(panes[0].caption, panes[1].caption);
  assert.deepEqual(panes.map(p => p.source), paneSources(f)); // same panes as before, only the caption is new
  assert.equal(paneCaption({kind: 'standard', clause: {edition: 'IRC:37-2018', clause_no: '4.6', page: 12}}), 'Standard · IRC:37-2018 cl. 4.6 · p. 12');
  assert.equal(paneCaption({kind: 'standard', clause: {edition: 'IRC:37-2018', clause_no: '4.6', page: null}}), 'Standard · IRC:37-2018 cl. 4.6');
  const fd = src('screens/FindingDecision.tsx');
  assert.ok(!/\\bIRC\\b\|standard\/i/.test(fd) && !/test\(s\.doc\)/.test(fd));
  assert.match(fd, /caption=\{p\.caption\}/);
});

test('AC12.4 IRC checks: four column names, stacked rows use the same words', () => {
  assert.deepEqual(Object.values(IRC_COLUMNS), ['DPR value', 'Standard requires', 'Result', 'DPR page']);
  const irc = src('screens/IrcChecks.tsx');
  for (const k of ['value', 'requires', 'result', 'page']) {
    assert.match(irc, new RegExp(`<th>\\{COL\\.${k}\\}</th>`), `th ${k}`);
    assert.match(irc, new RegExp(`data-label=\\{COL\\.${k}\\}`), `data-label ${k}`);
  }
  assert.ok(!/data-label="(Rule|Source)"/.test(irc) && !/<th>(Rule|Source)<\/th>/.test(irc));
});
