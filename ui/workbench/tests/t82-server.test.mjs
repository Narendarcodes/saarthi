// node --test tests/t82-server.test.mjs  (Spec 08 T8.2: AC8.1 app + API with no Vite, AC8.8 loopback default)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer, bindHost, bindPort} from '../server/main.mjs';
import {request} from 'node:http';
import {hostAllowed} from '../server/dpr-bridge.mjs';

const dist = mkdtempSync(join(tmpdir(), 't82-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Saarthi</title>');
mkdirSync(join(dist, 'assets'));
writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
writeFileSync(join(tmpdir(), 'secret-t82.txt'), 'nope');

async function withServer(opts, fn) {
  const s = makeServer({dist, ...opts});
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  try { return await fn(`http://127.0.0.1:${s.address().port}`); } finally { s.close(); }
}

test('AC8.1 serves the built app, assets and an app-shell fallback with no Vite process', () => withServer({}, async b => {
  let r = await fetch(`${b}/`); assert.equal(r.status, 200); assert.match(await r.text(), /Saarthi/);
  r = await fetch(`${b}/assets/app.js`); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /javascript/);
  assert.match(r.headers.get('cache-control'), /immutable/);
  r = await fetch(`${b}/p/NH753B`); assert.equal(r.status, 200); assert.match(await r.text(), /Saarthi/);
  r = await fetch(`${b}/assets/missing.js`); assert.equal(r.status, 404);
}));

test('AC8.1 /api/dpr goes to the same handler as the dev plugin, with the prefix stripped', () => {
  const seen = [];
  return withServer({api: (req, res) => { seen.push(req.url); res.end('{}'); }}, async b => {
    await fetch(`${b}/api/dpr/catalog`); await fetch(`${b}/api/dpr/doc/abc?page=2`);
    assert.deepEqual(seen, ['/catalog', '/doc/abc?page=2']);
  });
});

test('the real API handler answers through the server (disabled without a sidecar dir)', () => withServer({}, async b => {
  const r = await fetch(`${b}/api/dpr/health`);
  if (!process.env.HYPERION_SIDECAR_DIR) { assert.equal(r.status, 404); assert.match((await r.json()).error, /HYPERION_SIDECAR_DIR/); }
}));

test('no path traversal out of dist; writes to static paths refused', () => withServer({}, async b => {
  for (const p of ['/../secret-t82.txt', '/%2e%2e/secret-t82.txt', '/assets/..%2f..%2fsecret-t82.txt']) {
    const r = await fetch(`${b}${p}`); assert.doesNotMatch(await r.text(), /nope/, p);
  }
  const r = await fetch(`${b}/index.html`, {method: 'POST'}); assert.equal(r.status, 405);
}));

test('AC8.8 binds loopback by default; LAN only with SAARTHI_HOST', () => {
  assert.equal(bindHost({}), '127.0.0.1');
  assert.equal(bindHost({SAARTHI_HOST: '0.0.0.0'}), '0.0.0.0');
  assert.equal(bindPort({}), 5180);
  assert.equal(bindPort({SAARTHI_PORT: '6000'}), 6000);
});

const getWithHost = (base, path, host) => new Promise((res, rej) => {
  const u = new URL(base);
  request({hostname: u.hostname, port: u.port, path, headers: {host}}, r => { r.resume(); r.on('end', () => res(r.statusCode)); }).on('error', rej).end();
});

test('DNS rebinding: a foreign Host header is refused for the app and the API', () => withServer({api: (req, res) => res.end('{}')}, async b => {
  const port = new URL(b).port;
  assert.equal(await getWithHost(b, '/api/dpr/settings', `evil.example:${port}`), 403);
  assert.equal(await getWithHost(b, '/', `evil.example:${port}`), 403);
  assert.equal(await getWithHost(b, '/api/dpr/settings', `127.0.0.1:${port}`), 200);
  assert.equal(await getWithHost(b, '/', `localhost:${port}`), 200);
}));

test('hostAllowed: loopback names, the bind address and SAARTHI_ALLOWED_HOSTS only', () => {
  for (const h of ['localhost:5180', '127.0.0.1:5180', '[::1]:5180', 'LOCALHOST']) assert.equal(hostAllowed(h, {}), true, h);
  for (const h of ['evil.example:5180', '', '127.0.0.1.evil.example', 'localhost.evil.example:5180']) assert.equal(hostAllowed(h, {}), false, h);
  assert.equal(hostAllowed('192.168.1.20:5180', {SAARTHI_HOST: '192.168.1.20'}), true);
  assert.equal(hostAllowed('evil.example', {SAARTHI_HOST: '0.0.0.0'}), false);
  assert.equal(hostAllowed('saarthi.lan:5180', {SAARTHI_ALLOWED_HOSTS: 'saarthi.lan, other'}), true);
});
