// Minimal Chrome DevTools Protocol driver (from docs/launch/capture/cdp.mjs): headless Chrome with real WebGL (GPU, SwiftShader fallback), no dependencies.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function launch({port = 9333, w = 1280, h = 720, profile, extra = []} = {}) {
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', `--window-size=${w},${h}`, '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', ...extra, 'about:blank'];
  const p = spawn(chrome, args, {stdio: 'ignore', detached: false});
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) break; } catch {} await sleep(250); }
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  const hooks = {}; let id = 0; const pend = new Map(); const events = [];
  ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { const {res, rej} = pend.get(d.id); pend.delete(d.id); d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result); } else if (d.method) { events.push(d); if (hooks[d.method]) hooks[d.method](d.params); } });
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, {res, rej}); ws.send(JSON.stringify({id: i, method, params})); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
  const shot = async (file, opts = {}) => { const r = await send('Page.captureScreenshot', {format: 'png', ...opts}); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); };
  const view = (w, h, mobile = false, dpr = 1) => send('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: dpr, mobile});
  const close = async () => { try { await send('Browser.close'); } catch {} try { p.kill(); } catch {} };
  await send('Page.enable'); await send('Runtime.enable');
  return {hooks, send, ev, shot, view, close, events, sleep, proc: p};
}
export const fresh = (p) => { try { fs.rmSync(p, {recursive: true, force: true, maxRetries: 15, retryDelay: 200}); } catch {} return p; };   // Chrome may hold files for a moment after close
