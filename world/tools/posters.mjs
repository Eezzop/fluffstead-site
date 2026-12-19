#!/usr/bin/env node
// Poster stills: one deterministic frame per section (story time s = 0..7) rendered by the real module in headless Chrome with real WebGL,
// written as WebP under the byte cap (quality steps down until it fits):
//   world/posters/<i>.webp           1600 x 900  (landscape)
//   world/posters/<i>-portrait.webp   750 x 1334 (portrait)
//   world/posters/CONTACT.png        all 16 on one sheet (the "preview of the world")
//   world/posters/manifest.json      bytes, quality and renderer stats of each still
//   world/posters/footer.webp, footer-portrait.webp   the closing scene (world.setFooter) for the site footer when the live world is off
// Usage: node world/tools/posters.mjs [--q high] [--footer-only]   (--footer-only: renders the two footer stills, keeps the 16 others)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {withPage, shoot} from './shoot.mjs';
import {SECTIONS} from '../src/story.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.resolve(HERE, '../posters');
// portrait stills assume the site's text panel covers the top 36 % (safe area below it), like the phone layout: the subject is centred under it
export const POSTER_SIZES = [{suffix: '', w: 1600, h: 900}, {suffix: '-portrait', w: 750, h: 1334, safe: {top: Math.round(1334 * .36)}}];
export const MAX_BYTES = 120000;   // < 120 KB
// footer stills: the site's CTA card covers the top, its links panel the bottom (phone: ~28 % / ~36 %, desktop: ~33 % / ~20 %)
export const FOOTER_SIZES = [{suffix: '', w: 1600, h: 900, safe: {top: 300, bottom: 180}}, {suffix: '-portrait', w: 750, h: 1334, safe: {top: 370, bottom: 480}}];
const FOOTER_ONLY = process.argv.includes('--footer-only');
const arg = k => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };

fs.mkdirSync(OUT, {recursive: true});
const old = fs.existsSync(path.join(OUT, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')) : null;
const manifest = {generated: 'world/tools/posters.mjs', maxBytes: MAX_BYTES, posters: FOOTER_ONLY && old ? old.posters.filter(p => !p.file.startsWith('footer')) : []};
await withPage({q: arg('q') || 'high', w: 1600, h: 900, port: 8781, cdpPort: 9341}, async (b, logs) => {
  const boot = await b.ev('window.boot'); if(boot !== 'ok') throw new Error('world did not boot: ' + boot);
  for(const {suffix, w, h, safe} of FOOTER_SIZES){
    let q = 86, shot;
    for(;;){ await b.view(w, h); const stats = await b.ev(`window.footShot(7, ${JSON.stringify(safe)})`); const r = await b.send('Page.captureScreenshot', {format: 'webp', quality: q}); shot = {buf: Buffer.from(r.data, 'base64'), stats}; if(shot.buf.length <= MAX_BYTES || q <= 40) break; q -= 6; }
    if(shot.buf.length > MAX_BYTES) throw new Error(`footer${suffix} is ${shot.buf.length} bytes even at quality ${q}`);
    const file = `footer${suffix}.webp`; fs.writeFileSync(path.join(OUT, file), shot.buf);
    manifest.posters.push({file, section: 'footer', w, h, safeArea: safe, bytes: shot.buf.length, quality: q, drawCalls: shot.stats.calls, triangles: shot.stats.triangles});
    console.log(file.padEnd(20), String(shot.buf.length).padStart(7), 'B  q' + q, ' calls', shot.stats.calls, ' tris', shot.stats.triangles);
  }
  if(FOOTER_ONLY){ if(logs.length) console.log('console:\n' + logs.join('\n')); return; }
  for(const {suffix, w, h, safe} of POSTER_SIZES) for(let i = 0; i < SECTIONS.length; i++){
    let q = 86, shot;
    for(;;){ shot = await shoot(b, i, w, h, {format: 'webp', quality: q, safe}); if(shot.buf.length <= MAX_BYTES || q <= 40) break; q -= 6; }
    if(shot.buf.length > MAX_BYTES) throw new Error(`poster ${i}${suffix} is ${shot.buf.length} bytes even at quality ${q}`);
    const file = `${i}${suffix}.webp`; fs.writeFileSync(path.join(OUT, file), shot.buf);
    manifest.posters.push({file, section: SECTIONS[i], w, h, safeArea: safe || null, bytes: shot.buf.length, quality: q, drawCalls: shot.stats.calls, triangles: shot.stats.triangles});
    console.log(file.padEnd(20), String(shot.buf.length).padStart(7), 'B  q' + q, ' calls', shot.stats.calls, ' tris', shot.stats.triangles);
  }
  // contact sheet: tools/contact.html lays the 16 stills out; screenshot it as PNG
  await b.view(1180, 900);
  await b.send('Page.navigate', {url: 'http://127.0.0.1:8781/world/tools/contact.html'});
  let height = 0; for(let i = 0; i < 60 && !height; i++){ await b.sleep(200); try{ height = await b.ev('window.loaded'); }catch(_){} }
  await b.view(1180, height || 1300);
  const r = await b.send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync(path.join(OUT, 'CONTACT.png'), Buffer.from(r.data, 'base64'));
  if(logs.length) console.log('console:\n' + logs.join('\n'));
});
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(`posters: ${manifest.posters.length} stills + CONTACT.png in ${OUT}`);
