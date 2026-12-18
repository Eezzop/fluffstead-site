// The static diorama: sky, terraced ground, path, plaza, pond, scatter (trees, bushes, rocks, flowers), terrace walls, lanterns, fences, clouds.
// Everything repeated is ONE InstancedMesh per (model, material); procedural parts are ONE merged geometry each.
import * as THREE from './three.js';
import {lambert, discTexture} from './materials.js';
import {Builder, cyl, ico, box} from './geo.js';
import {rng, noise2, distPoly, clamp, smoothstep} from './util.js';
import {STEP, TERRACE_Z, groundLevel, EGG, LINEUP, DRESS, GRID, PATH, BUILDINGS, LANTERNS, KEYS} from './story.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export const COLORS = {grassA: '#b7d49e', grassB: '#abcd92', grassUp: '#bdd6a0', grassFar: '#8fb87c', path: '#e8d9b6', pathEdge: '#d8c89e', plaza: '#eadfc6', soil: '#c9ae82', earth: '#bfa883', stone: '#cbc4b4'};

/** Ground height at x, z (metres): flat terraces near the ranch, gentle hills toward the edges (they frame every shot). */
export function heightAt(x, z){
  let h = groundLevel(z);
  const ax = Math.abs(x), rim = smoothstep(11, 26, ax) + smoothstep(-26, -40, z) * 0.8 + smoothstep(17, 30, z) * 0.6;
  if(rim > 0) h += rim * (1.6 + 2.6 * noise2(x * .09 + 3, z * .09)) ;
  return h;
}
const pathDist = (x, z) => distPoly(x, z, PATH);
const plazaDist = (x, z) => Math.hypot(x - DRESS[0], z - DRESS[1]);

