// Tests for the generative music (audio/music.js). They check the composer's pure output (scales, tempo, leaps,
// phrase variety, consonance, density) and smoke-test the Web Audio engine against a recording mock.
// Honest scope: this proves the music is in key, calm, varied and well-formed. It cannot prove it sounds good: that needs ears.
// Imported by scripts/test.mjs (npm run check); also runnable alone: node scripts/music.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as M from '../audio/music.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const test = async (name, fn) => { try{ await fn(); passed++; console.log(`  ✓ music: ${name}`); }catch(e){ console.error(`  ✗ music: ${name}\n    ${e.stack || e.message}`); process.exitCode = 1; } };
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const mod12 = x => ((x % 12) + 12) % 12;
const SEEDS = [1, 7, 42, 20260101, 0xBEEF, 987654];

// every block of `minutes` of music for (seed, tod), starting at piece `pi0`
function simulate(seed, tod, minutes, pi0 = 0){
  const blocks = []; let sec = 0, pi = pi0;
  while(sec < minutes * 60){
    const plan = M.planPiece(seed, pi);
    for(let bi = 0; bi < M.planBlocks(plan) && sec < minutes * 60; bi++){ const b = M.composeBlock(seed, pi, plan, bi, tod); blocks.push(b); sec += 32 * 60 / b.bpm; }
    pi++;
  }
  return {blocks, sec};
}
const sigOf = b => b.chords.map(c => c.deg + '/' + c.v.map(m => m - b.key).join('.')).join(',') + '|' + b.events.filter(e => e.v === 'mel').map(e => e.b + ':' + (e.m - b.key)).join(',');
const melOf = b => b.events.filter(e => e.v === 'mel');

await test('deterministic per seed, different across seeds', () => {
  const a = simulate(5, 'day', 4), b = simulate(5, 'day', 4), c = simulate(6, 'day', 4);
  assert.deepEqual(a.blocks.map(x => x.events), b.blocks.map(x => x.events));
  assert.notDeepEqual(a.blocks.map(sigOf), c.blocks.map(sigOf));
});

await test('every note is in the chosen scale/mode (melody in its scale, pad+bass in the chord scale)', () => {
  let n = 0;
  for(const seed of SEEDS) for(const tod of ['day', 'dusk', 'night']) for(const b of simulate(seed, tod, 25).blocks){
    const chordPcs = M.SCALES[b.mode].map(x => (x + b.key) % 12), melPcs = M.SCALES[b.melScale].map(x => (x + b.key) % 12);
    for(const e of b.events){
      if(e.v === 'mel') assert.ok(melPcs.includes(mod12(e.m)), `melody ${e.m} not in ${b.melScale} of ${M.KEY_NAMES[b.key]}`);
      if(e.v === 'pad' || e.v === 'bass') assert.ok(chordPcs.includes(mod12(e.m)), `${e.v} ${e.m} not in ${b.mode} of ${M.KEY_NAMES[b.key]}`);
      n++;
    }
  }
  console.log(`      ${n} notes checked, all in scale`);
});

await test('tempo stays in 56-72 BPM; night is slower than day', () => {
  const all = [];
  for(const seed of SEEDS) for(const tod of ['day', 'dusk', 'night']) for(const b of simulate(seed, tod, 25).blocks) all.push({tod, bpm: b.bpm});
  for(const x of all) assert.ok(x.bpm >= M.MIN_BPM && x.bpm <= M.MAX_BPM, `bpm ${x.bpm}`);
  const m = t => mean(all.filter(x => x.tod === t).map(x => x.bpm));
  assert.ok(m('night') < m('dusk') && m('dusk') < m('day'));
  console.log(`      mean BPM day ${m('day').toFixed(1)} / dusk ${m('dusk').toFixed(1)} / night ${m('night').toFixed(1)}; range ${Math.min(...all.map(x => x.bpm))}-${Math.max(...all.map(x => x.bpm))}`);
});

