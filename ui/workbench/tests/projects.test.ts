import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deriveProject, projectIdOf} from '../src/data/projects.ts';

const snap = JSON.parse(readFileSync(new URL('./synthetic-snapshot.json', import.meta.url), 'utf8'));
const corridor = {schema: 'hyperion.corridor.v1', project: 'SYN 1', doc: 'Syn.pdf', doc_sha256: 'x', start_km: 0, end_km: 16, tracks: [], points: [], counts: {},
  checks: [
    {id: 'TCS-C6', state: 'REVIEW', severity: 'warning', title: 't', message: 'm', km_from: 2.2, km_to: 2.6, sources: [{doc: 'Syn.pdf', page: 3}]},
    {id: 'TCS-C5', state: 'PASS', severity: 'info', title: 't', message: 'm', km_from: 0, km_to: 16, sources: []},
  ]} as any;

test('no local data means no projects (no sample rows)', () => {
  assert.equal(deriveProject(null, null), null);
});

test('project from snapshot + corridor: name, id, counts, strip, status', () => {
  const p = deriveProject(snap, corridor, 16)!;
  assert.equal(p.name, 'SYN 1');
  assert.equal(p.id, projectIdOf('SYN 1'));
  assert.equal(p.total, 4);
  assert.equal(p.tally.Failed, 1);
  assert.equal(p.tally['Needs review'], 2);
  assert.equal(p.status, 'Fix before approval');
  assert.deepEqual(p.strip!.map((s, i) => (s === 'ok' ? '' : `${i}:${s}`)).filter(Boolean), ['2:review']);
  assert.ok(p.docs.includes('Syn.pdf'));
});

test('snapshot only: no extent and no strip', () => {
  const p = deriveProject(snap, null)!;
  assert.equal(p.name, 'TEST-PRJ');
  assert.equal(p.extent, null);
  assert.equal(p.strip, null);
});
