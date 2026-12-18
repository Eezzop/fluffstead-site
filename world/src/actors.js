// Characters of the story: the egg (two shell halves that open), pets (game glb + AnimationMixer + sockets + dye), sparkles, fireflies.
import * as THREE from './three.js';
import {lambert, patchWorld} from './materials.js';
import {Builder, ico} from './geo.js';
import {clamp, rng, TAU} from './util.js';

const _v = new THREE.Vector3();
export const easeOutBack = t => { t = clamp(t, 0, 1) - 1; return 1 + 2.70158 * t * t * t + 1.70158 * t * t; };

/* ------------------------------------------------------------------ egg: faceted lathe split along a zig-zag crack */
function eggHalf(top, H = .48, R = .2, N = 12, crackT = .47){
  const rings = 8, prof = t => { const u = 2 * clamp(t, 0, 1) - 1; return R * Math.sqrt(Math.max(0, 1 - u * u)) * (1 - .14 * u); }, P = [];
  const crackAt = i => crackT + (i % 2 ? .055 : -.045);
  const ringT = (j, i) => { const t = j / rings; return top ? crackAt(i) + (1 - crackAt(i)) * t : crackAt(i) * t; };
  const vert = (j, i) => { const t = ringT(j, i), a = i / N * TAU, r = prof(t); return [Math.cos(a) * r, t * H, Math.sin(a) * r]; };
  for(let j = 0; j < rings; j++) for(let i = 0; i < N; i++){
    const a = vert(j, i), b = vert(j, i + 1), c = vert(j + 1, i + 1), d = vert(j + 1, i);
    P.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
  if(top === false){ /* inner face of the bottom shell: same ring, slightly smaller, reversed (so the open shell reads as a cup) */
    for(let j = rings - 2; j < rings; j++) for(let i = 0; i < N; i++){ const s = .9, a = vert(j, i).map(v => v * s), b = vert(j, i + 1).map(v => v * s), c = vert(j + 1, i + 1).map(v => v * s), d = vert(j + 1, i).map(v => v * s); P.push(...a, ...b, ...c, ...a, ...c, ...d); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); return g;
}
let eggMat = null;
/** The egg glows faintly from inside (warm emissive): it reads as 'alive' even when backlit at dawn. */
const EGG_MAT = () => eggMat || (eggMat = patchWorld(new THREE.MeshLambertMaterial({vertexColors: true, emissive: new THREE.Color('#ffd9b8'), emissiveIntensity: .22})));
export class Egg {
  constructor(){
    const mk = (top, seed) => { const b = new Builder(seed); b.add(eggHalf(top), {c: '#fbf1e2', jitter: .03, ao: top ? .05 : .22, aoH: .45});
      for(const [x, y, z] of top ? [[.1, .36, .1], [.02, .42, -.12], [-.13, .33, -.04]] : [[-.11, .2, .13], [.14, .16, -.06]]) b.add(ico(.04, 0), {p: [x, y, z], c: '#f4b393', ao: 0, jitter: .04});
      const m = new THREE.Mesh(b.build(), EGG_MAT()); m.castShadow = true; m.receiveShadow = true; return m; };
    this.group = new THREE.Group(); this.group.name = 'egg';
    this.bottom = mk(false, 31); this.top = mk(true, 32);
    this.pivot = new THREE.Group(); this.pivot.add(this.bottom, this.top); this.group.add(this.pivot);
    this.t = 0; this.wob = 0;
  }
  /** crack 0..1 (0 closed, 1 top shell off and resting on the ground), px = pointer x (-1..1) for the hover wobble */
  update(dt, crack, px, still){
    this.t += still ? 0 : dt;
    const pre = clamp(crack / .45, 0, 1), off = clamp((crack - .45) / .55, 0, 1);
    this.wob += ((still ? 0 : px * .12) - this.wob) * Math.min(1, dt * 4);
    const shiver = still ? 0 : Math.sin(this.t * (6 + 14 * pre)) * (.03 + .13 * pre * pre) * (1 - off);
    const breathe = still ? 0 : Math.sin(this.t * 1.6) * .012;
    this.pivot.rotation.z = shiver + this.wob * (1 - off); this.pivot.rotation.x = breathe * 2;
    this.pivot.scale.set(1 + breathe * .4, 1 - breathe * .5, 1 + breathe * .4);
    // top shell: lifts, tips over to the right, lands on the stone edge
    const lift = Math.sin(Math.min(1, off * 1.3) * Math.PI) * .22, fall = off;
    this.top.position.set(fall * .34, lift - fall * .2, fall * .06); this.top.rotation.set(0, 0, -fall * 2.1);
  }
}

/* ------------------------------------------------------------------ pets */
const SOCKETS = {hat: 'SOCKET_head', neck: 'SOCKET_neck', face: 'SOCKET_face', back: 'SOCKET_back'};
/**
 * Per-species accessory corrections measured in the browser (FACE_FIX[sp][slot] = [dx, dy, dz, scale] in socket units).
 * Empty = the game's socket data is used as is (checked visually: see world/README.md, "Face check").
 */
export const FACE_FIX = {};

export class Pet {
  /** inst = Models.instance(...) result; sp species id */
  constructor(inst, sp, {phase = 0} = {}){
    this.sp = sp; this.group = new THREE.Group(); this.group.add(inst.root); this.model = inst.root; this.group.name = 'pet:' + sp;
    this.mixer = new THREE.AnimationMixer(inst.root); this.actions = {}; this.cur = null; this.acc = {};
    for(const c of inst.clips){ const a = this.mixer.clipAction(c); a.setLoop(THREE.LoopRepeat, Infinity); this.actions[c.name] = a; }
    this.sockets = {}; inst.root.traverse(o => { for(const k in SOCKETS) if(o.name === SOCKETS[k]) this.sockets[k] = o; if(o.isMesh){ o.frustumCulled = true; } });
    this.play('Idle', 0); this.mixer.update(phase);
    this.pop = 1; this.baseScale = 1; this.dye = null;
  }
  play(name, fade = .35){
    const a = this.actions[name] || this.actions.Idle; if(!a || a === this.cur) return;
    a.enabled = true; a.setEffectiveWeight(1); a.reset(); a.play();
    if(this.cur && fade > 0) a.crossFadeFrom(this.cur, fade, false); else if(this.cur) this.cur.stop();
    this.cur = a; this.clip = name;
  }
  setPop(k){ if(k === this.pop) return; this.pop = k; const s = Math.max(.0001, easeOutBack(k)) * this.baseScale; this.group.scale.setScalar(s); this.group.visible = k > .001; }
  update(dt){ if(this.group.visible) this.mixer.update(dt); }

  /** Attach an accessory object (or null) to a slot socket; hats and face items are fitted (see fit()). Returns the object. */
  setAccessory(slot, obj){
    const sock = this.sockets[slot]; if(this.acc[slot]){ this.acc[slot].parent && this.acc[slot].parent.remove(this.acc[slot]); this.acc[slot] = null; }
    if(!obj || !sock) return null;
    const fix = FACE_FIX[this.sp] && FACE_FIX[this.sp][slot];
    if(fix){ obj.position.set(fix[0], fix[1], fix[2]); obj.scale.setScalar(fix[3] || 1); }
    sock.add(obj); this.acc[slot] = obj;
    if(!fix && (slot === 'hat' || slot === 'face')) obj.userData.fit = this.fit(slot, obj, obj.userData.id || '');
    return obj;
  }

  /**
   * Seat accessories like the brief asks, measured on the posed, skinned mesh (socket space, so it follows the head in every animation):
   * - ring hats (crowns, flower rings): resting ON the skull with a small gap (GAP of the socket size, ~0.6 cm on the adult).
   *   Only vertices whose main bone is the socket's bone count as skull, so ears / horns / tufts that pass through a ring are ignored.
   * - solid hats (straw hat, caps): worn, not perched: lowered until the skull top is SINK (10 %) of the socket size inside the hat; never lifted.
   * - face items (glasses): the rear of the frame rims sits GAP in front of the eyes (bone "eye"), the nose / muzzle may pass under them.
   * Returns the shift applied in cm (world), for tools/fitcheck.mjs.
   */
  fit(slot, obj, id = ''){
    const sock = this.sockets[slot], bone = sock.parent, GAP = .012, SINK = .1, ring = /crown|flower|wreath/.test(id);
    this.group.updateMatrixWorld(true);
    const skull = [], eyes = [], v = new THREE.Vector3();
    this.model.traverse(m => {
      if(!m.isSkinnedMesh) return; const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight, n = m.geometry.attributes.position.count;
      for(let i = 0; i < n; i++){
        let best = 0, bw = -1; for(let k = 0; k < 4; k++){ const w = sw.getComponent(i, k); if(w > bw){ bw = w; best = si.getComponent(i, k); } }
        const b = m.skeleton.bones[best], isEye = /^eye/i.test(b.name);
        if(b !== bone && !isEye) continue;
        m.getVertexPosition(i, v); (isEye ? eyes : skull).push(v.clone().applyMatrix4(m.matrixWorld));
      }
    });
    if(skull.length < 8) return null;
    const pts = []; obj.updateMatrixWorld(true); obj.traverse(m => { if(m.isMesh){ const p = m.geometry.attributes.position; for(let i = 0; i < p.count; i++) pts.push(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(m.matrixWorld)); } });
    if(!pts.length) return null;
    const ws = sock.getWorldScale(new THREE.Vector3()).y, sp = sock.getWorldPosition(new THREE.Vector3()), gap = GAP * ws;
    if(slot === 'hat'){
      const y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y)), band = pts.filter(p => p.y < y0 + (y1 - y0) * .2);
      let minGap = Infinity;
      for(const p of band){ let top = -Infinity; for(const q of skull) if(Math.hypot(q.x - p.x, q.z - p.z) < ws * .05 && q.y > top) top = q.y; if(top > -Infinity) minGap = Math.min(minGap, p.y - top); }
      if(!isFinite(minGap)) return null;
      let dy = clamp(gap - minGap, -ws * .3, ws * .15);
      if(!ring){ // solid hat: the skull top goes SINK of the socket size inside the hat (worn, not perched); never lifted
        const r0 = Math.max(...band.map(p => Math.hypot(p.x - sp.x, p.z - sp.z))) * .5, under = skull.filter(q => Math.hypot(q.x - sp.x, q.z - sp.z) < r0);
        dy = under.length ? Math.min(0, Math.max(...under.map(q => q.y)) - SINK * ws - y0) : 0;
      }
      this._shift(obj, sock, sp, new THREE.Vector3(0, dy, 0)); return +(dy * 100).toFixed(2);
    }
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(sock.getWorldQuaternion(new THREE.Quaternion())), proj = p => (p.x - sp.x) * f.x + (p.z - sp.z) * f.z;
    const lat = p => Math.abs((p.x - sp.x) * f.z - (p.z - sp.z) * f.x);
    const pf = pts.map(proj), front = Math.max(...pf), rim = pts.filter((p, i) => pf[i] > front - ws * .08);
    const ry0 = Math.min(...rim.map(p => p.y)), ry1 = Math.max(...rim.map(p => p.y)), rl = Math.max(...rim.map(lat));
    const ref = (eyes.length ? eyes : skull.filter(q => lat(q) > ws * .12)).filter(q => q.y > ry0 && q.y < ry1 && lat(q) < rl);
    if(!ref.length) return null;
    const dz = clamp(gap - (Math.min(...rim.map(proj)) - Math.max(...ref.map(proj))), -ws * .2, ws * .2);
    this._shift(obj, sock, sp, f.clone().multiplyScalar(dz)); return +(dz * 100).toFixed(2);
  }
  _shift(obj, sock, sp, d){ const a = sock.worldToLocal(sp.clone()), b = sock.worldToLocal(sp.clone().add(d)); obj.position.add(b.sub(a)); }

  /** Dye: replaces the colour of the material named Tint (the game's rule: Palette / Gloss never change). null = species colour. */
  setDye(hex){
    if(hex === this.dye) return; this.dye = hex;
    this.model.traverse(o => {
      if(!o.isMesh) return; const base = o.userData.baseMat || (o.userData.baseMat = o.material);
      if(!/^tint/i.test(base.name || '')) return;
      if(!hex){ o.material = base; return; }
      const c = o.geometry.attributes.color, avg = [0, 0, 0];
      if(c){ for(let i = 0; i < c.count; i++){ avg[0] += c.getX(i); avg[1] += c.getY(i); avg[2] += c.getZ(i); } for(let k = 0; k < 3; k++) avg[k] = Math.max(.12, avg[k] / c.count); } else avg.fill(1);
      const m = patchWorld(base.clone()); m.color.set(hex); m.color.r /= avg[0]; m.color.g /= avg[1]; m.color.b /= avg[2]; o.material = m;
    });
  }
}

