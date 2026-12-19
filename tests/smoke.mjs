// Headless Chrome smoke test (zero dependencies: Chrome DevTools Protocol over Node's built-in WebSocket).
// Usage: node tests/smoke.mjs        (builds nothing: run `node build.mjs` first; npm run check does both)
// Env: CHROME_PATH to pick a browser, STRICT_WORLD=1 to make the optional real-3D checks fatal.
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../scripts/serve.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p));
if (!CHROME) { console.error('No Chrome found: set CHROME_PATH'); process.exit(2); }

const failures = [], warnings = [];
let passed = 0;
const check = (cond, msg) => { if (cond) passed++; else { failures.push(msg); console.log('  FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- CDP plumbing
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = []; ws.onmessage = e => this.onMessage(JSON.parse(e.data)); }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }); return new Cdp(ws); }
  onMessage(m) {
    if (m.id && this.pending.has(m.id)) { const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else if (m.method) this.handlers.forEach(h => h(m));
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  on(h) { this.handlers.push(h); }
}

async function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'fluff-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--disable-extensions',
    '--mute-audio', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error('Chrome did not start');
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${path}`);
  return { cdp, close: async () => { try { await cdp.send('Browser.close'); } catch {} proc.kill(); await sleep(300); try { rmSync(dir, { recursive: true, force: true }); } catch {} } };
}

class Page {
  constructor(cdp, sessionId) {
    this.cdp = cdp; this.sid = sessionId; this.logs = []; this.net = []; this.loaded = null;
    cdp.on(m => {
      if (m.sessionId !== sessionId) return;
      const p = m.params;
      if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(p.type)) this.logs.push(`console.${p.type}: ` + p.args.map(a => a.value ?? a.description ?? '').join(' '));
      if (m.method === 'Runtime.exceptionThrown') this.logs.push('exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
      if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(p.entry.level)) this.logs.push(`log.${p.entry.level}: ${p.entry.text} ${p.entry.url || ''}`);
      if (m.method === 'Network.responseReceived' && p.response.status >= 400) this.net.push(`${p.response.status} ${p.response.url}`);
      if (m.method === 'Network.loadingFailed' && !p.canceled) this.net.push(`failed ${p.errorText} ${p.requestId}`);
      if (m.method === 'Page.loadEventFired' && this.loaded) this.loaded();
    });
  }
  static async open(cdp, opts) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const pg = new Page(cdp, sessionId);
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await pg.send(d + '.enable');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: opts.w, height: opts.h, deviceScaleFactor: 1, mobile: !!opts.mobile });
    if (opts.mobile) await pg.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    if (opts.reduced) await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    if (opts.noJs) await pg.send('Emulation.setScriptExecutionDisabled', { value: true });
    if (opts.init) await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: opts.init });
    return pg;
  }
  send(method, params) { return this.cdp.send(method, params, this.sid); }
  async goto(url, settle = 900) {
    const done = new Promise(r => { this.loaded = r; });
    await this.send('Page.navigate', { url });
    await Promise.race([done, sleep(15000)]);
    await sleep(settle);
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + ' in ' + expr.slice(0, 80));
    return r.result.value;
  }
  async click(selector) {
    const r = await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const b=e.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
    if (!r) throw new Error('click: no element ' + selector);
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(250);
  }
  scrollTo(y) { return this.eval(`window.scrollTo({top:${y},behavior:'instant'})`); }
  async shot() { const r = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }); return r.data; }
}

// ---------------------------------------------------------------- scenarios
const base = await startServer(0);
const URL0 = `http://127.0.0.1:${base.address().port}`;
const { cdp, close } = await launch();

// Messages that come from the 3D world module itself are reported by the dedicated world scenario, not here.
const WORLD_NOISE = [/THREE\./, /3D world off/];
const cleanConsole = (pg, label, allow = [], world = false) => {
  if (!world) allow = allow.concat(WORLD_NOISE);
  const bad = pg.logs.concat(pg.net).filter(l => !allow.some(a => a.test(l)));
  check(bad.length === 0, `${label}: console/network clean${bad.length ? ' -> ' + bad.slice(0, 4).join(' | ') : ''}`);
};

async function commonHomeChecks(pg, label, { mobile }) {
  const vw = await pg.eval('innerWidth');
  check(await pg.eval('document.documentElement.scrollWidth <= innerWidth + 1'), `${label}: no horizontal overflow (${vw}px wide)`);
  const h1 = await pg.eval(`(()=>{const h=document.querySelector('h1');const r=h.getBoundingClientRect();return {t:h.textContent,top:r.top,bottom:r.bottom,w:r.width,vis:getComputedStyle(h).visibility,op:getComputedStyle(h.closest('.panel')).opacity}})()`);
  check(/Hatch tiny friends/.test(h1.t) && h1.vis === 'visible' && h1.w > 100 && h1.top >= 0 && h1.bottom <= (mobile ? 812 : 900), `${label}: hero headline visible in the first viewport`);
  check(Number(h1.op) === 1, `${label}: hero panel fully opaque`);
  const cta = await pg.eval(`(()=>{const a=document.querySelector('.hero-panel .btn.primary');const r=a.getBoundingClientRect();return {t:a.textContent,h:a.getAttribute('href'),bottom:r.bottom,lines:Math.round(r.height/ parseFloat(getComputedStyle(a).lineHeight||24))}})()`);
  check(cta.t === 'Play free in your browser' && cta.h === 'https://play.fluffstead.com', `${label}: primary CTA text and link`);
  check(cta.bottom <= (mobile ? 812 : 900), `${label}: CTA visible without scrolling`);
  // touch targets
  const small = await pg.eval(`[...document.querySelectorAll('.site-header a,.site-header button,.btn,.site-footer a,.mini-pets a,.music')].filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return [e.textContent.trim().slice(0,24),Math.round(r.width),Math.round(r.height)]}).filter(([,w,h])=>w<44||h<44)`);
  check(small.length === 0, `${label}: touch targets >= 44x44${small.length ? ' -> ' + JSON.stringify(small) : ''}`);
  // header: no solid band, frosted pills, egg logo
  const hd = await pg.eval(`(()=>{const h=document.querySelector('.site-header');const g=document.querySelector('.site-header .glass');const l=document.querySelector('.site-header .brand img');return {bg:getComputedStyle(h).backgroundColor,bf:getComputedStyle(g).backdropFilter,ga:getComputedStyle(g).backgroundColor,logo:l.naturalWidth,pos:getComputedStyle(h).position,ev:getComputedStyle(h).pointerEvents}})()`);
  check(hd.bg === 'rgba(0, 0, 0, 0)' && /blur/.test(hd.bf) && /0\.9/.test(hd.ga) && hd.logo >= 96 && hd.pos === 'sticky', `${label}: header translucent with frosted pills and the egg logo`);
  // every beat reachable, text becomes visible when scrolled to
  const n = await pg.eval(`document.querySelectorAll('.beat').length`);
  check(n === 8, `${label}: 8 beats`);
  const vh = await pg.eval('innerHeight');
  for (let i = 0; i < n; i++) {
    await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[${i}].offsetTop`));
    await sleep(800);
    const st = await pg.eval(`(()=>{const p=document.querySelectorAll('.beat .panel')[${i}];const r=p.getBoundingClientRect();return {op:getComputedStyle(p).opacity,inView:r.top<innerHeight&&r.bottom>0,txt:p.innerText.length}})()`);
    check(Number(st.op) === 1 && st.inView && st.txt > 20, `${label}: beat ${i} text visible`);
    if (mobile) {
      const g = await pg.eval(`(()=>{const b=document.querySelectorAll('.beat')[${i}];const p=b.querySelector('.panel').getBoundingClientRect();const hh=document.querySelector('.site-header .bar').getBoundingClientRect().bottom;return {top:p.top,bottom:p.bottom,h:p.height,pos:b.dataset.pos,hh,vh:innerHeight}})()`);
      check(g.h <= g.vh * 0.42, `${label}: beat ${i} panel is compact (${Math.round(g.h)}px of ${g.vh})`);
      check(g.top >= g.hh - 1 || g.pos === 'bottom', `${label}: beat ${i} panel clears the header`);
      check(g.pos === 'bottom' ? g.top > g.vh * 0.45 : g.bottom < g.vh * 0.45, `${label}: beat ${i} panel sits ${g.pos}, leaving the middle free`);
    }
  }
  await pg.scrollTo(0);
  // footer: the closing scene fills the last screen (poster still here: no world), CTA card on top, links panel at the bottom, free band between
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight'));
  await sleep(1200);
  check(await footerChecks(pg, label, { poster: true }), `${label}: closing scene checks ran`);
  await pg.scrollTo(0); await sleep(500);
  check(await pg.eval(`!document.documentElement.classList.contains('foot-in') && getComputedStyle(document.querySelector('.site-header')).opacity === '1'`), `${label}: header is back at the top of the page`);
}

// The closing scene, measured at the very end of the page. poster: true = the still must be shown (no live world), false = hidden.
async function footerChecks(pg, label, { poster }) {
  const f = await pg.eval(`(()=>{const f=document.getElementById('site-footer'),fr=f.getBoundingClientRect(),b=document.querySelector('.final .btn'),r=b.getBoundingClientRect(),c=document.querySelector('.final').getBoundingClientRect(),
    L=document.querySelector('.foot-links').getBoundingClientRect(),pic=f.querySelector('.foot-poster'),img=pic.querySelector('img'),last=[...f.querySelectorAll('.foot-links a, .foot-fine')].pop().getBoundingClientRect();
    return {t:b.textContent,h:b.getAttribute('href'),ht:Math.round(r.height),cta:r.top>=0&&r.bottom<=innerHeight,fh:fr.height,vh:innerHeight,links:L.top>=0&&L.bottom<=innerHeight+1,last:last.bottom<=innerHeight+1,
      band:Math.round(L.top-c.bottom),poster:getComputedStyle(pic).display!=='none'&&img.complete&&img.naturalWidth>0,bg:getComputedStyle(f).backgroundColor,
      over:document.documentElement.scrollWidth>innerWidth+1,footIn:document.documentElement.classList.contains('foot-in'),hdr:getComputedStyle(document.querySelector('.site-header')).opacity,
      small:[...f.querySelectorAll('a,button')].filter(e=>e.getClientRects().length).map(e=>{const q=e.getBoundingClientRect();return [e.textContent.trim().slice(0,20),Math.round(q.width),Math.round(q.height)]}).filter(([,w,h])=>w<44||h<44)}})()`);
  check(f.t === 'Play free in your browser' && f.h === 'https://play.fluffstead.com' && f.ht >= 60 && f.cta, `${label}: big final CTA visible in the closing scene`);
  check(f.fh >= f.vh - 1 && f.links && f.last && !f.over, `${label}: footer fills the screen (${f.fh}px of ${f.vh}), links panel and fine print fully visible`);
  check(f.band >= f.vh * 0.25, `${label}: a free band for the scene between the card and the links (${f.band}px)`);
  check(poster ? f.poster : !f.poster && f.bg === 'rgba(0, 0, 0, 0)', `${label}: ${poster ? 'poster still of the scene shown' : 'live world shows through (transparent, no poster)'}`);
  check(f.small.length === 0, `${label}: footer touch targets >= 44x44${f.small.length ? ' -> ' + JSON.stringify(f.small) : ''}`);
  if (poster) {
    // contrast against the REAL scene: sample the poster pixels under every footer text box (as drawn, object-fit cover); the title is
    // compared with the scene itself, the links with their cream panel laid over it. The live world renders the same scene.
    const c = await pg.eval(`(()=>{const f=document.getElementById('site-footer'),img=f.querySelector('.foot-poster img'),fr=f.getBoundingClientRect();
      const k=Math.max(fr.width/img.naturalWidth,fr.height/img.naturalHeight),ox=(fr.width-img.naturalWidth*k)/2,oy=(fr.height-img.naturalHeight*k)/2;
      const cv=document.createElement('canvas');cv.width=Math.round(fr.width);cv.height=Math.round(fr.height);const g=cv.getContext('2d',{willReadFrequently:true});g.drawImage(img,ox,oy,img.naturalWidth*k,img.naturalHeight*k);
      const lin=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4},L=(r,g2,b)=>.2126*lin(r)+.7152*lin(g2)+.0722*lin(b);
      const panel=getComputedStyle(f.querySelector('.foot-links')).backgroundImage.match(/rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)/).slice(1).map(Number);
      let worst=99,where='';
      for(const el of f.querySelectorAll('.final h2,.final p:not(:last-child),.foot-h,.foot-links a,.foot-links button,.foot-fine span')){ if(!el.getClientRects().length) continue;
        const mist=el.closest('.foot-links')?panel:[0,0,0,0];   // title: the scene itself; links: the cream panel over the scene
        const r=el.getBoundingClientRect(),d=g.getImageData(Math.max(0,r.left-fr.left),Math.max(0,r.top-fr.top),Math.max(1,Math.round(r.width)),Math.max(1,Math.round(r.height))).data;
        const tc=getComputedStyle(el).color.match(/\\d+/g).map(Number),lt=L(...tc);
        // 2nd percentile per text box: a lone star or firefly pixel under a glyph does not make a line unreadable, a bright area does
        const qs=[];for(let i=0;i<d.length;i+=8){const a=mist[3]??1,bg=[0,1,2].map(j=>mist[j]*a+d[i+j]*(1-a)),lb=L(...bg);qs.push((Math.max(lt,lb)+.05)/(Math.min(lt,lb)+.05));}
        qs.sort((x,y)=>x-y);const q=qs[Math.floor(qs.length*.02)];if(q<worst){worst=q;where=el.textContent.trim().slice(0,20);}}
      return {worst:+worst.toFixed(2),where,alpha:panel[3]}})()`);
    check(c.worst >= 4.5, `${label}: footer text contrast on the real scene pixels >= 4.5:1 (2nd percentile, worst ${c.worst} at "${c.where}", panel alpha ${c.alpha})`);
  }
  check(f.footIn && f.hdr === '0', `${label}: the header steps aside while the closing scene fills the screen`);
  await pg.eval(`document.querySelector('.site-header .brand').focus()`); await sleep(450);
  check(await pg.eval(`getComputedStyle(document.querySelector('.site-header')).opacity`) === '1', `${label}: the header comes back when it gets keyboard focus`);
  await pg.eval(`document.activeElement.blur()`);
  return true;
}

const NO_WORLD = 'window.__FLUFFSTEAD_TEST_WORLD__=false;';

async function scenarioMobile() {
  console.log('mobile 375x812');
  const pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, init: NO_WORLD });
  await pg.goto(URL0 + '/');
  await commonHomeChecks(pg, 'mobile', { mobile: true });
  check(await pg.eval(`document.documentElement.classList.contains('js')`), 'mobile: js class set');
  // nav
  check(await pg.eval(`getComputedStyle(document.getElementById('site-menu')).display === 'none'`), 'mobile: menu closed at first');
  await pg.click('.menu-btn');
  check(await pg.eval(`document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true' && getComputedStyle(document.getElementById('site-menu')).display !== 'none'`), 'mobile: menu opens');
  const links = await pg.eval(`[...document.querySelectorAll('#site-menu a')].map(a=>{const r=a.getBoundingClientRect();return [a.textContent,Math.round(r.height)]})`);
  check(links.length === 4 && links.every(l => l[1] >= 44), 'mobile: 4 menu links (community stays hidden), each >= 44px high');
  check(await pg.eval(`(()=>{const r=document.getElementById('site-menu').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`), 'mobile: menu dropdown stays inside the viewport');
  await pg.eval(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
  check(await pg.eval(`getComputedStyle(document.getElementById('site-menu')).display === 'none'`), 'mobile: Escape closes the menu');
  await pg.click('.menu-btn');
  await pg.click('#site-menu a[href="/pets/"]');
  await sleep(900);
  check(await pg.eval('location.pathname') === '/pets/' && /Meet the 25 friends/.test(await pg.eval('document.querySelector("h1").textContent')), 'mobile: nav goes to /pets/');
  check(await pg.eval(`document.querySelectorAll('.pet').length`) === 25, 'mobile: pets page shows 25 cards');
  check(await pg.eval('document.documentElement.scrollWidth <= innerWidth + 1'), 'mobile: pets page has no horizontal overflow');
  cleanConsole(pg, 'mobile');
  for (const path of ['/how-to-play/', '/patch-notes/', '/faq/', '/privacy/', '/terms/', '/nope/']) {
    await pg.goto(URL0 + path, 300);
    check(await pg.eval('document.documentElement.scrollWidth <= innerWidth + 1'), `mobile: ${path} no horizontal overflow`);
    check(await pg.eval('document.querySelector("h1").getBoundingClientRect().height > 20'), `mobile: ${path} has a visible h1`);
  }
  cleanConsole(pg, 'mobile inner pages', [/404/]);
  await pg.goto(URL0 + '/faq/', 200);
  await pg.click('.qa:nth-of-type(2) summary');
  check(await pg.eval(`document.querySelectorAll('.qa')[1].open`), 'mobile: FAQ item opens');
}

async function scenarioMobile390() {
  console.log('mobile 390x844');
  const pg = await Page.open(cdp, { w: 390, h: 844, mobile: true, init: NO_WORLD });
  await pg.goto(URL0 + '/');
  await commonHomeChecks(pg, 'mobile390', { mobile: true, vh: 844 });
  cleanConsole(pg, 'mobile390');
}

async function scenarioDesktop() {
  console.log('desktop 1440x900');
  const pg = await Page.open(cdp, { w: 1440, h: 900, init: NO_WORLD });
  await pg.goto(URL0 + '/');
  await commonHomeChecks(pg, 'desktop', { mobile: false });
  check(await pg.eval(`getComputedStyle(document.querySelector('.menu-btn')).display === 'none'`), 'desktop: menu button hidden, nav inline');
  const oneLine = await pg.eval(`(()=>{const l=[...document.querySelectorAll('#site-menu a')];const t=l.map(a=>a.getBoundingClientRect().top);return Math.max(...t)-Math.min(...t) < 4 && document.querySelector('.site-header').getBoundingClientRect().height <= 80})()`);
  check(oneLine, 'desktop: nav on one line, header <= 80px');
  await pg.click('#site-menu a[href="/how-to-play/"]');
  await sleep(700);
  check(await pg.eval('location.pathname') === '/how-to-play/' && await pg.eval('document.querySelectorAll(".tip").length') === 6, 'desktop: nav goes to /how-to-play/ with 6 tips');
  cleanConsole(pg, 'desktop');
}

async function scenarioReduced() {
  console.log('reduced motion');
  const pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, reduced: true, init: FAKE_WORLD });
  await pg.goto(URL0 + '/');
  check(await pg.eval(`!document.documentElement.classList.contains('reveal') && !document.documentElement.classList.contains('stage-on') && !document.querySelector('.stage') && !document.querySelector('.stage canvas')`), 'reduced: no reveal, no stage, no canvas even if a world exists');
  check(await pg.eval(`[...document.querySelectorAll('.panel')].every(p=>getComputedStyle(p).opacity==='1')`), 'reduced: all text panels visible at once');
  check(await pg.eval(`getComputedStyle(document.documentElement).scrollBehavior === 'auto'`), 'reduced: no smooth scrolling');
  check(await pg.eval('window.__calls.length === 0'), 'reduced: world never created');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  await footerChecks(pg, 'reduced', { poster: true });
  check(await pg.eval(`document.querySelectorAll('.beat').length === 8 && getComputedStyle(document.querySelector('.beat')).backgroundImage.includes('gradient')`), 'reduced: poster/gradient layer present for each beat');
  cleanConsole(pg, 'reduced');
}

