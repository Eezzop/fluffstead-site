#!/usr/bin/env node
// Copies ONLY the game models the showcase world uses into world/assets/, optimised (zero dependencies):
//  - animation clips the site never plays are dropped (pets keep Idle / Happy / Sleep, the windmill keeps Spin),
//  - accessors / buffer views nobody references any more are dropped and the binary chunk is repacked,
//  - the JSON chunk is minified.
// Geometry, quantisation (KHR_mesh_quantization), materials, skins and sockets are untouched, so the models look exactly as in the game.
// Writes world/assets/manifest.json (bytes, triangles, clips per file). The asset budget test reads it.
//
// Usage: node world/tools/build-assets.mjs [--src <idle-game/assets/models>]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORLD = path.resolve(HERE, '..');
const argSrc = process.argv.indexOf('--src');
const SRC = argSrc > 0 ? path.resolve(process.argv[argSrc + 1]) : path.resolve(WORLD, '../../idle-game/assets/models');
const OUT = path.join(WORLD, 'assets');

/** The single list of what the world uses. Keep in sync with src/catalog.js (a test checks both ways). */
import {ASSET_FILES} from '../src/catalog.js';

const KEEP_CLIPS = {pets: ['Idle', 'Happy', 'Sleep'], ranch: ['Spin'], env: [], accessories: []};
/** The pets of the footer scene (the runner's pet and the closing-scene crew) also keep their Walk clip (they wander). */
import {FOOTER_PET, FOOTER_CREW} from '../src/catalog.js';
const WALKERS = new Set([FOOTER_PET, ...FOOTER_CREW].map(p => p + '.glb'));
const clipsFor = (kind, name) => kind === 'pets' && WALKERS.has(name) ? [...KEEP_CLIPS.pets, 'Walk'] : KEEP_CLIPS[kind] || [];
const NCOMP = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16};

export function readGlb(buf){
  if(buf.readUInt32LE(0) !== 0x46546C67) throw new Error('not a glb');
  let off = 12, json = null, bin = null;
  while(off < buf.length){
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4), data = buf.subarray(off + 8, off + 8 + len);
    if(type === 0x4E4F534A) json = JSON.parse(data.toString('utf8')); else if(type === 0x004E4942) bin = Buffer.from(data);
    off += 8 + len;
  }
  return {json, bin: bin || Buffer.alloc(0)};
}

export function writeGlb(json, bin){
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  const jpad = (4 - js.length % 4) % 4; if(jpad) js = Buffer.concat([js, Buffer.alloc(jpad, 0x20)]);
  const bpad = (4 - bin.length % 4) % 4; if(bpad) bin = Buffer.concat([bin, Buffer.alloc(bpad, 0)]);
  const total = 12 + 8 + js.length + (bin.length ? 8 + bin.length : 0), h = Buffer.alloc(12);
  h.writeUInt32LE(0x46546C67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(js.length, 0); jh.writeUInt32LE(0x4E4F534A, 4);
  const parts = [h, jh, js];
  if(bin.length){ const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004E4942, 4); parts.push(bh, bin); }
  return Buffer.concat(parts);
}

