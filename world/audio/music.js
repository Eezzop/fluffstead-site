// Fluffstead generative music: no audio files. A seeded composer (pure functions, testable in Node) turns
// (seed, piece, block) into note events; a small Web Audio engine plays them with the same soft sine/triangle
// timbre as the animal tap sound. One piece = ~20-30 min of evolving form (pad -> bells -> slow rhythm -> thin out
// -> new key ...), then the next piece is re-seeded, so the music never loops exactly. No network, no Math.random.

/* ------------------------------ theory ------------------------------ */
export const MIN_BPM = 56, MAX_BPM = 72;     // 56-72 BPM ~ resting heart rate (adagio/larghetto): calm, never sleepy
export const SCALES = {ionian: [0, 2, 4, 5, 7, 9, 11], lydian: [0, 2, 4, 6, 7, 9, 11], pent: [0, 2, 4, 7, 9]};
export const KEYS = [0, 7, 5, 2, 10, 9, 3];  // C G F D Bb A Eb: friendly keys, all one fifth/fourth/step apart
export const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
// progressions as scale degrees (0 = I): I-V-vi-IV, I-iii-IV-V, IV-I-V-vi, I-vi-IV-V, vi-IV-I-V, I-IV-vi-V, I-iii-vi-IV
export const PROGS = {
  ionian: [[0, 4, 5, 3], [0, 2, 3, 4], [3, 0, 4, 5], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 5, 4], [0, 2, 5, 3]],
  lydian: [[0, 1, 0, 4], [0, 1, 5, 4], [0, 4, 1, 0], [5, 1, 0, 4], [0, 1, 4, 0]],   // II (major) carries the Lydian colour
};
// section types: mel = melody note keep-probability, rh = rhythm level, hr = bars per chord, col = chance of an added 9th/7th
export const SEC = {
  dawn:   {mel: 0,   rh: 0, bass: 0, hr: [2],    col: .5,  bpm: [60, 64]},
  bloom:  {mel: .45, rh: 0, bass: 0, hr: [2, 1], col: .4,  bpm: [62, 66]},
  flow:   {mel: .8,  rh: 1, bass: 1, hr: [1, 2], col: .45, bpm: [64, 70]},
  thin:   {mel: .3,  rh: 0, bass: 0, hr: [2],    col: .4,  bpm: [60, 64]},
  breath: {mel: .14, rh: 0, bass: 0, hr: [2],    col: .5,  bpm: [60, 63]},
  peak:   {mel: 1,   rh: 2, bass: 1, hr: [1],    col: .5,  bpm: [66, 72]},
  return: {mel: .5,  rh: 0, bass: 0, hr: [2],    col: .4,  bpm: [60, 64]},
};
// [type, min blocks, max blocks, modulate before]. One block = 8 bars (~30 s). Whole arc ~ 20-30 min.
const ARC = [['dawn', 2, 3, 0], ['bloom', 4, 5, 0], ['flow', 6, 8, 0], ['thin', 2, 4, 1], ['bloom', 4, 5, 0], ['flow', 6, 8, 1], ['breath', 2, 4, 0], ['peak', 5, 7, 1], ['thin', 2, 4, 0], ['return', 3, 5, 1]];
// time of day: night = slower, lower, darker, sparser
export const TOD = {
  day:   {tempo: 1,   dens: 1,   lo: 67, hi: 88, bright: 1,   rh: 1},
  dusk:  {tempo: .95, dens: .8,  lo: 67, hi: 86, bright: .8,  rh: .75},
  night: {tempo: .9,  dens: .55, lo: 60, hi: 79, bright: .55, rh: .4},
};
const SHAKER = [[0, .25, .55, .25, 0, .25, .6, .3], [.3, 0, .5, .2, .3, 0, .55, .25], [0, .2, .5, 0, 0, .2, .5, .2]];

