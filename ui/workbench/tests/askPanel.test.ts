// node --experimental-strip-types --test tests/askPanel.test.ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ASK_OPEN_KEY, readAskOpen, writeAskOpen} from '../src/ask/askPanel.ts';

const mem = () => {
  const m = new Map<string, string>();
  return {getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v)};
};

test('the panel starts open and remembers being closed and reopened', () => {
  const s = mem();
  assert.equal(readAskOpen(s), true);
  writeAskOpen(s, false);
  assert.equal(s.getItem(ASK_OPEN_KEY), 'false');
  assert.equal(readAskOpen(s), false);
  writeAskOpen(s, true);
  assert.equal(readAskOpen(s), true);
});

test('blocked or missing storage never hides the panel', () => {
  const broken = {getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }};
  assert.equal(readAskOpen(broken), true);
  assert.doesNotThrow(() => writeAskOpen(broken, false));
  assert.equal(readAskOpen(undefined), true);
});

test('the shell wires a close control and a reopen button', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const side = readFileSync(new URL('../src/ask/AskSidebar.tsx', import.meta.url), 'utf8');
  assert.match(app, /onClose=\{\(\) => setAskOpen\(false\)\}/);
  assert.match(app, /onClick=\{\(\) => setAskOpen\(true\)\}/);
  assert.match(side, /label="Close assistant"/);
  assert.match(side, /icon="microphone"/);
});
