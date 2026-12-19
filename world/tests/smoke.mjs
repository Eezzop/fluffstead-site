#!/usr/bin/env node
// Headless-Chrome smoke test of the world module (real WebGL, see tools/cdp.mjs). Checks:
//  - live path at 375x812 and 1440x900 (medium + high): ready resolves, every section still is non-blank, draw calls <= 150 and
//    triangles <= 120k per frame (shadow pass included), the console stays clean, live frame rate is reported;
//  - reduced motion: ready resolves, nothing animates on its own (two samples 0.7 s apart are identical);
//  - WebGL disabled (--disable-webgl): ready REJECTS with a clear error and nothing is thrown at the page;
//  - closing scene (setFooter): 5 pets, non-blank, within the scene budgets, plaza centred in the safe area, setActive pauses/resumes;
//  - footer runner (footer.js, kept for the demo): ready resolves, non-blank, <= 30 draw calls, start/stop work.
// Usage: node world/tests/smoke.mjs [--quick]   (exit code 1 on any failure; ~6 min full, ~3 min quick). Prints the measured numbers.
import {withPage} from '../tools/shoot.mjs';

const BUDGET = {calls: 150, tris: 120000, footerCalls: 30};
let fail = 0; const ok = (c, msg) => { console.log(`  ${c ? '✓' : '✗'} ${msg}`); if(!c) fail++; };
const nonBlank = p => p && p.sd > 6 && p.colours > 40;

async function run(mode, w, h, {q = 'medium', extra = [], port = 8790, cdp = 9350, query = ''} = {}){
  return withPage({q, w, h, extra, port, cdpPort: cdp, page: `world/tests/smoke.html?mode=${mode}${query}`}, async (b, logs) => {
    let r = null;
    for(let i = 0; i < 120 && !r; i++){ try{ r = await b.ev('window.result'); }catch(_){ await b.sleep(250); } }
    return {r, logs: logs.filter(l => !/^(log|debug|info):/.test(l))};
  });
}

