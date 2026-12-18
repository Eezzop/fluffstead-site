// Footer runner: a tiny dusk scene for the site footer. One pet (the star of the home page, wearing its crown) trots along a short path,
// hops, chases a firefly, turns back, sometimes stops for a happy wiggle, in front of a flat ranch silhouette.
// Contract: createFooterRunner(canvas, {quality, reducedMotion}) -> {ready, start(), stop(), pointer(x, y), resize(), dispose(), stats()}
// Budget: <= 30 draw calls (measured ~8), extra bytes = one pet glb + one accessory glb (both also used by the home world, so usually cached).
// The site pauses it off-screen (IntersectionObserver -> stop/start); it also pauses itself while the tab is hidden.
import * as THREE from './src/three.js';
import {patchChunks, lambert, FOG_REF_DIST} from './src/materials.js';
import {Models} from './src/models.js';
import {Pet} from './src/actors.js';
import {buildDiscs} from './src/scene.js';
import {Builder, box, cyl, cone, ico, gable} from './src/geo.js';
import {TOD} from './src/story.js';
import {FOOTER_PET, FOOTER_HAT, petFile} from './src/catalog.js';
import {webglAvailable} from './world.js';
import {clamp, angleDelta, rng} from './src/util.js';
import {footerMotion, PATH_W} from './src/footer-motion.js';
export {footerMotion};

const LOOK = TOD.dusk, D2R = Math.PI / 180;

function silhouette(){
  const b = new Builder(41), c = '#9890bd', far = '#b3acce', Z = -13;
  // barn, silo, windmill, trees: flat backdrop shapes, two depth layers
  b.add(box(2.2, 1.4, .4), {p: [-3.4, .7, Z], c, ao: 0, jitter: 0}); b.add(gable(2.5, .95, .5), {p: [-3.4, 1.4, Z], c, ao: 0, jitter: 0});
  b.add(cyl(.5, .52, 2.2, 8), {p: [-1.8, 1.1, Z - .2], c, ao: 0, jitter: 0}); b.add(cone(.6, .55, 8), {p: [-1.8, 2.47, Z - .2], c, ao: 0, jitter: 0});
  b.add(cyl(.42, .58, 2.1, 8), {p: [3.6, 1.05, Z], c, ao: 0, jitter: 0}); b.add(cone(.58, .6, 8), {p: [3.6, 2.4, Z], c, ao: 0, jitter: 0});
  for(const a of [0, 1.57]) b.add(box(2.4, .14, .05), {p: [3.6, 2.0, Z + .35], r: [0, 0, a + .4], c, ao: 0, jitter: 0});
  const r = rng(9);
  for(let i = 0; i < 20; i++){ const x = -9 + i * .95 + r() * .5, h = 1 + r() * 1.2; if(Math.abs(x + 2.7) < 1.8 || Math.abs(x - 3.6) < .9) continue; (r() < .5 ? b.add(cone(.42 + r() * .25, h, 6), {p: [x, h / 2 + .1, Z - .6], c, ao: 0, jitter: .02}) : b.add(ico(.5 + r() * .25, 0), {p: [x, .7 + r() * .4, Z - .6], c, ao: 0, jitter: .02})); }
  for(let i = 0; i < 12; i++){ const x = -10 + i * 1.8 + r() * .6; b.add(ico(1.4 + r() * .8, 0), {p: [x, -.2, Z - 4], s: [1.5, .75, .6], c: far, ao: 0, jitter: .02}); }
  return new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({vertexColors: true, fog: true}));
}
function ground(){
  const b = new Builder(42);
  b.add(box(40, .3, 26), {p: [0, -.15, -11.6], c: '#b9d39b', ao: 0, jitter: .04});
  b.add(box(24, .02, .7), {p: [0, .005, 0], c: '#e8d9b6', ao: 0, jitter: .03});
  const r = rng(5); for(let i = 0; i < 22; i++){ const x = -7 + r() * 14, z = r() < .5 ? -.7 - r() * 1.2 : .5 + r() * .5; b.add(ico(.03 + r() * .03, 0), {p: [x, .03, z], c: r() < .5 ? '#f2a6b8' : '#f6d27a', ao: 0}); }
  for(let i = 0; i < 8; i++){ const x = -6 + r() * 12; b.add(ico(.14 + r() * .12, 0), {p: [x, .05, -1.3 - r() * .6], s: [1.2, .6, 1], c: '#b9b3a6', ao: 0}); }
  const m = new THREE.Mesh(b.build(), lambert()); m.receiveShadow = false; return m;
}