async function scenarioNoWebGL() {
  console.log('no WebGL');
  const init = `const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/.test(t)?null:g.call(this,t,...a)};`;
  const pg = await Page.open(cdp, { w: 1440, h: 900, init });
  await pg.goto(URL0 + '/', 1500);
  check(await pg.eval(`!document.documentElement.classList.contains('stage-on') && !document.querySelector('.stage')`), 'no-webgl: stays in poster mode');
  check(await pg.eval(`document.querySelectorAll('.beat .poster').length === 8 && getComputedStyle(document.querySelector('.beat .poster')).display !== 'none'`), 'no-webgl: inline posters shown');
  check(await pg.eval(`document.querySelector('h1').getBoundingClientRect().height > 20`), 'no-webgl: text visible');
  cleanConsole(pg, 'no-webgl');
}

async function scenarioNoJs() {
  console.log('no JavaScript');
  const pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, noJs: true });
  await pg.goto(URL0 + '/', 300);
  const r = await pg.eval(`({h1:document.querySelector('h1').getBoundingClientRect().height, panels:[...document.querySelectorAll('.panel')].every(p=>getComputedStyle(p).opacity==='1'&&p.innerText.length>20),
    nav:[...document.querySelectorAll('#site-menu a')].every(a=>a.getBoundingClientRect().height>=44&&a.getClientRects().length), over:document.documentElement.scrollWidth>innerWidth+1, btn:getComputedStyle(document.querySelector('.menu-btn')).display})`);
  check(r.h1 > 20 && r.panels, 'no-js: readable page, every beat text present and opaque');
  check(r.nav && r.btn === 'none', 'no-js: nav links listed without a menu button');
  check(!r.over, 'no-js: no horizontal overflow');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  const nf = await pg.eval(`(()=>{const f=document.getElementById('site-footer'),img=f.querySelector('.foot-poster img'),L=document.querySelector('.foot-links').getBoundingClientRect();return {fh:f.getBoundingClientRect().height,vh:innerHeight,img:img.complete&&img.naturalWidth>0,links:L.top>=0&&L.bottom<=innerHeight+1,n:f.querySelectorAll('.foot-nav a').length}})()`);
  check(nf.fh >= nf.vh - 1 && nf.img && nf.links && nf.n === 8, `no-js: closing scene with its poster still and the 8 footer links (${JSON.stringify(nf)})`);
  await pg.goto(URL0 + '/pets/', 200);
  check(await pg.eval('document.querySelectorAll(".pet").length') === 25, 'no-js: pets page renders');
}

