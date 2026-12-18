// Scroll story helpers: which beat is in view, and how far through the home page we are.
// Contract with the world: progress p runs 0..1 over the whole story. Beat i is centred at p = i / (n - 1)
// because every beat has the same height (see .beat in site.css).
export function clamp(v, a = 0, b = 1) { return Math.min(b, Math.max(a, v)); }

export function progressOf(storyTop, storyHeight, viewport, scrollY) {
  const span = storyHeight - viewport;
  return span <= 0 ? 0 : clamp((scrollY - storyTop) / span);
}

/** Index of the growth stage (0..3) to highlight for the "raise" beat at progress p, with n beats. */
export function stageIndex(p, n, beat = 2) {
  const x = p * (n - 1) - (beat - 0.5); // 0 at the start of the beat, 1 at its end
  return clamp(Math.floor(x * 4), 0, 3);
}

/**
 * Free region for the 3D subject, as the CSS px covered on each edge: the header plus the current beat's text panel.
 * m = the panel's resting box inside its beat {t, l, w, h} (offsetTop/Left/Width/Height, stable while scrolling) or null.
 * Wide screens with a side panel report left or right; narrow screens report top (panel in the upper half) or bottom.
 */
export function safeArea(m, vw, vh, headerH) {
  const out = { top: headerH, bottom: 0, left: 0, right: 0 };
  if (m) {
    if (vw >= 860 && m.w < vw * 0.6) {
      if (m.l + m.w / 2 < vw / 2) out.left = Math.min(vw, m.l + m.w); else out.right = Math.min(vw, vw - m.l);
    } else if (m.t + m.h / 2 < vh / 2) out.top = Math.max(headerH, Math.min(vh, m.t + m.h));
    else out.bottom = Math.max(0, Math.min(vh, vh - m.t));
  }
  for (const k in out) out[k] = Math.round(out[k]);
  return out;
}

export function createStory({ story, beats, onProgress, onSection }) {
  let top = 0, height = 0, vh = 0, queued = false, current = -1, alive = true;
  const measure = () => {
    const r = story.getBoundingClientRect();
    top = r.top + window.scrollY; height = r.height; vh = window.innerHeight;
  };
  const tick = () => {
    queued = false;
    if (!alive) return;
    onProgress(progressOf(top, height, vh, window.scrollY));
  };
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(tick); } };
  const onResize = () => { measure(); onScroll(); };

  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) {
        const i = beats.indexOf(e.target);
        if (i !== current) { current = i; onSection(i); }
      }
    }
  }, { rootMargin: '-45% 0px -45% 0px', threshold: 0 });
  beats.forEach(b => io.observe(b));

  measure();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  onScroll();
  return {
    remeasure: onResize,
    dispose() { alive = false; io.disconnect(); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize); },
  };
}
