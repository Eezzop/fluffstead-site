// The scroll story as pure data + maths (no three.js, no DOM): node tests check it, the world reads it every frame.
// Story time s runs 0..7: s = i is the keyframe of section i (the frame its poster shows). setProgress(p) maps p 0..1 to s = 7p.
// Units: metres, +X east (screen right), +Z south (toward the camera at the start), +Y up. Ground of terrace k is at k * STEP.
import {clamp, lerp, smoothstep} from './util.js';

export const SECTIONS = ['hero', 'hatch', 'raise', 'dress', 'build', 'unwind', 'collect', 'play'];
export const LAST = SECTIONS.length - 1;
export const progressToS = p => clamp(+p || 0, 0, 1) * LAST;
export const sToProgress = s => clamp(s, 0, LAST) / LAST;
/** Section index shown at story time s (nearest keyframe). */
export const sectionAt = s => clamp(Math.round(s), 0, LAST);

/* ------------------------------------------------------------------ the diorama plan */
export const STEP = 0.68;                         // terrace wall height (game terrace_wall.glb)
export const TERRACE_Z = [-5, -12];               // wall lines: terrace 0 (meadow) z > -5, terrace 1 (village) -12..-5, terrace 2 (upper meadow) z < -12
export const groundLevel = z => z > TERRACE_Z[0] ? 0 : z > TERRACE_Z[1] ? STEP : 2 * STEP;
export const EGG = [0, 9];                        // the egg stone
export const LINEUP = [[0, 9], [-0.65, 7.5], [0.6, 6.0], [-0.45, 4.5]];   // baby (hatches on the egg stone), young, adult, elder
export const DRESS = [0, 1.2];                    // plaza where the adult tries outfits
export const GRID = {x: 0, z: -18.6, n: 5, gap: 1.3};   // the 25-species collection on the upper meadow
export const gridPos = i => [GRID.x + ((i % GRID.n) - (GRID.n - 1) / 2) * GRID.gap, GRID.z + (Math.floor(i / GRID.n) - (GRID.n - 1) / 2) * GRID.gap];
export const PATH = [[0, 9.7], [0.15, 8.4], [-0.35, 7.0], [0.3, 5.4], [-0.1, 3.8], [0, 2.6], [0, 1.2], [0, -0.6], [0, -3.2], [0, -5.6], [0, -8.4], [0, -11.2], [0, -13.6], [0, -16]];
export const BUILDINGS = [   // [kind, x, z, yaw, footprint width (m), s at which it pops in]
  ['kitchen', -3.6, -8.2, 0.25, 2.5, 3.72], ['atelier', 3.7, -8.0, -0.25, 2.5, 3.86], ['mailbox', 1.55, -6.1, -0.4, 0.75, 3.96],
  ['market_stall', -7.6, -7.4, 0.5, 2.7, 4.06], ['well', 7.4, -7.0, -0.3, 1.8, 0],
  ['barn', -6.6, -15.6, 0.32, 3.4, 0], ['windmill', 6.8, -16.0, -0.35, 3.0, 0], ['coop', -9.6, -20.5, 0.6, 2.2, 0],
  ['signpost', -1.7, -4.0, 0.4, 0.8, 0], ['hay_bale', -2.6, -9.8, 0.6, 1.1, 3.9], ['trough_water', 2.6, -10.2, -0.2, 0.9, 3.95],
];
export const LANTERNS = [[2.35, -0.9], [-2.35, -0.9], [-1.3, -6.6], [1.3, -10.4], [1.6, -22.4], [-1.6, -22.4]];

