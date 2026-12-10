// t12 Settings (spec05 AC5.11-5.15), after Hyperion settings service: namespaced document, schema + base + user
// resolution, path ops, revision fence, Admin-only namespaces, file outside the repo.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, mutate, register} from '../server/settings.mjs';
import '../server/llm-providers.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sa-set-'));
const file = join(dir, 'settings.json');
const env = {};

test('AC5.11 namespaces carry their schema and defaults; nothing saved = defaults; Admin namespaces hidden from a Reviewer', () => {
  const d = describe('reviewer', file, env);
  assert.deepEqual(Object.keys(d).sort(), ['ask', 'theme']);
  assert.deepEqual(d.theme.value, {appearance: 'system', fontSize: 14});
  assert.deepEqual(d.ask.value, {transcriptView: 'compact'});
  assert.equal(d.theme.schema.type, 'object');
  assert.equal(d.theme.revision, 0);
  assert.ok('llm' in describe('admin', file, env));
});

test('AC5.12 set overrides, unset returns to default, each write bumps the revision; file is mode 600', () => {
  let [code, body] = mutate({namespace: 'theme', ops: [{op: 'set', path: ['appearance'], value: 'dark'}], expectedRevision: 0}, 'reviewer', file, env);
  assert.equal(code, 200);
  assert.equal(body.view.value.appearance, 'dark');
  assert.equal((statSync(file).mode & 0o777).toString(8), '600');
  [code, body] = mutate({namespace: 'theme', ops: [{op: 'set', field: 'fontSize', value: 14}, {op: 'set', path: ['appearance'], value: 'light'}], expectedRevision: 1}, 'reviewer', file, env);
  assert.deepEqual(body.view.user, {appearance: 'light', fontSize: 14});
  [code, body] = mutate({namespace: 'theme', ops: [{op: 'unset', path: ['appearance']}], expectedRevision: 2}, 'reviewer', file, env);
  assert.deepEqual(body.view.value, {appearance: 'system', fontSize: 14});
  assert.equal(body.view.revision, 3);
});

test('AC5.13 a stale revision is refused (409 settings/conflict) with the latest view', () => {
  assert.equal(mutate({namespace: 'ask', ops: [{op: 'set', path: ['transcriptView'], value: 'normal'}], expectedRevision: 0}, 'reviewer', file, env)[0], 200);
  const [c2, b2] = mutate({namespace: 'ask', ops: [{op: 'set', path: ['transcriptView'], value: 'compact'}], expectedRevision: 0}, 'reviewer', file, env);
  assert.equal(c2, 409);
  assert.equal(b2.code, 'settings/conflict');
  assert.equal(b2.view.value.transcriptView, 'normal');
});

test('AC5.14 invalid writes change nothing (schema checks the whole resolved section, atomically)', () => {
  const before = readFileSync(file, 'utf8');
  const rev = describe('admin', file, env).theme.revision;
  for (const req of [
    {namespace: 'nope', ops: [{op: 'set', path: ['a'], value: 1}], expectedRevision: 0},
    {namespace: 'theme', ops: [{op: 'set', path: ['colour'], value: 'red'}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'set', path: ['fontSize'], value: 40}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'set', path: ['appearance'], value: 'dark'}, {op: 'set', path: ['fontSize'], value: 'big'}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'toggle', path: ['appearance']}], expectedRevision: rev},
    {namespace: 'theme', ops: [{op: 'set', path: ['__proto__'], value: 1}], expectedRevision: rev},
    {namespace: 'theme', ops: [], expectedRevision: rev},
  ]) assert.equal(mutate(req, 'admin', file, env)[0], 400, JSON.stringify(req));
  assert.equal(readFileSync(file, 'utf8'), before);
  const doc = JSON.parse(before); doc.theme.user.fontSize = 99; writeFileSync(file, JSON.stringify(doc));
  assert.equal(describe('admin', file, env).theme.value.fontSize, 14, 'a hand-edited bad section falls back, never half-decoded');
});

test('AC5.15 an Admin-only namespace refuses a Reviewer (403)', () => {
  const off = register('probe-admin', {admin: true, schema: {type: 'object', dict: {x: {type: 'union', list: [{type: 'const', value: 'a'}, {type: 'const', value: 'b'}], default: 'a'}}}});
  try {
    assert.equal(mutate({namespace: 'probe-admin', ops: [{op: 'set', path: ['x'], value: 'b'}], expectedRevision: 0}, 'reviewer', file, env)[0], 403);
    assert.equal(mutate({namespace: 'probe-admin', ops: [{op: 'set', path: ['x'], value: 'b'}], expectedRevision: 0}, 'admin', file, env)[0], 200);
  } finally { off(); }
});
