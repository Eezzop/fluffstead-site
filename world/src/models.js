// glTF loading for the world, adapted from the game's ModelLibrary (idle-game/world3d/models.js):
// - every material becomes the shared matte Lambert family, vertex colours get the game's load-time colour grade,
// - static models (no clips) are baked into ONE geometry per material (1-2 draw calls per building / tree),
// - pets can be "merged": the 3 skinned meshes (Palette / Tint / Gloss) share one skeleton, so they become ONE skinned mesh with the material
//   colour baked into the vertex colours = 1 draw call per pet instead of 3 (used for the 25-species collection).
import * as THREE from './three.js';
import {GLTFLoader, SkeletonUtils, mergeGeometries} from './three.js';
import {toLambert, patchWorld} from './materials.js';

const GRADE = {env: {sat: .8, mul: .93, sage: .6}, ranch: {sat: .88, mul: 1, sage: .55}, pet: {sat: .94, mul: 1}, acc: {sat: .9, mul: 1}};
const SAGE = new THREE.Color('#86b872');
function gradeColors(geo, g){
  const c = geo.attributes.color; if(!c || !g || geo.userData.graded) return;
  geo.userData.graded = true;
  if(c.normalized || !(c.array instanceof Float32Array)){ const f = new Float32Array(c.count * c.itemSize); for(let i = 0; i < c.count; i++) for(let k = 0; k < c.itemSize; k++) f[i * c.itemSize + k] = c.getComponent(i, k); geo.setAttribute('color', new THREE.BufferAttribute(f, c.itemSize)); }
  const a = geo.attributes.color;
  for(let i = 0; i < a.count; i++){
    let r = a.getX(i), gg = a.getY(i), b = a.getZ(i); const l = .2126 * r + .7152 * gg + .0722 * b;
    if(g.sage && gg > r * 1.2 && gg > b * 1.2){ const k = l / (.2126 * SAGE.r + .7152 * SAGE.g + .0722 * SAGE.b); r += (SAGE.r * k - r) * g.sage; gg += (SAGE.g * k - gg) * g.sage; b += (SAGE.b * k - b) * g.sage; }
    a.setXYZ(i, Math.min(1, (l + (r - l) * g.sat) * g.mul), Math.min(1, (l + (gg - l) * g.sat) * g.mul), Math.min(1, (l + (b - l) * g.sat) * g.mul));
  }
}

/** Bake node transforms + merge per material (static models). */
function mergeStatic(scene){
  const byMat = new Map();
  scene.traverse(o => {
    if(!o.isMesh) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(), n = g.attributes.position.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), pos = g.attributes.position, nrm = g.attributes.normal, col = g.attributes.color;
    for(let i = 0; i < n; i++){
      P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i);
      if(nrm){ N[i * 3] = nrm.getX(i); N[i * 3 + 1] = nrm.getY(i); N[i * 3 + 2] = nrm.getZ(i); }
      if(col){ C[i * 3] = col.getX(i); C[i * 3 + 1] = col.getY(i); C[i * 3 + 2] = col.getZ(i); } else C[i * 3] = C[i * 3 + 1] = C[i * 3 + 2] = 1;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(C, 3));
    out.applyMatrix4(o.matrixWorld); if(!nrm) out.computeVertexNormals();
    if(o.matrixWorld.determinant() < 0){ const idx = out.attributes.position.array.length / 9; for(const A of [P, N, C]) for(let t = 0; t < idx; t++) for(let k = 0; k < 3; k++){ const i = t * 9 + 3 + k, j = t * 9 + 6 + k, v = A[i]; A[i] = A[j]; A[j] = v; } }
    g.dispose();
    (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(out);
  });
  const root = new THREE.Group();
  for(const [mat, parts] of byMat){
    const g = parts.length > 1 ? mergeGeometries(parts, false) : parts[0];
    g.computeBoundingSphere(); g.computeBoundingBox(); mat.vertexColors = true;
    const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; m.name = 'merged:' + (mat.name || ''); root.add(m);
  }
  return root;
}

