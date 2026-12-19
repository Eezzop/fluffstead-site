# world/ - the 3D scroll world of the Fluffstead site

One continuous low-poly diorama (the game's own models, lights and colour grade) and one camera path behind the 8 sections of the home
page: dawn egg -> hatch -> 4 growth stages -> outfits and colours -> ranch terraces, kitchen, atelier -> dusk lanterns and fireflies ->
25-species collection lighting up at night -> golden-hour wave. Plus a tiny footer scene. Zero dependencies besides the vendored three.js.

## API

```js
import {createWorld, SECTION_COUNT, webglAvailable} from './world/world.js';
const world = createWorld(canvas, {quality: 'medium', reducedMotion: false});   // quality: 'low' | 'medium' | 'high'
await world.ready;            // rejects (Error 'world: WebGL2 unavailable' / 'WebGL init failed') -> show the posters instead
world.setProgress(p);         // p 0..1 over the 8 story sections, from native scroll; the camera follows with damping (no scroll-jacking)
world.setSection(i);          // 0..7; used if you have no continuous progress, and in reduced motion (jumps to that still)
world.setSafeArea({top, bottom, left, right});   // CSS px of the canvas covered by page UI (text panel); null = default framing
world.setFooter(true);        // closing scene (the site footer): the night plaza where FOOTER_CREW wander; false = back to the story. Instant switch
world.loadFooter();           // builds the closing scene's crew on demand (idempotent, resolves true when ready); the site calls it after 50 % of the page scroll
world.setActive(false);       // stop the loop while the canvas is hidden behind opaque page content; true = run again
world.pointer(x, y);          // -1..1 from the canvas centre: tiny camera parallax + the hero egg wobbles
await world.setMusic(true);   // call inside the click handler; resolves to the real state (the game's generative music engine)
world.onMusicChange(on => button.ariaPressed = on);   // fires on every change, also when the browser suspends audio; returns unsubscribe
world.musicOn;                // current state
world.resize();               // after the canvas CSS size changes
world.dispose();              // frees the GPU context and audio
// extras
world.complete;               // resolves when every model is placed (the 25 species load after `ready`)
world.cycleOutfit();          // next outfit on the dressed pet (tap / hover in section 3)
world.collectionAnchors();    // [{id, name, x, y (CSS px), visible, lit}] for name tags on hover in section 6
world.stats();                // {section, s, frames, calls, triangles, cpuMs, fps, quality, shadowMap, pixelRatio, ...}
world.renderAt(s);            // deterministic still at story time s (posters, tests)
world.renderFooterAt(t);      // deterministic still of the closing scene after t s of wandering (posters/footer*.webp use t = 7)
```

**Progress mapping.** Story time `s = 7p`; section `i` is shown exactly at `p = i/7`. With 8 equal-height story sections stacked and `p = scrollY / (7 * sectionHeight)`
(clamped, computed over the story sections only, not the "What's next" block and footer), section `i` fills the viewport when its keyframe is reached.

**Reduced motion** (`reducedMotion: true`): no loop at all; every `setProgress` / `setSection` renders one still on demand (the PITCH asks the site
to show the poster stills in that case anyway). **WebGL failure**: `ready` rejects cleanly, every method is a no-op, nothing is thrown.
**Framing**: without a safe area, on landscape screens the subject sits right of centre (text on the left); on portrait it sits lower (text on top)
and wide shots dolly back. **Safe area** (`setSafeArea`, CSS pixels from each canvas edge, call it on resize and when the panel moves; guard with
`world.setSafeArea && ...`): the uncovered rectangle is treated as a screen of its own: its aspect picks the portrait rules, the lens widens by
`canvasHeight / safeHeight` (max 80 deg, then the camera backs off) and the view shifts so the section's subject (the egg, the pet, the outfits,
the ranch, the collection) sits at the centre of the rectangle. Landscape without a safe area is unchanged. `stats().subject` gives the subject's
screen position (the smoke test checks it is within 3 px of the safe centre at 375x812 and 390x844 for all 8 sections).
Portrait posters (`N-portrait.webp`) are rendered with the panel over the top 36 % (`safeArea` in `posters/manifest.json`).

### Closing scene (site footer)

