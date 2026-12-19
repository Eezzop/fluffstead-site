// Fluffstead showcase world: ONE continuous low-poly diorama and camera path behind the home page scroll story.
// Contract (docs/site/PITCH.md):
//   createWorld(canvas, {quality, reducedMotion}) -> {ready, setProgress(p), setSection(i), pointer(x, y), setMusic(on), resize(), dispose()}
// Extras: stats(), cycleOutfit(), collectionAnchors(), complete (Promise: every model placed), renderAt(s) (deterministic still frame).
// Story time s = 7p: s = i is the keyframe (and poster) of section i. See README.md for the full API and the budgets.
// Closing scene: setFooter(true) switches the same world to the night plaza where a few pets wander (the site's footer shows it through
// its transparent background); setActive(false) pauses the loop while the canvas is covered by opaque page content.
import * as THREE from './src/three.js';
import {patchChunks, FOW, CLOUD, FOG_REF_DIST, lambert} from './src/materials.js';
import {Models, mergePet} from './src/models.js';
import {SECTIONS, LAST, progressToS, sToProgress, sectionAt, cameraAt, todAt, reveal, EGG, LINEUP, DRESS, GRID, gridPos, BUILDINGS, groundLevel, STEP, FOOTER_KEY, FOOTER_TOD} from './src/story.js';
import {createWander, groundY} from './src/footer-motion.js';
import {buildSky, buildGround, wallPlan, lanternPlan, fencePlan, scatterPlan, instanced, buildDiscs, heightAt} from './src/scene.js';
import {Egg, Pet, Sparkles, Fireflies, easeOutBack} from './src/actors.js';
import {buildHouse, GLOW_MAT} from './src/buildings.js';
import {SPECIES, STAR, STAGE_SCALE, STAGE_NAMES, LOOKS, petFile, FOOTER_CREW, FOOTER_HAT} from './src/catalog.js';
import {clamp, lerp, smoothstep} from './src/util.js';

export {SECTIONS, progressToS, sToProgress, STAGE_NAMES};
export const SECTION_COUNT = SECTIONS.length;
/** Quality tiers. dpr cap, MSAA, shadow map size (0 = contact discs only), shadow refresh every n frames, fireflies, stars, fps cap. */
export const QUALITY = {
  low: {dpr: 1, aa: false, shadow: 0, every: 0, fireflies: 16, stars: 80, fps: 30},
  medium: {dpr: 1.5, aa: true, shadow: 1024, every: 2, fireflies: 32, stars: 120, fps: 60},
  high: {dpr: 2, aa: true, shadow: 2048, every: 1, fireflies: 48, stars: 160, fps: 60},
};
const ADULT = 0.66, COLLECT = 0.78, CREW = 0.56, D2R = Math.PI / 180, WANDER_SEED = 20261219, FOOTER_STILL_T = 7;
const SILHOUETTE = new THREE.Color('#3a4266'), LIGHT_UP = new THREE.Color('#ffe6a8');

/** True when a WebGL2 context can be created (three r187 needs WebGL2). Uses a throwaway canvas. */
export function webglAvailable(){
  try{ const c = document.createElement('canvas'), gl = c.getContext('webgl2'); if(!gl) return false; const x = gl.getExtension('WEBGL_lose_context'); if(x) x.loseContext(); return true; }catch(_){ return false; }
}

function deadWorld(err){
  const ready = Promise.reject(err); ready.catch(() => {});
  const no = () => {};
  return {ready, complete: ready, failed: true, setProgress: no, setSection: no, setSafeArea: no, setFooter: no, loadFooter: () => Promise.resolve(false), setActive: no, pointer: no, setMusic: () => Promise.resolve(false), onMusicChange: () => no, musicOn: false, resize: no, dispose: no, stats: () => null, cycleOutfit: no, collectionAnchors: () => [], renderAt: no};
}

