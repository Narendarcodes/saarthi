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

test("T9.8 review: a large write lands whole (writeFileSync loops; writeSync may stop short)", async () => {
  const {writeFileAtomic} = await import("../server/atomicWrite.mjs");
  const {mkdtempSync, readFileSync} = await import("node:fs");
  const {tmpdir} = await import("node:os"); const {join} = await import("node:path");
  const f = join(mkdtempSync(join(tmpdir(), "t98b-")), "big.json");
  const big = "x".repeat(8 * 1024 * 1024);
  writeFileAtomic(f, big);
  assert.equal(readFileSync(f, "utf8").length, big.length);
  assert.doesNotMatch((await import("node:fs")).readFileSync(new URL("../server/atomicWrite.mjs", import.meta.url), "utf8"), /\bwriteSync\(/);
});
