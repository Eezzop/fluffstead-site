// Home page controller.
// Modes: "poster mode" (default: a normal page with a still image per beat; no-JS, reduced motion, no WebGL,
// slow device, world missing) and "stage mode" (a fixed canvas with the 3D world behind native scrolling).
import './nav.js';
import { createStory, stageIndex } from './story.js';
import { createWorld as createStubWorld } from './world-stub.js';

const html = document.documentElement;
const body = document.body;
const beats = [...document.querySelectorAll('.beat')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Posters that do not exist (yet) simply vanish; the gradient behind them stays.
function hideBroken(img) { img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true }); }
document.querySelectorAll('.poster img').forEach(hideBroken);

let progressStory;
const chips = [...document.querySelectorAll('.stage-chips li')];
function setChips(i) { chips.forEach((c, k) => c.classList.toggle('on', k === i)); }

function setupReveal() {
  const panels = [...document.querySelectorAll('.panel')];
  panels[0]?.classList.add('in');
  html.classList.add('reveal');
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.25 });
  panels.slice(1).forEach(p => io.observe(p));
}

function webgl2Available() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch { return false; }
}

function qualityHint() {
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
  if (cores <= 2 || mem <= 2) return 'low';
  if (matchMedia('(pointer: coarse)').matches || cores <= 4) return 'medium';
  return 'high';
}

async function loadWorldModule() {
  // test seam: tests inject a fake world object, or `false` to force poster mode
  if (globalThis.__FLUFFSTEAD_TEST_WORLD__ === false) return { createWorld: createStubWorld };
  if (globalThis.__FLUFFSTEAD_TEST_WORLD__) return globalThis.__FLUFFSTEAD_TEST_WORLD__;
  const url = body.dataset.world;
  if (!url) return { createWorld: createStubWorld }; // no world build shipped: the stub keeps the posters
  return import(url);
}

function benchmark(frames = 30, warmup = 8) {
  // average frame time over 30 frames, after a few warm-up frames (shader compiles are allowed to hitch)
  return new Promise(resolve => {
    let n = -warmup, last = performance.now(), total = 0;
    const step = now => {
      if (n >= 0) total += now - last;
      last = now;
      if (++n >= frames) resolve(total / frames);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function startStage() {
  let mod;
  try { mod = await loadWorldModule(); } catch (e) { console.warn('world module failed to load, keeping posters'); return; }
  if (!mod || typeof mod.createWorld !== 'function' || mod.createWorld === createStubWorld) return;

  // Build the fixed stage: poster layers first (so the page never shows an empty backdrop), canvas on top.
  const stage = document.createElement('div');
  stage.className = 'stage';
  stage.setAttribute('aria-hidden', 'true');
  const layers = beats.map((b, i) => {
    const l = document.createElement('div');
    l.className = 'layer beat-' + i;
    const src = b.querySelector('.poster img')?.getAttribute('src');
    if (src) { const im = document.createElement('img'); im.alt = ''; im.src = src; im.decoding = 'async'; hideBroken(im); l.append(im); }
    stage.append(l);
    return l;
  });
  layers[0].classList.add('on');
  const canvas = document.createElement('canvas');
  stage.append(canvas);
  body.prepend(stage);
  html.classList.add('stage-on');

  progressStory?.dispose();
  let world, story, cleanup = [];
  const revert = reason => {
    if (reason) console.warn('3D world off: ' + reason);
    cleanup.forEach(f => f());
    try { world?.dispose(); } catch {}
    story?.dispose();
    stage.remove();
    html.classList.remove('stage-on');
    musicBtn?.setAttribute('hidden', '');
    startProgressOnly();
  };

  const musicBtn = document.querySelector('.music');
  try {
    world = mod.createWorld(canvas, { quality: qualityHint(), reducedMotion: false });
  } catch (e) { revert('createWorld threw'); return; }
  if (world.stub) { revert(''); return; }

  let section = 0;
  story = createStory({
    story: document.getElementById('story'), beats,
    onProgress: p => { world.setProgress(p); setChips(stageIndex(p, beats.length)); },
    onSection: i => { section = i; layers.forEach((l, k) => l.classList.toggle('on', k === i)); world.setSection(i); },
  });

  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000));
  try { await Promise.race([world.ready, timeout]); } catch (e) { revert('not ready (' + (e && e.message) + ')'); return; }

  const frame = await benchmark(30);
  if (frame > 45) { revert('slow device (' + frame.toFixed(0) + ' ms per frame)'); return; }
  stage.classList.add('ready');
  html.classList.add('world-ready');

  let px = 0, py = 0, queued = false;
  const onMove = e => {
    px = (e.clientX / innerWidth) * 2 - 1; py = (e.clientY / innerHeight) * 2 - 1;
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; world.pointer(px, py); }); }
  };
  addEventListener('pointermove', onMove, { passive: true });
  let rt = 0;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => world.resize(), 120); };
  addEventListener('resize', onResize);
  cleanup.push(() => { removeEventListener('pointermove', onMove); removeEventListener('resize', onResize); });
  addEventListener('pagehide', () => { try { world.dispose(); } catch {} }, { once: true });

  if (musicBtn) {
    let on = false;
    musicBtn.hidden = false;
    musicBtn.addEventListener('click', () => {
      on = !on;
      world.setMusic(on);
      musicBtn.setAttribute('aria-pressed', String(on));
      musicBtn.textContent = on ? 'Music: on' : 'Music: off';
    });
  }
  world.setSection(section);
}

// Poster mode still highlights the growth chip while scrolling (cheap, no 3D).
function startProgressOnly() {
  progressStory?.dispose();
  progressStory = createStory({
    story: document.getElementById('story'), beats,
    onProgress: p => setChips(stageIndex(p, beats.length)), onSection: () => {},
  });
}

if (!reduced) {
  setupReveal();
  startProgressOnly();
  if (webgl2Available() || globalThis.__FLUFFSTEAD_TEST_WORLD__) {
    const go = () => (window.requestIdleCallback ? requestIdleCallback(startStage, { timeout: 2500 }) : setTimeout(startStage, 300));
    if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
  }
} else {
  setChips(-1);
}
