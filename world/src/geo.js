// Procedural low-poly geometry helpers. Parts are baked (flat normals, vertex colours with per-face jitter and a soft "vertex ambient
// occlusion" that darkens the lower part of every object) and merged into ONE BufferGeometry, i.e. one draw call per model.
import * as THREE from './three.js';
import {mergeGeometries, mergeVertices} from './three.js';
import {rng, clamp} from './util.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

export class Builder {
  constructor(seed = 1){ this.parts = []; this.rand = rng(seed); }

  /**
   * @param {THREE.BufferGeometry} g source primitive (any)
   * @param {object} o {p:[x,y,z], r:[rx,ry,rz], s:[sx,sy,sz]|number, c:'#hex', jitter, ao, aoH, flat, tag}
   *   ao: 0..1 darkening at y=0 fading to none at y=aoH (metres, in the final model space). tag: optional name stored as vertex group id (for runtime recolouring)
   */
  add(g, o = {}){
    let geo = g.index ? g.toNonIndexed() : g.clone();
    geo.deleteAttribute('uv'); if(geo.hasAttribute('uv1')) geo.deleteAttribute('uv1');
    const s = o.s == null ? [1, 1, 1] : typeof o.s === 'number' ? [o.s, o.s, o.s] : o.s;
    const p = o.p || [0, 0, 0], r = o.r || [0, 0, 0];
    _e.set(r[0], r[1], r[2]); _q.setFromEuler(_e); _m.compose(_p.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2]));
    geo.applyMatrix4(_m);
    geo.computeVertexNormals();   // non-indexed => one normal per face => faceted look
    const n = geo.attributes.position.count, col = new Float32Array(n * 3), pos = geo.attributes.position;
    const base = _c.set(o.c || '#ffffff'), jit = o.jitter == null ? 0.05 : o.jitter, ao = o.ao == null ? 0.22 : o.ao, aoH = o.aoH || 1;
    for(let i = 0; i < n; i += 3){
      const f = 1 + (this.rand() - .5) * 2 * jit;   // one factor per face
      for(let k = 0; k < 3; k++){
        const y = pos.getY(i + k), t = clamp(y / aoH, 0, 1), occ = 1 - ao * Math.pow(1 - t, 1.6);
        col[(i + k) * 3] = base.r * f * occ; col[(i + k) * 3 + 1] = base.g * f * occ; col[(i + k) * 3 + 2] = base.b * f * occ;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(geo);
    return this;
  }

  build(){
    const g = mergeGeometries(this.parts, false) || new THREE.BufferGeometry();
    for(const p of this.parts) p.dispose();
    this.parts.length = 0;
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

/** Random vertex displacement on an indexed-merged copy (keeps the mesh watertight), returns non-indexed. */
export function displace(geo, amount, seed = 1){
  const r = rng(seed); let g = geo.clone(); g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-3);
  const pos = g.attributes.position;
  for(let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + (r() - .5) * amount, pos.getY(i) + (r() - .5) * amount, pos.getZ(i) + (r() - .5) * amount);
  const out = g.toNonIndexed(); out.computeVertexNormals(); return out;
}

export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const cyl = (rt, rb, h, seg = 8, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
export const cone = (r, h, seg = 7) => new THREE.ConeGeometry(r, h, seg, 1, true);
export const ico = (r, detail = 1) => new THREE.IcosahedronGeometry(r, detail);
export const sphere = (r, w = 8, h = 6) => new THREE.SphereGeometry(r, w, h);
export const torus = (R, r, seg = 8, tube = 5) => new THREE.TorusGeometry(R, r, tube, seg);

/** Triangular prism (gable roof): width along x, rise along y, depth along z. Base at y=0. */
export function gable(w, rise, d){
  const hw = w / 2, hd = d / 2, v = [
    -hw, 0, hd,  hw, 0, hd,  0, rise, hd,       // front
    hw, 0, -hd, -hw, 0, -hd, 0, rise, -hd,      // back
    -hw, 0, -hd, -hw, 0, hd, 0, rise, hd,  -hw, 0, -hd, 0, rise, hd, 0, rise, -hd,   // left slope
    hw, 0, hd, hw, 0, -hd, 0, rise, -hd,   hw, 0, hd, 0, rise, -hd, 0, rise, hd,     // right slope
    -hw, 0, -hd, hw, 0, -hd, hw, 0, hd,  -hw, 0, -hd, hw, 0, hd, -hw, 0, hd,         // floor
  ];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); return g;
}
