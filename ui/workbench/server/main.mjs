// Spec 08 T8.2 (C3, signed off by owner 12 Dec 2026 00:01 IST with ADR-001): standalone Saarthi server.
// Serves the built app (dist/) and mounts the same /api/dpr handler the Vite dev plugin uses, so a deployed
// Saarthi no longer needs the dev server. Loopback by default; SAARTHI_HOST opts in to another bind address.
// No new dependency (node:http only).
import {createServer} from 'node:http';
import {createReadStream, statSync} from 'node:fs';
import {extname, join, normalize, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApi, hostAllowed} from './dpr-bridge.mjs';

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8'};
const HERE = fileURLToPath(new URL('.', import.meta.url));

function fileIn(root, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  const full = normalize(join(root, p));
  if (full !== root && !full.startsWith(root + sep)) return null; // no path traversal
  try { const s = statSync(full); return s.isFile() ? full : s.isDirectory() ? fileIn(root, join(p, 'index.html')) : null; } catch { return null; }
}

function sendFile(res, file, code = 200) {
  res.writeHead(code, {'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'x-content-type-options': 'nosniff', 'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'});
  createReadStream(file).pipe(res);
}

/** Build the server without listening (tests use port 0). */
export function makeServer({dist = resolve(HERE, '..', 'dist'), api = createApi()} = {}) {
  const root = resolve(dist);
  return createServer((req, res) => {
    // DNS-rebinding guard for the app shell and the API alike (Vite refused unknown hosts; keep that).
    if (!hostAllowed(req.headers.host)) { res.writeHead(403, {'content-type': 'text/plain'}); return res.end('host not allowed'); }
    const url = req.url || '/';
    if (url === '/api/dpr' || url.startsWith('/api/dpr/') || url.startsWith('/api/dpr?')) {
      req.url = url.slice('/api/dpr'.length) || '/';
      return api(req, res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, {allow: 'GET, HEAD'}); return res.end(); }
    const f = fileIn(root, url);
    if (f) return sendFile(res, f);
    // The app routes by hash, so any other path gets the app shell; a missing asset is a real 404.
    if (/\.[a-z0-9]+$/i.test(url.split('?')[0])) { res.writeHead(404, {'content-type': 'text/plain'}); return res.end('not found'); }
    const index = fileIn(root, '/index.html');
    if (index) return sendFile(res, index);
    res.writeHead(503, {'content-type': 'text/plain'}); res.end('app not built: run npm run build');
  });
}

export const bindHost = (env = process.env) => (env.SAARTHI_HOST || '').trim() || '127.0.0.1';
export const bindPort = (env = process.env) => Number(env.SAARTHI_PORT) || 5180;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = bindHost(), port = bindPort();
  makeServer().listen(port, host, () => console.log(`Saarthi on http://${host}:${port} (API ${process.env.HYPERION_SIDECAR_DIR ? 'on' : 'off: HYPERION_SIDECAR_DIR not set'})`));
}