/* ------------------------------ seeded random ------------------------------ */
export function hash(...a){ let h = 2166136261; for(const x of a){ const s = String(x); for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= 0x9e37; h = Math.imul(h, 2654435761); } return h >>> 0; }
export function rng(...a){ let s = hash(...a) || 1; return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[(r() * a.length) | 0];
const wpick = (r, vals, w) => { let x = r() * w.reduce((p, c) => p + c, 0); for(let i = 0; i < vals.length; i++){ x -= w[i]; if(x < 0) return vals[i]; } return vals[vals.length - 1]; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mod12 = x => ((x % 12) + 12) % 12;
const mtof = m => 440 * 2 ** ((m - 69) / 12);

/* ------------------------------ form ------------------------------ */
function nextKey(r, key){
  const moves = [7, 5, 2, 10, 9]; for(let i = 4; i > 0; i--){ const j = (r() * (i + 1)) | 0; [moves[i], moves[j]] = [moves[j], moves[i]]; }
  for(const m of moves) if(KEYS.includes((key + m) % 12)) return (key + m) % 12;
  return KEYS.find(k => k !== key);
}
export function planPiece(seed, pi){
  const r = rng(seed, pi, 'plan'), home = pick(r, KEYS); let key = home, lastProg = null;
  const secs = ARC.map(([type, lo, hi, mod], si) => {
    if(mod) key = type === 'return' ? home : nextKey(r, key);
    const P = SEC[type], lyd = type !== 'dawn' && r() < .3, chordMode = lyd ? 'lydian' : 'ionian';
    const melScale = r() < .4 && type !== 'dawn' ? 'pent' : chordMode;
    let prog; do prog = pick(r, PROGS[chordMode]); while(prog === lastProg && PROGS[chordMode].length > 1); lastProg = prog;
    return {si, type, n: lo + ((r() * (hi - lo + 1)) | 0), key, chordMode, melScale, prog, hr: pick(r, P.hr), shaker: (r() * 3) | 0,
      bpm: Math.round((P.bpm[0] + r() * (P.bpm[1] - P.bpm[0])) * 2) / 2, motifSeed: hash(seed, pi, 'motif', si)};
  });
  return {pi, seed, home, secs};
}
export const planBlocks = plan => plan.secs.reduce((a, s) => a + s.n, 0);
export function blockAt(plan, bi){ let k = bi; for(const s of plan.secs){ if(k < s.n) return {s, k}; k -= s.n; } return null; }
export function pieceSeconds(plan, tod = 'day'){ return plan.secs.reduce((a, s) => a + s.n * 32 * 60 / bpmOf(s, TOD[tod] || TOD.day), 0); }
const bpmOf = (sec, T) => clamp(Math.round(sec.bpm * T.tempo * 2) / 2, MIN_BPM, MAX_BPM);
// demo/tests: force = {key, mode: 'ionian'|'lydian'|'pent', bpm, type}
function applyForce(seed, s, f){
  const o = {...s};
  if(f.type && SEC[f.type]) o.type = f.type;
  if(f.key != null) o.key = f.key;
  if(f.mode){ o.melScale = f.mode; o.chordMode = f.mode === 'lydian' ? 'lydian' : 'ionian'; if(o.chordMode !== s.chordMode) o.prog = pick(rng(seed, 'fp', f.mode), PROGS[o.chordMode]); }
  return o;
}

/* ------------------------------ composer (pure) ------------------------------ */
function voice(c, prev, r){
  const [a, b, d] = c.tri, top = c.ext.length ? c.ext[0] : a;
  let best = null, bs = 1e9;
  for(let inv = 0; inv < 3; inv++) for(const open of [0, 1]){
    const o = [[a, b, d], [b, d, a], [d, a, b]][inv].concat(top);
    let cur = 46 + mod12(o[0] - 46), v = [cur];
    for(let i = 1; i < 4; i++){ cur += 1 + mod12(o[i] - cur - 1); v.push(cur); }
    if(open){ v[1] += 12; v.sort((x, y) => x - y); }
    const avg = v.reduce((p, c2) => p + c2, 0) / 4;
    if(avg > 64) v = v.map(x => x - 12); else if(avg < 56) v = v.map(x => x + 12);
    const sc = (prev ? v.reduce((p, x, i) => p + Math.abs(x - prev[i]), 0) : Math.abs(avg - 60) * 2) + r() * 6;
    if(sc < bs){ bs = sc; best = v; }
  }
  return best;
}
function motif(r){
  const n = 3 + ((r() * 3) | 0), g = [0, 1, 2, 3, 4, 5, 6];
  for(let i = g.length - 1; i > 0; i--){ const j = (r() * (i + 1)) | 0; [g[i], g[j]] = [g[j], g[i]]; }
  let on = g.slice(0, n); if(!on.includes(0) && r() < .65) on[0] = 0;
  on = [...new Set(on)].sort((x, y) => x - y);
  let s = 0;
  return on.map((b, i) => {
    const nx = on[i + 1] ?? 8; if(i) s += wpick(r, [-3, -2, -1, 0, 1, 2, 3], [.04, .15, .3, .08, .3, .15, .04]);
    const bb = nx - b > 1 && i && r() < .2 ? b + .5 : b;
    return {b: bb, d: Math.min(nx - bb, i === on.length - 1 ? 3 : 4), s};
  });
}
export function composeBlock(seed, pi, plan, bi, tod = 'day', force = null){
  const {s: s0, k} = blockAt(plan, bi), sec = force ? applyForce(seed, s0, force) : s0;
  const T = TOD[tod] || TOD.day, P = SEC[sec.type], r = rng(seed, pi, bi, 'blk');
  const bpm = force && force.bpm ? clamp(force.bpm, MIN_BPM, MAX_BPM) : bpmOf(sec, T);
  const sc = SCALES[sec.chordMode].map(x => (x + sec.key) % 12), hr = sec.hr, nCh = 8 / hr;
  const rot = wpick(r, [0, 1, 2, 3], [.55, .15, .15, .15]), prog = sec.prog.slice(rot).concat(sec.prog.slice(0, rot));
  const chords = [], events = []; let prevV = null;
  for(let i = 0; i < nCh; i++){
    let deg = prog[i % 4]; if(hr === 1 && i === 7 && sec.chordMode === 'ionian' && r() < .5) deg = 4;
    const tri = [sc[deg], sc[(deg + 2) % 7], sc[(deg + 4) % 7]], ext = [];
    if(r() < P.col){
      const n9 = sc[(deg + 1) % 7], n7 = sc[(deg + 6) % 7];
      if(!tri.some(x => mod12(n9 - x) === 1 || mod12(x - n9) === 1) && r() < .6) ext.push(n9); else ext.push(n7);
    }
    const c = {b: i * hr * 4, d: hr * 4, deg, tri, ext}; c.v = voice(c, prevV, r); prevV = c.v; chords.push(c);
    c.v.forEach((m, j) => events.push({v: 'pad', b: c.b, d: c.d, m, g: j ? .8 : 1}));
  }
  const chordAt = b => chords[Math.min(chords.length - 1, (b / (hr * 4)) | 0)];
  // ---- melody (bells): 4 two-bar cells = statement, answer, variation, cadence
  const mel = SCALES[sec.melScale].map(x => (x + sec.key) % 12), ladder = [];
  for(let m = T.lo; m <= T.hi; m++) if(mel.includes(m % 12)) ladder.push(m);
  const keep = clamp(P.mel * T.dens, 0, 1);
  if(keep > 0){
    // the section's motif evolves a little in every block (notes nudged, one beat shifted) so no two phrases match
    const mr = rng(sec.motifSeed), M0 = motif(mr), used = new Set(), L = ladder.length - 1;
    const M = M0.map(n => { let b = n.b; if(r() < .3){ const nb = b + pick(r, [-1, 1]); if(nb >= 0 && nb < 7 && !M0.some(x => x.b === nb) && !used.has(nb)) b = nb; } used.add(b); return {b, d: n.d, s: n.s + (r() < .3 ? pick(r, [-1, 1]) : 0)}; }).sort((x, y) => x.b - y.b);
    const center = ladder.findIndex(m => m >= (T.lo + T.hi) / 2), pos0 = clamp(center + ((r() * 5) | 0) - 2, 0, L);
    let prev = -1;
    const emit = (b, d, p, fin) => {
      if(!fin && r() > keep) return;
      const ch = chordAt(b), strong = b % 4 === 0 || b % 4 === 2, all = ch.tri.concat(ch.ext);
      const clash = pc => !all.includes(pc) && all.some(x => mod12(pc - x) === 1 || mod12(x - pc) === 1);
      if(prev >= 0) p = clamp(p, prev - 3, prev + 3);
      let q = -1;
      for(const o of [0, 1, -1, 2, -2]){ const x = p + o; if(x < 0 || x > L) continue; const pc = ladder[x] % 12; if(strong ? ch.tri.includes(pc) : !clash(pc)){ q = x; break; } }
      if(q < 0 && strong) for(const o of [0, 1, -1, 2, -2]){ const x = p + o; if(x >= 0 && x <= L && !clash(ladder[x] % 12)){ q = x; break; } }
      if(q < 0 || (prev >= 0 && Math.abs(q - prev) > 4)) return;
      prev = q; events.push({v: 'mel', b, d: Math.min(d, ch.b + ch.d - b), m: ladder[q], g: (strong ? .9 : .7) * (.9 + r() * .2)});
    };
    const dropMid = r() < (1 - keep) * .6, rs = r() < .35 ? 1 : 0;
    for(let c = 0; c < 3; c++){
      if(c === 2 && dropMid) continue;
      const base = c * 8, inv = c === 2 && r() < .5, slide = c === 2 && r() < .4, sh = c === 0 ? 0 : c === 1 ? pick(r, [-2, -1, 1, 2]) : pick(r, [-1, 0, 1, 2]);
      for(const n of M){ const b = base + (slide && n.b + 1 < 8 ? n.b + 1 : n.b) + (rs && c < 2 && n.b + 1 < 8 ? 1 : 0); emit(b, n.d, pos0 + sh + (inv ? -n.s : n.s), false); }
    }
    const last = chordAt(31), cand = ladder.map((m, i) => last.tri.includes(m % 12) ? i : -1).filter(i => i >= 0).sort((x, y) => Math.abs(x - pos0) - Math.abs(y - pos0)), tgt = cand[(r() < .35 ? 1 : 0)];
    const dir = r() < .6 ? 1 : -1, cb = pick(r, [[24, 26, 28], [24.5, 26.5, 28], [25, 27, 28.5], [24, 27, 29]]);
    emit(cb[0], 2, tgt + 2 * dir, false); emit(cb[1], 2, tgt + dir, false); emit(cb[2], 3, tgt, true);
  }
  // ---- slow rhythm: soft heartbeat kick on beats 1 and 3, brushed shaker, low root notes
  const rh = P.rh * T.rh;
  if(P.rh && rh > .25){
    const pat = SHAKER[sec.shaker], prob = clamp(.25 + .55 * T.rh * (P.rh > 1 ? 1.2 : 1), 0, 1);
    for(let bar = 0; bar < 8; bar++){
      const b0 = bar * 4;
      events.push({v: 'kick', b: b0, d: 1, m: 0, g: .9});
      if(T.rh > .5 && r() > .25) events.push({v: 'kick', b: b0 + 2, d: 1, m: 0, g: .55});
      if(P.rh > 1 && r() < .2) events.push({v: 'kick', b: b0 + 3.5, d: .5, m: 0, g: .22});
      pat.forEach((x, i) => { if(x > 0 && r() < prob) events.push({v: 'shk', b: b0 + i / 2, d: .5, m: 0, g: x * (P.rh > 1 ? 1.15 : 1)}); });
    }
  }
  if(P.bass && T.rh > .3) for(const c of chords){
    events.push({v: 'bass', b: c.b, d: c.d * .92, m: 36 + mod12(c.tri[0] - 36), g: .7});
    if(hr === 2 && r() < .3) events.push({v: 'bass', b: c.b + 4, d: 3.5, m: 36 + mod12(c.tri[2] - 36), g: .45});
  }
  events.sort((x, y) => x.b - y.b);
  return {pi, bi, k, si: sec.si, type: sec.type, key: sec.key, mode: sec.chordMode, melScale: sec.melScale, bpm, bars: 8, tod, hr, chords, events, T, ladder};
}

/* ------------------------------ engine (Web Audio) ------------------------------ */
function makeIR(ctx, seed, sec = 3.4){
  const sr = ctx.sampleRate, len = (sec * sr) | 0, buf = ctx.createBuffer(2, len, sr), r = rng(seed, 'ir'), pre = (.018 * sr) | 0;
  for(let ch = 0; ch < 2; ch++){ const d = buf.getChannelData(ch); let y = 0; for(let i = pre; i < len; i++){ const t = (i - pre) / (len - pre); y += ((r() * 2 - 1) - y) * (.06 + .5 * (1 - t) ** 2); d[i] = y * (1 - t) ** 3 * 2.6; } }
  return buf;
}
export function createMusic(ctx, o = {}){
  const seed = (o.seed ?? 1) >>> 0, sr = rng(seed, 'engine'), lookahead = o.lookahead ?? 2.5;
  let vol = o.volume ?? .22, force = o.force || null, pi = o.piece || 0, plan = planPiece(seed, pi), bi = 0, nextT = 0, q = [], running = false, timer = null, metas = [];
  const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const master = g(0), duckG = g(1), mix = g(1), comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -22; comp.knee.value = 20; comp.ratio.value = 3; comp.attack.value = .03; comp.release.value = .4;
  mix.connect(comp); comp.connect(duckG); duckG.connect(master); master.connect(o.dest || ctx.destination);
  const rev = ctx.createConvolver(); rev.buffer = makeIR(ctx, seed); const revIn = g(1), revOut = g(.7); revIn.connect(rev); rev.connect(revOut); revOut.connect(mix);
  // bells: lowpass -> dry + echo (dotted eighth) + reverb
  const melLP = ctx.createBiquadFilter(); melLP.type = 'lowpass'; melLP.frequency.value = 3200; melLP.Q.value = .4;
  const melBus = g(1), echo = ctx.createDelay(2), echoFb = g(.34), echoLP = ctx.createBiquadFilter(), echoSend = g(.3), melRev = g(.5);
  echoLP.type = 'lowpass'; echoLP.frequency.value = 2200; echo.delayTime.value = .6;
  melBus.connect(melLP); melLP.connect(mix); melLP.connect(melRev); melRev.connect(revIn); melLP.connect(echoSend); echoSend.connect(echo); echo.connect(echoLP); echoLP.connect(echoFb); echoFb.connect(echo); echoLP.connect(mix); echoLP.connect(melRev);
  // pad: detuned saws (left/right) -> slow-LFO lowpass -> reverb
  const padLP = ctx.createBiquadFilter(); padLP.type = 'lowpass'; padLP.frequency.value = 900; padLP.Q.value = .5;
  const padL = ctx.createStereoPanner(), padR = ctx.createStereoPanner(), padOut = g(1), padRev = g(.55); padL.pan.value = -.55; padR.pan.value = .55;
  padL.connect(padLP); padR.connect(padLP); padLP.connect(padOut); padOut.connect(mix); padOut.connect(padRev); padRev.connect(revIn);
  const lfo = ctx.createOscillator(), lfoG = g(260); lfo.frequency.value = .07; lfo.connect(lfoG); lfoG.connect(padLP.frequency); lfo.start();
  const drum = g(1), lowLP = ctx.createBiquadFilter(); lowLP.type = 'lowpass'; lowLP.frequency.value = 420; drum.connect(mix); lowLP.connect(mix);
  const shkRev = g(.25); shkRev.connect(revIn);
  const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0), nr = rng(seed, 'noise'); for(let i = 0; i < nd.length; i++) nd[i] = nr() * 2 - 1;
  const osc = (type, f, t0, t1, dest, det = 0) => { const x = ctx.createOscillator(); x.type = type; x.frequency.value = f; x.detune.value = det; x.connect(dest); x.start(t0); x.stop(t1); return x; };
  const env = (n, t, pk, att, dec) => { n.gain.setValueAtTime(.0001, t); n.gain.linearRampToValueAtTime(pk, t + att); n.gain.exponentialRampToValueAtTime(.0001, t + att + dec); };
  const V = {
    mel(t, e, spb){ const f = mtof(e.m), dec = clamp(e.d * spb * 1.3, 1, 3), n = g(0), p = ctx.createStereoPanner(); p.pan.value = (sr() - .5) * .8; n.connect(p); p.connect(melBus);
      env(n, t, .22 * e.g, .006, dec); osc('triangle', f, t, t + dec + .05, n); osc('sine', f * 2, t, t + dec * .6 + .05, n, 4); osc('sine', f * 3.01, t, t + dec * .3 + .05, n); },
    pad(t, e, spb){ const f = mtof(e.m), dur = e.d * spb, att = 1.5, rel = 2.4, a = g(0), b = g(0), pk = .028 * e.g, t1 = t + dur + rel;
      for(const n of [a, b]){ n.gain.setValueAtTime(.0001, t); n.gain.linearRampToValueAtTime(pk, t + att); n.gain.setValueAtTime(pk, t + dur); n.gain.exponentialRampToValueAtTime(.0001, t1); }
      a.connect(padL); b.connect(padR); osc('sawtooth', f, t, t1 + .1, a, -7); osc('sawtooth', f, t, t1 + .1, b, 7); osc('triangle', f, t, t1 + .1, a, 0); },
    kick(t, e){ const n = g(0), x = osc('sine', 110, t, t + .5, n); x.frequency.setValueAtTime(100, t); x.frequency.exponentialRampToValueAtTime(46, t + .14); n.connect(drum); env(n, t, .12 * e.g, .004, .42); },
    shk(t, e){ const s = ctx.createBufferSource(); s.buffer = nb; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 6500; bp.Q.value = .7; const n = g(0); s.connect(bp); bp.connect(n); n.connect(drum); n.connect(shkRev);
      env(n, t, .11 * e.g, .022, .13); s.start(t, sr() * 1.5, .25); },
    bass(t, e, spb){ const f = mtof(e.m), dur = e.d * spb, n = g(0); n.connect(lowLP); n.gain.setValueAtTime(.0001, t); n.gain.linearRampToValueAtTime(.045 * e.g, t + .05); n.gain.setValueAtTime(.045 * e.g, t + dur * .7); n.gain.exponentialRampToValueAtTime(.0001, t + dur + .5);
      osc('sine', f, t, t + dur + .6, n); osc('triangle', f * 2, t, t + dur + .6, n, 3); },
  };
  function gen(){
    if(bi >= planBlocks(plan)){ pi++; bi = 0; plan = planPiece(seed, pi); }
    const tod = o.tod ? o.tod() : 'day', blk = composeBlock(seed, pi, plan, bi, tod, force), spb = 60 / blk.bpm, t0 = nextT;
    metas.push({t0, blk}); if(metas.length > 6) metas.shift();
    const T = blk.T;
    melLP.frequency.setValueAtTime(3200 * T.bright, t0); padLP.frequency.setValueAtTime(900 * (.55 + .45 * T.bright), t0); echo.delayTime.setValueAtTime(spb * .75, t0);
    for(const e of blk.events) q.push({t: t0 + e.b * spb, e, spb});
    nextT += 32 * spb; bi++;
  }
  function pump(until){
    while(nextT < until + 6) gen();
    while(q.length && q[0].t < until){ const x = q.shift(); if(x.t >= ctx.currentTime - .15 || o.offline) V[x.e.v](Math.max(x.t, ctx.currentTime), x.e, x.spb); }
  }
  const fade = (v, tc) => { const t = ctx.currentTime; master.gain.cancelScheduledValues(t); master.gain.setTargetAtTime(v, t, tc); };
  const api = {
    pump, composeBlock, get plan(){ return plan; },
    start(){ if(running) return; running = true; q = []; nextT = ctx.currentTime + .4; if(o.offline){ master.gain.setValueAtTime(0, 0); master.gain.linearRampToValueAtTime(vol, 3); return; } fade(vol, 1.2); pump(ctx.currentTime + lookahead); timer = setInterval(() => pump(ctx.currentTime + lookahead), 300); },
    pause(){ if(!running) return; running = false; clearInterval(timer); q = []; fade(0, .15); },
    duck(depth = .5){ const t = ctx.currentTime; duckG.gain.cancelScheduledValues(t); duckG.gain.setTargetAtTime(depth, t, .03); duckG.gain.setTargetAtTime(1, t + .2, .5); },
    setVolume(v){ vol = clamp(v, 0, 1); if(running && !o.offline) fade(vol, .2); else master.gain.value = running ? vol : 0; },
    setForce(f){ force = f; }, skip(){ const s = blockAt(plan, bi); if(s){ bi += s.s.n - s.k; q = []; nextT = ctx.currentTime + .3; } },
    info(){ const t = ctx.currentTime; let m = metas[0]; for(const x of metas) if(x.t0 <= t) m = x; return m && m.blk; },
    get running(){ return running; },
  };
  return api;
}
