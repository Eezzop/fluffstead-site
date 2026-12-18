// Footer runner motion (pure, node-testable): the firefly the pet chases. The pet runs on x in [-pw, pw].
export const PATH_W = 2.6;
/** Firefly position [x, y, z] (metres) at time t (seconds); pw = half-width of the path actually on screen. */
export function footerMotion(t, pw = PATH_W){
  const fx = Math.sin(t * .37) * pw * .92 + Math.sin(t * 1.3) * .2, fy = .55 + Math.sin(t * 1.9) * .14 + Math.sin(t * .7) * .08, fz = Math.sin(t * .9) * .25;
  return {firefly: [fx, fy, fz]};
}

