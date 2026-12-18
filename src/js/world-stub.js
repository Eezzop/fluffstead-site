// Stand-in for fluffstead-site/world/ until the real 3D world lands.
// Same contract as world/: createWorld(canvas, {quality, reducedMotion}) -> {ready, setProgress, setSection, pointer, setMusic, resize, dispose}.
// It renders nothing and resolves ready at once. `stub: true` tells the page to keep the static posters.
export function createWorld() {
  return {
    stub: true,
    ready: Promise.resolve(),
    setProgress() {}, setSection() {}, pointer() {}, setMusic() {}, resize() {}, dispose() {},
  };
}
