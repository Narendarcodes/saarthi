// Spec 07 (W3.0) design tokens: AC7.1-AC7.5.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const TOKENS = readFileSync(join(SRC, 'tokens.css'), 'utf8');
const cssFiles = (d = SRC) => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith('.css') ? [p] : []; });
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '');

const tok = {};
for (const m of strip(TOKENS).matchAll(/--(sa-[a-z0-9-]+):\s*([^;]+);/g)) tok[m[1]] = m[2].trim();
const resolve = (name, i) => { const v = tok[name]; if (!v) throw new Error(`missing --${name}`);
  const ref = v.match(/^var\(--(sa-[a-z0-9-]+)\)$/); if (ref) return resolve(ref[1], i);
  const hx = v.match(/#[0-9A-Fa-f]{6}/g); return hx.length === 2 ? hx[i] : hx[0]; };
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('AC7.1 every spec 07 token is defined for light and dark', () => {
  for (const n of ['sa-ink', 'sa-muted', 'sa-surface', 'sa-sunk', 'sa-line', 'sa-accent', 'sa-accent-ink', 'sa-link',
    'sa-sev-critical', 'sa-sev-major', 'sa-sev-minor', 'sa-sev-advisory', 'sa-ok', 'sa-row'])
    assert.ok(tok[n], `--${n} missing`);
  assert.equal(resolve('sa-ink', 0), '#1B1F24');
  assert.equal(resolve('sa-accent', 0), '#F2B705');
  assert.match(TOKENS, /\[data-density='compact'\][^{]*\{\s*--sa-row:\s*28px/);
});

test('AC7.2 no raw hex colour in src/**/*.css outside tokens.css', () => {
  const hits = cssFiles().filter(f => !f.endsWith('tokens.css'))
    .flatMap(f => [...strip(readFileSync(f, 'utf8')).matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map(m => `${f.slice(SRC.length)} ${m[0]}`));
  assert.deepEqual(hits, []);
});

test('AC7.3 legacy token families resolve to --sa-* only', () => {
  const bad = [];
  for (const f of cssFiles()) for (const m of strip(readFileSync(f, 'utf8')).matchAll(/--(hy|w8|e|tl)-[a-z0-9-]+:\s*([^;]+);/g)) {
    const v = m[2].replace(/var\(--(sa|color)-[a-z0-9-]+(,\s*var\(--sa-[a-z0-9-]+\))?\)/g, '').replace(/light-dark\(\s*,\s*\)/g, '').trim();
    if (v && !/^[\d.]+(px|%|rem|em|s|ms)?$/.test(v)) bad.push(`${f.slice(SRC.length)} ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test('AC7.4 text tokens hold 4.5:1 on surface and sunk in both modes', () => {
  for (const i of [0, 1]) for (const bg of ['sa-surface', 'sa-sunk'])
    for (const fg of ['sa-ink', 'sa-ink-2', 'sa-muted', 'sa-link', 'sa-sev-critical', 'sa-sev-major', 'sa-sev-minor', 'sa-sev-advisory', 'sa-ok'])
      assert.ok(ratio(resolve(fg, i), resolve(bg, i)) >= 4.5, `${fg} on ${bg} (${i ? 'dark' : 'light'}) ${ratio(resolve(fg, i), resolve(bg, i)).toFixed(2)}`);
  for (const i of [0, 1]) for (const [fg, bg] of [['sa-sev-critical', 'sa-sev-critical-bg'], ['sa-sev-major', 'sa-sev-major-bg'], ['sa-sev-minor', 'sa-sev-minor-bg'], ['sa-ok', 'sa-ok-bg'], ['sa-link', 'sa-link-tint']])
    assert.ok(ratio(resolve(fg, i), resolve(bg, i)) >= 4.5, `${fg} on ${bg} (${i ? 'dark' : 'light'})`);
  assert.ok(ratio(resolve('sa-accent-ink', 0), resolve('sa-accent', 0)) >= 4.5);
  for (const i of [0, 1]) assert.ok(ratio(resolve('sa-faint', i), resolve('sa-surface', i)) >= 3, 'non-text 3:1');
});

test('AC7.5 amber accent is never a text colour', () => {
  const hits = cssFiles().flatMap(f => [...strip(readFileSync(f, 'utf8')).matchAll(/(?<![-\w])color:\s*var\(--sa-accent\)/g)].map(() => f.slice(SRC.length)));
  assert.deepEqual(hits, []);
});