/* ------------------------------------------------------------------ camera keyframes */
// pos / tgt in metres. lx: on landscape screens the subject is shifted right by lx of the width (the site puts text on the left);
// py: on portrait screens the subject is shifted down by py of the height (text on top). fov = vertical degrees on landscape.
// pd: portrait dolly, the camera backs away from the target by this factor on portrait screens (wide subjects stay in frame).
// subj: the point centred in the safe area (setSafeArea) when it differs from the look-at target (default tgt).
export const KEYS = [
  {s: 0,    pos: [0.95, 0.5, 11.1],  tgt: [-0.15, 0.62, 8.6], fov: 30, lx: .16, py: .14, subj: [0, 0.4, 9]},
  {s: 0.55, pos: [0.85, 0.62, 10.9], tgt: [-0.05, 0.5, 8.7], fov: 30, lx: .15, py: .13, subj: [0, 0.42, 9]},
  {s: 1,    pos: [0.7, 0.9, 11.0],   tgt: [0, 0.42, 8.8], fov: 30, lx: .14, py: .12, subj: [0, 0.42, 9]},
  {s: 1.5,  pos: [3.4, 1.6, 9.8],    tgt: [-0.1, 0.4, 7.2], fov: 32, lx: .1, py: .1, pd: 1.3},
  {s: 2,    pos: [5.6, 2.1, 7.4],    tgt: [-0.1, 0.35, 6.6], fov: 32, lx: .05, py: .08, pd: 1.55},
  {s: 2.5,  pos: [3.2, 1.35, 3.6],   tgt: [0, 0.5, 1.6], fov: 30, lx: .12, py: .1, pd: 1.2},
  {s: 3,    pos: [1.3, 0.9, 3.2],    tgt: [0, 0.42, 1.2], fov: 28, lx: .13, py: .12, pd: 1.25},
  {s: 3.5,  pos: [-1.8, 1.2, 3.0],   tgt: [0, 0.5, 1.1], fov: 30, lx: .12, py: .1, pd: 1.2},
  {s: 4,    pos: [-1.6, 9.6, 7.8],   tgt: [0, 0.9, -10.0], fov: 36, lx: .08, py: .06},
  {s: 4.5,  pos: [2.6, 4.6, 5.0],    tgt: [-0.4, 0.8, -4.4], fov: 32, lx: .08, py: .06},
  {s: 5,    pos: [-1.6, 1.15, 4.2],  tgt: [0.3, 0.45, -3.0], fov: 32, lx: .06, py: .06, pd: 1.15, subj: [0.1, 0.5, -0.2]},
  {s: 5.5,  pos: [1.0, 6.4, -4.2],   tgt: [0, 1.4, -15.2], fov: 34, lx: .06, py: .05},
  {s: 6,    pos: [0, 5.4, -12.4],    tgt: [0, 1.2, -19.1], fov: 40, lx: .06, py: .04},
  {s: 6.5,  pos: [5.6, 7.8, -6.2],   tgt: [0, 1.2, -16.0], fov: 36, lx: .05, py: .04},
  {s: 7,    pos: [8.6, 5.6, 2.2],    tgt: [-0.8, 1.2, -12.4], fov: 36, lx: .05, py: .04, pd: 1.1},
];

/** The closing scene (world.setFooter): the stone plaza of the meadow at night, seen from the south over the path, lanterns lit, the
 *  village on the terrace behind, the night sky above (the site's white title sits on it). Same fields as KEYS; subj = centre of the plaza (the site frames it between its CTA card and its links). */
export const FOOTER_KEY = {pos: [1.2, 2.15, 7.8], tgt: [0, .4, 1.0], fov: 24, lx: 0, py: 0, pd: 1.15, subj: [0, .3, 1.2]};


/** Uniform Catmull-Rom (tension 0.5) through the KEYS values `f`, evaluated at story time s. Monotone keys in s. */
export function keyAt(s, f, keys = KEYS){
  s = clamp(s, keys[0].s, keys[keys.length - 1].s);
  let i = 0; while(i < keys.length - 2 && s > keys[i + 1].s) i++;
  const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(keys.length - 1, i + 2)];
  const t = (s - k1.s) / ((k2.s - k1.s) || 1), t2 = t * t, t3 = t2 * t;
  const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  const A = f(k0), B = f(k1), C = f(k2), D = f(k3);
  return Array.isArray(B) ? B.map((_, j) => cr(A[j], B[j], C[j], D[j])) : cr(A, B, C, D);
}
export const cameraAt = s => ({pos: keyAt(s, k => k.pos), tgt: keyAt(s, k => k.tgt), subj: keyAt(s, k => k.subj || k.tgt), fov: keyAt(s, k => k.fov), lx: keyAt(s, k => k.lx), py: keyAt(s, k => k.py), pd: keyAt(s, k => k.pd ?? 1)});

