// node --test tests/t98-atomic.test.mjs  (Spec 09 T9.8 / AC9.7, atomic 0600 writes)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeFileAtomic} from '../server/atomicWrite.mjs';

test('AC9.7 new file is 0600 under umask 022 and leaves no temp file', () => {
  const old = process.umask(0o022);
  try {
    const d = mkdtempSync(join(tmpdir(), 't98-'));
    const f = join(d, 'settings.json');
    writeFileAtomic(f, '{"a":1}');
    assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.equal(readFileSync(f, 'utf8'), '{"a":1}');
    assert.deepEqual(readdirSync(d), ['settings.json']);
  } finally { process.umask(old); }
});

test('AC9.7 replacing a world-readable file makes it 0600; content fully replaced', () => {
  const d = mkdtempSync(join(tmpdir(), 't98-'));
  const f = join(d, 'users.json');
  writeFileSync(f, 'x'.repeat(5000)); chmodSync(f, 0o644);
  writeFileAtomic(f, 'short');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  assert.equal(readFileSync(f, 'utf8'), 'short');
});

test('a failed write leaves the old file intact and no temp file', () => {
  const d = mkdtempSync(join(tmpdir(), 't98-'));
  const f = join(d, 'cred.json');
  writeFileAtomic(f, 'old');
  assert.throws(() => writeFileAtomic(join(d, 'missing-dir', 'x.json'), 'new'));
  assert.equal(readFileSync(f, 'utf8'), 'old');
  assert.deepEqual(readdirSync(d), ['cred.json']);
});

test('settings, users and credentials files are written only through writeFileAtomic', () => {
  for (const m of ['settings.mjs', 'auth.mjs', 'credentials.mjs']) {
    const s = readFileSync(new URL(`../server/${m}`, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /writeFileSync\(/, m);
    assert.match(s, /writeFileAtomic\(/, m);
  }
});