await test('melody is mostly stepwise, leaps are limited, register respected', () => {
  const iv = []; let out = 0;
  for(const seed of SEEDS) for(const tod of ['day', 'night']) for(const b of simulate(seed, tod, 25).blocks){
    const m = melOf(b); m.forEach((e, i) => { if(e.m < b.T.lo || e.m > b.T.hi) out++; if(i) iv.push(Math.abs(e.m - m[i - 1].m)); });
  }
  const step = iv.filter(x => x <= 3).length / iv.length, big = iv.filter(x => x > 7).length / iv.length, max = Math.max(...iv);
  console.log(`      ${iv.length} intervals: stepwise(<=3 semitones) ${(step * 100).toFixed(0)}%, leaps >7 ${(big * 100).toFixed(1)}%, largest ${max}`);
  assert.equal(out, 0, 'notes out of register'); assert.ok(step >= .6, 'stepwise share ' + step); assert.ok(big <= .08, 'big leaps ' + big); assert.ok(max <= 12, 'largest leap ' + max);
});

await test('no 8-bar phrase repeats within 20 simulated minutes (and not within 2 pieces)', () => {
  const worst = [];
  for(const seed of SEEDS) for(const tod of ['day', 'dusk', 'night']){
    const {blocks, sec} = simulate(seed, tod, 20); assert.ok(sec >= 1200);
    const sigs = blocks.map(sigOf); assert.equal(new Set(sigs).size, sigs.length, `identical phrase (${tod}, seed ${seed})`);
    // near-duplicates: Jaccard similarity of the (beat, pitch-class) melody notes of any two blocks (>= 4 notes each)
    const sets = blocks.map(b => new Set(melOf(b).map(e => e.b + ':' + mod12(e.m - b.key)))); let mx = 0;
    for(let i = 0; i < sets.length; i++) for(let j = i + 1; j < sets.length; j++){ const a = sets[i], b = sets[j]; if(a.size < 4 || b.size < 4) continue; let c = 0; for(const x of a) if(b.has(x)) c++; mx = Math.max(mx, c / (a.size + b.size - c)); }
    worst.push(mx); assert.ok(mx < .7, `near-identical melodies ${mx.toFixed(2)} (${tod}, seed ${seed})`);
  }
  const two = simulate(3, 'day', 48), s = two.blocks.map(sigOf); assert.equal(new Set(s).size, s.length);
  console.log(`      ${simulate(1, 'day', 20).blocks.length} blocks/20 min, all unique; max melody overlap between two phrases ${(Math.max(...worst) * 100).toFixed(0)}%`);
});

await test('melody vs chords: chord-tone rate, strong beats on chord tones, zero semitone clashes', () => {
  let on = 0, tone = 0, sOn = 0, sTone = 0, clash = 0;
  for(const seed of SEEDS) for(const tod of ['day', 'dusk', 'night']) for(const b of simulate(seed, tod, 25).blocks) for(const e of melOf(b)){
    const ch = b.chords.find(c => e.b >= c.b && e.b < c.b + c.d), all = ch.tri.concat(ch.ext), pc = mod12(e.m), strong = e.b % 4 === 0 || e.b % 4 === 2;
    on++; if(ch.tri.includes(pc)) tone++; if(strong){ sOn++; if(ch.tri.includes(pc)) sTone++; }
    if(!all.includes(pc) && all.some(x => mod12(pc - x) === 1 || mod12(x - pc) === 1)) clash++;
  }
  console.log(`      ${on} onsets: chord tones ${(tone / on * 100).toFixed(0)}%, on strong beats ${(sTone / sOn * 100).toFixed(0)}%, clashes ${clash}`);
  assert.equal(clash, 0); assert.ok(tone / on >= .5); assert.ok(sTone / sOn >= .95);
});