`setFooter(true)` shows the stone plaza of the meadow at night (`FOOTER_KEY`, `FOOTER_TOD` in `src/story.js`), lanterns lit, stars, no clouds, fireflies,
and the crew of `FOOTER_CREW` (catalog: Biscuit with its crown + Mochi, Pip, Quack, Nibbles) strolling, pausing and wiggling (`createWander` in
`src/footer-motion.js`: pure, seeded, node-tested: stays on the plaza, keeps apart, walks and rests). The crew are the collection's own files
(no extra model; they keep their Walk clip, ~2 KB each). The safe area frames the plaza between the site's CTA card and its links.
The crew is built lazily by `loadFooter()` (the site calls it once the visitor has scrolled past half of the page, in idle time, and keeps the footer's poster still until it resolves true; `setFooter(true)` calls it too if nobody did). The pet files are the same ones the collection loads, so the downloads are shared.

### Footer runner (separate canvas, kept for the demo; the site no longer uses it)

```js
import {createFooterRunner} from './world/footer.js';
const foot = createFooterRunner(canvas, {quality, reducedMotion});   // {ready, start(), stop(), pointer(x, y), resize(), dispose(), stats()}
new IntersectionObserver(([e]) => e.isIntersecting ? foot.start() : foot.stop()).observe(canvas);
```
The home page's pet (Biscuit, wearing its crown, same fitted accessories) trots, hops, chases a firefly and turns back in front of a dusk ranch
silhouette. It also pauses itself while the tab is hidden. Reduced motion = one static frame.

### Paths
`world/` expects the site's vendored three.js at `../vendor/three/three.bundle.min.js` (see `src/three.js`, the only place that knows it).
The bundle is the game's tree-shaken r187: only its exports may be used (a test checks it). `tools/serve.mjs` falls back to the game's copy
while `fluffstead-site/vendor/three/` does not exist yet.

## Run

    node world/tools/serve.mjs            # http://127.0.0.1:8799/world/demo.html  (slider = progress, stats overlay, Outfit / Music / Footer)
    node world/tests/run.mjs              # node tests: contract, story maths, budgets, the game's music tests (unchanged copy)
    node world/tests/smoke.mjs            # headless Chrome, real WebGL: 375x812 + 1440x900, reduced motion, WebGL disabled, footer
    node world/tools/build-assets.mjs     # re-copy + optimise the game models listed in src/catalog.js -> assets/ + manifest.json
    node world/tools/posters.mjs          # 16 poster stills + 2 closing-scene stills (+ CONTACT.png, manifest.json) under the 120 KB cap (--footer-only: just the 2)
    node world/tools/facecheck.mjs <dir>  # close-ups of the dressed pet (every outfit) and of the biped species
    node world/tools/fitcheck.mjs         # how far each hat / pair of glasses was moved to sit on the head (cm) and the residual

## Budgets (measured 2026-12-18, headless Chrome on Intel UHD Graphics, see tests)

| | budget | measured |
|---|---|---|
| 3D assets (63 glb, game models, unused clips stripped) | <= 4 MB | 3.33 MB |
| draw calls per frame, shadow pass included | <= 150 | 53-99 (worst: section 7) |
| triangles per frame, shadow pass included | <= 120k | 71k-115k (worst: section 7, high) |
| poster stills (WebP) | < 120 KB each | see posters/manifest.json |
| footer scene | <= 30 calls, <= 400 KB extra | 9 calls, 107 KB (pet + hat already cached by the home) |
| closing scene (setFooter) | scene budgets above | 82-90 calls, ~85-89k triangles (high), +8 KB of Walk clips, 2 stills 90 KB |
| frame cost (headless, dpr 1) | 60 fps goal on a mid phone | ~2-3 ms CPU per frame; a real phone test is the owner's |

Quality tiers: `low` = dpr 1, no MSAA, no shadow map (contact shadows), 30 fps cap; `medium` = dpr 1.5, 1024 shadow map refreshed every 2nd frame;
`high` = dpr 2, 2048 shadow map every frame. The site can pick `low` after its speed check (`src/js/guard.js`).

## Face check (accessories, "moustache" marks)

Checked in three.js with `tools/facecheck.mjs` (cat, dog, fox, bunny, pig close-ups + the dressed cat in every outfit): no dark marks under the
nose. Accessories are seated by `Pet.fit()` in `src/actors.js`, measured on the posed skinned mesh, stored in socket space (they follow the head
in every clip): ring hats rest on the skull with a ~0.6 cm gap, solid hats are worn (skull 10 % inside), glasses sit ~0.6 cm in front of the eyes.
Corrections applied to Biscuit (cm): crown -2.9, flower -2.0, blossom crown -4.7, straw hat -2.2, round specs +1.9 forward (`fitcheck.mjs`).
`FACE_FIX` in `src/actors.js` overrides a species / slot by hand if a future model needs it.

## Files
`world.js` (module), `footer.js`, `src/` (story = plan + camera + time of day as pure data, scene, actors, models, materials, catalog),
`audio/music.js` (copied from the game, its tests in `tests/music.test.mjs` unchanged), `assets/`, `posters/`, `tools/`, `tests/`, `demo.html`.