/* ------------------------------------------------------------------ sparkles (stage pops, outfit swaps): one shared InstancedMesh */
export class Sparkles {
  constructor(max = 48){
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({color: '#fff1b8', fog: false, toneMapped: false}), max);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.items = []; this.max = max; this.r = rng(5);
  }
  burst(x, y, z, r = .4, n = 10){
    for(let i = 0; i < n && this.items.length < this.max; i++){ const a = i / n * TAU + this.r() * .5, d = r * (.4 + this.r() * .5);
      this.items.push({x: x + Math.cos(a) * d, y: y + r * (.1 + this.r() * .5), z: z + Math.sin(a) * d, rise: r * (.6 + this.r() * .6), k: r * (.06 + this.r() * .05), t: -this.r() * .2, spin: this.r() * 6}); }
  }
  update(dt){
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(); let n = 0;
    this.items = this.items.filter(it => (it.t += dt) < .9);
    for(const it of this.items){ const u = clamp(it.t / .9, 0, 1); e.set(0, it.spin * it.t, .6); q.setFromEuler(e); s.setScalar(Math.max(.0001, it.k * Math.sin(u * Math.PI)));
      this.mesh.setMatrixAt(n++, m.compose(_v.set(it.x, it.y + it.rise * u, it.z), q, s)); }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ fireflies: one InstancedMesh, additive, drifting on lazy loops */
export class Fireflies {
  constructor(count, area){
    const mat = new THREE.MeshBasicMaterial({color: '#ffcf5a', fog: false, transparent: true, opacity: 0, depthWrite: false, toneMapped: false}); mat.blending = 2;
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.045, 0), mat, count); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    const r = rng(11); this.f = Array.from({length: count}, () => ({x: area.x0 + r() * (area.x1 - area.x0), z: area.z0 + r() * (area.z1 - area.z0), y: .3 + r() * 1.4, a: r() * TAU, w: .3 + r() * .5, ph: r() * TAU, R: .3 + r() * .7}));
    this.t = 0; this.groundAt = area.groundAt;
  }
  update(dt, amt, still){
    this.mesh.visible = amt > .01; if(!this.mesh.visible) return;
    this.t += still ? 0 : dt; const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    this.mesh.material.opacity = amt;
    this.f.forEach((f, i) => {
      const t = this.t * f.w + f.ph, x = f.x + Math.cos(t + f.a) * f.R, z = f.z + Math.sin(t * .8 + f.a) * f.R, y = this.groundAt(x, z) + f.y + Math.sin(t * 1.7) * .15;
      const blink = .55 + .45 * Math.sin(this.t * (1.3 + f.w) + f.ph * 3);
      this.mesh.setMatrixAt(i, m.compose(_v.set(x, y, z), q, s.setScalar(Math.max(.0001, blink))));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