await test('density: dawn silent, then bloom < flow <= peak; rhythm only where intended; night sparser', () => {
  const dens = {}, rh = {};
  for(const seed of SEEDS) for(const tod of ['day', 'night']) for(const b of simulate(seed, tod, 25).blocks){
    const k = b.type + '/' + tod; (dens[k] = dens[k] || []).push(melOf(b).length / 8);
    (rh[k] = rh[k] || []).push(b.events.filter(e => e.v === 'kick' || e.v === 'shk' || e.v === 'bass').length);
  }
  const d = k => mean(dens[k]);
  console.log('      melody notes/bar (day):', Object.keys(dens).filter(k => k.endsWith('/day')).map(k => k.split('/')[0] + ' ' + d(k).toFixed(2)).join(', '));
  console.log('      melody notes/bar (night):', Object.keys(dens).filter(k => k.endsWith('/night')).map(k => k.split('/')[0] + ' ' + d(k).toFixed(2)).join(', '));
  assert.equal(d('dawn/day'), 0);
  assert.ok(d('breath/day') > 0 && d('breath/day') < d('bloom/day') && d('thin/day') < d('flow/day') && d('bloom/day') < d('flow/day') && d('flow/day') <= d('peak/day'));
  assert.ok(d('flow/day') <= 3 && d('peak/day') <= 3.5, 'melody must stay calm: <= ~3 notes per bar');
  for(const t of ['day', 'night']) for(const ty of ['dawn', 'bloom', 'thin', 'breath', 'return']) assert.equal(mean(rh[ty + '/' + t]), 0, ty + ' must have no rhythm');
  for(const ty of ['flow', 'peak']){ assert.ok(mean(rh[ty + '/day']) > 20); assert.ok(mean(rh[ty + '/night']) < mean(rh[ty + '/day']) * .75, 'night rhythm must be sparser'); assert.ok(d(ty + '/night') < d(ty + '/day')); }
});

await test('form: ~20-30 min per piece, several keys/modes, plays every section type, next piece is re-seeded', () => {
  for(const seed of SEEDS){
    const p = M.planPiece(seed, 0), p1 = M.planPiece(seed, 1);
    for(const tod of ['day', 'dusk', 'night']){ const min = M.pieceSeconds(p, tod) / 60; assert.ok(min >= 20 && min <= 31, `piece ${min.toFixed(1)} min (${tod})`); }
    assert.ok(new Set(p.secs.map(s => s.key)).size >= 3, 'needs >= 3 keys');
    assert.deepEqual([...new Set(p.secs.map(s => s.type))].sort(), Object.keys(M.SEC).sort());
    assert.ok(p.secs.some(s => s.chordMode === 'lydian') || p.secs.some(s => s.melScale === 'pent'), 'colour modes missing');
    assert.equal(p.secs[p.secs.length - 1].key, p.home, 'piece must end back home');
    assert.notEqual(JSON.stringify(p.secs.map(s => [s.key, s.prog, s.n])), JSON.stringify(p1.secs.map(s => [s.key, s.prog, s.n])));
  }
  const modes = new Set(), keys = new Set(), progs = new Set();
  for(const seed of SEEDS) for(let pi = 0; pi < 4; pi++) for(const s of M.planPiece(seed, pi).secs){ modes.add(s.chordMode + '/' + s.melScale); keys.add(s.key); progs.add(s.prog.join()); }
  console.log(`      ${[...modes].join(' ')}; keys ${[...keys].map(k => M.KEY_NAMES[k]).join(' ')}; ${progs.size} progressions in use`);
  assert.ok(modes.size >= 4 && keys.size >= 5 && progs.size >= 8);
});

await test('block structure: events inside 8 bars, valid velocities, forced key/mode/bpm/section honoured', () => {
  for(const b of simulate(9, 'day', 25).blocks) for(const e of b.events){ assert.ok(e.b >= 0 && e.b < 32 && e.d > 0 && e.g > 0 && e.g <= 1.3 && Number.isFinite(e.m), JSON.stringify(e)); }
  const p = M.planPiece(9, 0), f = M.composeBlock(9, 0, p, 10, 'day', {key: 7, mode: 'lydian', bpm: 60, type: 'flow'});
  assert.equal(f.key, 7); assert.equal(f.mode, 'lydian'); assert.equal(f.bpm, 60); assert.equal(f.type, 'flow');
  assert.ok(f.events.filter(e => e.v === 'pad').every(e => M.SCALES.lydian.map(x => (x + 7) % 12).includes(mod12(e.m))));
});