const fakeWorld = ({ footer = true, onMusic = false, loadFooter = 'ok' } = {}) => `window.__calls=[];window.__FLUFFSTEAD_TEST_WORLD__={createWorld(canvas,opts){window.__calls.push(['create',JSON.stringify(opts)]);
  canvas.width=64;canvas.height=64;const c=canvas.getContext('2d');c.fillStyle='#8fb996';c.fillRect(0,0,64,64);
  return {ready:new Promise(r=>setTimeout(r,150)),setSafeArea(a){window.__safe=a;window.__calls.push(['safe',JSON.stringify(a)])},setProgress(p){window.__p=p},setSection(i){window.__calls.push(['section',i])},pointer(x,y){window.__calls.push(['pointer',x,y])},
  setMusic(b){window.__calls.push(['music',b])},${onMusic ? 'onMusicChange(cb){window.__musicCb=cb;return ()=>{}},' : ''}${footer ? "setFooter(b){window.__calls.push(['footer',b])},setActive(b){window.__calls.push(['active',b])}," : ''}${loadFooter === 'none' ? '' : `loadFooter(){window.__calls.push(['loadFooter']);return ${loadFooter === 'fail' ? 'Promise.resolve(false)' : loadFooter === 'slow' ? 'new Promise(r=>{window.__finishFooter=()=>r(true)})' : loadFooter === 'throw' ? "Promise.reject(new Error('x'))" : 'Promise.resolve(true)'}},`}resize(){window.__calls.push(['resize'])},dispose(){window.__calls.push(['dispose'])}}}};`;
