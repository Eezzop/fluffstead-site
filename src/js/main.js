// Home page controller.
// Modes: "poster mode" (default: a normal page with a still image per beat; no-JS, reduced motion, no WebGL,
// slow device, world missing) and "stage mode" (a fixed canvas with the 3D world behind native scrolling).
// The footer is the closing scene of the same stage: its background is transparent in stage mode and the world switches to its night
// plaza (world.setFooter) while the footer is on screen; the world is paused (world.setActive) while opaque content covers it.
import './nav.js';
import { createStory, stageIndex, safeArea } from './story.js';
import { createWorld as createStubWorld } from './world-stub.js';

const html = document.documentElement;
const body = document.body;
const beats = [...document.querySelectorAll('.beat')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Posters that do not exist (yet) simply vanish; the gradient behind them stays.
function hideBroken(img) { img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true }); }
const narrow = matchMedia('(max-width: 859px)').matches;
const portraitOf = src => (narrow && src && /\/\d\.webp$/.test(src) ? src.replace(/\.webp$/, '-portrait.webp') : src);
// on narrow screens use world/posters/N-portrait.webp; if that file is missing, fall back to the landscape poster
function usePortrait(img) {
  const orig = img.dataset.orig || img.getAttribute('src'), p = portraitOf(orig);
  img.dataset.orig = orig;
  if (p && p !== orig) { img.addEventListener('error', () => { img.src = orig; hideBroken(img); }, { once: true }); img.src = p; }
  else hideBroken(img);
}
document.querySelectorAll('.poster img').forEach(usePortrait);

let progressStory;
const chips = [...document.querySelectorAll('.stage-chips li')];
function setChips(i) { chips.forEach((c, k) => c.classList.toggle('on', k === i)); }

function setupReveal() {
  const panels = [...document.querySelectorAll('.panel')];
  panels[0]?.classList.add('in');
  html.classList.add('reveal');
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.2 });
  panels.slice(1).forEach(p => io.observe(p));
  document.querySelectorAll('.bento li, .gallery img').forEach(el => io.observe(el));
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

let modPromise;
const getWorldModule = () => modPromise || (modPromise = loadWorldModule());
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

// Free region for the 3D subject: the part of the viewport not covered by the header or by the current beat's text panel.
// Measured from the panel's resting position inside its beat (offsetTop/offsetLeft), so it does not jitter while scrolling; the
// world gets it on every section change, resize and font load via world.setSafeArea({top, bottom, left, right}) (CSS px of each edge
// that is covered). Optional call: skipped when the world does not have it.
async function startStage() {
  let mod;
  try { mod = await getWorldModule(); } catch (e) { console.warn('world module failed to load, keeping posters'); return; }
  if (!mod || typeof mod.createWorld !== 'function' || mod.createWorld === createStubWorld) return;

  // Build the fixed stage: poster layers first (so the page never shows an empty backdrop), canvas on top.
  const stage = document.createElement('div');
  stage.className = 'stage';
  stage.setAttribute('aria-hidden', 'true');
  const layers = beats.map((b, i) => {
    const l = document.createElement('div');
    l.className = 'layer beat-' + i;
    const src = b.querySelector('.poster img')?.dataset.orig;
    if (src) { const im = document.createElement('img'); im.alt = ''; im.src = src; im.decoding = 'async'; usePortrait(im); l.append(im); }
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

  let section = 0, lastSafe = '', footOn = false;
  const footer = document.getElementById('site-footer');
  const pushSafe = () => {
    if (typeof world.setSafeArea !== 'function') return;
    const a = footOn ? footerSafe(footer) : (() => {
      const hdr = document.querySelector('.site-header .bar')?.offsetHeight || 64;
      const p = beats[section]?.querySelector('.panel');
      return safeArea(p ? { t: p.offsetTop, l: p.offsetLeft, w: p.offsetWidth, h: p.offsetHeight } : null, innerWidth, innerHeight, hdr);
    })(), key = JSON.stringify(a);
    if (key !== lastSafe) { lastSafe = key; try { world.setSafeArea(a); } catch {} }
  };
  document.fonts?.ready.then(pushSafe);
  story = createStory({
    story: document.getElementById('story'), beats,
    onProgress: p => { world.setProgress(p); setChips(stageIndex(p, beats.length)); },
    onSection: i => { section = i; layers.forEach((l, k) => l.classList.toggle('on', k === i)); pushSafe(); world.setSection(i); },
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
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { pushSafe(); world.resize(); }, 120); };
  addEventListener('resize', onResize);
  cleanup.push(() => { removeEventListener('pointermove', onMove); removeEventListener('resize', onResize); });
  addEventListener('pagehide', () => { try { world.dispose(); } catch {} }, { once: true });

  watchStageViews(world, footer, on => { footOn = on; pushSafe(); }, cleanup);

  if (musicBtn) {
    const use = musicBtn.querySelector('use'), label = musicBtn.querySelector('span');
    let on = !!world.musicOn;
    const paint = v => {
      on = !!v;
      musicBtn.setAttribute('aria-pressed', String(on));
      use?.setAttribute('href', on ? '#i-music' : '#i-music-off');
      if (label) label.textContent = on ? 'Music: on' : 'Music: off';
    };
    paint(on);
    musicBtn.hidden = false;
    // world.onMusicChange(cb) keeps the button in step if the world starts or stops the music itself; without it we track the click
    const unsub = typeof world.onMusicChange === 'function' ? world.onMusicChange(paint) : null;
    if (typeof unsub === 'function') cleanup.push(unsub);
    musicBtn.addEventListener('click', async () => {
      const next = !on;
      let r;
      try { r = await world.setMusic(next); } catch { r = false; }
      if (!unsub) paint(typeof r === 'boolean' ? r : next);
    });
  }
  pushSafe();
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

// The free band of the closing scene, between the CTA card and the links panel, as the world's safe area. Measured from the footer's
// resting position (scrolled to the very end: its bottom on the viewport bottom), so it does not move while scrolling in.
function footerSafe(footer) {
  const card = footer?.querySelector('.final'), links = footer?.querySelector('.foot-links');
  if (!card || !links) return null;
  const rest = Math.max(0, footer.offsetHeight - innerHeight), pad = 8;
  const top = Math.max(0, card.offsetTop + card.offsetHeight - rest + pad), bottom = Math.max(0, innerHeight - (links.offsetTop - rest) + pad);
  return top + bottom < innerHeight - 80 ? { top, bottom, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 };
}

// Which part of the stage is visible: the story (beats), the footer (closing scene) or neither (the opaque "after" content covers it).
// Footer mode switches only while the story is off screen, so the change is never seen; the loop pauses while nothing shows the stage.
function watchStageViews(world, footer, onFooter, cleanup) {
  const story = document.getElementById('story');
  if (!story || !footer || typeof world.setFooter !== 'function') return;   // without it the footer keeps its poster still
  html.classList.add('foot-live');
  cleanup.push(() => html.classList.remove('foot-live'));
  const vis = { story: true, footer: false };
  let footOn = false, active = true;
  const apply = () => {
    const on = vis.footer && !vis.story;
    if (on !== footOn) { footOn = on; try { world.setFooter(on); } catch {} onFooter(on); }
    const act = vis.story || vis.footer;
    if (act !== active && typeof world.setActive === 'function') { active = act; try { world.setActive(act); } catch {} }
  };
  const io = new IntersectionObserver(es => { es.forEach(e => { vis[e.target === footer ? 'footer' : 'story'] = e.isIntersecting; }); apply(); });
  io.observe(story); io.observe(footer);
  cleanup.push(() => io.disconnect());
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
