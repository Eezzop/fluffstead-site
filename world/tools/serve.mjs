#!/usr/bin/env node
// Tiny static server for the world demo, posters and smoke tests (local only, zero dependencies).
// Serves fluffstead-site/. If fluffstead-site/vendor/three/ is not there yet (the site build copies it from the game), /vendor/three/* falls back
// to ../idle-game/vendor/three/ so the world can be developed on its own.
// Usage: node world/tools/serve.mjs [port]   (default 8799) ; import {serve} from './serve.mjs' for scripts.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SITE = path.resolve(HERE, '../..');
const GAME_VENDOR = path.resolve(SITE, '../idle-game/vendor/three');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.css': 'text/css', '.woff2': 'font/woff2'};

function resolve(url){
  const p = decodeURIComponent(url.split('?')[0]).replace(/\\/g, '/');
  if(p.includes('..')) return null;
  let f = path.join(SITE, p);
  if(p.startsWith('/vendor/three/') && !fs.existsSync(f)) f = path.join(GAME_VENDOR, p.slice('/vendor/three/'.length));
  if(fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) ? f : null;
}

export function serve(port = 8799){
  const srv = http.createServer((req, res) => {
    const f = resolve(req.url);
    if(!f){ res.writeHead(404, {'content-type': 'text/plain'}); res.end('not found'); return; }
    res.writeHead(200, {'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store'});
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(port, '127.0.0.1', () => r(srv)));
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)){
  const port = +process.argv[2] || 8799;
  serve(port).then(() => console.log(`world dev server: http://127.0.0.1:${port}/world/demo.html`));
}