/** Strip clips not in `keep`, then drop unreferenced accessors / buffer views and repack the binary. Pure (returns new json + bin). */
export function optimise(json, bin, keep){
  json = JSON.parse(JSON.stringify(json));
  if(json.animations){ json.animations = json.animations.filter(a => keep.includes(a.name)); if(!json.animations.length) delete json.animations; }
  const usedAcc = new Set();
  for(const m of json.meshes || []) for(const p of m.primitives){ for(const k of Object.values(p.attributes)) usedAcc.add(k); if(p.indices != null) usedAcc.add(p.indices); for(const t of p.targets || []) for(const k of Object.values(t)) usedAcc.add(k); }
  for(const s of json.skins || []) if(s.inverseBindMatrices != null) usedAcc.add(s.inverseBindMatrices);
  for(const a of json.animations || []) for(const s of a.samplers){ usedAcc.add(s.input); usedAcc.add(s.output); }
  const accMap = new Map(), accessors = [];
  (json.accessors || []).forEach((a, i) => { if(usedAcc.has(i)){ accMap.set(i, accessors.length); accessors.push(a); } });
  const usedBv = new Set(accessors.filter(a => a.bufferView != null).map(a => a.bufferView));
  for(const im of json.images || []) if(im.bufferView != null) usedBv.add(im.bufferView);
  const bvMap = new Map(), views = [], chunks = []; let off = 0;
  (json.bufferViews || []).forEach((v, i) => {
    if(!usedBv.has(i)) return;
    const pad = (4 - off % 4) % 4; if(pad){ chunks.push(Buffer.alloc(pad)); off += pad; }
    const data = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
    const nv = Object.assign({}, v, {buffer: 0, byteOffset: off}); bvMap.set(i, views.length); views.push(nv); chunks.push(data); off += v.byteLength;
  });
  for(const a of accessors) if(a.bufferView != null) a.bufferView = bvMap.get(a.bufferView);
  for(const im of json.images || []) if(im.bufferView != null) im.bufferView = bvMap.get(im.bufferView);
  const ra = k => accMap.get(k);
  for(const m of json.meshes || []) for(const p of m.primitives){ for(const k of Object.keys(p.attributes)) p.attributes[k] = ra(p.attributes[k]); if(p.indices != null) p.indices = ra(p.indices); for(const t of p.targets || []) for(const k of Object.keys(t)) t[k] = ra(t[k]); }
  for(const s of json.skins || []) if(s.inverseBindMatrices != null) s.inverseBindMatrices = ra(s.inverseBindMatrices);
  for(const a of json.animations || []) for(const s of a.samplers){ s.input = ra(s.input); s.output = ra(s.output); }
  json.accessors = accessors; json.bufferViews = views;
  const out = Buffer.concat(chunks); json.buffers = [{byteLength: out.length}];
  delete json.asset.extras; for(const n of json.nodes || []) if(n.extras && !Object.keys(n.extras).length) delete n.extras;
  return {json, bin: out};
}

export function triangles(json){
  let t = 0;
  for(const m of json.meshes || []) for(const p of m.primitives){ const a = json.accessors[p.indices != null ? p.indices : p.attributes.POSITION]; if((p.mode ?? 4) === 4) t += Math.floor(a.count / 3); }
  return t;
}

function main(){
  if(!fs.existsSync(SRC)) throw new Error('model source not found: ' + SRC);
  fs.mkdirSync(OUT, {recursive: true});
  for(const f of fs.readdirSync(OUT)) if(f.endsWith('.glb')) fs.rmSync(path.join(OUT, f));
  const manifest = {source: 'idle-game/assets/models (optimised by world/tools/build-assets.mjs)', files: {}};
  let srcBytes = 0, outBytes = 0;
  for(const rel of ASSET_FILES){
    const kind = rel.split('/')[0], src = fs.readFileSync(path.join(SRC, rel)), {json, bin} = readGlb(src);
    const name = path.basename(rel), o = optimise(json, bin, clipsFor(kind, name)), buf = writeGlb(o.json, o.bin);
    fs.writeFileSync(path.join(OUT, name), buf);
    manifest.files[name] = {from: rel, bytes: buf.length, srcBytes: src.length, tris: triangles(o.json), clips: (o.json.animations || []).map(a => a.name)};
    srcBytes += src.length; outBytes += buf.length;
  }
  manifest.totalBytes = outBytes; manifest.totalTris = Object.values(manifest.files).reduce((s, f) => s + f.tris, 0);
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  console.log(`world assets: ${ASSET_FILES.length} files, ${(srcBytes / 1048576).toFixed(2)} MB -> ${(outBytes / 1048576).toFixed(2)} MB`);
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
