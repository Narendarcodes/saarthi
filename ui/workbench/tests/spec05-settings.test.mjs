// t12 Settings (spec05 AC5.11-5.15), after Hyperion ui-settings: namespaced settings document with schema,
// defaults, set/unset, revision fence, Admin-only namespaces, file outside the repo.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SCHEMAS, describe, mutate, validField} from '../server/settings.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sa-set-'));
const file = join(dir, 'settings.json');

test('AC5.11 every namespace has a schema with defaults; nothing saved means defaults', () => {
  const d = describe('reviewer', file);
  assert.deepEqual(Object.keys(d).sort(), ['ask', 'theme']);
  assert.deepEqual(d.theme.value, {appearance: 'system', fontSize: 14});
  assert.deepEqual(d.ask.value, {transcriptView: 'compact'});
  assert.equal(d.theme.revision, 0);
  assert.deepEqual(d.theme.user, {});
  assert.equal(d.theme.writable, true);
  assert.ok(validField(SCHEMAS.theme.fields.fontSize, 20) && !validField(SCHEMAS.theme.fields.fontSize, 21) && !validField(SCHEMAS.theme.fields.fontSize, 14.5));
});

test('AC5.12 set overrides, unset returns to default, each write bumps the revision; file is mode 600 outside the repo', () => {
  let [code, body] = mutate({namespace: 'theme', ops: [{op: 'set', field: 'appearance', value: 'dark'}], expectedRevision: 0}, 'reviewer', file);
  assert.equal(code, 200);
  assert.equal(body.view.value.appearance, 'dark');
  assert.equal(body.view.revision, 1);
  assert.equal((statSync(file).mode & 0o777).toString(8), '600');
  // override is kept even when it equals the default (Hyperion: present in user = overridden)
  [code, body] = mutate({namespace: 'theme', ops: [{op: 'set', field: 'fontSize', value: 14}, {op: 'set', field: 'appearance', value: 'light'}], expectedRevision: 1}, 'reviewer', file);
  assert.deepEqual(body.view.user, {appearance: 'light', fontSize: 14});
  [code, body] = mutate({namespace: 'theme', ops: [{op: 'unset', field: 'appearance'}], expectedRevision: 2}, 'reviewer', file);
  assert.deepEqual(body.view.value, {appearance: 'system', fontSize: 14});
  assert.equal(describe('admin', file).theme.revision, 3);
});

test('AC5.13 a write from a stale revision is refused (409) and returns the latest view', () => {
  const [code, body] = mutate({namespace: 'ask', ops: [{op: 'set', field: 'transcriptView', value: 'normal'}], expectedRevision: 0}, 'reviewer', file);
  assert.equal(code, 200);
  const [c2, b2] = mutate({namespace: 'ask', ops: [{op: 'set', field: 'transcriptView', value: 'compact'}], expectedRevision: 0}, 'reviewer', file);
  assert.equal(c2, 409);
  assert.equal(b2.view.value.transcriptView, 'normal');
  assert.equal(body.view.revision, 1);
  assert.equal(mutate({namespace: 'ask', ops: [{op: 'set', field: 'transcriptView', value: 'x'}]}, 'reviewer', file)[0], 409, 'missing revision is a conflict');
});

test('AC5.14 invalid writes change nothing: unknown namespace, field, op or value', () => {
  const before = readFileSync(file, 'utf8');
  const rev = describe('admin', file).theme.revision;
  for (const req of [
    {namespace: 'nope', ops: [{op: 'set', field: 'a', value: 1}], expectedRevision: 0},
    {namespace: 'theme', ops: [{op: 'set', field: 'colour', value: 'red'}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'set', field: 'fontSize', value: 40}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'set', field: 'appearance', value: 'dark'}, {op: 'set', field: 'fontSize', value: 'big'}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'toggle', field: 'appearance'}], expectedRevision: rev},
    {namespace: 'theme', ops: [], expectedRevision: rev},
  ]) assert.equal(mutate(req, 'admin', file)[0], 400, JSON.stringify(req));
  assert.equal(readFileSync(file, 'utf8'), before, 'atomic: a bad op later in the list writes nothing');
  // a hand-edited bad value is dropped on read, never half-decoded
  const doc = JSON.parse(before); doc.theme.user.fontSize = 99; writeFileSync(file, JSON.stringify(doc));
  assert.equal(describe('admin', file).theme.value.fontSize, 14);
});

test('AC5.15 an Admin-only namespace refuses a Reviewer (403) and reports writable=false', () => {
  SCHEMAS.__adminProbe = {admin: true, fields: {x: {kind: 'enum', values: ['a', 'b'], default: 'a'}}};
  try {
    assert.equal(describe('reviewer', file).__adminProbe.writable, false);
    assert.equal(mutate({namespace: '__adminProbe', ops: [{op: 'set', field: 'x', value: 'b'}], expectedRevision: 0}, 'reviewer', file)[0], 403);
    assert.equal(mutate({namespace: '__adminProbe', ops: [{op: 'set', field: 'x', value: 'b'}], expectedRevision: 0}, 'admin', file)[0], 200);
  } finally { delete SCHEMAS.__adminProbe; }
});
