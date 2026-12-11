// node --test tests/t81-createapi.test.mjs  (Spec 08 T8.1: one handler, two entry points; no behaviour change)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createApi, dprBridge} from '../server/dpr-bridge.mjs';

const mount = api => createServer((req, res) => {
  if (!req.url.startsWith('/api/dpr')) { res.statusCode = 404; return res.end(); }
  req.url = req.url.slice('/api/dpr'.length) || '/';
  api(req, res);
});
const call = async (srv, path, init) => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, init); return [r.status, await r.json()]; }
  finally { srv.close(); }
};

test('createApi answers outside Vite: disabled without a sidecar dir (same 404 as the plugin)', async () => {
  const [code, j] = await call(mount(createApi({cwd: undefined})), '/api/dpr/health');
  assert.equal(code, 404);
  assert.match(j.error, /HYPERION_SIDECAR_DIR not set/);
});

test('createApi keeps the write guard: a POST without the workbench header is refused', async () => {
  const [code, j] = await call(mount(createApi({cwd: '/nonexistent'})), '/api/dpr/review', {method: 'POST', body: '{}'});
  assert.equal(code, 403);
  assert.match(j.error, /header or origin/);
});

test('the Vite plugin is a thin wrapper that mounts createApi on /api/dpr', () => {
  const used = [];
  dprBridge().configureServer({middlewares: {use: (p, fn) => used.push([p, typeof fn])}});
  assert.deepEqual(used, [['/api/dpr', 'function']]);
  const src = readFileSync(new URL('../server/dpr-bridge.mjs', import.meta.url), 'utf8');
  assert.match(src, /server\.middlewares\.use\('\/api\/dpr', createApi\(\)\)/);
});