export function createWorld(canvas, opts = {}){
  const qName = QUALITY[opts.quality] ? opts.quality : 'medium', Q = QUALITY[qName], reduced = !!opts.reducedMotion, capture = !!opts.capture;
  if(!canvas || typeof window === 'undefined') return deadWorld(new Error('world: no canvas'));
  if(!webglAvailable()) return deadWorld(new Error('world: WebGL2 unavailable'));
  let renderer;
  try{ patchChunks(); renderer = new THREE.WebGLRenderer({canvas, antialias: Q.aa, powerPreference: 'high-performance', stencil: false, alpha: false, preserveDrawingBuffer: capture}); }
  catch(e){ return deadWorld(new Error('world: WebGL init failed: ' + (e && e.message || e))); }

  /* ------------------------------------------------------------ renderer, camera, lights */
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = Q.shadow > 0; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, .1, 600);
  const fog = new THREE.FogExp2('#dbe8e1', .03); scene.fog = fog; scene.background = new THREE.Color('#dbe8e1');
  const sun = new THREE.DirectionalLight('#ffffff', 3); sun.castShadow = Q.shadow > 0;
  if(Q.shadow){ sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; sun.shadow.radius = 2.2; }
  const hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1.5), fill = new THREE.DirectionalLight('#bfd5ff', .3); fill.position.set(6, 5, -9);
  scene.add(sun, sun.target, hemi, fill, fill.target);
  const sky = buildSky(Q.stars); scene.add(sky.dome, sky.sun, sky.stars);

  /* ------------------------------------------------------------ state */
  const st = {sGoal: 0, s: 0, progressSet: false, px: 0, py: 0, ppx: 0, ppy: 0, vel: 0, outfit: null, lookIdx: -1, frame: 0, running: false, raf: 0, last: 0,
    disposed: false, todS: -1, fps: 60, cpu: 0, calls: 0, tris: 0, mainCalls: 0, shadowCalls: 0, w: 1, h: 1, err: null, clock: 0, footer: false, active: true};
  const base = new URL('./assets/', import.meta.url).href, models = new Models(base);
  const sparkles = new Sparkles(64); scene.add(sparkles.mesh);
  const egg = new Egg(); egg.group.position.set(EGG[0], .16, EGG[1]); scene.add(egg.group);
  const pools = buildDiscs(16, '#ffcf87', true); scene.add(pools);
  // closing scene: the two meadow lantern pools spread wider and brighter over the plaza (the vendored three.js has no point lights;
  // the warm rim on the pets comes from FOOTER_TOD's fill light, which shines from behind the lanterns)
  const POOL = new THREE.Matrix4(), POOL_S = new THREE.Vector3(), POOL_Q = new THREE.Quaternion(), POOL_P = new THREE.Vector3();
  const blobs = buildDiscs(40, '#2c3a2a', false); scene.add(blobs);
  const flies = new Fireflies(Q.fireflies, {x0: -5, x1: 5, z0: -12, z1: 5, groundAt: heightAt}); scene.add(flies.mesh);
  const bld = [];       // {obj, a (appear s), x, z, popped}
  const lineup = [];    // Pet per stage
  const collection = []; // {pet, mat, i}
  const crew = [];       // closing scene: Pet per FOOTER_CREW entry, driven by `wander`
  let wander = createWander(FOOTER_CREW.length, {seed: WANDER_SEED});
  let dress = null, windMix = null, clouds = null;
  const accEntries = new Map();
  scene.add(buildGround());

  /* ------------------------------------------------------------ build (core first, then the collection) */
  const kindOf = f => f.startsWith('acc') || /^(h_|n_|f_|b_)/.test(f) ? 'accessories' : /^(tree|bush|rock|flower|mushroom|cloud_)/.test(f) ? 'env' : SPECIES.some(s => f.startsWith(s.id)) ? 'pets' : 'ranch';
  const load = f => models.load(f, kindOf(f));

  async function buildCore(){
    const [wall, stairs, tree, pine, bush, rockA, rockB, flower, mush, lantern, fence, pond] = await Promise.all(
      ['terrace_wall', 'stairs_stone', 'tree_round', 'tree_pine', 'bush', 'rock_a', 'rock_b', 'flower_cluster', 'mushroom', 'lantern_post', 'fence', 'pond'].map(n => load(n + '.glb')));
    const wp = wallPlan(), sp = scatterPlan();
    scene.add(instanced(wall, wp.walls, {name: 'walls'}), instanced(stairs, wp.stairs, {name: 'stairs'}));
    scene.add(instanced(tree, sp.trees, {name: 'trees'}), instanced(pine, sp.pines, {name: 'pines'}), instanced(tree, sp.farTrees, {name: 'trees', cast: false}), instanced(pine, sp.farPines, {name: 'pines', cast: false}));
    scene.add(instanced(bush, sp.bushes, {name: 'bushes'}), instanced(rockA, sp.rocks.filter((_, i) => i % 2), {name: 'rocks'}), instanced(rockB, sp.rocks.filter((_, i) => !(i % 2)), {name: 'rocks', size: .8}));
    scene.add(instanced(flower, sp.flowers, {name: 'flowers', cast: false}), instanced(mush, sp.mush, {name: 'mush', cast: false}));
    const lp = lanternPlan(); scene.add(instanced(lantern, lp, {name: 'lanterns'}));
    lp.forEach((l, i) => { pools.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(l.x + (l.x > 0 ? -.25 : .25), l.y + .02, l.z), new THREE.Quaternion(), new THREE.Vector3(2.6, 1, 2.6))); }); pools.count = lp.length; pools.instanceMatrix.needsUpdate = true;
    scene.add(instanced(fence, fencePlan(), {name: 'fence'}));
    const pg = instanced(pond, [{x: -4.6, z: 6.4, y: 0, ry: .4, s: 1}], {name: 'pond', cast: false}); scene.add(pg);
    // buildings (glb or the game's procedural kitchen / atelier)
    await Promise.all(BUILDINGS.map(async ([kind, x, z, ry, w, a]) => {
      let obj;
      if(kind === 'kitchen' || kind === 'atelier') obj = buildHouse(kind, w);
      else { const e = await load(kind + '.glb'), inst = models.instance(e, 'width', w); obj = inst.root; if(inst.clips.length){ windMix = new THREE.AnimationMixer(inst.inner); const act = windMix.clipAction(inst.clips[0]); act.play(); } }
      const g = new THREE.Group(); g.add(obj); g.position.set(x, groundLevel(z), z); g.rotation.y = ry; g.name = 'bld:' + kind; scene.add(g);
      bld.push({g, a, x, z, y: groundLevel(z), w, popped: a <= 0});
    }));
    // star pets: the 4 growth stages along the path, and the adult that gets dressed
    const stageEntries = await Promise.all([0, 1, 2, 3].map(k => load(petFile(STAR, k))));
    stageEntries.forEach((e, k) => {
      const p = new Pet(models.instance(e, 'max', ADULT * STAGE_SCALE[k]), STAR, {phase: k * .7}); const [x, z] = LINEUP[k];
      p.group.position.set(x, k === 0 ? .16 : groundLevel(z), z); p.group.rotation.y = k === 0 ? Math.atan2(1.0 - x, 12 - z) : Math.atan2(4.4 - x, 7.6 - z) * .8;
      p.setPop(0); scene.add(p.group); lineup.push(p);
    });
    dress = new Pet(models.instance(stageEntries[2], 'max', ADULT), STAR, {phase: .3});
    dress.group.position.set(DRESS[0], .05, DRESS[1]); dress.group.rotation.y = Math.atan2(1.6 - DRESS[0], 3.85 - DRESS[1]); scene.add(dress.group);
    const accIds = [...new Set(LOOKS.flatMap(l => [l.hat, l.neck, l.face, l.back]).filter(Boolean))];
    await Promise.all(accIds.map(async id => accEntries.set(id, await load(id + '.glb'))));
  }

  async function buildRest(){
    // clouds (drifting), then the 25 species (merged into one draw call each, start as dark silhouettes)
    const [ca, cb] = await Promise.all([load('cloud_a.glb'), load('cloud_b.glb')]);
    const cl = [[-14, 13, -30, 1.6], [10, 11.5, -36, 1.3], [24, 14, -20, 1.8], [-28, 12, -10, 1.4], [2, 15, -48, 2]];
    clouds = {a: instanced(ca, cl.filter((_, i) => i % 2).map(([x, y, z, s]) => ({x, y, z, s})), {name: 'cloud', cast: false}), b: instanced(cb, cl.filter((_, i) => !(i % 2)).map(([x, y, z, s]) => ({x, y, z, s})), {name: 'cloud', cast: false}), t: 0};
    scene.add(clouds.a, clouds.b);
    const entries = await Promise.all(SPECIES.map(s => load(petFile(s.id))));
    entries.forEach((e, i) => {
      const inst = models.instance(e, 'max', COLLECT), mat = lambert({}).clone(); mat.onBeforeCompile = lambert({}).onBeforeCompile; mat.customProgramCacheKey = lambert({}).customProgramCacheKey;
      mat.color.setRGB(0, 0, 0); mat.emissive.copy(SILHOUETTE);
      const merged = mergePet(inst.root, mat);
      if(!merged) inst.root.traverse(o => { if(o.isMesh){ o.material = mat; } });
      const pet = new Pet(inst, SPECIES[i].id, {phase: i * .37}); const [x, z] = gridPos(i);
      pet.group.position.set(x, 2 * STEP, z); pet.group.rotation.y = (i % 5 - 2) * -.08; pet.group.traverse(o => { if(o.isMesh) o.castShadow = false; });
      pet.setPop(0); scene.add(pet.group); collection.push({pet, mat, i, id: SPECIES[i].id, name: SPECIES[i].name, lit: -1, waving: false});
    });
    if(st.renderOnDemand) frame(0);
  }

  // Closing scene crew, built on demand (the site calls loadFooter() once the visitor has scrolled half way down the page; setFooter(true)
  // does it too if nobody did). Same files as the collection, so models.load() shares the downloads: no extra bytes, but the crew's
  // pets, the crown and their animation mixers are not created for a visitor who never reaches the footer.
  let footerP = null;
  function loadFooter(){
    if(st.disposed) return Promise.resolve(false);
    if(crew.length) return Promise.resolve(true);
    if(footerP) return footerP;
    footerP = (async () => {
      const ids = [...new Set(FOOTER_CREW)];
      const [entries, hatEntry] = await Promise.all([Promise.all(ids.map(id => load(petFile(id)))), load(FOOTER_HAT + '.glb')]);
      if(st.disposed) return false;
      FOOTER_CREW.forEach((id, k) => {
        const e = entries[ids.indexOf(id)];
        const p = new Pet(models.instance(e, 'max', id === STAR ? ADULT : CREW), id, {phase: k * .53});
        if(id === STAR){ const hat = models.accessory(hatEntry); hat.userData.id = FOOTER_HAT; p.setAccessory('hat', hat); }
        p.group.visible = false; scene.add(p.group); crew.push(p);
      });
      if(st.renderOnDemand) frame(0);
      return true;
    })().catch(() => { footerP = null; return false; });
    return footerP;
  }

  /* ------------------------------------------------------------ per-frame */
  const L = {}, sunDir = new THREE.Vector3(), tmpC = new THREE.Color(), glass = new THREE.Color('#9fb7c4'), warm = new THREE.Color('#ffd28a'), right = new THREE.Vector3(), up = new THREE.Vector3(), fwd = new THREE.Vector3();
  const mtx = new THREE.Matrix4(), qid = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc3 = new THREE.Vector3();

  function applyLook(s, look){
    const key = look ? -10 : s;
    if(Math.abs(key - st.todS) < 1e-4) return false; st.todS = key; Object.assign(L, look || todAt(s));
    const az = L.az * D2R, el = L.el * D2R; sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    sun.color.set(L.sun); sun.intensity = L.sunI; hemi.color.set(L.sky); hemi.groundColor.set(L.ground); hemi.intensity = L.hemiI; fill.color.set(L.fill); fill.intensity = L.fillI;
    fog.color.set(L.fog); scene.background.set(L.fog); renderer.toneMappingExposure = L.exposure; FOW.uFowColor.value.set(L.fog);
    sky.paint(L.fog, L.zenith, sunDir, L.sun, clamp(1 - L.el / 30, 0, 1) * (1 - L.night) * .8);
    sky.stars.material.opacity = smoothstep(.45, 1, L.night);
    sky.sun.material.color.set(L.sun).lerp(tmpC.set('#fff4e4'), .5).lerp(tmpC.set('#f2f0ff'), L.night); sky.sun.material.opacity = L.night > .5 ? .95 : clamp(1 - (L.el - 10) / 25, 0, 1);
    sky.sun.scale.setScalar(L.night > .5 ? .55 : 1);
    GLOW_MAT.color.copy(glass).lerp(warm, L.glow);
    for(const m of models.emissive) m.emissiveIntensity = L.glow * 1.5;
    pools.material.opacity = L.glow * (look ? .8 : .5); pools.material.color.set(look ? '#ffb070' : '#ffcf87');
    // the two meadow lantern pools spread wider over the plaza in the closing scene
    for(let i = 0; i < 2 && i < pools.count; i++){ pools.getMatrixAt(i, POOL); POOL.decompose(POOL_P, POOL_Q, POOL_S); const s = look ? 3.6 : 2.6; POOL.compose(POOL_P, POOL_Q, POOL_S.set(s, 1, s)); pools.setMatrixAt(i, POOL); }
    pools.instanceMatrix.needsUpdate = true;
    return true;
  }

  function fitShadow(cx, cz, r){
    const sh = sun.shadow, cam = sh.camera;
    if(cam.right !== r){ cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 1; cam.far = 140; cam.updateProjectionMatrix(); }
    const f = v3.copy(sunDir).negate(), rg = right.set(0, 1, 0).cross(f).normalize(), u = up.copy(f).cross(rg).normalize(), tex = 2 * r / Q.shadow;
    const c = fwd.set(cx, 0, cz), a = c.dot(rg), b = c.dot(u);
    c.addScaledVector(rg, Math.round(a / tex) * tex - a).addScaledVector(u, Math.round(b / tex) * tex - b);
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(sunDir, 70); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  }

  function update(dt, still){
    const foot = st.footer, s = foot ? LAST : st.s;   // the closing scene shows the finished ranch (every reveal done)
    applyLook(s, foot ? FOOTER_TOD : null);
    // camera: keyframe spline + pointer parallax, framing shift (text side) by aspect
    const c0 = foot ? FOOTER_KEY : cameraAt(s), c = st.debugCam ? Object.assign({}, c0, st.debugCam) : c0, aspect = st.w / st.h, sa = st.safe;
    // the safe area (part of the canvas not covered by page UI) behaves like a screen of its own: its aspect drives the portrait rules
    const sw = sa ? Math.max(40, st.w - sa.left - sa.right) : st.w, sh = sa ? Math.max(40, st.h - sa.top - sa.bottom) : st.h, ae = sw / sh;
    const portrait = clamp((1.05 - ae) / .3, 0, 1), dolly = lerp(1, c.pd || 1, portrait);
    v3.set(c.tgt[0], c.tgt[1], c.tgt[2]); camera.position.set(c.pos[0], c.pos[1], c.pos[2]).sub(v3).multiplyScalar(dolly).add(v3);
    fwd.copy(v3).sub(camera.position); const dist = fwd.length(); fwd.normalize(); right.crossVectors(fwd, camera.up).normalize(); up.crossVectors(right, fwd);
    if(!still){ st.ppx += (st.px - st.ppx) * Math.min(1, dt * 3); st.ppy += (st.py - st.ppy) * Math.min(1, dt * 3); }
    camera.position.addScaledVector(right, st.ppx * dist * .018).addScaledVector(up, -st.ppy * dist * .01);
    camera.lookAt(v3);
    // vertical fov for that (safe) screen: portrait keeps the horizontal field of a 1.05 screen, so wide subjects stay in frame
    let vf = c.fov; if(ae < 1.05){ const hf = 2 * Math.atan(Math.tan(c.fov * D2R / 2) * 1.05); vf = lerp(c.fov, Math.min(72, 2 * Math.atan(Math.tan(hf / 2) / ae) / D2R), portrait); }
    camera.aspect = aspect;
    if(!sa){   // default framing: landscape subject right of centre (text on the left), portrait subject lower (text on top)
      camera.fov = vf; camera.setViewOffset(st.w, st.h, -c.lx * (1 - portrait) * st.w, -c.py * portrait * st.h, st.w, st.h); camera.updateProjectionMatrix();
    } else {
      // the safe rectangle must show what a screen of its size would show: widen the whole lens by h / sh (up to 80 deg, then dolly back
      // for the rest), then shift the view so the section's subject sits at the centre of the rectangle
      let tf = Math.tan(vf * D2R / 2) * st.h / sh; const tmax = Math.tan(40 * D2R), back = tf > tmax ? tf / tmax : 1; tf = Math.min(tf, tmax);
      if(back > 1) camera.position.addScaledVector(fwd, -dist * (back - 1));
      camera.fov = 2 * Math.atan(tf) / D2R; camera.clearViewOffset(); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      const p = sc3.set(c.subj[0], c.subj[1], c.subj[2]).project(camera), px = (p.x + 1) / 2 * st.w, py = (1 - p.y) / 2 * st.h;
      camera.setViewOffset(st.w, st.h, px - (sa.left + sw / 2), py - (sa.top + sh / 2), st.w, st.h); camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    { const p = sc3.set(c.subj[0], c.subj[1], c.subj[2]).project(camera); st.subject = {x: Math.round((p.x + 1) / 2 * st.w), y: Math.round((1 - p.y) / 2 * st.h)}; }
    fog.density = L.fogD * FOG_REF_DIST / Math.max(6, dist);
    sky.dome.position.copy(camera.position); sky.stars.position.copy(camera.position); sky.sun.position.copy(camera.position).addScaledVector(sunDir, 190);
    // fog of war: the upper terraces are hazed until the Build section unlocks them
    const u = reveal.unlock(s), zN = lerp(-4.4, -70, u); FOW.uFowRect.value.set(0, (zN + 60) / 2, 70, (60 - zN) / 2); FOW.uFowAmt.value = .62 * (1 - smoothstep(.85, 1, u));
    if(clouds){ clouds.a.visible = clouds.b.visible = !foot; }   // a clear night sky behind the footer title
    if(clouds && !still){ clouds.t += dt; CLOUD.uCloud.value.x = clouds.t * .0025; for(const g of [clouds.a, clouds.b]) g.position.x = ((clouds.t * .22 + 40) % 80) - 40; }
    // egg + hatch
    st.vel *= Math.exp(-dt * 3);
    egg.update(dt, reveal.crack(s), clamp(st.ppx + st.vel, -1.5, 1.5), still); egg.group.visible = s < 3.2;
    // growth lineup
    lineup.forEach((p, k) => { const kk = reveal.stage(s, k); if(!still && kk > .5 && p.pop <= .5) sparkles.burst(p.group.position.x, p.group.position.y, p.group.position.z, .35, 9); p.setPop(s > 4.7 ? 0 : kk); });
    // dress
    if(dress){
      dress.group.visible = s > 1.9 && !foot;
      const idx = st.outfit != null ? st.outfit : reveal.outfit(s, LOOKS.length);
      if(idx !== st.lookIdx){ const first = st.lookIdx < 0; st.lookIdx = idx; wear(LOOKS[idx], !first && !still); }
      dress.play(reveal.wave(s) ? 'Happy' : reveal.nap(s) ? 'Sleep' : 'Idle', still ? 0 : .5);
      for(const slot in dress.acc){ const a = dress.acc[slot]; if(a && a.userData.pop < 1){ a.userData.pop = still ? 1 : Math.min(1, a.userData.pop + dt * 2.4); a.scale.setScalar(a.userData.base * Math.max(.001, easeOutBack(a.userData.pop))); } }
    }
    // buildings pop in
    for(const b of bld){ const k = reveal.building(s, b.a); b.g.visible = k > .001; b.g.scale.setScalar(Math.max(.001, easeOutBack(k))); if(!still && k > .5 && !b.popped) sparkles.burst(b.x, b.y + .4, b.z, b.w * .45, 12); b.popped = k > .5; }
    // collection: silhouettes appear, then light up one by one, then everyone waves
    const cv = reveal.collection(s);
    for(const c2 of collection){
      c2.pet.setPop(foot ? 0 : cv); if(cv <= 0 || foot) continue;
      const lt = reveal.lit(s, c2.i);
      if(Math.abs(lt - c2.lit) > 1e-3){ c2.lit = lt; c2.mat.color.setRGB(lt, lt, lt); c2.mat.emissive.copy(SILHOUETTE).multiplyScalar(1 - lt).add(tmpC.copy(LIGHT_UP).multiplyScalar(Math.sin(lt * Math.PI) * .45)); }
      const wave = reveal.wave(s); if(wave !== c2.waving){ c2.waving = wave; c2.pet.play(wave ? 'Happy' : 'Idle', still ? 0 : .4); }
    }
    // blob shadows under every pet on screen (no shadow-map cost)
    let nb = 0; const blob = (p, r) => { if(!p.group.visible || nb >= 40) return; const sc = p.group.scale.x; blobs.setMatrixAt(nb++, mtx.compose(v3.set(p.group.position.x, p.group.position.y + .015, p.group.position.z), qid, sc3.set(r * sc, 1, r * sc))); };
    // closing scene: the crew wanders on the plaza (Walk / Idle / Happy follow the planner)
    for(const p of crew) p.group.visible = foot;
    if(foot && crew.length){
      const ws = still ? wander.pets : wander.step(dt);
      ws.forEach((w, k) => { const p = crew[k]; if(!p) return; p.group.position.set(w.x, groundY(w.x, w.z), w.z); p.group.rotation.y = w.yaw;
        p.play(w.mode === 'walk' ? 'Walk' : w.mode === 'happy' ? 'Happy' : 'Idle', still ? 0 : .3);
        if(p.cur) p.cur.timeScale = w.mode === 'walk' ? clamp(w.speed / .34, .45, 1.4) : 1; });
    }
    for(const c2 of collection) blob(c2.pet, .7);
    if(!Q.shadow){ lineup.forEach((p, k) => blob(p, .7 * STAGE_SCALE[k])); if(dress) blob(dress, .7); for(const p of crew) blob(p, .62); }
    blobs.count = nb; blobs.instanceMatrix.needsUpdate = true;
    // fireflies, sparkles, animation
    flies.update(dt, foot ? .85 : reveal.fireflies(s), still);
    sparkles.update(still ? 1 : dt);
    const all = [...lineup, ...collection.map(c2 => c2.pet), ...crew]; if(dress) all.push(dress);
    if(still){ all.forEach((p, i) => { p.mixer.setTime(.4 + i * .37); }); if(windMix) windMix.setTime(1.2); }
    else { all.forEach(p => p.update(dt)); if(windMix) windMix.update(dt); }
    // shadows: refit around what the camera looks at, refresh at the tier cadence
    if(Q.shadow){ fitShadow(c.tgt[0], c.tgt[2], clamp(dist * .8, 6, 24)); renderer.shadowMap.needsUpdate = still || st.frame % Q.every === 0; }
  }

  function wear(look, fx){
    if(!dress) return;
    for(const slot of ['hat', 'neck', 'face', 'back']){
      const id = look[slot], e = id && accEntries.get(id), obj = e ? models.accessory(e) : null; if(obj) obj.userData.id = id;
      dress.setAccessory(slot, obj);
      if(obj){ obj.userData.base = obj.scale.x; obj.userData.pop = fx ? 0 : 1; if(fx) obj.scale.setScalar(.001); }
    }
    dress.setDye(look.dye);
    if(fx){ const p = dress.group.position; sparkles.burst(p.x, p.y + .35, p.z, .45, 14); }
  }

  function render(){
    renderer.info.reset();
    renderer.render(scene, camera);
    st.calls = renderer.info.render.calls; st.tris = renderer.info.render.triangles;
  }

  function frame(dt, still = reduced){
    if(st.disposed) return;
    const t0 = performance.now();
    if(reduced || capture) st.s = st.sGoal; else st.s += (st.sGoal - st.s) * (1 - Math.exp(-dt * 3.2));
    if(Math.abs(st.sGoal - st.s) < 1e-4) st.s = st.sGoal;
    update(dt, still); render(); st.frame++;
    st.cpu += ((performance.now() - t0) - st.cpu) * .1;
  }

  function loop(t){
    if(!st.running) return;
    st.raf = requestAnimationFrame(loop);
    const dt = st.last ? Math.min(.1, (t - st.last) / 1000) : 1 / 60;
    if(Q.fps < 60 && dt < 1 / Q.fps - .004) return;
    st.last = t; st.fps += (1 / Math.max(dt, 1e-3) - st.fps) * .05;
    frame(dt, false);
  }
  const start = () => { if(st.running || st.disposed || reduced || capture) return; st.running = true; st.last = 0; st.raf = requestAnimationFrame(loop); };
  const stop = () => { st.running = false; cancelAnimationFrame(st.raf); };
  const onVis = () => { if(document.hidden) stop(); else if(st.active) start(); };
  document.addEventListener('visibilitychange', onVis);
  const onLost = e => { e.preventDefault(); stop(); if(opts.onContextLost) opts.onContextLost(); };
  const onRestored = () => { st.todS = -1; if(reduced || capture) frame(0); else if(st.active) start(); };
  canvas.addEventListener('webglcontextlost', onLost); canvas.addEventListener('webglcontextrestored', onRestored);

  function resize(){
    if(st.disposed) return;
    const w = Math.max(1, canvas.clientWidth || canvas.width || 1), h = Math.max(1, canvas.clientHeight || canvas.height || 1);
    st.w = w; st.h = h; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr)); renderer.setSize(w, h, false);
    if(reduced || capture) frame(0);
  }

  /* ------------------------------------------------------------ music: the game's generative engine, created on the first "on" (a user gesture) */
  let audio = null, musicOn = false;
  const musicListeners = new Set();
  const emitMusic = on => { on = !!on; if(on === musicOn) return; musicOn = on; for(const cb of [...musicListeners]){ try{ cb(on); }catch(_){} } };
  /** Resolves to the new state (true = playing). Call it from the click handler (browsers only start audio after a user gesture). */
  async function setMusic(on){
    if(st.disposed) return false;
    try{
      if(on){
        if(!audio){ const AC = window.AudioContext || window.webkitAudioContext; if(!AC){ emitMusic(false); return false; } audio = {ctx: new AC(), music: null};
          audio.ctx.onstatechange = () => { if(audio && audio.ctx.state !== 'running' && musicOn) emitMusic(false); };   // the browser suspended it (tab hidden, OS)
          const M = await import('./audio/music.js'); audio.music = M.createMusic(audio.ctx, {seed: 20261218, volume: .2, tod: () => st.s < 4.6 ? 'day' : st.s < 5.5 ? 'dusk' : st.s < 6.7 ? 'night' : 'day'}); }
        if(audio.ctx.state !== 'running') await audio.ctx.resume();
        if(audio.music) audio.music.start();
        const ok = audio.ctx.state === 'running'; emitMusic(ok); return ok;
      }
      if(audio && audio.music) audio.music.pause(); emitMusic(false); return false;
    }catch(e){ emitMusic(false); return false; }
  }

  const ready = (async () => {
    resize(); applyLook(0);
    await buildCore();
    if(st.disposed) throw new Error('world: disposed');
    st.todS = -1; frame(0, true);
    if(renderer.compileAsync) await renderer.compileAsync(scene, camera);
    if(st.active) start();
    return {sections: SECTION_COUNT, quality: qName};
  })();
  ready.catch(e => { st.err = e; });
  const complete = ready.then(() => buildRest()).then(() => { if(reduced || capture) frame(0); return true; });
  complete.catch(() => {});
  st.renderOnDemand = reduced || capture;

  /* ------------------------------------------------------------ public API */
  return {
    ready, complete, quality: qName, reducedMotion: reduced,
    /** p: 0..1 over the whole story (s = 7p). Native scroll drives it; the camera follows with damping (no scroll-jacking). */
    setProgress(p){ st.progressSet = true; st.sGoal = progressToS(p); if(reduced || capture) frame(0); },
    /**
     * The part of the canvas NOT covered by page UI, in CSS pixels from each canvas edge: {top, bottom, left, right} (missing = 0).
     * The camera then frames each section's subject (egg, pet, outfits, ranch...) centred in that rectangle and zooms out so the shot fits it.
     * null / {} = default framing. Call it on resize and whenever the text panel moves.
     */
    setSafeArea(a){
      const n = v => Math.max(0, +v || 0), s2 = a && {top: n(a.top), bottom: n(a.bottom), left: n(a.left), right: n(a.right)};
      st.safe = s2 && (s2.top + s2.bottom + s2.left + s2.right) > 0 ? s2 : null; if(reduced || capture) frame(0);
    },
    /**
     * The closing scene (the site's footer): true = the night plaza where the crew wanders, false = back to the story at the current progress.
     * Switches at once (no damping): call it while the canvas is covered or just being uncovered. The safe area still applies.
     */
    setFooter(on){ on = !!on; if(on === st.footer) return; st.footer = on; if(on && !crew.length) loadFooter(); st.todS = -1; if(reduced || capture) frame(0); },
    /** Builds the closing scene's crew (idempotent). Resolves true when the footer scene is complete, false if it cannot be (disposed, files missing). */
    loadFooter,
    /** false = stop rendering (the canvas is hidden behind opaque page content), true = run again. Reduced motion never runs a loop. */
    setActive(on){ st.active = on !== false; if(st.active){ if(!document.hidden) start(); } else stop(); },
    /** Capture/tests only: deterministic closing-scene still after t seconds of wandering (t = 7 by default, the poster). */
    renderFooterAt(t = FOOTER_STILL_T){ wander = createWander(FOOTER_CREW.length, {seed: WANDER_SEED}); const n = Math.round(clamp(+t || 0, 0, 600) * 30); for(let i = 0; i < n; i++) wander.step(1 / 30);
      st.footer = true; st.todS = -1; crew.forEach((p, k) => { const w = wander.pets[k]; p.play(w.mode === 'walk' ? 'Walk' : w.mode === 'happy' ? 'Happy' : 'Idle', 0); }); frame(0, true); },
    /** i: section index 0..7. Used when the site has no continuous progress (and in reduced motion: jump to the section's still). */
    setSection(i){ const s = clamp(Math.round(+i || 0), 0, LAST); if(!st.progressSet || reduced){ st.sGoal = s; if(reduced || capture) frame(0); } },
    /** x, y in -1..1 (0 = centre of the canvas). Tiny camera parallax + egg wobble. Ignored in reduced motion. */
    pointer(x, y){ if(reduced) return; const nx = clamp(+x || 0, -1, 1); st.vel = clamp(st.vel + (nx - st.px) * 1.5, -1, 1); st.px = nx; st.py = clamp(+y || 0, -1, 1); },
    setMusic,
    /** Subscribe to the music state (true = playing): fires on every change, also when the browser suspends audio. Returns an unsubscribe function. */
    onMusicChange(cb){ if(typeof cb !== 'function') return () => {}; musicListeners.add(cb); return () => musicListeners.delete(cb); },
    /** Current music state. */
    get musicOn(){ return musicOn; },
    resize,
    /** Next outfit on the dressed pet (tap/hover in the Dress section). Returns the look index. */
    cycleOutfit(){ st.outfit = ((st.outfit != null ? st.outfit : Math.max(0, st.lookIdx)) % (LOOKS.length - 1)) + 1; if(reduced || capture) frame(0); return st.outfit; },
    /** Screen positions (CSS px) of the 25 collection pets, for name tags on hover. */
    collectionAnchors(){ return collection.map(c2 => { const p = c2.pet.group.position, v = v3.set(p.x, p.y + .9, p.z).project(camera); return {id: c2.id, name: c2.name, x: (v.x + 1) / 2 * st.w, y: (1 - v.y) / 2 * st.h, visible: c2.pet.group.visible && v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1, lit: c2.lit}; }); },
    /** Deterministic still at story time s (posters, tests). */
    renderAt(s){ st.footer = false; st.sGoal = st.s = clamp(+s || 0, 0, LAST); st.todS = -1; frame(0, true); },
    /** Capture/debug only: override the camera ({pos, tgt, fov, lx: 0, py: 0}) or null to return to the story path. */
    debugView(v){ if(capture) st.debugCam = v || null; },
    /** Capture/debug only: the scene and the dressed pet (numeric checks in tools/). */
    debugScene(){ return capture ? {scene, dress, lineup, collection, camera} : null; },
    stats(){ return {section: sectionAt(st.s), s: +st.s.toFixed(3), footer: st.footer, active: st.active, running: st.running, crew: crew.length, frames: st.frame, subject: st.subject, safeArea: st.safe, calls: st.calls, triangles: st.tris, cpuMs: +st.cpu.toFixed(2), fps: Math.round(st.fps), quality: qName, shadowMap: Q.shadow, pixelRatio: renderer.getPixelRatio(), geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, programs: (renderer.info.programs || []).length}; },
    dispose(){
      if(st.disposed) return; st.disposed = true; stop();
      document.removeEventListener('visibilitychange', onVis); canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onRestored);
      if(audio){ try{ audio.music && audio.music.pause(); audio.ctx.onstatechange = null; audio.ctx.close(); }catch(_){} } emitMusic(false); musicListeners.clear();
      const seen = new Set(); scene.traverse(o => { if(o.geometry && !seen.has(o.geometry)){ seen.add(o.geometry); o.geometry.dispose(); } const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for(const m of ms) if(!seen.has(m)){ seen.add(m); if(m.map) m.map.dispose(); m.dispose(); } });
      renderer.dispose(); try{ renderer.forceContextLoss(); }catch(_){}
    },
  };
}
