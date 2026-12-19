// Node tests (no browser) for the world module: the public contract (static), the story maths, the footer motion, the three.js
// bundle surface and the no-network rule. Run: node world/tests/run.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as S from '../src/story.js';
import {SPECIES, LOOKS, ASSET_FILES, ACCESSORY_IDS, DYES, STAR, FOOTER_PET, FOOTER_HAT, FOOTER_CREW} from '../src/catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let passed = 0;
const test = async (name, fn) => { try{ await fn(); passed++; console.log(`  ✓ world: ${name}`); }catch(e){ console.error(`  ✗ world: ${name}\n    ${e.stack || e.message}`); process.exitCode = 1; } };

/** Keys of the object literal returned by a factory (the last `return {` block of the function). */
function returnedKeys(src, fnName){
  const at = src.indexOf(`export function ${fnName}(`); assert.ok(at >= 0, fnName + ' is exported');
  const body = src.slice(at), r = body.lastIndexOf('\n  return {'); assert.ok(r > 0, fnName + ' returns an object');
  let depth = 0, i = body.indexOf('{', r), out = '';
  for(; i < body.length; i++){ const ch = body[i]; if(ch === '{') depth++; else if(ch === '}'){ depth--; if(depth === 0) break; } if(depth === 1) out += ch; }
  return new Set([...out.matchAll(/(?:^|[\s,{])(?:get\s+)?([A-Za-z_$][\w$]*)\s*(?=[(:,]|\n)/g)].map(m => m[1]));
}

await test('createWorld returns the PITCH contract (+ extras), the WebGL-failure object has the same surface', () => {
  const src = read('world.js'), keys = returnedKeys(src, 'createWorld');
  for(const k of ['ready', 'setProgress', 'setSection', 'setSafeArea', 'setFooter', 'loadFooter', 'setActive', 'pointer', 'setMusic', 'resize', 'dispose', 'onMusicChange', 'complete', 'stats', 'cycleOutfit', 'collectionAnchors', 'renderAt', 'renderFooterAt']) assert.ok(keys.has(k), 'missing ' + k);
  const dead = src.slice(src.indexOf('function deadWorld'), src.indexOf('export function createWorld'));
  for(const k of ['ready', 'setProgress', 'setSection', 'setSafeArea', 'setFooter', 'loadFooter', 'setActive', 'pointer', 'setMusic', 'onMusicChange', 'resize', 'dispose']) assert.ok(new RegExp(`\\b${k}\\b`).test(dead), 'dead world lacks ' + k);
  assert.ok(/Promise\.reject\(err\)/.test(dead) && /ready\.catch\(\(\) => \{\}\)/.test(dead), 'dead world rejects ready without an unhandled-rejection warning');
  assert.ok(/export function createWorld\(canvas, opts = \{\}\)/.test(src) && /quality/.test(src) && /reducedMotion/.test(src));
});

await test('createFooterRunner contract: ready, start, stop, pointer, resize, dispose', () => {
  const src = read('footer.js'), keys = returnedKeys(src, 'createFooterRunner');
  for(const k of ['ready', 'start', 'stop', 'pointer', 'resize', 'dispose']) assert.ok(keys.has(k), 'missing ' + k);
  assert.ok(/visibilitychange/.test(src), 'pauses with the tab');
});

await test('story: 8 sections, keyframes ordered and covering s = 0..7, every section has an exact keyframe', () => {
  assert.equal(S.SECTIONS.length, 8); assert.equal(S.LAST, 7);
  for(let i = 1; i < S.KEYS.length; i++) assert.ok(S.KEYS[i].s > S.KEYS[i - 1].s, 'keys must increase');
  assert.equal(S.KEYS[0].s, 0); assert.equal(S.KEYS.at(-1).s, 7);
  for(let i = 0; i < 8; i++) assert.ok(S.KEYS.some(k => k.s === i), 'no keyframe at section ' + i);
  assert.equal(S.progressToS(-1), 0); assert.equal(S.progressToS(2), 7); assert.equal(S.progressToS(.5), 3.5); assert.equal(S.sToProgress(7), 1);
});

await test('story: camera path and time of day are finite and smooth (no jump bigger than 0.6 m per 1/200 of the story)', () => {
  let prev = null;
  for(let i = 0; i <= 1400; i++){
    const s = i / 200, c = S.cameraAt(s), L = S.todAt(s);
    for(const v of [...c.pos, ...c.tgt, c.fov, c.lx, c.py, c.pd]) assert.ok(Number.isFinite(v), 'camera NaN at ' + s);
    assert.ok(c.fov > 15 && c.fov < 60); assert.ok(c.pos[1] > 0.2, 'camera under ground at ' + s);
    if(prev) assert.ok(Math.hypot(...c.pos.map((v, k) => v - prev.pos[k])) < .6, 'camera jump at s=' + s);
    for(const k of ['sun', 'sky', 'zenith', 'ground', 'fill', 'fog']) assert.match(L[k], /^#[0-9a-f]{6}$/);
    assert.ok(L.el > 0 && L.night >= 0 && L.night <= 1 && L.glow >= 0 && L.glow <= 1);
    prev = c;
  }
  assert.ok(S.todAt(0).night < .3 && S.todAt(5).glow > .5 && S.todAt(6).night > .9 && S.todAt(7).night < .1, 'dawn -> dusk -> night -> golden');
});

await test('story: reveals are 0..1, the story order holds (egg cracks, then stages, then outfits, build, fireflies, collection)', () => {
  const R = S.reveal;
  for(let i = 0; i <= 700; i++){ const s = i / 100; for(const v of [R.crack(s), R.unlock(s), R.fireflies(s), R.collection(s), R.stage(s, 0), R.stage(s, 3), R.lit(s, 24)]) assert.ok(v >= 0 && v <= 1); }
  assert.equal(R.crack(0), 0); assert.equal(R.crack(1.5), 1); assert.equal(R.stage(0, 0), 0); assert.equal(R.stage(2.2, 3), 1);
  assert.equal(R.outfit(2, LOOKS.length), 0); assert.ok(R.outfit(3, LOOKS.length) > 0); assert.equal(R.unlock(3), 0); assert.equal(R.unlock(5), 1);
  assert.equal(R.collection(5), 0); assert.equal(R.lit(7, 24), 1); assert.equal(R.lit(5.5, 0), 0); assert.ok(R.wave(7) && !R.wave(6));
  const outfits = new Set(); for(let s = 2.5; s < 3.8; s += .01) outfits.add(R.outfit(s, LOOKS.length)); assert.ok(outfits.size >= LOOKS.length - 1, 'every look shows up while orbiting');
});

await test('plan: lineup, grid, buildings and lanterns sit on the right terrace and do not overlap the path props', () => {
  assert.equal(S.LINEUP.length, 4); for(let i = 0; i < 25; i++){ const [x, z] = S.gridPos(i); assert.ok(z < S.TERRACE_Z[1] - .5, 'grid pet ' + i + ' on the upper meadow'); assert.ok(Math.abs(x) < 4); }
  for(const [a, b] of S.LANTERNS){ for(const [x, z] of S.LINEUP) assert.ok(Math.hypot(a - x, b - z) > 1.2, 'lantern too close to the lineup'); assert.ok(Math.hypot(a - S.DRESS[0], b - S.DRESS[1]) > 1.9, 'lantern on the plaza'); }
  for(const k of S.KEYS) if(k.pos[1] < 2) for(const [a, b] of S.LANTERNS) assert.ok(Math.hypot(a - k.pos[0], b - k.pos[2]) > 1, `lantern in front of the camera at s=${k.s}`);
});

await test('catalog: 25 species, real outfit ids, dyes are pastel hex, star + footer pet use existing files', () => {
  assert.equal(SPECIES.length, 25); assert.equal(new Set(SPECIES.map(s => s.id)).size, 25);
  for(const id of ACCESSORY_IDS) assert.match(id, /^[hnfb]_[a-z_]+$/);
  for(const h of Object.values(DYES)) assert.match(h, /^#[0-9a-f]{6}$/);
  assert.ok(ASSET_FILES.includes(`pets/${STAR}.glb`) && ASSET_FILES.includes(`pets/${FOOTER_PET}.glb`) && ASSET_FILES.includes(`accessories/${FOOTER_HAT}.glb`));
});

await test('three.js surface: every THREE.X / named import used by the world exists in the vendored r187 bundle', () => {
  const site = path.resolve(ROOT, '../vendor/three/three.bundle.min.js'), game = path.resolve(ROOT, '../../idle-game/vendor/three/three.bundle.min.js');
  const b = fs.readFileSync(fs.existsSync(site) ? site : game, 'utf8'), ex = new Set([...b.slice(b.lastIndexOf('export{')).matchAll(/ as (\w+)/g)].map(m => m[1]));
  const files = ['world.js', 'footer.js', ...fs.readdirSync(path.join(ROOT, 'src')).map(f => 'src/' + f)], miss = [];
  for(const f of files){ const s = read(f); for(const m of s.matchAll(/\bTHREE\.([A-Za-z0-9_]+)/g)) if(!ex.has(m[1])) miss.push(f + ': THREE.' + m[1]);
    for(const m of s.matchAll(/import\s*\{([^}]+)\}\s*from\s*'[^']*three\.js'/g)) for(const n of m[1].split(',').map(x => x.trim()).filter(Boolean)) if(!ex.has(n)) miss.push(f + ': ' + n); }
  assert.deepEqual(miss, [], 'not in the bundle (rebuilding it needs the game toolchain): ' + miss.join(', '));
});

await test('no network, no tracking: runtime files never fetch third-party URLs', () => {
  const files = ['world.js', 'footer.js', ...fs.readdirSync(path.join(ROOT, 'src')).map(f => 'src/' + f)];
  for(const f of files){ const code = read(f).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/gm, '');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|https?:\/\/|localStorage|document\.cookie/.test(code), f + ' must stay local'); }
});

await test('footer motion: the firefly stays over the path, finite for 10 minutes', async () => {
  const {footerMotion, PATH_W} = await import('../src/footer-motion.js');
  for(let t = 0; t < 600; t += .25){ const [x, y] = footerMotion(t, PATH_W).firefly; assert.ok(Number.isFinite(x) && Math.abs(x) < 3 && y > .2 && y < 1); }
});

await test('closing scene: the crew are real species loaded by the collection anyway (no extra model file), the star leads with its crown', () => {
  assert.equal(FOOTER_CREW[0], STAR); assert.ok(FOOTER_CREW.length >= 3 && FOOTER_CREW.length <= 6, 'a few pets, not a crowd');
  for(const id of FOOTER_CREW){ assert.ok(SPECIES.some(s => s.id === id), id + ' is a species'); assert.ok(ASSET_FILES.includes(`pets/${id}.glb`), id + ' is already shipped'); }
  assert.ok(ACCESSORY_IDS.includes(FOOTER_HAT), 'the crown is already shipped');
  const k = S.FOOTER_KEY; for(const v of [...k.pos, ...k.tgt, ...k.subj, k.fov]) assert.ok(Number.isFinite(v));
  assert.ok(k.pos[1] > 1 && k.fov >= 18 && k.fov <= 40 && S.FOOTER_TOD && S.FOOTER_TOD.night === 1 && /^#[0-9a-f]{6}$/.test(S.FOOTER_TOD.fog), 'camera above the plaza, sane lens, a real look');
});

await test('closing scene wander: 10 minutes at 30 fps, pets stay on the plaza, keep apart, walk AND rest, nothing NaN, deterministic', async () => {
  const {createWander, PEN, WANDER} = await import('../src/footer-motion.js');
  const w = createWander(FOOTER_CREW.length, {seed: 3}), w2 = createWander(FOOTER_CREW.length, {seed: 3}), modes = {walk: 0, idle: 0, happy: 0};
  let close = 0, frames = 0;
  for(let i = 0; i < 18000; i++){
    w.step(1 / 30); w2.step(1 / 30);
    for(const p of w.pets){ assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.yaw)); assert.ok(Math.hypot(p.x - PEN.cx, p.z - PEN.cz) <= PEN.r + 1e-6, 'left the plaza'); modes[p.mode]++; }
    for(let a = 0; a < w.pets.length; a++) for(let b = a + 1; b < w.pets.length; b++){ frames++; if(Math.hypot(w.pets[a].x - w.pets[b].x, w.pets[a].z - w.pets[b].z) < WANDER.gap * .6) close++; }
  }
  const n = modes.walk + modes.idle + modes.happy;
  assert.ok(modes.walk / n > .3 && modes.walk / n < .8, `walking share ${(modes.walk / n).toFixed(2)}`);
  assert.ok(modes.happy > 0 && modes.idle / n > .15, 'they also stop and wiggle');
  assert.ok(close / frames < .02, `pets overlap ${(100 * close / frames).toFixed(1)} % of the time`);
  assert.deepEqual(w.pets.map(p => [p.x, p.z]), w2.pets.map(p => [p.x, p.z]), 'same seed, same walk (posters are reproducible)');
});

console.log(`\n  world tests OK: ${passed} passed`);