/* ------------------------------------------------------------------ terrain: one patch per terrace (vertical steps are hidden by the stone walls) */
function terrainPatch(z0, z1, x0, x1, cell, seed){
  const r = rng(seed), nx = Math.ceil((x1 - x0) / cell), nz = Math.ceil((z1 - z0) / cell), P = [], C = [], col = new THREE.Color(), c2 = new THREE.Color();
  const vx = (i) => x0 + (x1 - x0) * i / nx, vz = (j) => z0 + (z1 - z0) * j / nz;
  const H = [];
  for(let j = 0; j <= nz; j++){ H[j] = []; for(let i = 0; i <= nx; i++){ const x = vx(i), z = vz(j), edge = j === 0 || j === nz; const near = Math.min(pathDist(x, z), plazaDist(x, z) - 1.2); H[j][i] = heightAt(x, edge ? (j === 0 ? z0 + 1e-3 : z1 - 1e-3) : z) + (near < 1.2 ? 0 : (noise2(x * .7, z * .7) - .5) * .09); } }
  const face = (ax, az, bx, bz, cx, cz, ha, hb, hc) => {
    P.push(ax, ha, az, bx, hb, bz, cx, hc, cz);
    const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3, d = Math.min(pathDist(mx, mz), plazaDist(mx, mz) - 1.45), my = (ha + hb + hc) / 3 - groundLevel(mz);
    if(d < 0.42) col.set(COLORS.path); else if(d < 0.62) col.set(COLORS.pathEdge);
    else { col.set(r() < .5 ? COLORS.grassA : COLORS.grassB); if(my > .3) col.lerp(c2.set(COLORS.grassFar), clamp(my / 3, 0, .7)); }
    const f = 1 + (r() - .5) * .06; col.multiplyScalar(f);
    for(let k = 0; k < 3; k++) C.push(col.r, col.g, col.b);
  };
  for(let j = 0; j < nz; j++) for(let i = 0; i < nx; i++){
    const xa = vx(i), xb = vx(i + 1), za = vz(j), zb = vz(j + 1), alt = (i + j) % 2 === 0;
    if(alt){ face(xa, za, xa, zb, xb, zb, H[j][i], H[j + 1][i], H[j + 1][i + 1]); face(xa, za, xb, zb, xb, za, H[j][i], H[j + 1][i + 1], H[j][i + 1]); }
    else { face(xa, za, xa, zb, xb, za, H[j][i], H[j + 1][i], H[j][i + 1]); face(xb, za, xa, zb, xb, zb, H[j][i + 1], H[j + 1][i], H[j + 1][i + 1]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
  return g;
}

/** Vertical earth faces behind the terrace walls (so no gap ever shows) */
function cliffFaces(){
  const b = new Builder(5);
  for(const [k, z] of TERRACE_Z.entries()) b.add(box(80, STEP + .02, .3), {p: [0, k * STEP + STEP / 2, z - .16], c: COLORS.earth, ao: .25, aoH: STEP, jitter: .03});
  return b.build();
}

/* ------------------------------------------------------------------ sky dome, sun/moon disc, stars */
export function buildSky(starCount){
  const geo = new THREE.SphereGeometry(220, 28, 14); geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({vertexColors: true, side: 1 /* BackSide */, fog: false, depthWrite: false}));
  dome.renderOrder = -10; dome.frustumCulled = false; dome.name = 'sky';
  const sunMat = new THREE.MeshBasicMaterial({color: '#fff1d6', fog: false, transparent: true, depthWrite: false, toneMapped: false});
  const sun = new THREE.Mesh(new THREE.IcosahedronGeometry(6.5, 2), sunMat); sun.renderOrder = -9; sun.name = 'sun';
  const starMat = new THREE.MeshBasicMaterial({color: '#fff6dc', fog: false, transparent: true, opacity: 0, depthWrite: false});
  const tet = new THREE.BufferGeometry(), a = .5; tet.setAttribute('position', new THREE.Float32BufferAttribute([a, a, a, -a, -a, a, -a, a, -a, a, a, a, -a, a, -a, a, -a, -a, a, a, a, a, -a, -a, -a, -a, a, -a, -a, a, a, -a, -a, -a, a, -a], 3));
  const stars = new THREE.InstancedMesh(tet, starMat, starCount); stars.renderOrder = -9; stars.frustumCulled = false; stars.name = 'stars';
  const r = rng(77);
  for(let i = 0; i < starCount; i++){
    const a = r() * Math.PI * 2, el = .12 + Math.pow(r(), .7) * 1.3, d = 200;
    _p.set(Math.cos(a) * Math.cos(el) * d, Math.sin(el) * d, Math.sin(a) * Math.cos(el) * d); _s.setScalar(.5 + r() * 1.1);
    stars.setMatrixAt(i, _m.compose(_p, _q.identity(), _s));
  }
  const col = new THREE.Color(), hz = new THREE.Color(), zn = new THREE.Color();
  return {dome, sun, stars,
    /** horizon / zenith colours (display sRGB hex), 0..1 night amount */
    paint(horizon, zenith, glowDir, glowCol, glowAmt){
      hz.set(horizon); zn.set(zenith); const p = geo.attributes.position, c = geo.attributes.color, gc = new THREE.Color(glowCol);
      for(let i = 0; i < p.count; i++){
        const y = p.getY(i) / 220, t = Math.pow(clamp(y, 0, 1), .55); col.copy(hz).lerp(zn, t);
        if(glowAmt > 0){ const d = (p.getX(i) * glowDir.x + p.getY(i) * glowDir.y + p.getZ(i) * glowDir.z) / 220; const k = Math.pow(clamp(d, 0, 1), 6) * glowAmt * (1 - t * .6); col.lerp(gc, k); }
        if(y < 0) col.copy(hz);
        c.setXYZ(i, col.r, col.g, col.b);
      }
      c.needsUpdate = true;
    }};
}

/* ------------------------------------------------------------------ instancing helpers */
/** One InstancedMesh per mesh of a prepared static entry. items: [{x, y, z, ry, s}] (s = uniform scale relative to `fit` size). */
export function instanced(entry, items, {fit = 'native', size = 1, cast = true, name = ''} = {}){
  const g = new THREE.Group(); g.name = 'inst:' + name;
  const ref = fit === 'height' ? entry.size.y : fit === 'width' ? Math.max(entry.size.x, entry.size.z) : fit === 'max' ? Math.max(entry.size.x, entry.size.y, entry.size.z) : 1;
  const k0 = fit === 'native' ? size : size / (ref || 1), cx = (entry.box.min.x + entry.box.max.x) / 2, cz = (entry.box.min.z + entry.box.max.z) / 2, by = entry.box.min.y;
  const meshes = []; entry.scene.traverse(o => { if(o.isMesh) meshes.push(o); });
  for(const src of meshes){
    const im = new THREE.InstancedMesh(src.geometry, src.material, items.length); im.castShadow = cast; im.receiveShadow = true; im.name = name;
    items.forEach((it, i) => {
      const k = k0 * (it.s || 1);
      _e.set(0, it.ry || 0, 0); _q.setFromEuler(_e);
      const off = new THREE.Vector3(-cx * k, -by * k, -cz * k).applyQuaternion(_q);
      _m.compose(_p.set(it.x + off.x, (it.y || 0) + off.y, it.z + off.z), _q, _s.setScalar(k));
      _m.multiply(src.matrixWorld);
      im.setMatrixAt(i, _m);
    });
    im.computeBoundingSphere(); g.add(im);
  }
  return g;
}

/* ------------------------------------------------------------------ scatter plan (deterministic) */
export function scatterPlan(){
  const r = rng(2024), trees = [], pines = [], farTrees = [], farPines = [], bushes = [], rocks = [], flowers = [], mush = [];
  const busy = (x, z, m) => pathDist(x, z) < 1.1 + m || plazaDist(x, z) < 2.3 + m || LINEUP.some(([a, b]) => Math.hypot(x - a, z - b) < 1 + m) ||
    BUILDINGS.some(b => Math.hypot(x - b[1], z - b[2]) < b[4] * .75 + m) || LANTERNS.some(([a, b]) => Math.hypot(x - a, z - b) < .6) ||
    (z < -12 && z > -25 && Math.abs(x - GRID.x) < 4.6 && Math.abs(z - GRID.z) < 4.4 + m) || Math.hypot(x + 4.6, z - 6.4) < 2.6 + m || TERRACE_Z.some(tz => Math.abs(z - tz) < .9) ||
    KEYS.some(k => k.pos[1] < 3 && Math.hypot(x - k.pos[0], z - k.pos[2]) < 2.2);   // nothing in front of a low camera
  // tree belts on both sides and behind (framing), a few inside
  for(let i = 0; i < 60; i++){
    const side = i % 2 ? 1 : -1, x = side * (8.5 + r() * 14), z = 16 - r() * 52;
    if(busy(x, z, 1)) continue;
    const far = Math.abs(x) > 14 || z < -27; (far ? (r() < .7 ? farPines : farTrees) : (r() < .38 ? pines : trees)).push({x, z, y: heightAt(x, z), ry: r() * 6.28, s: .8 + r() * .55});
  }
  for(let i = 0; i < 22; i++){ const x = (r() - .5) * 30, z = -27 - r() * 14; if(!busy(x, z, 1)) (r() < .7 ? farPines : farTrees).push({x, z, y: heightAt(x, z), ry: r() * 6.28, s: .9 + r() * .5}); }
  for(const [x, z] of [[-5.4, 11.6], [4.8, 12.6], [5.6, 4.2], [-6.2, 1.6], [6.4, -2.6], [-9.4, -10.6], [10.2, -11.2], [-3.4, -21.8], [4.4, -23.4], [-12.2, -16.6]]) trees.push({x, z, y: heightAt(x, z), ry: r() * 6.28, s: .85 + r() * .3});
  for(let i = 0; i < 46; i++){ const x = (r() - .5) * 22, z = 14 - r() * 40; if(busy(x, z, .3)) continue; const y = heightAt(x, z), k = r(); (k < .42 ? bushes : k < .66 ? rocks : k < .84 ? flowers : mush).push({x, z, y, ry: r() * 6.28, s: (k >= .9 ? .5 : 1) * (.7 + r() * .6)}); }
  // foreground dressing around the egg (hero shot)
  for(const [x, z, kind, s] of [[-1.3, 10.4, 'flowers', .9], [1.5, 9.6, 'flowers', .8], [-1.9, 8.6, 'bushes', .85], [2.2, 10.9, 'rocks', .7], [-0.9, 11.6, 'mush', .9], [1.0, 8.0, 'flowers', .7], [-2.6, 9.9, 'flowers', 1]])
    ({flowers, bushes, rocks, mush})[kind].push({x, z, y: heightAt(x, z), ry: x * 3, s: kind === 'mush' ? s * .6 : s});
  return {trees, pines, farTrees, farPines, bushes, rocks, flowers, mush};
}

/* ------------------------------------------------------------------ the static diorama */
export function buildGround(){
  const g = new THREE.Group(); g.name = 'ground';
  const mat = lambert(), add = (geo, name) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.name = name; g.add(m); return m; };
  const parts = [terrainPatch(TERRACE_Z[0], 34, -46, 46, 1.25, 1), terrainPatch(TERRACE_Z[1], TERRACE_Z[0], -46, 46, 1.25, 2), terrainPatch(-60, TERRACE_Z[1], -46, 46, 1.4, 3)];
  parts.forEach((p, i) => add(p, 'terrain' + i));
  add(cliffFaces(), 'cliffs').castShadow = true;
  // the egg stone + plaza rim stones + dress plaza disc (one merged mesh)
  const b = new Builder(9);
  b.add(cyl(.38, .46, .16, 7), {p: [EGG[0], .08, EGG[1]], c: '#e2dccf', jitter: .05, ao: .25, aoH: .25});
  b.add(cyl(1.55, 1.6, .05, 14), {p: [DRESS[0], .025, DRESS[1]], c: COLORS.plaza, jitter: .03, ao: 0});
  for(let i = 0; i < 14; i++){ const a = i / 14 * Math.PI * 2; b.add(ico(.13, 0), {p: [DRESS[0] + Math.cos(a) * 1.68, .04, DRESS[1] + Math.sin(a) * 1.68], s: [1.2, .55, 1], c: COLORS.stone, jitter: .08, ao: .2, aoH: .15}); }
  const props = new THREE.Mesh(b.build(), lambert()); props.castShadow = true; props.receiveShadow = true; props.name = 'stones'; g.add(props);
  return g;
}

/** Wall segments along both terrace lines with a stair gap at x = 0. Returns placement lists for the wall / stairs instancing. */
export function wallPlan(){
  const walls = [], stairs = [], W = 1.485;
  for(const [k, z] of TERRACE_Z.entries()){
    for(let x = -14.5; x <= 14.5; x += W){ if(Math.abs(x) < 1.2) continue; walls.push({x, z: z + .2, y: k * STEP, ry: 0, s: 1}); }
    stairs.push({x: 0, z: z + .62, y: k * STEP, ry: 0, s: 1});
  }
  return {walls, stairs};
}

export function lanternPlan(){ return LANTERNS.map(([x, z]) => ({x, z, y: groundLevel(z), ry: x > 0 ? -Math.PI / 2 : Math.PI / 2, s: 1})); }
export function fencePlan(){
  const out = [];
  for(const side of [-1, 1]) for(let z = 12.5; z > -4.2; z -= 1.594) out.push({x: side * 7.6, z, y: heightAt(side * 7.6, z), ry: Math.PI / 2, s: 1});
  return out;
}

/** Light pools under lanterns + contact shadows: two InstancedMesh quads (1 draw call each). */
export function buildDiscs(count, color, additive){
  const q = new THREE.BufferGeometry();
  q.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, -.5, -.5, 0, .5, .5, 0, .5, -.5, 0, -.5, .5, 0, .5, .5, 0, -.5], 3));
  q.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0], 2));
  const mat = new THREE.MeshBasicMaterial({color, map: discTexture(64, additive ? 1.2 : 1.8), transparent: true, depthWrite: false, opacity: additive ? 0 : .32, fog: !additive,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4});
  if(additive){ mat.blending = 2; mat.toneMapped = false; }
  const im = new THREE.InstancedMesh(q, mat, count); im.renderOrder = 2; im.frustumCulled = false; im.count = 0;
  return im;
}

export {heightAt as groundAt};