/* ------------------------------------------------------------------ time of day */
// Presets (display sRGB). az/el: direction TOWARD the key light in degrees; az 0 = from the camera side (south), +90 = from the east.
export const TOD = {
  dawn:   {az: 196, el: 11, sun: '#ffcaa6', sunI: 2.6, sky: '#f0d4dc', zenith: '#b9c6e6', ground: '#d2c2a6', hemiI: 1.7, fill: '#c3b8f0', fillI: 0.4, fog: '#f1d7cf', fogD: 0.034, exposure: 1.04, glow: 0.18, night: 0.15},
  day:    {az: -62, el: 48, sun: '#fff0d8', sunI: 3.0, sky: '#cfe0fb', zenith: '#a9c9ee', ground: '#c3d0a0', hemiI: 1.5, fill: '#bfd5ff', fillI: 0.3, fog: '#dbe8e1', fogD: 0.03, exposure: 1.0, glow: 0, night: 0},
  dusk:   {az: -84, el: 13, sun: '#ffbf93', sunI: 2.6, sky: '#dcc3d6', zenith: '#9fa6d4', ground: '#bfa694', hemiI: 1.65, fill: '#9db2ea', fillI: 0.36, fog: '#e9d3d6', fogD: 0.034, exposure: 1.08, glow: 0.75, night: 0.35},
  night:  {az: 38, el: 56, sun: '#c9d3f2', sunI: 1.4, sky: '#7484b4', zenith: '#2f3a63', ground: '#46506c', hemiI: 1.8, fill: '#8a9fe6', fillI: 0.26, fog: '#4d5a85', fogD: 0.038, exposure: 1.24, glow: 1, night: 1},
  golden: {az: 76, el: 13, sun: '#ffd08f', sunI: 3.0, sky: '#f5dcb6', zenith: '#a8c4e4', ground: '#c9c095', hemiI: 1.5, fill: '#c7c3f2', fillI: 0.32, fog: '#f3dcc3', fogD: 0.03, exposure: 1.05, glow: 0.12, night: 0},
};
/** Look of the closing scene: the story's night, with a slightly deeper haze so the far trees stay dark behind the site's white title,
 *  and a warm lantern-coloured fill from behind the plaza (the fill light comes from the north-east, where the meadow lanterns stand):
 *  a warm rim on the pets and stones while the sky stays deep blue. */
export const FOOTER_TOD = Object.assign({}, TOD.night, {fog: '#3d4874', fill: '#ffb46e', fillI: 0.75});
export const TOD_KEYS = [[0, 'dawn'], [0.8, 'dawn'], [2.0, 'day'], [4.4, 'day'], [5.0, 'dusk'], [5.65, 'night'], [6.4, 'night'], [7, 'golden']];

const hex = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const toHex = c => '#' + c.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
const angLerp = (a, b, t) => { let d = ((b - a) % 360 + 540) % 360 - 180; return a + d * t; };
/** Interpolated look at story time s: numbers lerped, colours lerped in display space, azimuth along the short arc. */
export function todAt(s){
  s = clamp(s, 0, LAST);
  let i = 0; while(i < TOD_KEYS.length - 2 && s > TOD_KEYS[i + 1][0]) i++;
  const [s0, a] = TOD_KEYS[i], [s1, b] = TOD_KEYS[i + 1], t = smoothstep(0, 1, (s - s0) / ((s1 - s0) || 1)), A = TOD[a], B = TOD[b], o = {};
  for(const k of Object.keys(A)){
    if(typeof A[k] === 'string'){ const x = hex(A[k]), y = hex(B[k]); o[k] = toHex(x.map((v, j) => lerp(v, y[j], t))); }
    else o[k] = k === 'az' ? angLerp(A[k], B[k], t) : lerp(A[k], B[k], t);
  }
  return o;
}

/* ------------------------------------------------------------------ what is revealed when (all pure functions of s) */
export const reveal = {
  /** egg crack 0..1 (shell opens) */
  crack: s => smoothstep(0.55, 1.05, s),
  /** pop-in scale 0..1 of lineup stage k (baby comes out of the egg, the others appear along the path) */
  stage: (s, k) => k === 0 ? smoothstep(0.78, 1.02, s) : smoothstep(1.25 + k * 0.22, 1.45 + k * 0.22, s),
  /** outfit index for the Dress section (0 = none), stepping while the camera orbits */
  outfit: (s, n) => s < 2.62 ? 0 : 1 + Math.min(n - 2, Math.floor((s - 2.62) / 0.22)) % (n - 1),
  /** 0..1 how much of the upper ranch is unlocked (fog of war lifts, terraces clear) */
  unlock: s => smoothstep(3.55, 4.45, s),
  /** pop-in of a building that appears at story time a */
  building: (s, a) => a <= 0 ? 1 : smoothstep(a - 0.08, a + 0.1, s),
  /** fireflies density 0..1 */
  fireflies: s => smoothstep(4.6, 5.1, s) * (1 - smoothstep(6.75, 7, s)),
  /** collection pet i lights up (0 = dark silhouette, 1 = full colour) */
  lit: (s, i) => smoothstep(5.55 + i * 0.026, 5.75 + i * 0.026, s),
  /** collection visible at all (silhouettes appear while pulling back) */
  collection: s => smoothstep(5.2, 5.5, s),
  /** everyone waves (Happy clip) */
  wave: s => s > 6.7,
  /** the star naps at dusk */
  nap: s => s > 4.75 && s < 6.6,
};
