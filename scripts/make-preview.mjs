// Builds a PRIVATE PREVIEW copy of dist/ in .preview/ with every root-absolute URL rewritten to a relative one,
// so the site works from any sub-path or sandboxed host (a claude.ai artifact, a Vercel preview, a file server with a prefix).
// dist/ and the sources are never modified. Also writes .preview-manifest.json (the file list to publish as an artifact)
// and can serve the copy under a path prefix to test it: `node scripts/make-preview.mjs --serve [--port 4180] [--prefix /preview-x/]`.
// Usage: node scripts/make-preview.mjs [--no-build] [--serve]
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, extname, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, '.preview');
const MANIFEST = join(ROOT, '.preview-manifest.json');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

// Files that mean nothing in a private preview (kept out of the published set).
const SKIP = new Set(['404.html', 'robots.txt', 'sitemap.xml']);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };

function walk(dir, acc = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    statSync(p).isDirectory() ? walk(p, acc) : acc.push(p);
  }
  return acc;
}

function makePreview() {
  if (!args.includes('--no-build')) {
    const r = spawnSync(process.execPath, ['build.mjs'], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('build failed');
  }
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('dist/index.html missing: run the build first');
  rmSync(OUT, { recursive: true, force: true });
  cpSync(DIST, OUT, { recursive: true, filter: src => !SKIP.has(relative(DIST, src).replaceAll('\\', '/')) });

  let rewrites = 0;
  for (const f of walk(OUT).filter(p => extname(p) === '.html')) {
    const depth = relative(OUT, dirname(f)).split(sep).filter(Boolean).length;
    const up = depth ? '../'.repeat(depth) : './';
    // "/pets/#x" -> "../pets/index.html#x"; "/css/site.css" -> "../css/site.css"; "/" -> "../index.html"
    const rel = u => {
      const m = u.match(/^([^?#]*)([?#].*)?$/), path = m[1], tail = m[2] || '';
      let t = path.replace(/^\/+/, '');
      if (t === '' || t.endsWith('/')) t += 'index.html';
      rewrites++;
      return up + t + tail;
    };
    let html = readFileSync(f, 'utf8');
    html = html.replace(/\b(href|src|data-world)="(\/(?!\/)[^"]*)"/g, (_, a, u) => `${a}="${rel(u)}"`);
    html = html.replace(/<script type="importmap">([\s\S]*?)<\/script>/, (_, j) => {
      const m = JSON.parse(j);
      for (const k of Object.keys(m.imports)) if (m.imports[k].startsWith('/')) m.imports[k] = rel(m.imports[k]);
      return `<script type="importmap">${JSON.stringify(m)}</script>`;
    });
    // canonical / og:url point at the real site; harmless in a preview but misleading, so leave them (absolute https).
    writeFileSync(f, html);
  }

  // CSS url("/fonts/x.woff2") is root-absolute too: make it relative to the stylesheet (css/site.css -> ../fonts/x.woff2).
  const cssFile = join(OUT, 'css', 'site.css');
  writeFileSync(cssFile, readFileSync(cssFile, 'utf8').replace(/url\((["']?)\/(?!\/)([^"')]+)\1\)/g, (_, q, u) => { rewrites++; return `url(${q}../${u}${q})`; }));

  // Keep the copy within the 256-file artifact limit: third-party docs that no page loads (the license text stays in the repo).
  for (const f of ['vendor/three/LICENSE', 'vendor/three/README.md', 'vendor/three/MANIFEST.json']) rmSync(join(OUT, f), { force: true });

  // main.js does import(body.dataset.world): a dynamic import() resolves against the module URL (js/main.js), not the page,
  // so in the preview copy only, resolve the (now relative) world URL against the document.
  const mainJs = join(OUT, 'js', 'main.js');
  let mj = readFileSync(mainJs, 'utf8');
  if (!mj.includes('return import(url);')) throw new Error('make-preview: main.js changed, update the import(url) patch');
  writeFileSync(mainJs, mj.replace('return import(url);', 'return import(new URL(url, document.baseURI).href);'));

  // The artifact host cannot serve .glb files. Preview copy only: ship each model as base64 text (name.glb.txt) and make the
  // loader fetch + decode it. dist/ and world/ keep the real .glb files.
  const GLB_CALL = "this.loader.load(this.base + file, g => res(this._prepare(g, kind)), undefined, e => rej(new Error('model ' + file + ': ' + (e && e.message || e))))";
  const modelsJs = join(OUT, 'world', 'src', 'models.js');
  let mdl = readFileSync(modelsJs, 'utf8');
  if (!mdl.includes(GLB_CALL)) throw new Error('make-preview: world/src/models.js loader call changed, update the glb patch');
  writeFileSync(modelsJs, mdl.replace(GLB_CALL,
    "fetch(this.base + file + '.txt').then(r => { if(!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(t => { const s = atob(t.trim()), u = new Uint8Array(s.length); for(let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); this.loader.parse(u.buffer, this.base, g => res(this._prepare(g, kind)), e => rej(new Error('model ' + file + ': ' + (e && e.message || e)))); }).catch(e => rej(new Error('model ' + file + ': ' + (e && e.message || e))))"));
  for (const g of walk(OUT).filter(p => extname(p) === '.glb')) {
    writeFileSync(g + '.txt', readFileSync(g).toString('base64'));
    rmSync(g);
  }

  // the artifact host asks every page for a search blurb right after <title>
  const idx = join(OUT, 'index.html');
  writeFileSync(idx, readFileSync(idx, 'utf8').replace(/(<title>[^<]*<\/title>)/, '$1\n<meta name="claude:search" content="Private preview of a showcase website for Fluffstead, a cosy low-poly pet-collecting browser game. Scroll the home page to fly through a 3D ranch diorama, then browse pets, how to play, patch notes and FAQ. Cream, sage and peach palette; also called a game landing page or scroll story.">'));

  const files = walk(OUT).map(p => ({ as: relative(OUT, p).split(sep).join('/'), path: p })).sort((a, b) => a.as.localeCompare(b.as));
  writeFileSync(MANIFEST, JSON.stringify(files));
  const bytes = files.reduce((s, x) => s + statSync(x.path).size, 0);
  const biggest = Math.max(...files.map(x => statSync(x.path).size));
  console.log(`preview: ${files.length} files, ${(bytes / 1048576).toFixed(2)} MiB (largest ${(biggest / 1048576).toFixed(2)} MiB), ${rewrites} URLs made relative -> .preview/ and .preview-manifest.json`);
  if (files.length > 256 || biggest > 32 * 1048576 || bytes > 64 * 1048576) console.warn('WARNING: over the artifact limits (256 files / 32 MiB per file / 64 MiB total)');
  if (!files.some(f => f.as === 'index.html')) throw new Error('index.html missing in preview');
  return files;
}

function serve() {
  const port = Number(opt('--port', 4180));
  const prefix = opt('--prefix', '/preview-x/');
  const server = createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (!p.startsWith(prefix)) { res.writeHead(404); return res.end('outside prefix'); }
    let file = normalize(join(OUT, p.slice(prefix.length)));
    if (!file.startsWith(OUT)) { res.writeHead(403); return res.end(); }
    if (!existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found (a preview has no directory index)'); }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  });
  server.listen(port, '127.0.0.1', () => console.log(`preview copy on http://127.0.0.1:${port}${prefix}index.html  (Ctrl+C to stop)`));
}

makePreview();
if (args.includes('--serve')) serve();
