// node --test tests/doc-endpoint.test.mjs  (temp file only; no sidecar, no NHAI data)
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {serveDoc} from '../server/dpr-bridge.mjs';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
function fakeRes() {
  const chunks = [];
  const res = new Writable({write(c, _e, cb) { chunks.push(c); cb(); }});
  res.headers = {};
  res.setHeader = (k, v) => { res.headers[k] = v; };
  const done = new Promise(r => { res.on('finish', r); });
  const origEnd = res.end.bind(res);
  res.end = (...a) => origEnd(...a);
  res.body = () => Buffer.concat(chunks).toString();
  res.done = done;
  return res;
}

test('streams a registered file by id', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'hy-doc-')), 'a.pdf');
  writeFileSync(f, '%PDF-1.4 synthetic');
  const res = fakeRes();
  await serveDoc(`/doc/${ID}`, res, async id => (id === ID ? f : null));
  await res.done;
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.equal(res.body(), '%PDF-1.4 synthetic');
});

test('404: unknown id, missing file, traversal and non-uuid ids never reach the resolver', async () => {
  const seen = [];
  const resolve = async id => { seen.push(id); return id === ID ? '/nonexistent/x.pdf' : null; };
  for (const url of [`/doc/${ID}`, '/doc/00000000-0000-0000-0000-000000000000', '/doc/..%2F..%2Fetc%2Fpasswd', '/doc/../../etc/passwd', '/doc/%2Fetc%2Fpasswd', `/doc/${ID}%2F..`, '/doc/']) {
    const res = fakeRes();
    await serveDoc(url, res, resolve);
    await res.done;
    assert.equal(res.statusCode, 404, url);
    assert.match(res.body(), /unknown document/);
  }
  assert.deepEqual(seen, [ID, '00000000-0000-0000-0000-000000000000']);
});

test('owner 13 Dec 2026: a registered workbook is served with its own type (download), not as a PDF', async () => {
  const {docContentType} = await import('../server/dpr-bridge.mjs');
  assert.equal(docContentType('/x/a.pdf'), 'application/pdf');
  assert.equal(docContentType('/x/Cost Estimate (R4).XLSX'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(docContentType('/x/deck.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
});
