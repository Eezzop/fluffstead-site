// Footer motion (pure, node-testable, no three.js).
//  - footerMotion: the firefly the runner's pet chases (footer.js, x in [-pw, pw]).
//  - createWander: the closing scene of the home page (world.setFooter): a few pets stroll on the plaza, stop, look around, sometimes do a
//    happy wiggle, keep out of each other's way and never leave the pen. Deterministic for a seed and a fixed step (posters, tests).
import {clamp, angleDelta, rng} from './util.js';

export const PATH_W = 2.6;
/** Firefly position [x, y, z] (metres) at time t (seconds); pw = half-width of the path actually on screen. */
export function footerMotion(t, pw = PATH_W){
  const fx = Math.sin(t * .37) * pw * .92 + Math.sin(t * 1.3) * .2, fy = .55 + Math.sin(t * 1.9) * .14 + Math.sin(t * .7) * .08, fz = Math.sin(t * .9) * .25;
  return {firefly: [fx, fy, fz]};
}

/** The round stone plaza of the meadow and the grass around it (story.js DRESS = [0, 1.2], disc radius 1.55, rim stones at 1.68, lanterns
 *  3.1 m away, scene.js): metres. Pets stay inside radius r; groundY(x, z) = the disc top on the plaza, the grass outside. */
export const PEN = {cx: 0, cz: 1.2, r: 2.05, disc: 1.6};
export const groundY = (x, z) => Math.hypot(x - PEN.cx, z - PEN.cz) < PEN.disc ? .05 : .012;
const inPen = (pen, x, z) => { const dx = x - pen.cx, dz = z - pen.cz, d = Math.hypot(dx, dz); return d <= pen.r ? [x, z] : [pen.cx + dx / d * pen.r, pen.cz + dz / d * pen.r]; };
const randIn = (pen, r) => { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * pen.r; return [pen.cx + Math.cos(a) * d, pen.cz + Math.sin(a) * d]; };
/** Walking speed (m/s), the distance pets keep between each other (m), how long they pause (s). */
export const WANDER = {speed: [.28, .42], gap: .62, idle: [2.2, 5.6], happy: [1.3, 1.9], happyChance: .25};

/**
 * n pets on the pen. step(dt) advances them; pets[i] = {x, z, yaw, mode: 'walk' | 'idle' | 'happy', speed (m/s now)}.
 * yaw: rotation about +Y, 0 = facing +Z (the camera of the closing scene), so a pet facing its walk direction has yaw = atan2(dx, dz).
 */
export function createWander(n, {seed = 7, pen = PEN} = {}){
  const r = rng(seed), W = WANDER, span = (a) => a[0] + r() * (a[1] - a[0]);
  const pets = [];
  const pick = (p) => {   // a new target at least 0.7 m away, not on another pet's target
    for(let k = 0; k < 12; k++){
      const [x, z] = randIn(pen, r);
      if(Math.hypot(x - p.x, z - p.z) < .7) continue;
      if(pets.some(q => q !== p && Math.hypot(x - q.tx, z - q.tz) < W.gap * 1.3)) continue;
      p.tx = x; p.tz = z; return;
    }
    [p.tx, p.tz] = inPen(pen, 2 * pen.cx - p.x, 2 * pen.cz - p.z);
  };
  // start spread on a loose arc facing the camera, each with its own rhythm
  for(let i = 0; i < n; i++){
    const a = Math.PI * (.15 + .7 * (n > 1 ? i / (n - 1) : .5)), x = pen.cx - Math.cos(a) * pen.r * .75, z = pen.cz + (Math.sin(a) - .5) * pen.r * .6 + (r() - .5) * .2;
    const p = {x, z, yaw: (r() - .5) * .8, mode: 'idle', t: .3 + r() * 2.4, v: span(W.speed), speed: 0, tx: x, tz: z};
    pets.push(p);
  }
  for(const p of pets) pick(p);

  function step(dt){
    dt = clamp(+dt || 0, 0, .1);
    for(const p of pets){
      p.t -= dt;
      if(p.mode === 'walk'){
        const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
        // ease in at the start, slow down on arrival
        p.speed += (Math.min(p.v, d * 1.2 + .05) - p.speed) * (1 - Math.exp(-dt * 4));
        if(d > 1e-3){ p.x += dx / d * p.speed * dt; p.z += dz / d * p.speed * dt; p.yaw += angleDelta(p.yaw, Math.atan2(dx, dz)) * (1 - Math.exp(-dt * 5)); }
        if(d < .1 || p.t < 0){
          const happy = r() < W.happyChance; p.mode = happy ? 'happy' : 'idle'; p.t = span(happy ? W.happy : W.idle);
          p.look = clamp(p.yaw * .35 + (r() - .5) * .9, -1.1, 1.1);   // turn a little toward the camera
        }
      } else {
        p.speed += (0 - p.speed) * (1 - Math.exp(-dt * 6));
        if(p.look != null) p.yaw += angleDelta(p.yaw, p.look) * (1 - Math.exp(-dt * 2.2));
        if(p.t < 0){ p.mode = 'walk'; pick(p); p.t = 12; p.v = span(W.speed); p.look = null; }
      }
    }
    // keep a little distance (soft push), then stay inside the pen
    for(let i = 0; i < pets.length; i++) for(let j = i + 1; j < pets.length; j++){
      const a = pets[i], b = pets[j], dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if(d < W.gap && d > 1e-6){ const k = (W.gap - d) * .5 * Math.min(1, dt * 8), ux = dx / d, uz = dz / d; a.x -= ux * k; a.z -= uz * k; b.x += ux * k; b.z += uz * k; }
    }
    for(const p of pets) [p.x, p.z] = inPen(pen, p.x, p.z);
    return pets;
  }
  return {pets, step, pen};
}