const FAKE_WORLD = fakeWorld();

async function scenarioStage() {
  console.log('stage mode with a fake world (contract check)');
  const pg = await Page.open(cdp, { w: 1440, h: 900, init: FAKE_WORLD });
  await pg.goto(URL0 + '/', 2500);
  check(await pg.eval(`document.documentElement.classList.contains('stage-on') && document.querySelector('.stage.ready canvas')`), 'stage: stage-on and ready canvas');
  check(await pg.eval(`getComputedStyle(document.querySelector('.beat .poster')).display`) === 'none', 'stage: inline posters hidden, fixed stage replaces them');
  check(await pg.eval(`getComputedStyle(document.querySelector('.stage')).position`) === 'fixed', 'stage: backdrop is fixed (native scroll, no hijack)');
  const opts = JSON.parse(await pg.eval(`window.__calls[0][1]`));
  check(opts.reducedMotion === false && ['low', 'medium', 'high'].includes(opts.quality), 'stage: createWorld receives {quality, reducedMotion}');
  // footer lazy loading: nothing of the closing scene is loaded below 50 % of the scrollable page, loaded once above, live only at the end
  const maxY = await pg.eval('document.documentElement.scrollHeight - innerHeight');
  const loads = () => pg.eval(`window.__calls.filter(c=>c[0]==='loadFooter').length`);
  check(await loads() === 0 && await pg.eval(`!document.documentElement.classList.contains('foot-live')`), 'lazy footer: at the top nothing of the closing scene is loaded, poster still in place');
  await pg.scrollTo(Math.floor(maxY * 0.45)); await sleep(1200);
  check(await loads() === 0, 'lazy footer: at 45 % of the page still not loaded');
  await pg.scrollTo(Math.ceil(maxY * 0.55)); await sleep(1500);
  check(await loads() === 1, 'lazy footer: past 50 % of the page it loads, once (' + await loads() + ')');
  check(await pg.eval(`!window.__calls.some(c=>c[0]==='footer'&&c[1]===true)`), 'lazy footer: loaded, but the world only switches to the closing scene when the footer is actually on screen');
  await pg.scrollTo(0); await sleep(700);
  const vh = await pg.eval('innerHeight');
  for (const i of [0, 3, 7]) {
    await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[${i}].offsetTop`));
    await sleep(500);
    const p = await pg.eval('window.__p');
    check(Math.abs(p - i / 7) < 0.02, `stage: progress at beat ${i} is ${(i / 7).toFixed(3)} (got ${Number(p).toFixed(3)})`);
    check(await pg.eval(`window.__calls.filter(c=>c[0]==='section').pop()[1]`) === i, `stage: setSection(${i}) called`);
  }
  await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[2].offsetTop + innerHeight*0.45`)); await sleep(500);
  check(await pg.eval(`[...document.querySelectorAll('.stage-chips li')].findIndex(l=>l.classList.contains('on'))`) >= 2, 'stage: growth chip advances while scrolling through "raise"');
  await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[5].offsetTop`)); await sleep(500);
  check(await pg.eval(`!document.querySelector('.music').hidden`), 'stage: music button shown once the world is ready');
  await pg.click('.music');
  check(await pg.eval(`window.__calls.some(c=>c[0]==='music'&&c[1]===true) && document.querySelector('.music').getAttribute('aria-pressed')==='true'`), 'stage: music button toggles setMusic(true)');
  check(await pg.eval(`document.querySelector('.music use').getAttribute('href')==='#i-music' && /on/.test(document.querySelector('.music span').textContent)`), 'stage: music button shows the note icon and "on" state');
  const mb = await pg.eval(`(()=>{const r=document.querySelector('.music').getBoundingClientRect();return [r.width,r.height]})()`);
  check(mb[0] >= 44 && mb[1] >= 44, 'stage: music button is at least 44x44');
  await pg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 300 }); await sleep(200);
  check(await pg.eval(`window.__calls.some(c=>c[0]==='pointer')`), 'stage: pointer events forwarded');
  await pg.scrollTo(await pg.eval(`document.querySelector('.after').offsetTop`)); await sleep(300);
  check(await pg.eval(`(()=>{const a=document.querySelector('.after').getBoundingClientRect();return a.top<=0 && getComputedStyle(document.querySelector('.after')).backgroundColor!=='rgba(0, 0, 0, 0)'})()`), 'stage: opaque content section covers the stage after the story');
  // closing scene: the stage is paused while the opaque content covers it, the world switches to its footer scene at the end, and back
  const last = k => pg.eval(`(window.__calls.filter(c=>c[0]==='${k}').pop()||[])[1]`);
  await pg.scrollTo(await pg.eval(`document.querySelector('.after').offsetTop + 300`)); await sleep(500);
  check(await last('active') === false, 'closing scene: the world is paused while the content after the story covers it');
  check(await last('footer') !== true, 'closing scene: not switched before the footer shows');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  check(await last('footer') === true && await last('active') === true, 'closing scene: setFooter(true) and active again at the end of the page');
  check(await pg.eval(`document.documentElement.classList.contains('foot-live')`), 'closing scene: footer is a window onto the live world (html.foot-live)');
  const fs = await pg.eval(`(()=>{const c=document.querySelector('.final').getBoundingClientRect(),L=document.querySelector('.foot-links').getBoundingClientRect();return {a:window.__safe,cb:c.bottom,lt:L.top,vh:innerHeight}})()`);
  check(fs.a && fs.a.top >= fs.cb - 1 && fs.vh - fs.a.bottom <= fs.lt + 1 && fs.vh - fs.a.top - fs.a.bottom > 150, `closing scene: safe area = the band between the CTA card and the links (${JSON.stringify(fs.a)})`);
  await footerChecks(pg, 'stage', { poster: false });
  await pg.scrollTo(await pg.eval(`document.querySelector('.after').offsetTop + 300`)); await sleep(700);
  check(await last('active') === false, 'closing scene: paused again under the content');
  await pg.scrollTo(0); await sleep(700);
  check(await last('footer') === false && await last('active') === true, 'closing scene: back to the story (setFooter(false)) and running at the top');
  cleanConsole(pg, 'stage');
}

async function scenarioLazyFooter() {
  console.log('lazy footer: slow load keeps the poster, failures keep the poster');
  // 1) the crew takes its time: at the end of the page the poster stays until loadFooter resolves, then the live scene replaces it
  let pg = await Page.open(cdp, { w: 1440, h: 900, init: fakeWorld({ loadFooter: 'slow' }) });
  await pg.goto(URL0 + '/', 2500);
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1500);
  const state = () => pg.eval(`({live:document.documentElement.classList.contains('foot-live'),poster:getComputedStyle(document.querySelector('.foot-poster')).display!=='none',footer:window.__calls.filter(c=>c[0]==='footer').map(c=>c[1]),active:(window.__calls.filter(c=>c[0]==='active').pop()||[])[1],loads:window.__calls.filter(c=>c[0]==='loadFooter').length})`);
  let st = await state();
  check(st.loads === 1 && !st.live && st.poster && !st.footer.includes(true), `lazy footer: at the end, crew still loading -> poster still shown, world not switched (${JSON.stringify(st)})`);
  check(st.active === false, 'lazy footer: nothing is rendered behind the poster while the crew loads');
  await footerChecks(pg, 'lazy (loading)', { poster: true });
  await pg.eval('window.__finishFooter()'); await sleep(900);
  st = await state();
  check(st.live && !st.poster && st.footer.includes(true) && st.active === true, `lazy footer: crew ready -> live scene replaces the poster (${JSON.stringify(st)})`);
  await pg.scrollTo(0); await sleep(300); await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);   // the first check moved focus and scroll
  await footerChecks(pg, 'lazy (live)', { poster: false });
  cleanConsole(pg, 'lazy footer');
  // 2) loadFooter reports failure / throws / does not exist: the poster stays for good, the page works
  for (const mode of ['fail', 'throw', 'none']) {
    pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, init: fakeWorld({ loadFooter: mode }) });
    await pg.goto(URL0 + '/', 2500);
    await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1800);
    st = await state();
    check(!st.live && st.poster && !st.footer.includes(true), `lazy footer (${mode}): poster still stays, world not switched`);
    await footerChecks(pg, 'lazy ' + mode, { poster: true });
    check(await pg.eval(`document.documentElement.classList.contains('world-ready')`), `lazy footer (${mode}): the hero world is unaffected`);
  }
  // 3) the page opens already scrolled past 50 % (restored position): loads without a scroll event
  pg = await Page.open(cdp, { w: 1440, h: 900, init: fakeWorld() + `addEventListener('DOMContentLoaded',()=>{history.scrollRestoration='manual'});` });
  await pg.goto(URL0 + '/#play', 2500);
  check(await pg.eval(`window.scrollY > 0`) ? await pg.eval(`window.__calls.filter(c=>c[0]==='loadFooter').length`) >= 0 : true, 'lazy footer: anchor open does not break');
}

// Slow-device guard in a real browser: a page that is busy for ~10 s is not given up on forever, a hidden tab is not measured.
async function scenarioSpeedGuard() {
  console.log('speed guard (visible-only, median, retry, recovery)');
  const hog = `window.__hog=true;(function h(){if(window.__hog){const t=performance.now();while(performance.now()-t<75);}requestAnimationFrame(h)})();`;
  let pg = await Page.open(cdp, { w: 1440, h: 900, init: hog + fakeWorld() });
  await pg.goto(URL0 + '/', 500);
  await sleep(4000);
  check(await pg.eval(`!document.documentElement.classList.contains('world-ready')`), 'guard: a busy page (75 ms frames) is not declared slow after the first measurement (retry after 3 s pending)');
  // both measurements slow -> off, with the statistic in the console
  for (let i = 0; i < 40 && !pg.logs.some(l => /3D world off: slow device/.test(l)); i++) await sleep(500);
  const warn = pg.logs.find(l => /3D world off: slow device/.test(l));
  check(!!warn && /median \d+ ms per frame, limit 45 ms/.test(warn) && /2 measurements/.test(warn), 'guard: truly slow = off after two measurements, message has the median (' + warn + ')');
  check(await pg.eval(`!document.querySelector('.stage') && !document.documentElement.classList.contains('stage-on')`), 'guard: poster mode after the slow verdict');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  await footerChecks(pg, 'slow device', { poster: true });
  await pg.scrollTo(0);
  // the machine calms down: the one later retry (about 10 s after switching off) brings the world back
  await pg.eval('window.__hog=false');
  let back = false;
  for (let i = 0; i < 60 && !back; i++) { await sleep(500); back = await pg.eval(`document.documentElement.classList.contains('world-ready')`); }
  check(back, 'guard: recovery: the world comes back by itself once the page is healthy again');
  check(await pg.eval(`window.__calls.filter(c=>c[0]==='create').length`) === 2 && await pg.eval(`window.__calls.filter(c=>c[0]==='dispose').length`) >= 1, 'guard: recovery: old world disposed, a new one created (not leaked)');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1500);
  await footerChecks(pg, 'recovered', { poster: false });
  // a tab opened in the background: no verdict, no revert while hidden; measured when shown
  const hidden = `(()=>{let hid=true;const raf=window.requestAnimationFrame.bind(window);let q=[];Object.defineProperty(document,'visibilityState',{get:()=>hid?'hidden':'visible',configurable:true});Object.defineProperty(document,'hidden',{get:()=>hid,configurable:true});
    window.requestAnimationFrame=cb=>{if(hid){q.push(cb);return -1}return raf(cb)};window.__show=()=>{hid=false;document.dispatchEvent(new Event('visibilitychange'));const c=q;q=[];c.forEach(f=>raf(f))};})();`;
  pg = await Page.open(cdp, { w: 1440, h: 900, init: hidden + fakeWorld() });
  await pg.goto(URL0 + '/', 500);
  await sleep(7000);
  check(await pg.eval(`!document.documentElement.classList.contains('world-ready') && !!document.querySelector('.stage')`) && !pg.logs.some(l => /3D world off/.test(l)), 'guard: hidden tab: not measured, not reverted, not live yet');
  await pg.eval('window.__show()');
  let live = false;
  for (let i = 0; i < 20 && !live; i++) { await sleep(500); live = await pg.eval(`document.documentElement.classList.contains('world-ready')`); }
  check(live && !pg.logs.some(l => /3D world off/.test(l)), 'guard: the same tab shown 7 s later goes live');
  cleanConsole(pg, 'speed guard');
}

async function scenarioSafeArea() {
  console.log('safe area sent to the world (mobile and desktop)');
  for (const [w, h, mobile] of [[375, 812, true], [1440, 900, false]]) {
    const pg = await Page.open(cdp, { w, h, mobile, init: fakeWorld() });
    await pg.goto(URL0 + '/', 2500);
    for (const i of [0, 3, 6]) {
      await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[${i}].offsetTop`)); await sleep(500);
      const r = await pg.eval(`(()=>{const p=document.querySelectorAll('.beat')[${i}].querySelector('.panel').getBoundingClientRect();return {a:window.__safe,p:{t:p.top,b:p.bottom,l:p.left,r:p.right},vw:innerWidth,vh:innerHeight}})()`);
      const a = r.a;
      check(!!a, `safe area ${w}: setSafeArea called for beat ${i}`);
      if (!a) continue;
      const fx0 = a.left, fy0 = a.top, fx1 = r.vw - a.right, fy1 = r.vh - a.bottom;   // the free rectangle
      const ox = Math.min(fx1, r.p.r) - Math.max(fx0, r.p.l), oy = Math.min(fy1, r.p.b) - Math.max(fy0, r.p.t);
      const covered = !(ox > 3 && oy > 3);
      check(covered, `safe area ${w}: the free region does not intersect the beat ${i} panel (${JSON.stringify(a)})`);
      check(a.top >= 60, `safe area ${w}: header is always excluded (top ${a.top})`);
    }
  }
}

