// Procedural kitchen and atelier, copied from the game (idle-game/world3d/buildings.js: the game has no glb for these two yet, it draws these).
// One merged geometry each (1 draw call) + a small window mesh on the shared GLOW material whose colour follows the time of day.
import * as THREE from './three.js';
import {lambert} from './materials.js';
import {Builder, box, cyl, gable, ico} from './geo.js';

export const GLOW_MAT = new THREE.MeshBasicMaterial({color: '#9fb7c4'});
const PAL = {wood: '#d9b88f', woodDark: '#b8936a', sage: '#8fb996'};
const WOOD = PAL.wood, WOODD = PAL.woodDark, CREAM = '#f6ead5', SAGE = PAL.sage, STONE = '#c9c2b2';
function two(parts, glowParts){
  const g = new THREE.Group();
  const m = new THREE.Mesh(parts, lambert()); m.castShadow = true; m.receiveShadow = true; m.name = 'body'; g.add(m);
  if(glowParts){ const w = new THREE.Mesh(glowParts, GLOW_MAT); w.name = 'glow'; g.add(w); }
  return g;
}
const plain = (c) => ({c, ao: 0, jitter: .02});
/** Kitchen (placeholder until a real model exists): a cream cottage with a sage roof, a stone chimney, an open hatch with a pot on the sill and a big pot by the door. */
function kitchen(W){
  const b = new Builder(111), g = new Builder(112), s = W / 2.2;
  b.add(box(2.0, .12, 1.7), {p: [0, .06, 0], c: STONE, aoH: .2, ao: .1});
  b.add(box(1.85, 1.2, 1.5), {p: [0, .72, 0], c: '#f3e2c4', aoH: 1.3, ao: .3});
  b.add(gable(2.2, .9, 1.85), {p: [0, 1.32, 0], c: SAGE, ao: .08, aoH: 2.3});
  b.add(box(.34, .8, .34), {p: [.62, 1.95, -.3], c: STONE, ao: .2, aoH: 2.4}); b.add(box(.42, .08, .42), {p: [.62, 2.38, -.3], c: '#a79f90', ao: 0});
  b.add(box(.46, .9, .06), {p: [-.55, .57, .77], c: '#a98062', ao: .1, aoH: 1}); b.add(box(.56, .06, .1), {p: [-.55, 1.04, .78], c: CREAM, ao: 0});
  b.add(box(.78, .5, .05), {p: [.45, .82, .77], c: WOODD, ao: 0}); b.add(box(.9, .06, .2), {p: [.45, .56, .85], c: WOOD, ao: .1, aoH: .6});   // service hatch + sill
  b.add(cyl(.12, .1, .12, 8), {p: [.62, .66, .86], c: '#76808d', ao: .1, aoH: .2});                                                     // small pot on the sill
  b.add(cyl(.3, .26, .36, 10), {p: [1.18, .3, .55], c: '#76808d', jitter: .03, aoH: .5, ao: .3}); b.add(cyl(.24, .24, .03, 10), {p: [1.18, .49, .55], c: '#e8bd68', ao: 0});   // big pot
  b.add(box(.06, .5, .06), {p: [-1.0, .85, .9], c: WOODD, ao: 0}); b.add(box(.4, .26, .04), {p: [-1.0, 1.15, .92], c: '#f1dbb8', ao: 0}); b.add(cyl(.07, .07, .03, 8), {p: [-1.0, 1.15, .95], r: [Math.PI / 2, 0, 0], c: '#76808d', ao: 0});   // pot sign
  g.add(box(.62, .34, .05), {p: [.45, .82, .8], ...plain('#fff')});
  g.add(box(.26, .3, .05), {p: [-.55, 1.0, .8], ...plain('#fff')});
  const grp = two(b.build(), g.build()); grp.scale.setScalar(s); return grp;
}
/** Atelier (placeholder until a real model exists): a cream cottage with a lilac roof, a big spool of red thread on the gable, a bolt of cloth and a tailor's dummy by the door. */
function atelier(W){
  const b = new Builder(121), g = new Builder(122), s = W / 2.2;
  b.add(box(2.0, .12, 1.7), {p: [0, .06, 0], c: STONE, aoH: .2, ao: .1});
  b.add(box(1.85, 1.15, 1.5), {p: [0, .7, 0], c: '#f4e4d2', aoH: 1.3, ao: .3});
  b.add(gable(2.2, .95, 1.85), {p: [0, 1.28, 0], c: '#c3aae6', ao: .08, aoH: 2.3});
  b.add(box(.46, .9, .06), {p: [-.55, .57, .77], c: '#a98062', ao: .1, aoH: 1}); b.add(box(.56, .06, .1), {p: [-.55, 1.04, .78], c: CREAM, ao: 0});
  b.add(box(.78, .5, .05), {p: [.45, .82, .77], c: WOODD, ao: 0}); b.add(box(.9, .06, .2), {p: [.45, .56, .85], c: WOOD, ao: .1, aoH: .6});   // shop window + sill
  for(const [i, c] of ['#e8706a', '#8fbdd1', '#f6d27a'].entries()) b.add(box(.2, .12, .12), {p: [.18 + i * .22, .64, .85], c, ao: 0});                // folded cloth on the sill
  b.add(cyl(.2, .2, .08, 10), {p: [0, 2.12, .55], r: [Math.PI / 2, 0, 0], c: '#e8d2a8', ao: 0}); b.add(cyl(.2, .2, .08, 10), {p: [0, 2.12, .73], r: [Math.PI / 2, 0, 0], c: '#e8d2a8', ao: 0});
  b.add(cyl(.15, .15, .2, 10), {p: [0, 2.12, .64], r: [Math.PI / 2, 0, 0], c: '#e8706a', ao: 0, jitter: .06});                                         // the spool on the gable
  b.add(box(.04, .5, .04), {p: [0, 1.82, .64], c: WOODD, ao: 0});
  b.add(cyl(.05, .09, .5, 6), {p: [-1.2, .5, .85], c: '#e8967c', ao: .15, aoH: .8}); b.add(ico(.1, 1), {p: [-1.2, .86, .85], c: '#f2c9a8', ao: 0}); b.add(box(.04, .36, .04), {p: [-1.2, .18, .85], c: WOODD, ao: 0});   // tailor's dummy
  g.add(box(.62, .34, .05), {p: [.45, .82, .8], ...plain('#fff')});
  g.add(box(.26, .3, .05), {p: [-.55, 1.0, .8], ...plain('#fff')});
  const grp = two(b.build(), g.build()); grp.scale.setScalar(s); return grp;
}
/** @returns {THREE.Group} kitchen | atelier, footprint width W metres, origin = base centre, front = +Z. */
export function buildHouse(kind, W){ return (kind === 'atelier' ? atelier : kitchen)(W); }