await test('source: small, offline, deterministic (no Math.random, no network, no DOM)', () => {
  const src = fs.readFileSync(path.join(root, 'audio/music.js'), 'utf8'), code = src.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/gm, '');
  assert.ok(src.length < 25 * 1024, `music.js is ${(src.length / 1024).toFixed(1)} KB (limit 25)`);
  assert.ok(!/Math\.random|Date\.now|new Date/.test(code), 'the composer must be deterministic');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts|document\.|window\.|localStorage/.test(code));
  console.log(`      music.js ${(src.length / 1024).toFixed(1)} KB`);
});

// ---- engine smoke test on a recording mock of the Web Audio API: every automation value finite, ramps legal, nodes started before stopped
await test('engine: schedules a valid graph, ducking/pause/resume/skip work (mock AudioContext)', () => {
  const log = {bad: [], started: 0, stopped: 0, osc: 0, maxT: 0};
  const bad = (m) => log.bad.push(m);
  class Param { constructor(v = 0){ this._v = v; }
    set value(v){ if(!Number.isFinite(v)) bad('value ' + v); this._v = v; } get value(){ return this._v; }
    setValueAtTime(v, t){ if(!Number.isFinite(v) || !Number.isFinite(t) || t < 0) bad(`setValueAtTime ${v} @${t}`); log.maxT = Math.max(log.maxT, t); }
    linearRampToValueAtTime(v, t){ if(!Number.isFinite(v) || !Number.isFinite(t)) bad(`linearRamp ${v} @${t}`); }
    exponentialRampToValueAtTime(v, t){ if(!(v > 0) || !Number.isFinite(t)) bad(`expRamp ${v} @${t}`); }
    setTargetAtTime(v, t, tc){ if(!Number.isFinite(v) || !Number.isFinite(t) || !(tc > 0)) bad(`setTarget ${v} @${t} tc ${tc}`); }
    cancelScheduledValues(){} }
  class Node { constructor(){ this.gain = new Param(1); this.frequency = new Param(440); this.detune = new Param(0); this.pan = new Param(0); this.delayTime = new Param(0); for(const k of ['threshold', 'knee', 'ratio', 'attack', 'release', 'Q']) this[k] = new Param(); }
    connect(n){ return n; } start(t = 0){ if(!Number.isFinite(t)) bad('start ' + t); this.t0 = t; log.started++; } stop(t){ if(!(t >= this.t0)) bad(`stop ${t} before start ${this.t0}`); log.stopped++; } }
  const ctx = {currentTime: 0, sampleRate: 8000, destination: new Node(), createGain: () => new Node(), createOscillator: () => { log.osc++; return new Node(); }, createBiquadFilter: () => new Node(), createStereoPanner: () => new Node(), createDelay: () => new Node(), createConvolver: () => new Node(), createDynamicsCompressor: () => new Node(), createBufferSource: () => new Node(),
    createBuffer: (c, l) => ({getChannelData: () => new Float32Array(l)})};
  const real = globalThis.setInterval; let tick = null; globalThis.setInterval = f => { tick = f; return 1; };
  try{
    const m = M.createMusic(ctx, {seed: 11, tod: () => 'dusk'}); m.start(); assert.ok(m.running);
    for(let i = 0; i < 400; i++){ ctx.currentTime += .3; tick(); }   // 2 simulated minutes
    m.duck(); m.setVolume(.2); const inf = m.info(); assert.ok(inf && inf.bpm >= 56 && inf.bpm <= 72);
    m.pause(); assert.ok(!m.running); m.start(); m.skip(); m.setForce({key: 2, type: 'peak'}); for(let i = 0; i < 100; i++){ ctx.currentTime += .3; tick(); }
  } finally { globalThis.setInterval = real; }
  assert.deepEqual(log.bad, []); assert.ok(log.started > 300 && log.stopped > 0);
  console.log(`      2 simulated minutes: ${log.osc} oscillators scheduled, no invalid automation`);
});

console.log(process.exitCode ? '\n  music tests FAILED' : `\n  music tests OK: ${passed} passed`);
