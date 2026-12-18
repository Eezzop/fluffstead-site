// Tiny static server for dist/ that sends the same security headers as vercel.json (so CSP problems show up locally).
// Usage: node scripts/serve.mjs [--port 4173] [--watch]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, watch } from 'node:fs';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };

export function startServer(port = 0) {
  const cfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
  const base = Object.fromEntries(cfg.headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));
  const server = createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    let file = normalize(join(DIST, p));
    if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    let status = 200;
    if (!existsSync(file)) { file = join(DIST, '404.html'); status = 404; }
    const body = readFileSync(file);
    res.writeHead(status, { ...base, 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 4173;
  const s = await startServer(port);
  console.log(`Fluffstead site on http://127.0.0.1:${s.address().port}/  (Ctrl+C to stop)`);
  if (process.argv.includes('--watch')) {
    const { build } = await import('../build.mjs');
    let t = 0;
    for (const d of ['src', 'data', 'public', 'world']) {
      if (!existsSync(join(ROOT, d))) continue;
      watch(join(ROOT, d), { recursive: true }, () => {
        clearTimeout(t);
        t = setTimeout(() => { try { const p = build(); console.log('rebuilt', p.length ? p : 'ok'); } catch (e) { console.error(e.message); } }, 250);
      });
    }
  }
}
