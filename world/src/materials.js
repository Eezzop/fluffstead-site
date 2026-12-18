// Shared materials and the global look, adapted from the game (idle-game/world3d/materials.js + lighting.js) so the site looks like the game:
// matte Lambert everywhere (vertex colours, flat facets), exponential fog that starts in front of the camera, the game's colour grade after
// tone mapping, drifting cloud shadows on the sun term, and the "fog of war" haze over the part of the ranch that is not unlocked yet.
import * as THREE from './three.js';

/* ---- global shader patches (once, before any material compiles): fog start distance + colour grade (values = the game's) ---- */
export const FOG_K = 0.8, FOG_REF_DIST = 24;
export const GRADE = {sat: 1.1, contrast: 0.16, shadowTint: [0.965, 0.985, 1.05], lightTint: [1.025, 1.0, 0.955]};
let patched = false;
export function patchChunks(){
  if(patched) return; patched = true;
  const C = THREE.ShaderChunk, f = n => Number(n).toFixed(4), v3 = a => `vec3( ${a.map(f).join(', ')} )`;
  const fogLine = 'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );';
  if(C.fog_fragment && C.fog_fragment.includes(fogLine)) C.fog_fragment = C.fog_fragment.replace(fogLine,
    `float fogD = max( vFogDepth - ${f(FOG_K)} / fogDensity, 0.0 ); float fogFactor = 1.0 - exp( - fogDensity * fogDensity * fogD * fogD );`);
  const tmLine = 'gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );';
  if(C.tonemapping_fragment && C.tonemapping_fragment.includes(tmLine)) C.tonemapping_fragment = C.tonemapping_fragment.replace(tmLine, tmLine + `
    {
      vec3 gc = clamp( gl_FragColor.rgb, 0.0, 1.0 );
      float gl = dot( gc, vec3( 0.2126, 0.7152, 0.0722 ) );
      gc = clamp( mix( vec3( gl ), gc, ${f(GRADE.sat)} ), 0.0, 1.0 );
      vec3 gs = sqrt( gc ); gs = mix( gs, gs * gs * ( 3.0 - 2.0 * gs ), ${f(GRADE.contrast)} ); gc = gs * gs;
      gc *= mix( ${v3(GRADE.shadowTint)}, ${v3(GRADE.lightTint)}, smoothstep( 0.03, 0.55, gl ) );
      gl_FragColor.rgb = gc;
    }`);
}

/* ---- fog of war (rect = centreX, centreZ, halfW, halfD metres) + cloud shadows ---- */
export const FOW = {uFowRect: {value: new THREE.Vector4(0, 0, 1e5, 1e5)}, uFowColor: {value: new THREE.Color('#dbe8e1')}, uFowAmt: {value: 0.6}, uFowSoft: {value: 3.2}};
function cloudTexture(){
  const N = 128, P = 6, d = new Uint8Array(N * N * 4), h = (x, y) => { let v = Math.imul(((x % P) + P) % P, 374761393) + Math.imul(((y % P) + P) % P, 668265263); v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
  const n2 = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), e = h(ix + 1, iy + 1); return a + (b - a) * ux + (c + (e - c) * ux - a - (b - a) * ux) * uy; };
  for(let j = 0; j < N; j++) for(let i = 0; i < N; i++){ const v = n2(i / N * P, j / N * P), t = Math.min(1, Math.max(0, (v - .52) / .26)), k = Math.round(255 * t * t * (3 - 2 * t)); d.set([k, k, k, 255], (j * N + i) * 4); }
  const tex = new THREE.DataTexture(d, N, N); tex.wrapS = tex.wrapT = 1000; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true; return tex;
}
export const CLOUD = {uCloudTex: {value: null}, uCloud: {value: new THREE.Vector4(0, 0, 1 / 90, 0.26)}};

let sunChunk = null;
function sunPatch(){
  if(sunChunk === null){
    const src = THREE.ShaderChunk.lights_fragment_begin, needle = 'getDirectionalLightInfo( directionalLight, directLight );';
    sunChunk = src && src.includes(needle) ? src.replace(needle, needle + `
      #if UNROLLED_LOOP_INDEX == 0
        directLight.color *= sunVis();
      #endif`) : '';
  }
  return sunChunk;
}

export function patchWorld(mat){
  if(!CLOUD.uCloudTex.value) CLOUD.uCloudTex.value = cloudTexture();
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, FOW, CLOUD);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFowPos;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fowP = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          fowP = instanceMatrix * fowP;
        #endif
        vFowPos = ( modelMatrix * fowP ).xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vFowPos;
        uniform vec4 uFowRect; uniform vec3 uFowColor; uniform float uFowAmt; uniform float uFowSoft;
        uniform sampler2D uCloudTex; uniform vec4 uCloud;
        float sunVis(){ return 1.0 - uCloud.w * texture2D( uCloudTex, vFowPos * uCloud.z + uCloud.xy ).r; }`)
      .replace('#include <lights_fragment_begin>', () => sunPatch() || '#include <lights_fragment_begin>')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 q = abs( vFowPos - uFowRect.xy ) - uFowRect.zw;
          float d = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
          diffuseColor.rgb = mix( diffuseColor.rgb, uFowColor, smoothstep( -uFowSoft * 0.25, uFowSoft, d ) * uFowAmt );
        }`);
  };
  mat.customProgramCacheKey = () => 'fluffworld1';
  return mat;
}

const cache = new Map();
/** Vertex-coloured Lambert, cached by options. */
export function lambert(opts = {}){
  const key = JSON.stringify(opts);
  let m = cache.get(key);
  if(!m){ m = patchWorld(new THREE.MeshLambertMaterial(Object.assign({vertexColors: true}, opts))); cache.set(key, m); }
  return m;
}

/** Any glTF material -> the same Lambert family (keeps colour, vertex colours, emissive). */
export function toLambert(src){
  const m = new THREE.MeshLambertMaterial({
    name: src.name, color: src.color ? src.color.clone() : new THREE.Color('#ffffff'), map: src.map || null, vertexColors: !!src.vertexColors,
    transparent: !!src.transparent, opacity: src.opacity ?? 1, alphaTest: src.alphaTest || 0, side: src.side ?? 0 /* FrontSide */,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0, 0, 0), emissiveIntensity: src.emissiveIntensity ?? 1,
  });
  if(m.map) m.map.colorSpace = THREE.SRGBColorSpace;
  return patchWorld(m);
}

/** Soft radial disc texture (contact shadows, lantern light pools): alpha falls off from the centre. */
export function discTexture(N = 64, power = 1.6){
  const d = new Uint8Array(N * N * 4);
  for(let j = 0; j < N; j++) for(let i = 0; i < N; i++){ const x = (i + .5) / N * 2 - 1, y = (j + .5) / N * 2 - 1, r = Math.min(1, Math.hypot(x, y)), a = Math.pow(1 - r, power); d.set([255, 255, 255, Math.round(255 * a * (3 - 2 * a) * a)], (j * N + i) * 4); }
  const t = new THREE.DataTexture(d, N, N); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
