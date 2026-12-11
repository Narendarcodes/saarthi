// node --experimental-strip-types --test tests/spec11.test.ts  (Spec 11, W3.1/W3.2)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(SRC);

test('AC11.1 media queries use only the phone/tablet/desktop breakpoints (639/640, 1023/1024 px)', () => {
  const bad: string[] = [];
  for (const f of files.filter(p => /\.(css|tsx?)$/.test(p))) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/@media[^{]*|matchMedia\??\.?\(\s*['"][^'"]*/g)) {
      for (const px of m[0].matchAll(/(?:min|max)-width:\s*(\d+)px/g)) {
        if (!['639', '640', '1023', '1024'].includes(px[1])) bad.push(`${f.slice(SRC.length)}: ${px[0]}`);
      }
    }
    for (const u of s.matchAll(/useNarrow\((\d+)\)/g)) if (!['640', '1024'].includes(u[1])) bad.push(`${f.slice(SRC.length)}: useNarrow(${u[1]})`);
  }
  assert.deepEqual(bad, []);
});

import {PROJECT_SCREENS, parseHash, hrefFor} from '../src/routes.ts';

test('AC11.2 Documents is a project tab in the agreed order and deep-links', () => {
  assert.deepEqual(PROJECT_SCREENS.filter(s => s.nav).map(s => s.label),
    ['Overview', 'Documents', 'Evaluation Centre', 'IRC checks', 'Report', 'Run history']);
  const r = parseHash('#/p/NH753B/documents');
  assert.deepEqual(r, {kind: 'project', projectId: 'NH753B', screen: 'documents'});
  assert.equal(hrefFor(r), '#/p/NH753B/documents');
  const app = readFileSync(join(SRC, 'App.tsx'), 'utf8');
  assert.match(app, /screen === 'documents'\) return <Documents /);
  const doc = readFileSync(join(SRC, 'screens/Documents.tsx'), 'utf8');
  assert.match(doc, /useEngine/);
  assert.match(doc, /docId: d\.id/);
});

test('AC11.4 Settings and Ask are header actions; the nav foot keeps engine status, not Settings', () => {
  const app = readFileSync(join(SRC, 'App.tsx'), 'utf8'), nav = readFileSync(join(SRC, 'shell/AppNav.tsx'), 'utf8');
  const head = app.slice(app.indexOf('hy-head-actions'), app.indexOf('</LayoutHeader>'));
  assert.match(head, /hy-settings-btn/);
  assert.match(head, /hy-ask-btn/);
  assert.doesNotMatch(nav, /Settings<\/a>|hy-navfoot__settings/);
  assert.match(nav, /hy-live-dot/);
});
