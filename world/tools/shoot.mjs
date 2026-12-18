#!/usr/bin/env node
// Development stills: node world/tools/shoot.mjs <outDir> [--s 0,1,2] [--size 1600x900,750x1334] [--q high] [--outfit n]
// Writes <outDir>/s<s>_<w>x<h>.png and prints the renderer stats of each frame. Headless Chrome with real WebGL (see cdp.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {launch, fresh} from './cdp.mjs';
import {serve} from './serve.mjs';

export async function withPage({q = 'high', port = 8780, cdpPort = 9340, w = 1600, h = 900, extra = [], page = 'world/tools/capture.html'} = {}, fn){
  const srv = await serve(port), profile = fresh(path.join(os.tmpdir(), 'fluff-world-chrome-' + cdpPort));
  const b = await launch({port: cdpPort, w, h, profile, extra});
  const logs = [];
  b.hooks['Runtime.consoleAPICalled'] = p => logs.push(p.type + ': ' + p.args.map(a => a.value ?? a.description ?? '').join(' '));
  b.hooks['Runtime.exceptionThrown'] = p => logs.push('exception: ' + (p.exceptionDetails.exception && p.exceptionDetails.exception.description || p.exceptionDetails.text));
  try{
    await b.view(w, h);
    await b.send('Page.navigate', {url: `http://127.0.0.1:${port}/${page}${page.includes('?') ? '&' : '?'}q=${q}`});
    for(let i = 0; i < 120; i++){ try{ if(await b.ev('typeof window.boot') === 'object') break; }catch(_){} await b.sleep(250); }
    return await fn(b, logs);
  } finally { await b.close(); srv.close(); await b.sleep(500); fresh(profile); }
}

export async function shoot(b, s, w, h, {format = 'png', quality, outfit, view, safe} = {}){
  await b.view(w, h);
  const stats = await b.ev(`window.shot(${s}, ${outfit != null ? outfit : 'null'}, ${view ? JSON.stringify(view) : 'null'}, ${safe ? JSON.stringify(safe) : 'null'})`);
  const r = await b.send('Page.captureScreenshot', {format, ...(quality ? {quality} : {})});
  return {buf: Buffer.from(r.data, 'base64'), stats};
}

if(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))){
  const out = path.resolve(process.argv[2] || 'shots'), arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
  const view = arg('view') ? JSON.parse(arg('view')) : undefined, safeArg = arg('safe') ? JSON.parse(arg('safe')) : undefined, S = (arg('s') || '0,1,2,3,4,5,6,7').split(',').map(Number), sizes = (arg('size') || '1600x900').split(',').map(x => x.split('x').map(Number)), outfit = arg('outfit');
  fs.mkdirSync(out, {recursive: true});
  await withPage({q: arg('q') || 'high', w: sizes[0][0], h: sizes[0][1]}, async (b, logs) => {
    const boot = await b.ev('window.boot'); console.log('boot', boot);
    for(const [w, h] of sizes) for(const s of S){ const {buf, stats} = await shoot(b, s, w, h, {outfit: outfit != null ? +outfit : undefined, view, safe: typeof safeArg === 'object' && safeArg && 'topFrac' in safeArg ? {top: Math.round(safeArg.topFrac * h), bottom: Math.round((safeArg.bottomFrac || 0) * h)} : safeArg}); const f = path.join(out, `s${s}_${w}x${h}.png`); fs.writeFileSync(f, buf); console.log(path.basename(f), JSON.stringify(stats)); }
    if(logs.length) console.log('console:\n' + logs.join('\n'));
  });
}
