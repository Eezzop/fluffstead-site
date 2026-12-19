// Slow-device guard and footer lazy trigger: pure logic (no DOM, no globals) so it is unit-tested in tests/build.test.mjs.
//
// The 3D world is switched off for a page load only when the machine is REALLY slow. A tab that was in the background, a one-off hitch
// (texture upload, shader compile, GC) or a throttled timer must not make the page fall back to still posters.
//   - frames are only sampled while the tab is visible (hidden: pause; visible again: restart the sample);
//   - the statistic is the MEDIAN frame time, not the average: a few long frames do not move it;
//   - frames longer than HITCH_MS are hitches caused by the page/tab (tab switch, devtools, resume) and are discarded, as long as they
//     are a minority (<= MAX_HITCH_SHARE of the sample). If most frames are that long, the device is slow and the verdict says so;
//   - a failing verdict is re-measured once after RETRY_MS before the world is given up (see main.js, which also tries once more later).

export const LIMIT_MS = 45;          // median frame time above this = slow device (about 22 fps; a healthy 60 Hz machine sits at 8-17 ms)
export const HITCH_MS = 250;         // a single frame longer than this is a hitch, not a speed measurement
export const WARMUP_FRAMES = 8;      // shader compiles and first uploads may hitch: not measured
export const SAMPLE_FRAMES = 40;     // measured frames per attempt (>= MIN_VALID even after dropping MAX_HITCH_SHARE of them)
export const MIN_VALID = 30;         // valid (non-hitch) frames needed for a verdict
export const MAX_HITCH_SHARE = 0.2;  // more hitches than this = every frame is slow, not a few hitches
export const RETRY_MS = 3000;        // idle time before the second measurement of a failing device
export const RECOVER_MS = 10000;     // later retry of a world that was switched off (when visible), also on the next return to the tab

export function median(values) {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y), n = a.length;
  if (!n) return NaN;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/**
 * Verdict for one sample of frame-to-frame times (ms).
 * -> { verdict: 'fast' | 'slow' | 'unknown', median, valid, hitches, total }
 * 'unknown' = too few valid frames to say (treated as "not slow" by the caller: no evidence, no penalty).
 */
export function judgeFrames(deltas, { limit = LIMIT_MS, hitch = HITCH_MS, minValid = MIN_VALID, maxHitchShare = MAX_HITCH_SHARE } = {}) {
  const all = deltas.filter(d => Number.isFinite(d) && d >= 0), total = all.length;
  const valid = all.filter(d => d <= hitch), hitches = total - valid.length;
  if (total >= 10 && hitches / total > maxHitchShare) return { verdict: 'slow', median: median(all), valid: valid.length, hitches, total };
  if (valid.length < minValid) return { verdict: 'unknown', median: median(valid), valid: valid.length, hitches, total };
  const m = median(valid);
  return { verdict: m > limit ? 'slow' : 'fast', median: m, valid: valid.length, hitches, total };
}

/**
 * Samples frame-to-frame times through env = { now(), raf(cb) -> handle, caf(handle), visible() -> bool, onVisibility(cb(visible)) -> off }.
 * Never counts frames of a hidden tab: a hidden tab stops the sample, the next visible moment restarts it from scratch.
 * Resolves with the SAMPLE_FRAMES deltas that follow the warm-up frames.
 */
export function measureFrames(env, { warmup = WARMUP_FRAMES, frames = SAMPLE_FRAMES } = {}) {
  return new Promise(resolve => {
    let n = 0, last = 0, out = [], handle = null, running = false, off = null;
    const stop = () => { running = false; if (handle != null) env.caf(handle); handle = null; };
    const step = now => {
      handle = null;
      if (!running) return;
      if (!env.visible()) { stop(); return; }
      if (n >= 0) out.push(now - last);
      last = now;
      if (++n >= frames) { stop(); off?.(); resolve(out); } else handle = env.raf(step);
    };
    const begin = () => { if (running) return; n = -warmup; out = []; last = env.now(); running = true; handle = env.raf(step); };
    off = env.onVisibility(vis => { if (vis) begin(); else stop(); });
    if (env.visible()) begin();
  });
}

/**
 * Measures and decides. env adds sleep(ms) -> Promise. A slow first verdict is measured once more after RETRY_MS (the page is idle then:
 * fonts, consent banner and first uploads are done); the world is declared slow only if both attempts say so.
 * -> { slow: bool, result: last judgeFrames result, attempts: [results] }
 */
export async function decideSpeed(env, { retryMs = RETRY_MS, ...opts } = {}) {
  const attempts = [judgeFrames(await measureFrames(env, opts))];
  if (attempts[0].verdict === 'slow') {
    await env.sleep(retryMs);
    attempts.push(judgeFrames(await measureFrames(env, opts)));
  }
  const result = attempts[attempts.length - 1];
  return { slow: result.verdict === 'slow', result, attempts };
}

/** Console text for a slow verdict: the statistic used, how many frames, how many attempts. */
export function describeSlow({ result, attempts }) {
  return `slow device (median ${Math.round(result.median)} ms per frame, limit ${LIMIT_MS} ms; ${result.valid} valid frames of ${result.total}, ${result.hitches} hitches, ${attempts.length} measurement${attempts.length > 1 ? 's' : ''})`;
}

/**
 * Footer lazy loading: true once the visitor has scrolled past `ratio` of the scrollable distance of the page (a page that does not
 * scroll counts as "there": the footer is on screen).
 */
export function pastScrollRatio(scrollY, docHeight, viewHeight, ratio = 0.5) {
  const span = docHeight - viewHeight;
  return span <= 0 ? true : scrollY >= span * ratio;
}
