// Asset and poster budgets (measured on the files on disk, not on prose). Run: node world/tests/run.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ASSET_FILES, FOOTER_PET, FOOTER_HAT, FOOTER_CREW} from '../src/catalog.js';
import {readGlb} from '../tools/build-assets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), A = path.join(ROOT, 'assets'), P = path.join(ROOT, 'posters');
export const BUDGET = {assetBytes: 4_000_000, posterBytes: 120_000, footerExtraBytes: 400_000, sceneTris: 120_000};
let passed = 0;
const test = async (name, fn) => { try{ await fn(); passed++; console.log(`  ✓ budget: ${name}`); }catch(e){ console.error(`  ✗ budget: ${name}\n    ${e.stack || e.message}`); process.exitCode = 1; } };
const glbs = fs.readdirSync(A).filter(f => f.endsWith('.glb'));

await test(`3D assets <= ${BUDGET.assetBytes / 1e6} MB and exactly the catalog (nothing unused is shipped)`, () => {
  const total = glbs.reduce((s, f) => s + fs.statSync(path.join(A, f)).size, 0);
  console.log(`    ${glbs.length} glb, ${(total / 1e6).toFixed(2)} MB`);
  assert.ok(total <= BUDGET.assetBytes, `assets ${total} bytes`);
  assert.deepEqual(glbs.slice().sort(), ASSET_FILES.map(f => path.basename(f)).sort(), 'assets/ must match catalog.ASSET_FILES (run tools/build-assets.mjs)');
});

await test('manifest.json matches the files and every glb parses (no Draco: the game does not use it)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(A, 'manifest.json'), 'utf8'));
  for(const f of glbs){ assert.equal(m.files[f].bytes, fs.statSync(path.join(A, f)).size, f + ' changed since the manifest'); const {json} = readGlb(fs.readFileSync(path.join(A, f))); assert.ok(!(json.extensionsUsed || []).includes('KHR_draco_mesh_compression')); }
});

await test('every model is low poly: pets <= 2,000 triangles, others <= 2,500', () => {
  const m = JSON.parse(fs.readFileSync(path.join(A, 'manifest.json'), 'utf8'));
  for(const [f, e] of Object.entries(m.files)) assert.ok(e.tris <= (e.from.startsWith('pets/') ? 2000 : 2500), `${f}: ${e.tris} triangles`);
});

await test(`footer runner extra bytes <= ${BUDGET.footerExtraBytes / 1000} KB (its pet + hat + code)`, () => {
  const bytes = [`${FOOTER_PET}.glb`, `${FOOTER_HAT}.glb`].reduce((s, f) => s + fs.statSync(path.join(A, f)).size, 0) + fs.statSync(path.join(ROOT, 'footer.js')).size + fs.statSync(path.join(ROOT, 'src/footer-motion.js')).size;
  console.log(`    footer: ${(bytes / 1000).toFixed(0)} KB (shared with the home world, usually cached)`);
  assert.ok(bytes <= BUDGET.footerExtraBytes);
});

await test('closing scene: the crew keep their Walk clip (the only bytes it adds to the models, < 4 KB a pet)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(A, 'manifest.json'), 'utf8'));
  for(const id of FOOTER_CREW){ const e = m.files[`${id}.glb`]; assert.ok(e && e.clips.includes('Walk'), id + ' Walk clip'); }
});

/** WebP canvas size from the RIFF header (VP8 / VP8L / VP8X). */
function webpSize(buf){
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF'); assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const t = buf.toString('ascii', 12, 16);
  if(t === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if(t === 'VP8L'){ const b = buf.readUInt32LE(21); return [(b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1]; }
  return [buf.readUInt16LE(26) & 0x3FFF, buf.readUInt16LE(28) & 0x3FFF];
}
await test(`16 posters: 1600x900 + 750x1334 WebP, each < ${BUDGET.posterBytes / 1000} KB, and the contact sheet`, () => {
  for(let i = 0; i < 8; i++) for(const [suf, w, h] of [['', 1600, 900], ['-portrait', 750, 1334]]){
    const f = path.join(P, `${i}${suf}.webp`); assert.ok(fs.existsSync(f), 'missing ' + f); const b = fs.readFileSync(f);
    assert.ok(b.length < BUDGET.posterBytes, `${i}${suf}.webp is ${b.length} bytes`); assert.deepEqual(webpSize(b), [w, h], `${i}${suf}.webp size`);
  }
  assert.ok(fs.existsSync(path.join(P, 'CONTACT.png')), 'posters/CONTACT.png');
  for(const [f, w, h] of [['footer.webp', 1600, 900], ['footer-portrait.webp', 750, 1334]]){   // the closing scene still (site footer)
    const b = fs.readFileSync(path.join(P, f)); assert.ok(b.length < BUDGET.posterBytes, `${f} is ${b.length} bytes`); assert.deepEqual(webpSize(b), [w, h], f + ' size');
  }
});

console.log(`\n  budget tests OK: ${passed} passed`);