function dead(err){ const ready = Promise.reject(err); ready.catch(() => {}); const no = () => {}; return {ready, failed: true, start: no, stop: no, pointer: no, resize: no, dispose: no, stats: () => null}; }

export function createFooterRunner(canvas, opts = {}){
  const reduced = !!opts.reducedMotion, low = opts.quality === 'low';
  if(!canvas || typeof window === 'undefined') return dead(new Error('footer: no canvas'));
  if(!webglAvailable()) return dead(new Error('footer: WebGL2 unavailable'));
  let renderer;
  try{ patchChunks(); renderer = new THREE.WebGLRenderer({canvas, antialias: !low, alpha: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: !!opts.capture}); }
  catch(e){ return dead(new Error('footer: WebGL init failed: ' + (e && e.message || e))); }
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = LOOK.exposure; renderer.info.autoReset = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(20, 4, .1, 60);
  scene.background = new THREE.Color(LOOK.sky); scene.fog = new THREE.FogExp2(LOOK.fog, LOOK.fogD * FOG_REF_DIST / 9);
  const sun = new THREE.DirectionalLight(LOOK.sun, LOOK.sunI), az = LOOK.az * D2R, el = LOOK.el * D2R; sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(10);
  scene.add(sun, new THREE.HemisphereLight(LOOK.sky, LOOK.ground, LOOK.hemiI)); const fill = new THREE.DirectionalLight(LOOK.fill, LOOK.fillI); fill.position.set(3, 4, 6); scene.add(fill);
  scene.add(silhouette(), ground());
  const blob = buildDiscs(1, '#3a3350', false); blob.count = 1; blob.material.opacity = .28; scene.add(blob);
  const flyMat = new THREE.MeshBasicMaterial({color: '#ffd36b', fog: false, transparent: true, toneMapped: false, depthWrite: false}); flyMat.blending = 2;
  const fly = new THREE.Mesh(new THREE.IcosahedronGeometry(.035, 1), flyMat), halo = new THREE.Mesh(new THREE.IcosahedronGeometry(.09, 1), flyMat.clone()); halo.material.opacity = .25; fly.add(halo); scene.add(fly);
  const st = {t: 0, x: 0, dir: 1, yaw: Math.PI / 2, mode: 'run', modeT: 0, running: false, raf: 0, last: 0, disposed: false, w: 1, h: 1, calls: 0, tris: 0, cpu: 0, px: 0, pet: null, hop: 0, pw: PATH_W};
  const r = rng(3);
  const models = new Models(new URL('./assets/', import.meta.url).href);

  function resize(){
    if(st.disposed) return;
    const w = Math.max(1, canvas.clientWidth || canvas.width || 1), h = Math.max(1, canvas.clientHeight || canvas.height || 1); st.w = w; st.h = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, low ? 1 : 1.75)); renderer.setSize(w, h, false);
    const aspect = w / h, halfW = clamp(aspect * .75, 1.6, PATH_W + 1.4), dist = 9;   // visible half-width at the path (m); wide footers show the whole path
    st.pw = Math.min(PATH_W, halfW - .45);                                              // narrow footers: the pet stays on screen
    camera.aspect = aspect; camera.fov = clamp(2 * Math.atan(halfW / dist / aspect) / D2R, 8, 50);
    camera.position.set(st.px * .15, .95, dist); camera.lookAt(0, .55, 0); camera.updateProjectionMatrix();
    if(reduced || !st.running) render();
  }
  function render(){ renderer.info.reset(); renderer.render(scene, camera); st.calls = renderer.info.render.calls; st.tris = renderer.info.render.triangles; }

  function update(dt){
    st.t += dt; const m = footerMotion(st.t, st.pw), [fx, fy, fz] = m.firefly, p = st.pet;
    fly.position.set(fx, fy, fz); fly.scale.setScalar(.8 + .25 * Math.sin(st.t * 7));
    if(!p) return;
    // chase: run toward the firefly; when it is caught up (or a random moment), stop for a happy wiggle
    st.modeT -= dt;
    const dx = fx - st.x;
    if(st.mode === 'run'){
      const want = Math.sign(dx) || st.dir, speed = clamp(Math.abs(dx) * 1.6, 0, 1.25);
      st.dir = want; st.x = clamp(st.x + want * speed * dt, -st.pw, st.pw); st.hop += dt * (6 + speed * 6);
      p.play(speed > .15 ? 'Walk' : 'Idle', .25); if(p.cur) p.cur.timeScale = clamp(.6 + speed, .6, 1.9);
      if(Math.abs(dx) < .25 && st.modeT < 0){ st.mode = 'happy'; st.modeT = 1.4 + r() * .8; p.play('Happy', .2); }
    } else if(st.modeT < 0){ st.mode = 'run'; st.modeT = 2 + r() * 2; }
    const hopY = st.mode === 'run' ? Math.abs(Math.sin(st.hop)) * .05 : 0;
    st.yaw += angleDelta(st.yaw, st.mode === 'happy' ? .35 * st.dir : st.dir * Math.PI / 2) * (1 - Math.exp(-dt * 8));
    p.group.position.set(st.x, hopY, 0); p.group.rotation.y = st.yaw; p.update(dt);
    blob.setMatrixAt(0, new THREE.Matrix4().compose(new THREE.Vector3(st.x, .012, 0), new THREE.Quaternion(), new THREE.Vector3(.62 - hopY * 2, 1, .62 - hopY * 2))); blob.instanceMatrix.needsUpdate = true;
  }

  function loop(t){
    if(!st.running) return; st.raf = requestAnimationFrame(loop);
    const dt = st.last ? Math.min(.1, (t - st.last) / 1000) : 1 / 60;
    if(low && dt < 1 / 30 - .004) return;
    st.last = t; const t0 = performance.now(); update(dt); render(); st.cpu += ((performance.now() - t0) - st.cpu) * .1;
  }
  const start = () => { if(st.running || st.disposed || reduced || opts.capture) return; st.running = true; st.last = 0; st.raf = requestAnimationFrame(loop); };
  const stop = () => { st.running = false; cancelAnimationFrame(st.raf); };
  const onVis = () => { if(document.hidden){ st.wasRunning = st.running; stop(); } else if(st.wasRunning) start(); };
  document.addEventListener('visibilitychange', onVis);

  const ready = (async () => {
    resize();
    const [pe, he] = await Promise.all([models.load(petFile(FOOTER_PET), 'pets'), models.load(FOOTER_HAT + '.glb', 'accessories')]);
    if(st.disposed) throw new Error('footer: disposed');
    const pet = new Pet(models.instance(pe, 'max', .62), FOOTER_PET, {phase: .4}); scene.add(pet.group); st.pet = pet;
    const hat = models.accessory(he); hat.userData.id = FOOTER_HAT; pet.setAccessory('hat', hat);
    st.x = -Math.min(1.2, st.pw); update(0); if(reduced || opts.capture){ pet.mixer.setTime(.4); st.yaw = .5; pet.group.rotation.y = .5; } render();
    if(!opts.capture) start();
    return {drawCalls: st.calls};
  })();
  ready.catch(() => {});

  return {
    ready, reducedMotion: reduced,
    start, stop, resize,
    /** x, y in -1..1: the camera leans a little toward the pointer (ignored in reduced motion). */
    pointer(x){ if(reduced) return; st.px = clamp(+x || 0, -1, 1); camera.position.x = st.px * .15; camera.lookAt(0, .55, 0); },
    /** Capture/tests only: deterministic frame at time t. */
    renderAt(t){ st.t = 0; st.x = -Math.min(1.2, st.pw); st.mode = 'run'; st.modeT = 0; const n = Math.round((+t || 0) * 30); for(let i = 0; i < n; i++) update(1 / 30); render(); },
    stats(){ return {calls: st.calls, triangles: st.tris, cpuMs: +st.cpu.toFixed(2), running: st.running}; },
    dispose(){
      if(st.disposed) return; st.disposed = true; stop(); document.removeEventListener('visibilitychange', onVis);
      const seen = new Set(); scene.traverse(o => { if(o.geometry && !seen.has(o.geometry)){ seen.add(o.geometry); o.geometry.dispose(); } const ms = o.material ? [].concat(o.material) : []; for(const m of ms) if(!seen.has(m)){ seen.add(m); m.dispose(); } });
      renderer.dispose(); try{ renderer.forceContextLoss(); }catch(_){}
    },
  };
}
