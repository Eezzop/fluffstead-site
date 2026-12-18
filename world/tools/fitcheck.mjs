#!/usr/bin/env node
// Accessory fit report: for every outfit worn by the dressed pet, the correction the world applied when seating the hat / glasses
// (cm, + = moved up / forward) and the residual after it (should be ~0). Visual check: tools/facecheck.mjs.
// Usage: node world/tools/fitcheck.mjs
import {withPage} from './shoot.mjs';
import {LOOKS} from '../src/catalog.js';

await withPage({q: 'high', w: 400, h: 400}, async (b, logs) => {
  await b.ev('window.boot');
  const rows = [];
  for(let o = 1; o < LOOKS.length; o++){
    rows.push(...await b.ev(`(async () => { await window.shot(3, ${o}); const p = world.debugScene().dress, r = [];
      for(const slot of ['hat', 'face']){ const a = p.acc[slot]; if(!a) continue; const applied = a.userData.fit, saved = a.position.clone(); const residual = p.fit(slot, a, a.userData.id); a.position.copy(saved);
        r.push({outfit: ${o}, slot, item: ${JSON.stringify(LOOKS.map(l => l))}[${o}][slot], appliedCm: applied, residualCm: residual}); }
      return r; })()`));
  }
  console.table(rows);
  if(logs.length) console.log(logs.join('\n'));
});