/** Collapse the skinned meshes of one pet into one (same skeleton + bind matrix required; otherwise returns false and leaves it untouched). */
export function mergePet(root, material){
  const meshes = []; root.traverse(o => { if(o.isSkinnedMesh) meshes.push(o); });
  if(meshes.length < 2) return false;
  const m0 = meshes[0];
  if(!meshes.every(m => m.skeleton.bones.length === m0.skeleton.bones.length && m.skeleton.bones.every((b, i) => b === m0.skeleton.bones[i]) && m.bindMatrix.equals(m0.bindMatrix) && m.parent === m0.parent && m.matrix.equals(m0.matrix))) return false;
  let n = 0, ni = 0; for(const m of meshes){ n += m.geometry.attributes.position.count; ni += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count; }
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4), I = new Uint32Array(ni);
  let v = 0, k = 0; const col = new THREE.Color();
  for(const m of meshes){
    const g = m.geometry, A = g.attributes, cnt = A.position.count, mc = (Array.isArray(m.material) ? m.material[0] : m.material).color || col.set(1, 1, 1);
    for(let i = 0; i < cnt; i++){
      const o = v + i;
      P[o * 3] = A.position.getX(i); P[o * 3 + 1] = A.position.getY(i); P[o * 3 + 2] = A.position.getZ(i);
      N[o * 3] = A.normal.getX(i); N[o * 3 + 1] = A.normal.getY(i); N[o * 3 + 2] = A.normal.getZ(i);
      const cr = A.color ? A.color.getX(i) : 1, cg = A.color ? A.color.getY(i) : 1, cb = A.color ? A.color.getZ(i) : 1;
      C[o * 3] = cr * mc.r; C[o * 3 + 1] = cg * mc.g; C[o * 3 + 2] = cb * mc.b;
      for(let j = 0; j < 4; j++){ SI[o * 4 + j] = A.skinIndex.getComponent(i, j); SW[o * 4 + j] = A.skinWeight.getComponent(i, j); }
    }
    if(g.index) for(let i = 0; i < g.index.count; i++) I[k++] = g.index.getX(i) + v; else for(let i = 0; i < cnt; i++) I[k++] = v + i;
    v += cnt;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4)); geo.setIndex(new THREE.BufferAttribute(I, 1));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  // the vendored three bundle has no SkinnedMesh constructor: reuse the first skinned mesh (same skeleton + bind matrix), swap its geometry
  m0.geometry = geo; m0.material = material; m0.name = 'pet_merged'; m0.boundingSphere = null; m0.boundingBox = null;
  for(const m of meshes) if(m !== m0) m.parent.remove(m);
  return m0;
}

export class Models {
  constructor(base){ this.base = base; this.loader = new GLTFLoader(); this.cache = new Map(); this.emissive = []; this.bytes = 0; }
  /** Promise of a prepared entry {scene, clips, box, size, kind}. kind = folder in the game (pets / ranch / env / accessories). */
  load(file, kind){
    let p = this.cache.get(file);
    if(!p){
      p = new Promise((res, rej) => this.loader.load(this.base + file, g => res(this._prepare(g, kind)), undefined, e => rej(new Error('model ' + file + ': ' + (e && e.message || e)))));
      this.cache.set(file, p);
    }
    return p;
  }
  _prepare(gltf, kind){
    let scene = gltf.scene; const mats = new Map(), grade = GRADE[kind === 'pets' ? 'pet' : kind === 'accessories' ? 'acc' : kind];
    scene.traverse(o => {
      if(!o.isMesh) return;
      gradeColors(o.geometry, grade);
      o.castShadow = true; o.receiveShadow = true; if(o.isSkinnedMesh) o.frustumCulled = false;
      const conv = m => { let r = mats.get(m); if(!r){ r = toLambert(m); mats.set(m, r); if(/^(emissive|glow)/i.test(m.name || '')){ if(r.emissive.getHex() === 0) r.emissive.copy(r.color); r.userData.glowBase = 1; this.emissive.push(r); } } return r; };
      o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    });
    scene.updateMatrixWorld(true);
    const clips = gltf.animations || [], merged = kind !== 'pets' && kind !== 'accessories' && !clips.length;
    if(merged){ scene = mergeStatic(scene); scene.updateMatrixWorld(true); }
    const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3());
    return {scene, clips, box, size, kind, merged};
  }
  /** Fresh instance: base on y = 0, centred on x/z; fit 'max' | 'height' | 'width' | 'native', scaled to `scale` metres. Returns {root, inner, clips}. */
  instance(entry, fit = 'native', scale = 1){
    const inner = entry.clips.length || entry.kind === 'pets' ? SkeletonUtils.clone(entry.scene) : entry.scene.clone(), s = entry.size;
    const ref = fit === 'height' ? s.y : fit === 'width' ? Math.max(s.x, s.z) : Math.max(s.x, s.y, s.z), k = fit === 'native' ? scale : scale / (ref || 1);
    const root = new THREE.Group(); root.add(inner); inner.scale.setScalar(k);
    inner.position.set(-(entry.box.min.x + entry.box.max.x) / 2 * k, -entry.box.min.y * k, -(entry.box.min.z + entry.box.max.z) / 2 * k);
    return {root, inner, clips: entry.clips};
  }
  /** Accessory: plain clone, origin = attachment point, authored in socket units. */
  accessory(entry){ const g = entry.scene.clone(); g.traverse(o => { if(o.isMesh){ o.castShadow = true; o.receiveShadow = true; } }); return g; }
}

export {patchWorld};