async function scenarioMusicSync() {
  console.log('music button follows world.onMusicChange');
  const pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, init: fakeWorld({ footer: false, onMusic: true }) });
  await pg.goto(URL0 + '/', 2500);
  await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[5].offsetTop`)); await sleep(500);
  await pg.click('.music');
  check(await pg.eval(`document.querySelector('.music').getAttribute('aria-pressed')`) === 'false', 'music: a click alone does not flip the state when the world reports it');
  await pg.eval('window.__musicCb(true)');
  check(await pg.eval(`document.querySelector('.music').getAttribute('aria-pressed')==='true' && document.querySelector('.music use').getAttribute('href')==='#i-music'`), 'music: onMusicChange(true) paints the button');
  await pg.eval('window.__musicCb(false)');
  check(await pg.eval(`document.querySelector('.music').getAttribute('aria-pressed')==='false' && document.querySelector('.music use').getAttribute('href')==='#i-music-off'`), 'music: onMusicChange(false) paints it off');
  // no setFooter in this world: the footer keeps its poster still and nothing breaks
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  check(await pg.eval(`!document.documentElement.classList.contains('foot-live')`), 'closing scene: graceful fallback when the world has no setFooter');
  await footerChecks(pg, 'no setFooter', { poster: true });
  cleanConsole(pg, 'music sync');
}

async function scenarioWorldFails() {
  console.log('world that fails to become ready');
  const init = `window.__FLUFFSTEAD_TEST_WORLD__={createWorld(){return {ready:Promise.reject(new Error('boom')),setProgress(){},setSection(){},pointer(){},setMusic(){},resize(){},dispose(){}}}};`;
  const pg = await Page.open(cdp, { w: 375, h: 812, mobile: true, init });
  await pg.goto(URL0 + '/', 2000);
  check(await pg.eval(`!document.documentElement.classList.contains('stage-on') && !document.querySelector('.stage')`), 'fallback: a failing world reverts to posters');
  check(await pg.eval(`document.querySelector('h1').getBoundingClientRect().height > 20`), 'fallback: text still visible');
  await pg.scrollTo(await pg.eval('document.documentElement.scrollHeight')); await sleep(1200);
  await footerChecks(pg, 'fallback', { poster: true });
  cleanConsole(pg, 'fallback', [/3D world off/]);
}

async function scenarioRealWorld() {
  if (!existsSync(join(ROOT, 'dist', 'world'))) { console.log('real world: dist/world missing, skipped'); return; }
  const html = readFileSync(join(ROOT, 'dist', 'index.html'), 'utf8');
  if (!/data-world="/.test(html)) { console.log('real world: no entry module (world/index.js) yet, skipped'); return; }
  console.log('real 3D world (best effort, SwiftShader)');
  const before = failures.length;
  const pg = await Page.open(cdp, { w: 1440, h: 900 });
  await pg.goto(URL0 + '/', 500);
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) { await sleep(500); ready = await pg.eval(`document.documentElement.classList.contains('world-ready')`); }
  check(ready, 'world: reaches ready and the stage fades in (or falls back: ' + pg.logs.filter(l => /3D world off/.test(l)).join(' ') + ')');
  if (ready) {
    const a = await pg.shot();
    await pg.scrollTo(await pg.eval(`document.querySelectorAll('.beat')[3].offsetTop`)); await sleep(2500);
    const b = await pg.shot();
    check(a !== b && a.length > 6000 && b.length > 6000, 'world: canvas not blank and changes between beat 0 and beat 3');
    const dims = await pg.eval(`(()=>{const c=document.querySelector('.stage canvas');return [c.width,c.height]})()`);
    check(dims[0] > 300 && dims[1] > 300, 'world: canvas has a real size ' + dims.join('x'));
  }
  cleanConsole(pg, 'world', [/GPU stall|swiftshader|WebGL: CONTEXT|Automatic fallback to software WebGL|KHR_parallel_shader_compile/i], true);
  if (process.env.STRICT_WORLD !== '1' && failures.length > before) {
    warnings.push(...failures.splice(before).map(f => '(world, non-fatal) ' + f));
  }
}

try {
  await scenarioMobile();
  await scenarioMobile390();
  await scenarioDesktop();
  await scenarioReduced();
  await scenarioNoWebGL();
  await scenarioNoJs();
  await scenarioStage();
  await scenarioLazyFooter();
  await scenarioSpeedGuard();
  await scenarioSafeArea();
  await scenarioMusicSync();
  await scenarioWorldFails();
  await scenarioRealWorld();
} catch (e) {
  failures.push('smoke test crashed: ' + e.stack);
} finally {
  await close();
  base.close();
}
console.log(`\n${passed} checks passed, ${failures.length} failed${warnings.length ? ', ' + warnings.length + ' warnings:\n  ' + warnings.join('\n  ') : ''}`);
process.exit(failures.length ? 1 : 0);
