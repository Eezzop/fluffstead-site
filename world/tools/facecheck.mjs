#!/usr/bin/env node
// Face check: close-ups of the dressed pet (every outfit, front + 3/4 + side) and of the biped species of the collection
// (cat, dog, fox, bunny, pig), rendered by the real module in headless Chrome. Look for dark "moustache" marks and for glasses / crowns
// that clip into the face or float away. Usage: node world/tools/facecheck.mjs <outDir>
import fs from 'node:fs';
import path from 'node:path';
import {withPage, shoot} from './shoot.mjs';
import {DRESS, gridPos, STEP} from '../src/story.js';
import {SPECIES, LOOKS} from '../src/catalog.js';

const out = path.resolve(process.argv[2] || 'facecheck'); fs.mkdirSync(out, {recursive: true});
const around = (cx, cy, cz, yaw, d = 1.9, h = .05) => ({pos: [cx + Math.sin(yaw) * d, cy + h + .25, cz + Math.cos(yaw) * d], tgt: [cx, cy + h, cz], fov: 26, lx: 0, py: 0});
const dressYaw = Math.atan2(1.6 - DRESS[0], 3.85 - DRESS[1]);
const jobs = [];
for(let o = 1; o < LOOKS.length; o++) for(const [k, a] of [['front', 0], ['34', .7], ['side', 1.35]]) jobs.push({name: `dress_o${o}_${k}`, s: 3, outfit: o, view: around(DRESS[0], .05 + .3, DRESS[1], dressYaw + a)});
for(const id of ['biscuit', 'waffles', 'ember', 'clover', 'truffle']){
  const i = SPECIES.findIndex(s => s.id === id), [x, z] = gridPos(i);
  for(const [k, a] of [['front', 0], ['34', .7]]) jobs.push({name: `col_${id}_${k}`, s: 6.65, view: around(x, 2 * STEP + .3, z, a, 1.25)});
}
await withPage({q: 'high', w: 640, h: 640}, async (b, logs) => {
  console.log('boot', await b.ev('window.boot'), await b.ev(`(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'n/a'; })()`));
  for(const j of jobs){ const {buf} = await shoot(b, j.s, 640, 640, {outfit: j.outfit, view: j.view}); fs.writeFileSync(path.join(out, j.name + '.png'), buf); }
  if(logs.length) console.log(logs.join('\n'));
});
console.log(`${jobs.length} close-ups in ${out}`);