let i = 0;
const QUICK = process.argv.includes('--quick');   // --quick: one live run (375x812 medium) instead of 4
for(const [w, h] of QUICK ? [[375, 812]] : [[375, 812], [1440, 900]]) for(const q of QUICK ? ['medium'] : ['medium', 'high']){
  const {r, logs} = await run('live', w, h, {q, port: 8790 + i, cdp: 9350 + i++});
  console.log(`live ${w}x${h} ${q}`);
  ok(r && r.ready, 'ready resolves' + (r && r.error ? ' (' + r.error + ')' : ''));
  if(r && r.sections){
    ok(r.sections.every(nonBlank), 'all 8 section stills are non-blank: ' + r.sections.map(x => x.sd).join(' '));
    const mc = Math.max(...r.sections.map(x => x.calls)), mt = Math.max(...r.sections.map(x => x.tris));
    ok(mc <= BUDGET.calls, `max draw calls ${mc} <= ${BUDGET.calls}`); ok(mt <= BUDGET.tris, `max triangles ${mt} <= ${BUDGET.tris}`);
    console.log(`    per section calls: ${r.sections.map(x => x.calls).join(' ')} | tris: ${r.sections.map(x => x.tris).join(' ')}`);
    console.log(`    live: ${r.liveFps} fps in headless Chrome, frame cpu ${r.stats && r.stats.cpuMs} ms, dpr ${r.stats && r.stats.pixelRatio}`);
    ok(r.musicApi, 'onMusicChange returns an unsubscribe function'); ok(r.disposed, 'dispose() runs');
  }
  ok(logs.length === 0, 'console clean' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
for(const [w, h, top, bottom] of [[375, 812, .36, 0], [390, 844, .05, .42]]){
  const {r, logs} = await run('live', w, h, {port: 8794, cdp: 9354, query: `&safeTop=${top}&safeBottom=${bottom}`});
  console.log(`safe area ${w}x${h} (panel ${top ? 'top ' + top * 100 + '%' : ''}${bottom ? ' bottom ' + bottom * 100 + '%' : ''})`);
  ok(r && r.safe && r.safe.every(x => Math.abs(x.dx) <= 3 && Math.abs(x.dy) <= 3), 'every section subject is centred in the safe area: ' + (r && r.safe && r.safe.map(x => `${x.dx},${x.dy}`).join(' ')));
  ok(r && r.safe && r.safe.every(nonBlank), 'non-blank');
  ok(logs.length === 0, 'console clean' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
{
  const {r, logs} = await run('reduced', 1440, 900, {port: 8796, cdp: 9356});
  console.log('reduced motion 1440x900');
  ok(r && r.ready, 'ready resolves'); ok(r && r.sections && r.sections.every(nonBlank), 'stills non-blank'); ok(r && r.static, 'nothing animates on its own (no frame in 0.7 s)'); ok(r && r.onDemand, 'setSection renders exactly one frame on demand');
  ok(logs.length === 0, 'console clean' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
{
  const {r, logs} = await run('live', 1440, 900, {port: 8797, cdp: 9357, extra: ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis']});
  console.log('WebGL disabled');
  ok(r && r.ready === false && /WebGL/i.test(r.error || ''), 'ready rejects with a WebGL error: ' + (r && r.error));
  ok(logs.length === 0, 'console clean (no uncaught rejection)' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
for(const [w, h, top, bottom] of [[375, 812, .28, .36], [1440, 900, .3, .2]]){
  const {r, logs} = await run('closing', w, h, {port: 8799, cdp: 9359, query: `&safeTop=${top}&safeBottom=${bottom}`});
  console.log(`closing scene ${w}x${h}`);
  ok(r && r.crewBefore === 0 && r.loaded === true, 'the crew is built on loadFooter(), not before (lazy): ' + (r && r.crewBefore) + ' -> loaded ' + (r && r.loaded));
  ok(r && !r.error && r.footer && r.crew === 5, 'setFooter(true) shows the plaza with 5 pets' + (r && r.error ? ' (' + r.error + ')' : ''));
  ok(r && nonBlank(r.pixels), 'non-blank: sd ' + (r && r.pixels && r.pixels.sd));
  ok(r && r.calls <= BUDGET.calls && r.tris <= BUDGET.tris, `draw calls ${r && r.calls} <= ${BUDGET.calls}, triangles ${r && r.tris} <= ${BUDGET.tris}`);
  const cy = top * h + (h - top * h - bottom * h) / 2;
  ok(r && r.subject && Math.abs(r.subject.x - w / 2) <= 3 && Math.abs(r.subject.y - cy) <= 3, `plaza centred between the card and the links (${r && r.subject && r.subject.x},${r && r.subject && r.subject.y} vs ${w / 2},${Math.round(cy)})`);
  ok(r && r.paused && r.resumed, `setActive(false) stops the loop, setActive(true) resumes it (paused ${r && r.paused}, resumed ${r && r.resumed})`);
  ok(r && r.back, 'setFooter(false) returns to the story');
  ok(logs.length === 0, 'console clean' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
for(const [w, h] of [[375, 160], [1440, 220]]){
  const {r, logs} = await run('footer', w, h, {port: 8798, cdp: 9358});
  console.log(`footer ${w}x${h}`);
  ok(r && !r.error, 'ready resolves' + (r && r.error ? ' (' + r.error + ')' : ''));
  ok(r && nonBlank(r.pixels), 'non-blank: sd ' + (r && r.pixels && r.pixels.sd));
  ok(r && r.stats && r.stats.calls <= BUDGET.footerCalls, `draw calls ${r && r.stats && r.stats.calls} <= ${BUDGET.footerCalls}`);
  ok(r && r.running && r.restarted, 'start/stop work');
  ok(logs.length === 0, 'console clean' + (logs.length ? ': ' + logs.slice(0, 3).join(' | ') : ''));
}
console.log(fail ? `\nsmoke: ${fail} FAILED` : '\nsmoke: all passed');
process.exitCode = fail ? 1 : 0;
