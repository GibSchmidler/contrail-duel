// Procedural low-poly jets and missiles (nose points to -Z). Each jet is built from its
// MODELS entry: fuselage, intakes, wings, canards, tails, nozzles, canopy and sensors, with a
// camouflage shader and national markings. Every mesh carries userData.part so a wreck can
// break the airframe apart along real seams (nose, wings, tails).
import * as THREE from 'three';
import { jetOf, DEFAULT_JET } from './aircraft.js';
import { MODELS } from './models_jets.js';
import { drawArt } from './noseart.js';

const PI = Math.PI;

// ---------------- geometry helpers ----------------
// Flat panel from an [x, z] polygon, thickness t, centred on y = 0.
function panelXZ(pts, t) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.rotateX(PI / 2); g.translate(0, t / 2, 0);
  return g;
}
function lathe(prof, segs, sx, sy, y = 0) {
  const g = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(Math.max(r, 0.001), z)), segs);
  g.rotateX(PI / 2); g.scale(sx, sy, 1); g.translate(0, y, 0);
  return orient(g);
}
// Eight-corner block: front face (tl, tr, br, bl) and back face (tl, tr, br, bl).
function block(f, b) {
  const P = [...f, ...b];
  const quads = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 5, 1, 0], [3, 2, 6, 7], [4, 0, 3, 7], [1, 5, 6, 2]];
  const pos = [];
  for (const [a, b2, c, d] of quads) for (const i of [a, b2, c, a, c, d]) pos.push(...P[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
// Make every triangle's winding agree with its vertex normals, so smooth-shaded double-sided
// surfaces light correctly from outside (mirroring a mesh flips its winding).
const _oa = new THREE.Vector3(), _ob = new THREE.Vector3(), _oc = new THREE.Vector3(), _on = new THREE.Vector3();
function orient(g) {
  const P = g.attributes.position, N = g.attributes.normal;
  if (!N) return g;
  const I = g.index, n = I ? I.count : P.count;
  const at = (i) => (I ? I.getX(i) : i);
  const swap = (i, j) => {
    if (I) { const a = I.getX(i); I.setX(i, I.getX(j)); I.setX(j, a); return; }
    for (const A of Object.values(g.attributes)) for (let c = 0; c < A.itemSize; c++) {
      const k1 = i * A.itemSize + c, k2 = j * A.itemSize + c, t = A.array[k1]; A.array[k1] = A.array[k2]; A.array[k2] = t;
    }
  };
  for (let t = 0; t + 2 < n; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    _oa.fromBufferAttribute(P, a); _ob.fromBufferAttribute(P, b).sub(_oa); _oc.fromBufferAttribute(P, c).sub(_oa);
    _ob.cross(_oc);
    _on.fromBufferAttribute(N, a); _oa.fromBufferAttribute(N, b); _on.add(_oa); _oa.fromBufferAttribute(N, c); _on.add(_oa);
    if (_ob.dot(_on) < 0) swap(t + 1, t + 2);
  }
  if (I) I.needsUpdate = true; else for (const A of Object.values(g.attributes)) A.needsUpdate = true;
  return g;
}
const mirrorX = (g) => orient(g.clone().scale(-1, 1, 1));
// Round off a lathe profile [[r, z]...]: extra points on a Catmull-Rom curve through the radii
// (z stays linear so the outline can't fold back on itself).
function smoothProf(prof, sub = 3) {
  const out = [];
  for (let i = 0; i < prof.length - 1; i++) {
    const r0 = prof[Math.max(0, i - 1)][0], [r1, z1] = prof[i], [r2, z2] = prof[i + 1], r3 = prof[Math.min(prof.length - 1, i + 2)][0];
    for (let k = 0; k < sub; k++) {
      const t = k / sub, t2 = t * t, t3 = t2 * t;
      const r = 0.5 * (2 * r1 + (r2 - r0) * t + (2 * r0 - 5 * r1 + 4 * r2 - r3) * t2 + (3 * r1 - r0 - 3 * r2 + r3) * t3);
      out.push([Math.max(i === 0 && k === 0 ? r1 : 0.002, r), z1 + (z2 - z1) * t]);
    }
  }
  out.push(prof[prof.length - 1]);
  return out;
}
// Airfoil thickness along the chord (v = 0 leading edge, 1 trailing edge): round nose, thickest
// a third of the way back, sharp trailing edge. Peaks at 1.
const foilShape = (v) => 2.6 * Math.sqrt(Math.max(0, v)) * (1 - v);
// Local thickness of a surface at span station x: thinner toward the tip, like a real wing.
function foilT(pts, t, x) {
  const xs = pts.map((p) => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs), e = (x1 - x0) * 1e-3;
  const [a0, b0] = chordAt(pts, x0 + e), [a, b] = chordAt(pts, Math.min(x1 - e, Math.max(x0 + e, x)));
  return t * Math.max(0.35, Math.min(1, (b - a) / Math.max(1e-3, b0 - a0)));
}
// A lifting surface from a polygon [[span, chord]...]: span along x, chord along z, thickness t
// along y (centred on y = 0), with an airfoil section, thin edges and closed root and tip.
function foil(pts, t, nu = 5, nv = 7) {
  const xs = pts.map((p) => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs), e = (x1 - x0) * 1e-3;
  const pos = [], idx = [];
  const row = (top) => {
    const base = pos.length / 3;
    for (let i = 0; i <= nu; i++) {
      const x = x0 + e + (x1 - x0 - 2 * e) * (i / nu);
      const [za, zb] = chordAt(pts, x), tl = foilT(pts, t, x) / 2;
      for (let j = 0; j <= nv; j++) {
        const v = j / nv, vv = v * v * (3 - 2 * v) * 0.6 + v * 0.4;          // bunch points at the edges
        pos.push(x, (top ? 1 : -1) * tl * foilShape(vv), za + (zb - za) * vv);
      }
    }
    return base;
  };
  const T = row(true), B = row(false), W = nv + 1;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * W + j, b = a + W, c = b + 1, d = a + 1;
    idx.push(T + a, T + d, T + b, T + b, T + d, T + c);
    idx.push(B + a, B + b, B + d, B + b, B + c, B + d);
  }
  for (const i of [0, nu]) for (let j = 0; j < nv; j++) {      // root and tip caps
    const a = i * W + j, d = a + 1;
    if (i === 0) idx.push(T + a, B + a, T + d, T + d, B + a, B + d);
    else idx.push(T + a, T + d, B + a, T + d, B + d, B + a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Vertical version: a [[z, y]...] fin profile, thickness along x.
function foilZY(pts, t) { const g = foil(pts.map(([z, y]) => [y, z]), t, 4, 6); g.rotateZ(PI / 2); return g; }
// z range of a polygon [[x, z]...] cut at x = xs (for placing decals on wings)
function chordAt(pts, xs) {
  let zmin = 1e9, zmax = -1e9;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length];
    if ((x0 - xs) * (x1 - xs) > 0 || x0 === x1) continue;
    const z = z0 + (z1 - z0) * ((xs - x0) / (x1 - x0));
    zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
  }
  return [zmin, zmax];
}

// ---------------- camouflage shader ----------------
// Paint is computed from the body-space position, so the pattern stays put when a wreck
// tears the airframe into pieces. uScorch blackens it for burnt wreckage.
function paintMaterial(p, scorch = 0, smooth = false, U = null) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: p.metal ?? 0.25, flatShading: !smooth, side: THREE.DoubleSide, envMapIntensity: 0.85 });
  U = U || {
    uTop: { value: new THREE.Color(p.top) }, uBelly: { value: new THREE.Color(p.belly) },
    uPatch: { value: new THREE.Color(p.patch ?? p.top) }, uPatch2: { value: new THREE.Color(p.patch2 ?? p.patch ?? p.top) },
    uPattern: { value: p.pattern || 0 }, uScale: { value: p.scale || 0.2 }, uScorch: { value: scorch },
  };
  m.userData.uniforms = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody; varying vec3 vBodyN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position; vBodyN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBody; varying vec3 vBodyN;
uniform vec3 uTop, uBelly, uPatch, uPatch2; uniform float uPattern, uScale, uScorch;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
// thin dark seam every 'step' metres along one body axis, faded out where it would shimmer
float seam(float c, float step){ float d = abs(fract(c / step + 0.5) - 0.5) * step; float w = max(fwidth(c), 1e-4);
  return (1.0 - smoothstep(0.012, 0.012 + w * 1.5, d)) * (1.0 - smoothstep(0.03, 0.09, w)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 bp = vec3(abs(vBody.x), vBody.y, vBody.z); // symmetric left/right like real schemes
  vec3 bn = normalize(vBodyN);
  float topness = smoothstep(-0.3, 0.25, bn.y);
  vec3 col = mix(uBelly, uTop, topness);
  if (uPattern > 0.5 && uPattern < 1.5) {
    float n = vn(bp * uScale + 3.1) * 0.65 + vn(bp * uScale * 2.3 + 9.7) * 0.35;
    col = mix(col, uPatch, smoothstep(0.55, 0.58, n) * topness);
  } else if (uPattern > 1.5 && uPattern < 2.5) {
    vec3 q = floor(vec3(bp.x * 0.8 + bp.z * 0.6, bp.y * 0.5, bp.z * 0.8 - bp.x * 0.6) * uScale + 0.5);
    float n = h3(q);
    col = mix(col, uPatch, step(0.5, n) * topness);
    col = mix(col, uPatch2, step(0.84, n) * topness);
  } else if (uPattern > 2.5) {
    float n = vn(floor(bp * uScale * 5.0) / 5.0 * 3.0);
    col = mix(col, uPatch, step(0.56, n));
  }
  // panels: each a slightly different shade, with fine seams between them and a little grime
  vec3 cell = floor(vec3(bp.x / 1.35, bp.y / 1.1, bp.z / 1.7));
  col *= 0.965 + h3(cell + 0.37) * 0.07;
  float ln = max(seam(vBody.z, 1.7), seam(bp.x, 1.35) * step(0.6, abs(bn.y)));
  col *= 1.0 - 0.22 * ln;
  col *= 0.93 + 0.07 * vn(bp * 2.7 + 1.3);
  float sn = vn(bp * 1.4 + 7.0);
  col = mix(col, vec3(0.055, 0.05, 0.045), clamp(uScorch * (0.55 + sn * 0.6), 0.0, 1.0));
  diffuseColor.rgb = col;
}`);
  };
  m.customProgramCacheKey = () => (smooth ? 'camoS' : 'camo');
  return m;
}
// Paint for one jet: faceted for flat panels and blocks, smooth for the fuselage and wings.
function paintSet(p, scorch = 0) {
  const flat = paintMaterial(p, scorch, false);
  return { flat, smooth: paintMaterial(p, scorch, true, flat.userData.uniforms) };
}

// ---------------- markings ----------------
const texCache = new Map();
function canvasTex(key, w, h, draw) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}
function starPath(ctx, cx, cy, R, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -PI / 2 + (i * PI) / 5, rr = i % 2 ? r : R;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
}
// Insignia: [texture, width/height aspect]
function insignia(kind) {
  if (typeof document === 'undefined') return null;
  switch (kind) {
    case 'usa': case 'usaFaint': {
      const col = kind === 'usa' ? '#454a51' : '#5f656c';
      return [canvasTex(kind, 512, 256, (c, w, h) => {
        c.strokeStyle = col; c.lineWidth = 10;
        c.beginPath(); c.arc(w / 2, h / 2, 92, 0, PI * 2); c.stroke();
        c.strokeRect(46, h / 2 - 30, 120, 60); c.strokeRect(w - 166, h / 2 - 30, 120, 60);
        starPath(c, w / 2, h / 2 + 6, 88, 34); c.stroke();
      }), 2];
    }
    case 'rus':
      return [canvasTex('rus', 256, 256, (c, w, h) => {
        starPath(c, w / 2, h / 2 + 10, 118, 46);
        c.lineJoin = 'miter'; c.strokeStyle = '#c8241c'; c.lineWidth = 20; c.stroke();
        c.strokeStyle = '#ffffff'; c.lineWidth = 11; c.stroke();
        c.fillStyle = '#d42a20'; c.fill();
      }), 1];
    case 'chn':
      return [canvasTex('chn', 512, 256, (c, w, h) => {
        c.fillStyle = '#e8c020'; c.fillRect(16, h / 2 - 38, w - 32, 76);
        c.fillStyle = '#c8241c'; c.fillRect(26, h / 2 - 28, w - 52, 56);
        c.fillStyle = '#e8c020'; c.beginPath(); c.arc(w / 2, h / 2, 118, 0, PI * 2); c.fill();
        starPath(c, w / 2, h / 2 + 8, 112, 44); c.fillStyle = '#e8c020'; c.fill();
        starPath(c, w / 2, h / 2 + 8, 98, 38); c.fillStyle = '#c8241c'; c.fill();
        c.fillStyle = '#e8c020'; c.font = 'bold 50px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('八一', w / 2, h / 2 + 14);
      }), 2];
    case 'uk':
      return [canvasTex('uk', 256, 256, (c, w, h) => {
        c.fillStyle = '#8aa3bd'; c.beginPath(); c.arc(w / 2, h / 2, 120, 0, PI * 2); c.fill();
        c.fillStyle = '#d0a0a2'; c.beginPath(); c.arc(w / 2, h / 2, 56, 0, PI * 2); c.fill();
      }), 1];
    case 'fr':
      return [canvasTex('fr', 256, 256, (c, w, h) => {
        c.fillStyle = '#2b4c9b'; c.beginPath(); c.arc(w / 2, h / 2, 120, 0, PI * 2); c.fill();
        c.fillStyle = '#f2f2f2'; c.beginPath(); c.arc(w / 2, h / 2, 82, 0, PI * 2); c.fill();
        c.fillStyle = '#c8302b'; c.beginPath(); c.arc(w / 2, h / 2, 42, 0, PI * 2); c.fill();
      }), 1];
    case 'se':
      return [canvasTex('se', 256, 256, (c, w, h) => {
        c.fillStyle = '#2f68b3'; c.beginPath(); c.arc(w / 2, h / 2, 120, 0, PI * 2); c.fill();
        c.fillStyle = '#f2c230';
        const crown = (x, y, s) => {
          c.beginPath(); c.moveTo(x - s, y + s * 0.6); c.lineTo(x - s, y - s * 0.4); c.lineTo(x - s * 0.5, y); c.lineTo(x, y - s * 0.7);
          c.lineTo(x + s * 0.5, y); c.lineTo(x + s, y - s * 0.4); c.lineTo(x + s, y + s * 0.6); c.closePath(); c.fill();
        };
        crown(w / 2 - 44, h / 2 - 30, 30); crown(w / 2 + 44, h / 2 - 30, 30); crown(w / 2, h / 2 + 46, 30);
      }), 1];
  }
  return null;
}
function textTex(text, col, edge) {
  return canvasTex(`t:${text}:${col}:${edge}`, 512, 192, (c, w, h) => {
    c.font = `bold ${text.length > 3 ? 120 : 150}px "Arial Narrow", Arial, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    if (edge) { c.lineWidth = 14; c.strokeStyle = edge; c.lineJoin = 'round'; c.strokeText(text, w / 2, h / 2); }
    c.fillStyle = col; c.fillText(text, w / 2, h / 2);
  });
}
const decalMats = new Map();
function decalMat(tex) {
  if (decalMats.has(tex)) return decalMats.get(tex);
  const m = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.7, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide });
  decalMats.set(tex, m);
  return m;
}

// ---------------- missiles ----------------
// len, r: body; tail/mid/canard: [span, chord] fins; lattice: grid tail fins (R-77);
// intakes: ramjet air intakes (Meteor); colours of body and nose.
const MSL = {
  aim9m:   { len: 2.87, r: 0.064, tail: [0.42, 0.3], canard: [0.36, 0.2], nose: 0x2a2a2a },
  aim9x:   { len: 3.02, r: 0.064, tail: [0.3, 0.22], canard: [0.12, 0.08], nose: 0x7a6a3a },
  aim120:  { len: 3.66, r: 0.089, tail: [0.42, 0.32], mid: [0.32, 0.5], nose: 0xd8d8d0 },
  aim120d: { len: 3.66, r: 0.089, tail: [0.38, 0.32], mid: [0.32, 0.5], nose: 0xd8d8d0, body: 0xdcdcd6 },
  r73:     { len: 2.9, r: 0.085, tail: [0.36, 0.32], canard: [0.3, 0.22], nose: 0x3a3a38, body: 0xcfd1cc },
  r74m:    { len: 2.9, r: 0.085, tail: [0.34, 0.3], canard: [0.26, 0.2], nose: 0x5a5440, body: 0xb9bcb8 },
  r77:     { len: 3.6, r: 0.1, lattice: [0.34, 0.16], mid: [0.12, 1.0], nose: 0xcfcfc8, body: 0xcfd1cc },
  r771:    { len: 3.71, r: 0.1, lattice: [0.34, 0.16], mid: [0.12, 1.0], nose: 0xcfcfc8, body: 0xc7c9c4 },
  r77m:    { len: 3.71, r: 0.1, lattice: [0.3, 0.16], mid: [0.1, 1.1], nose: 0xbfc0b8, body: 0xb6bab7 },
  r27er:   { len: 4.78, r: 0.13, tail: [0.42, 0.5], mid: [0.38, 0.55], canard: [0.22, 0.2], nose: 0xd8d8d0, body: 0xd5d5cf },
  pl10:    { len: 3.0, r: 0.08, tail: [0.24, 0.3], nose: 0x7a6a3a, body: 0xd8d8d4 },
  pl12:    { len: 3.93, r: 0.1, tail: [0.4, 0.35], mid: [0.25, 0.6], nose: 0xd8d8d0, body: 0xd4d4ce },
  pl15:    { len: 4.0, r: 0.1, tail: [0.24, 0.32], nose: 0xd8d8d0, body: 0xd0d0cc },
  irist:   { len: 2.94, r: 0.064, tail: [0.25, 0.25], canard: [0.08, 0.5], nose: 0x5a4a30, body: 0xe0e0dc },
  micair:  { len: 3.1, r: 0.08, tail: [0.25, 0.28], mid: [0.06, 1.6], nose: 0x7a6a3a, body: 0xe2e2de },
  micaem:  { len: 3.1, r: 0.08, tail: [0.25, 0.28], mid: [0.06, 1.6], nose: 0xd8d8d0, body: 0xe2e2de },
  meteor:  { len: 3.65, r: 0.089, tail: [0.32, 0.35], intakes: true, nose: 0xd8d8d0, body: 0xe6e6e2 },
  // air-to-ground: bombs are olive drab with a yellow band; pods are blunt tubes
  mk82:    { len: 2.2, r: 0.14, bomb: true, tail: [0.22, 0.35], nose: 0x4a5236, body: 0x4f5739 },
  ofab250: { len: 2.1, r: 0.16, bomb: true, tail: [0.2, 0.3], nose: 0x3d4a34, body: 0x44523a },
  gb250:   { len: 2.1, r: 0.15, bomb: true, tail: [0.2, 0.3], nose: 0x4a5236, body: 0x56604a },
  gbu12:   { len: 3.3, r: 0.14, bomb: true, tail: [0.38, 0.45], canard: [0.12, 0.3], nose: 0x8a8a80, body: 0x4f5739 },
  gbu38:   { len: 2.4, r: 0.14, bomb: true, tail: [0.22, 0.4], mid: [0.05, 0.8], nose: 0x4f5739, body: 0x4f5739 },
  kab500:  { len: 3.05, r: 0.2, bomb: true, tail: [0.3, 0.45], canard: [0.14, 0.3], nose: 0xb8b8b0, body: 0x7b8a78 },
  ls6:     { len: 3.0, r: 0.18, bomb: true, tail: [0.24, 0.4], mid: [0.9, 0.35], nose: 0x8a9086, body: 0x8a9086 },
  pw4:     { len: 3.0, r: 0.13, bomb: true, tail: [0.36, 0.4], canard: [0.1, 0.25], nose: 0x8a8a80, body: 0x6a7060 },
  hammer:  { len: 3.1, r: 0.14, bomb: true, tail: [0.3, 0.4], mid: [0.28, 0.5], nose: 0xb5b5ae, body: 0x8a8e88 },
  agm65:   { len: 2.5, r: 0.15, tail: [0.18, 0.4], mid: [0.28, 1.1], nose: 0x2a2a2a, body: 0xd8d8d2 },
  kh29t:   { len: 3.9, r: 0.2, tail: [0.24, 0.4], mid: [0.32, 0.9], canard: [0.16, 0.3], nose: 0x2a2a2a, body: 0xc0c4bc },
  akd10:   { len: 1.8, r: 0.09, tail: [0.12, 0.2], canard: [0.08, 0.15], nose: 0x2a2a2a, body: 0xd0d0ca },
  brim:    { len: 1.8, r: 0.09, tail: [0.12, 0.25], nose: 0x3a3a3a, body: 0xd8d8d2 },
  agm88:   { len: 4.17, r: 0.13, tail: [0.3, 0.35], mid: [0.3, 0.9], nose: 0xd8d8d0, body: 0xe2e2dc },
  kh31p:   { len: 4.7, r: 0.18, tail: [0.3, 0.4], mid: [0.25, 0.8], intakes: true, nose: 0xd0d0c8, body: 0xd5d8d0 },
  yj91:    { len: 4.7, r: 0.18, tail: [0.3, 0.4], mid: [0.25, 0.8], intakes: true, nose: 0xd0d0c8, body: 0xd5d5cf },
  alarm:   { len: 4.3, r: 0.11, tail: [0.24, 0.3], mid: [0.25, 0.8], nose: 0xd8d8d0, body: 0xe2e2dc },
  agm84:   { len: 3.85, r: 0.17, tail: [0.26, 0.35], mid: [0.35, 0.6], nose: 0x3a3a3a, body: 0xd8d8d2 },
  kh35:    { len: 4.4, r: 0.21, tail: [0.24, 0.35], mid: [0.32, 0.6], nose: 0x3a3a3a, body: 0xc8ccc4 },
  yj83:    { len: 5.0, r: 0.18, tail: [0.26, 0.4], mid: [0.32, 0.7], nose: 0x3a3a3a, body: 0xc8ccc4 },
  exocet:  { len: 4.7, r: 0.18, tail: [0.26, 0.4], mid: [0.32, 0.7], nose: 0x3a3a3a, body: 0xd8d8d2 },
  hydra:   { len: 1.7, r: 0.21, pod: true, nose: 0x50574a, body: 0x50574a },
  s8:      { len: 2.75, r: 0.26, pod: true, nose: 0xa0a59a, body: 0xa0a59a },
  hf90:    { len: 2.3, r: 0.24, pod: true, nose: 0x8a9086, body: 0x8a9086 },
  sneb:    { len: 2.0, r: 0.2, pod: true, nose: 0xb0b2aa, body: 0xb0b2aa },
  rocket:  { len: 1.4, r: 0.04, tail: [0.08, 0.1], nose: 0x5a5a52, body: 0xcfcfc8 },
  // surface-to-air
  pac2:    { len: 5.3, r: 0.2, tail: [0.42, 0.6], nose: 0xd8d8d0, body: 0xe2e2dc },
  sm2:     { len: 4.7, r: 0.17, tail: [0.38, 0.5], mid: [0.12, 1.6], nose: 0xd8d8d0, body: 0xe2e2dc },
  s300:    { len: 7.5, r: 0.26, tail: [0.42, 0.6], nose: 0xd8d8d0, body: 0xcfd1cc },
  buk:     { len: 5.5, r: 0.2, tail: [0.42, 0.6], mid: [0.18, 1.4], nose: 0xd8d8d0, body: 0xcfd1cc },
  tor:     { len: 2.9, r: 0.12, tail: [0.3, 0.3], canard: [0.16, 0.2], nose: 0xd8d8d0, body: 0xcfd1cc },
  pantsir: { len: 3.2, r: 0.09, tail: [0.2, 0.25], nose: 0x6a7260, body: 0x6a7260 },
  hq9:     { len: 6.8, r: 0.24, tail: [0.42, 0.6], nose: 0xd8d8d0, body: 0xd4d4ce },
  hq16:    { len: 5.2, r: 0.2, tail: [0.4, 0.55], mid: [0.16, 1.3], nose: 0xd8d8d0, body: 0xd4d4ce },
  hq7:     { len: 3.0, r: 0.08, tail: [0.24, 0.25], canard: [0.12, 0.2], nose: 0xd8d8d0, body: 0xd4d4ce },
  redut:   { len: 4.75, r: 0.12, tail: [0.3, 0.4], nose: 0xd8d8d0, body: 0xcfd1cc },
  aster30: { len: 4.9, r: 0.09, tail: [0.24, 0.4], mid: [0.06, 1.4], nose: 0xd8d8d0, body: 0xe2e2de },
  aster15: { len: 4.2, r: 0.09, tail: [0.24, 0.4], mid: [0.06, 1.4], nose: 0xd8d8d0, body: 0xe2e2de },
  slamraam:{ len: 3.66, r: 0.089, tail: [0.42, 0.32], mid: [0.32, 0.5], nose: 0xd8d8d0 },
  iristsl: { len: 3.5, r: 0.08, tail: [0.25, 0.25], canard: [0.08, 0.5], nose: 0x5a4a30, body: 0xe0e0dc },
  sea_sparrow: { len: 3.7, r: 0.1, tail: [0.3, 0.3], mid: [0.08, 1.2], nose: 0xd8d8d0, body: 0xe2e2dc },
  stinger: { len: 1.5, r: 0.035, tail: [0.08, 0.1], canard: [0.04, 0.06], nose: 0x2a2a2a, body: 0x6a7260 },
  igla:    { len: 1.6, r: 0.036, tail: [0.08, 0.1], canard: [0.04, 0.06], nose: 0x2a2a2a, body: 0x6a7260 },
  qw2:     { len: 1.5, r: 0.036, tail: [0.08, 0.1], canard: [0.04, 0.06], nose: 0x2a2a2a, body: 0x6a7260 },
  mistral: { len: 1.8, r: 0.045, tail: [0.08, 0.12], canard: [0.04, 0.06], nose: 0x2a2a2a, body: 0xd0d0ca },
};
const _mslMat = new Map();
const mslMat = (hex, o = {}) => {
  const k = hex + JSON.stringify(o);
  if (!_mslMat.has(k)) _mslMat.set(k, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.42, metalness: 0.15, envMapIntensity: 0.6, ...o }));
  return _mslMat.get(k);
};
const _mslCache = new Map();
// One shared model per weapon type; each call returns a copy that shares its geometry.
export function buildMissileMesh(key = 'aim9x') {
  if (!MSL[key]) key = 'aim9x';
  if (!_mslCache.has(key)) _mslCache.set(key, makeMissile(MSL[key]));
  return _mslCache.get(key).clone();
}
// A swept, clipped-delta fin [span, chord] for a body of radius R; trailing edge at z = zt.
function finGeo(span, chord, R, zt, thick) {
  const g = foil([[0, zt - chord], [span, zt - chord * 0.42], [span, zt - chord * 0.08], [0, zt]], thick, 1, 4);
  g.translate(R * 0.96, 0, 0);
  return g;
}
function makeMissile(d) {
  const g = new THREE.Group();
  const white = mslMat(d.body || 0xe6e6e2), nose = mslMat(d.nose, { roughness: 0.25 }), band = mslMat(0xd8b400), brown = mslMat(0x8a5a2c), dark = mslMat(0x2a2b2c, { metalness: 0.6 });
  const R = d.r * 1.6, L = d.len, h = L / 2;   // slightly oversized so they read at a distance
  const add = (geo, m) => { g.add(new THREE.Mesh(geo, m)); };
  const ring = (r, w, z, m) => { const b = new THREE.CylinderGeometry(r, r, w, 16, 1, true); b.rotateX(PI / 2); b.translate(0, 0, z); add(b, m); };
  if (d.pod) {
    // rocket pod: a tube with a rounded tail fairing and a ring of rocket tubes in the face
    add(lathe(smoothProf([[R * 0.97, -h], [R, -h + 0.08], [R, h - 0.3], [R * 0.75, h], [R * 0.2, h + 0.28], [0.001, h + 0.32]]), 16, 1, 1), white);
    const face = new THREE.CircleGeometry(R * 0.97, 18); face.rotateY(PI); face.translate(0, 0, -h); add(face, mslMat(0x1c1d1e));
    const tube = new THREE.CylinderGeometry(R * 0.2, R * 0.2, 0.08, 8); tube.rotateX(PI / 2);
    const tips = [[0, 0]]; for (let i = 0; i < 6; i++) tips.push([Math.cos(i * PI / 3) * R * 0.6, Math.sin(i * PI / 3) * R * 0.6]);
    for (const [x, y] of tips) { const t = tube.clone(); t.translate(x, y, -h + 0.01); add(t, mslMat(0x3c3e40)); }
    ring(R * 1.01, 0.1, -h + 0.25, dark); ring(R * 1.01, 0.1, h - 0.45, dark);
    return g;
  }
  if (d.bomb) {
    // low-drag bomb: long ogive nose, parallel body, tapering tail cone; guided ones get a seeker
    const nl = R * (d.canard ? 2.2 : 3.0);
    const prof = d.canard
      ? [[0.001, -h - 0.25], [R * 0.45, -h - 0.22], [R * 0.55, -h], [R * 0.85, -h + nl * 0.5], [R, -h + nl], [R, h - L * 0.3], [R * 0.55, h]]
      : [[0.001, -h], [R * 0.5, -h + nl * 0.25], [R * 0.85, -h + nl * 0.6], [R, -h + nl], [R, h - L * 0.3], [R * 0.55, h]];
    add(lathe(smoothProf(prof), 16, 1, 1), white);
    if (d.canard) { const sk = new THREE.SphereGeometry(R * 0.45, 12, 8); sk.translate(0, 0, -h - 0.22); add(sk, nose); }
    ring(R * 1.01, 0.07, -h + nl + 0.05, band);
    for (let i = 0; i < 4; i++) {
      const f = finGeo(d.tail[0], d.tail[1], R * 0.6, h, 0.02); f.rotateZ(i * PI / 2 + PI / 4); add(f, white);
      if (d.canard) { const c = finGeo(d.canard[0], d.canard[1], R * 0.55, -h + 0.1, 0.02); c.rotateZ(i * PI / 2 + PI / 4); add(c, white); }
      if (d.mid) { const m = finGeo(d.mid[0], d.mid[1], R, 0.3, 0.025); m.rotateZ(i * PI / 2 + PI / 4); add(m, white); }
    }
    return g;
  }
  // missile: ogive nose (radome or seeker window), body with warhead and motor bands, boat-tail and nozzle
  const nl = d.r > 0.09 ? Math.min(0.75, L * 0.17) : Math.min(0.45, L * 0.14);
  const ir = !d.intakes && d.nose < 0x808080;  // dark nose: an IR seeker dome
  const noseProf = ir
    ? [[0.001, -h - 0.02], [R * 0.55, -h], [R * 0.85, -h + nl * 0.35], [R, -h + nl]]
    : [[0.001, -h - nl * 0.04], [R * 0.32, -h + nl * 0.1], [R * 0.62, -h + nl * 0.32], [R * 0.86, -h + nl * 0.62], [R, -h + nl]];
  add(lathe(smoothProf(noseProf), 16, 1, 1), nose);
  add(lathe([[R, -h + nl], [R, h - 0.12], [R * 0.86, h]], 16, 1, 1), white);
  const nz = new THREE.CylinderGeometry(R * 0.7, R * 0.6, 0.1, 12, 1, true); nz.rotateX(PI / 2); nz.translate(0, 0, h + 0.04); add(nz, dark);
  const nd = new THREE.CircleGeometry(R * 0.6, 12); nd.translate(0, 0, h + 0.02); add(nd, mslMat(0x101010));
  ring(R * 1.012, 0.06, -h + nl + L * 0.12, band);
  ring(R * 1.012, 0.05, -h + nl + L * 0.32, brown);
  const fins = (span, chord, zt, thick = 0.016) => {
    for (let i = 0; i < 4; i++) { const f = finGeo(span, chord, R, zt, thick); f.rotateZ(i * PI / 2 + PI / 4); add(f, white); }
  };
  if (d.tail) fins(d.tail[0], d.tail[1], h - 0.02);
  if (d.lattice) {
    // grid fins: a short frame on each tail station
    for (let i = 0; i < 4; i++) {
      const fr = new THREE.BoxGeometry(d.lattice[0], 0.05, d.lattice[1]); fr.translate(R + d.lattice[0] / 2, 0, h - 0.1);
      const fr2 = new THREE.BoxGeometry(0.04, 0.22, d.lattice[1]); fr2.translate(R + d.lattice[0], 0, h - 0.1);
      fr.rotateZ(i * PI / 2 + PI / 4); fr2.rotateZ(i * PI / 2 + PI / 4); add(fr, white); add(fr2, white);
    }
  }
  if (d.mid) fins(d.mid[0], d.mid[1], d.mid[1] * 0.45, 0.018);
  if (d.canard) fins(d.canard[0], d.canard[1], -h + nl + d.canard[1] + 0.05, 0.014);
  if (d.intakes) for (const sd of [-1, 1]) {
    const b = lathe(smoothProf([[0.06, -0.45], [0.08, -0.3], [0.08, 0.3], [0.04, 0.55]]), 10, 1, 1);
    b.translate(sd * (R + 0.05), -R * 0.45, 0.35); add(b, white);
    const m = new THREE.CircleGeometry(0.06, 10); m.rotateY(PI); m.translate(sd * (R + 0.05), -R * 0.45, -0.08); add(m, mslMat(0x101010));
  }
  return g;
}

// ---------------- jets ----------------
const _glass = {
  smoke: new THREE.MeshStandardMaterial({ color: 0x2a3d52, roughness: 0.06, metalness: 0.85, envMapIntensity: 1.3 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xa88f4e, roughness: 0.08, metalness: 0.95, envMapIntensity: 1.2 }),
};
const _dark = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 0.5, metalness: 0.7, flatShading: true, side: THREE.DoubleSide });
const _petal = new THREE.MeshStandardMaterial({ color: 0x5c5853, roughness: 0.42, metalness: 0.85, flatShading: true, side: THREE.DoubleSide });
const _mouth = new THREE.MeshBasicMaterial({ color: 0x0a0b0c, side: THREE.DoubleSide });
const _burnt = new THREE.MeshStandardMaterial({ color: 0x6b5d50, roughness: 0.45, metalness: 0.8, flatShading: true, side: THREE.DoubleSide });
const _frame = new THREE.MeshStandardMaterial({ color: 0x2f3237, roughness: 0.6, metalness: 0.4 });

// opts.scorch (0..1) builds burnt wreckage: no flames, stores or markings.
export function buildJet(typeKey = DEFAULT_JET, opts = {}) {
  const key = MODELS[typeKey] ? typeKey : DEFAULT_JET;
  const M = MODELS[key], T = jetOf(key), P = M.paint;
  const wreck = opts.scorch != null;
  const g = new THREE.Group();
  const PS = paintSet(P, wreck ? opts.scorch : 0), paint = PS.flat, paintS = PS.smooth;
  const F = M.fus, round = F.segs > 8;          // stealth jets keep a faceted, chined fuselage
  const radome = new THREE.MeshStandardMaterial({ color: P.radome, roughness: 0.45, metalness: 0.15, flatShading: !round, side: THREE.DoubleSide, envMapIntensity: 0.85 });
  if (wreck) radome.color.lerp(new THREE.Color(0x111111), opts.scorch * 0.8);
  const add = (geo, mat, part) => { const m = new THREE.Mesh(geo, mat); m.userData.part = part; g.add(m); return m; };
  const both = (geo, mat, partR, partL) => { add(geo, mat, partR); add(mirrorX(geo), mat, partL || partR); };

  // fuselage: radome, forward fuselage and the rest, split where the airframe would tear
  const prof = smoothProf(F.prof), segs = round ? 24 : F.segs, fusMat = round ? paintS : paint;
  const sp = F.split;
  const k = prof.findIndex(([, z]) => z > sp);
  const [r0, z0] = prof[k - 1], [r1, z1] = prof[k];
  const rs = r0 + (r1 - r0) * ((sp - z0) / (z1 - z0));
  const front = [...prof.slice(0, k), [rs, sp]], back = [[rs, sp], ...prof.slice(k)];
  const radLen = Math.min(2.4, (sp - prof[0][1]) * 0.55);
  const rk = Math.max(1, front.findIndex(([, z]) => z > prof[0][1] + radLen));
  add(lathe(front.slice(0, rk + 1), segs, F.sx, F.sy, F.y || 0), radome, 'nose');
  add(lathe(front.slice(rk), segs, F.sx, F.sy, F.y || 0), fusMat, 'nose');
  add(lathe(back, segs, F.sx, F.sy, F.y || 0), fusMat, 'core');
  if (wreck) {
    const cap = new THREE.CircleGeometry(rs * 0.92, 10); cap.scale(F.sx, F.sy, 1); cap.translate(0, F.y || 0, sp);
    add(cap, _dark, 'nose'); add(cap.clone().translate(0, 0, 0.02), _dark, 'core');
  }

  // flat lifting body between nacelles (Flankers, MiG-29, F-15), LERX, tail stinger
  if (M.body) { const b = M.body; const geo = panelXZ(b.pts, b.t); geo.translate(0, b.y, 0); both(geo, paint, 'core'); }
  if (M.lerx) { const b = M.lerx; const geo = foil(b.pts, b.t, 3, 6); geo.translate(0, b.y, 0); both(geo, paintS, 'core'); }
  if (M.stinger) {
    const s = M.stinger;
    add(lathe(smoothProf([[s.r, s.z0], [s.r * 0.95, (s.z0 + s.z1) / 2], [s.r * 0.6, s.z1 - 0.3], [0.05, s.z1]]), 14, 1, 1, s.y), paintS, 'core');
  }

  // intakes and engine nacelles
  for (const n of M.nacelles || []) {
    const hw = n.w / 2, hh = n.h / 2, hw1 = n.w1 / 2, hh1 = n.h1 / 2;
    const zf = n.z0, zb = n.z1, L = n.lip;
    // front corners (tl, tr, br, bl); the lip rakes the mouth
    let ztl = zf, ztr = zf, zbr = zf, zbl = zf;
    if (n.intake === 'rect' || n.intake === 'dsi') { zbl = zbr = zf + L; }                     // top lip forward
    if (n.intake === 'chin' || n.intake === 'chin2') { ztl = ztr = zf + L; }                   // lower lip forward ("smile")
    if (n.intake === 'caret') { zbr = zf + L * 0.5; ztl = zf + L * 0.5; zbl = zf + L; }         // swept in two planes
    const x = n.x, y = n.y;
    const fq = [[x - hw, y + hh, ztl], [x + hw, y + hh, ztr], [x + hw, y - hh, zbr], [x - hw, y - hh, zbl]];
    const bq = [[x - hw1, y + hh1, zb], [x + hw1, y + hh1, zb], [x + hw1, y - hh1, zb], [x - hw1, y - hh1, zb]];
    let geo;
    if (n.intake === 'round') {
      geo = new THREE.CylinderGeometry(hw, hw1, zb - zf, 12, 1, false, PI, PI); geo.rotateX(PI / 2); geo.scale(1, hh / hw, 1); geo.translate(x - hw * 0.4, y, (zf + zb) / 2);
    } else geo = block(fq, bq);
    const mouth = block(fq.map(([a, b, c]) => [x + (a - x) * 0.86, y + (b - y) * 0.82, c + 0.02]), fq.map(([a, b, c]) => [x + (a - x) * 0.86, y + (b - y) * 0.82, c + 0.25]));
    if (x === 0) { add(geo, paint, 'core'); add(mouth, _mouth, 'core'); }
    else { both(geo, paint, 'core'); both(mouth, _mouth, 'core'); }
    if (n.intake === 'dsi') { // diverterless bump ahead of the mouth
      const bump = new THREE.SphereGeometry(1, 10, 6); bump.scale(n.w * 0.32, 0.22, 0.7);
      bump.translate(x - Math.sign(x) * hw * 0.9, x === 0 ? y + hh : y + hh * 0.2, zf - 0.1);
      if (x === 0) add(bump, paint, 'core'); else both(bump, paint, 'core');
    }
    if (n.intake === 'round') { // half shock cone (Rafale)
      const c = new THREE.ConeGeometry(hw * 0.45, 0.6, 8); c.rotateX(-PI / 2); c.translate(x - hw * 0.75, y, zf - 0.15);
      both(c, _dark, 'core');
    }
    if (n.intake === 'chin2') { // Typhoon's split "smiling" intake
      const sp2 = new THREE.BoxGeometry(0.08, n.h * 0.8, 0.5); sp2.translate(0, y, zf + L * 0.5);
      add(sp2, paint, 'core');
    }
  }

  // nozzles and afterburner flames
  const flames = [];
  const flameMats = {
    outer: new THREE.MeshBasicMaterial({ color: 0xff8a3d, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    inner: new THREE.MeshBasicMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    disc: new THREE.MeshBasicMaterial({ color: 0xff7030, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  };
  const nozzleList = [];
  for (const n of M.nozzles) { nozzleList.push(n); if (n.x !== 0) nozzleList.push({ ...n, x: -n.x }); }
  for (const n of nozzleList) {
    if (n.type === '2d') {
      const hz = n.len / 2;
      const fq = [[-n.w / 2, n.h / 2, -hz], [n.w / 2, n.h / 2, -hz], [n.w / 2, -n.h / 2, -hz], [-n.w / 2, -n.h / 2, -hz]];
      const bq = [[-n.w / 2, n.h * 0.38, hz], [n.w / 2, n.h * 0.38, hz], [n.w / 2, -n.h * 0.38, hz], [-n.w / 2, -n.h * 0.38, hz]];
      const geo = block(fq, bq); geo.translate(n.x, n.y, n.z);
      add(geo, _dark, 'core');
    } else {
      // engine can, then a ring of overlapping petals ("turkey feathers") that narrows to the exit
      const can = new THREE.CylinderGeometry(n.r * 1.02, n.r * 1.0, n.len * 0.35, 20, 1, true); can.rotateX(PI / 2); can.translate(n.x, n.y, n.z - n.len * 0.32);
      add(can, n.type === 'tvc' ? _dark : _burnt, 'core');
      const pet = new THREE.CylinderGeometry(n.r * 1.0, n.r * (n.type === 'tvc' ? 0.93 : 0.86), n.len * 0.68, 16, 1, true); pet.rotateX(PI / 2); pet.translate(n.x, n.y, n.z + n.len * 0.16);
      add(pet, n.type === 'tvc' ? _burnt : _petal, 'core');
      const lip = new THREE.TorusGeometry(n.r * (n.type === 'tvc' ? 0.93 : 0.86), 0.025, 4, 20); lip.translate(n.x, n.y, n.z + n.len / 2);
      add(lip, _dark, 'core');
      // inside: a dark liner and the flameholder rings
      const liner = new THREE.CylinderGeometry(n.r * 0.8, n.r * 0.84, n.len * 0.8, 16, 1, true); liner.rotateX(PI / 2); liner.translate(n.x, n.y, n.z + n.len * 0.05);
      add(liner, _mouth, 'core');
      const fh = new THREE.TorusGeometry(n.r * 0.45, 0.03, 4, 16); fh.translate(n.x, n.y, n.z - n.len * 0.2);
      add(fh, _petal, 'core');
    }
    const disc = new THREE.CircleGeometry(n.r * 0.8, 16); disc.translate(n.x, n.y, n.z - n.len * 0.3);
    add(disc, _mouth, 'core');
    if (!wreck) {
      const fg = new THREE.Group();
      fg.position.set(n.x, n.y, n.z + n.len / 2 - 0.05);
      const sc = n.r / 0.62;
      const outer = new THREE.ConeGeometry(0.62 * sc, 4 * sc, 14, 1, true); outer.rotateX(PI / 2); outer.translate(0, 0, 2 * sc);
      const inner = new THREE.ConeGeometry(0.4 * sc, 2.5 * sc, 12, 1, true); inner.rotateX(PI / 2); inner.translate(0, 0, 1.25 * sc);
      fg.add(new THREE.Mesh(outer, flameMats.outer), new THREE.Mesh(inner, flameMats.inner), new THREE.Mesh(new THREE.CircleGeometry(0.66 * sc, 14), flameMats.disc));
      if (n.type === '2d') fg.scale.set(1.3, 0.6, 1);
      fg.userData.base = fg.scale.clone();
      fg.traverse((o) => { o.userData.part = 'flame'; });
      g.add(fg); flames.push(fg);
    }
  }

  // wings, canards, stabilators
  const surface = (S, partR, partL) => {
    const geo = foil(S.pts, S.t);
    if (S.dihedral) geo.rotateZ(S.dihedral);
    geo.translate(0, S.y, 0);
    both(geo, paint, partR, partL);
  };
  surface(M.wing, 'wingR', 'wingL');
  if (M.canard) surface(M.canard, 'nose');
  if (M.stab) surface(M.stab, 'stabR', 'stabL');
  if (M.tipPods) {
    const [x, y, z, len, r] = M.tipPods;
    const pod = lathe(smoothProf([[0, z - len / 2 - 0.25], [r * 0.7, z - len / 2], [r, z - len / 2 + 0.4], [r, z + len / 2 - 0.3], [r * 0.6, z + len / 2]]), 12, 1, 1, y);
    pod.translate(x, 0, 0);
    both(pod, radome, 'wingR', 'wingL');
  }

  // vertical tails (single on the centreline, or a canted pair), ventral fins
  const finMatrix = (x, y0, cant, side) => new THREE.Matrix4().makeTranslation(x * side, y0, 0).multiply(new THREE.Matrix4().makeRotationZ(-cant * side));
  const fs = M.fins;
  const finParts = fs.x === 0 ? [[1, 'fin']] : [[1, 'finR'], [-1, 'finL']];
  const finDecals = [];
  for (const [side, part] of finParts) {
    const mtx = finMatrix(fs.x, fs.y0, fs.cant, side);
    const geo = foilZY(fs.pts, fs.t); geo.applyMatrix4(mtx);
    add(geo, paintS, part);
    finDecals.push({ mtx, part, side });
  }
  if (M.ventral) {
    const v = M.ventral;
    for (const side of [1, -1]) {
      const geo = foilZY(v.pts, 0.08); geo.applyMatrix4(finMatrix(v.x, v.y0, -v.cant, side));
      add(geo, paintS, 'core');
    }
  }

  // canopy, sensors, probe
  const C = M.canopy;
  const can = new THREE.SphereGeometry(1, 24, 14); can.scale(C.w, C.h, C.len / 2); can.translate(0, C.y, C.z);
  const canopy = add(can, _glass[C.glass || 'smoke'], 'canopy');
  // the sill the canopy sits on
  const sill = new THREE.TorusGeometry(1, 0.045, 4, 28); sill.rotateX(PI / 2); sill.scale(C.w * 1.0, 1, C.len / 2 * 1.0); sill.translate(0, C.y + 0.03, C.z);
  add(sill, _frame, 'canopy');
  if (C.framed) {
    const fr = new THREE.TorusGeometry(1, 0.04, 4, 16, PI); fr.scale(C.w * 1.02, C.h * 1.02, 1); fr.translate(0, C.y, C.z - C.len * 0.18);
    add(fr, _frame, 'canopy');
  }
  if (M.irst) { const b = new THREE.SphereGeometry(0.17, 10, 8); b.translate(...M.irst); add(b, _glass.gold, 'nose'); }
  if (M.probe) {
    const len = 1.3, pr = new THREE.CylinderGeometry(0.03, 0.05, len, 6); pr.rotateX(PI / 2);
    if (M.probe === 'side') pr.translate(0.45, 0.55, prof[0][1] + 2.2); else pr.translate(0, F.y || 0, prof[0][1] - len / 2 + 0.05);
    add(pr, _dark, 'nose');
  }

  // ---- markings ----
  if (!wreck && typeof document !== 'undefined') {
    const ins = insignia(P.ins);
    const finPts = fs.pts.map(([z, y]) => [y, z]), finHt = (y) => foilT(finPts, fs.t, y) / 2 + 0.015;
    const decal = (tex, w, h, mtx, part) => {
      const geo = new THREE.PlaneGeometry(w, h); geo.applyMatrix4(mtx);
      const m = new THREE.Mesh(geo, decalMat(tex)); m.userData.part = part; m.renderOrder = 1; g.add(m);
    };
    const W = M.wing, tipX = Math.max(...W.pts.map((p) => p[0]));
    const xs = tipX * 0.66, [za, zb] = chordAt(W.pts, xs), zc = (za + zb) / 2;
    if (ins) {
      const [tex, asp] = ins;
      const s = Math.min(1.5, (zb - za) * 0.75) * (asp > 1 ? 0.8 : 1);
      const dih = (W.dihedral || 0) * xs;
      const ht = foilT(W.pts, W.t, xs) / 2 + 0.015;
      const yTop = (W.y || 0) + ht, yBot = (W.y || 0) - ht;
      const wingDecal = (side, top) => decal(tex, s * asp, s, new THREE.Matrix4().makeTranslation(side * xs, (top ? yTop : yBot) + dih, zc).multiply(new THREE.Matrix4().makeRotationX(top ? -PI / 2 : PI / 2)), side > 0 ? 'wingR' : 'wingL');
      // USA style: top of the left wing and bottom of the right; others both wings
      if (P.ins.startsWith('usa')) { wingDecal(-1, true); wingDecal(1, false); }
      else { wingDecal(1, true); wingDecal(-1, true); wingDecal(1, false); wingDecal(-1, false); }
      if (P.insFus) {
        const [x, y, z, sz] = P.insFus;
        for (const side of [1, -1]) decal(tex, sz * asp, sz, new THREE.Matrix4().makeTranslation(side * x, y, z).multiply(new THREE.Matrix4().makeRotationY(side * PI / 2)), 'core');
      }
      if (P.finIns) for (const fd of finDecals) {
        const zc2 = (fs.pts[0][0] + fs.pts[1][0] + fs.pts[2][0] + fs.pts[3][0]) / 4, yc = fs.pts[2][1] * 0.5;
        const sz = Math.min(1.3, fs.pts[2][1] * 0.42);
        for (const face of [1, -1]) {
          if (fs.x !== 0 && face !== fd.side) continue; // a pair of fins: outer faces only
          decal(tex, sz * asp, sz, fd.mtx.clone().multiply(new THREE.Matrix4().makeTranslation(face * finHt(yc), yc, zc2 + 0.3)).multiply(new THREE.Matrix4().makeRotationY(face * PI / 2)), fd.part);
        }
      }
    }
    if (P.tail) {
      const tex = textTex(P.tail, P.tailCol, null);
      for (const fd of finDecals) {
        const zc2 = (fs.pts[1][0] + fs.pts[2][0]) / 2 - 0.4, yc = fs.pts[2][1] * 0.55;
        for (const face of [1, -1]) {
          if (fs.x !== 0 && face !== fd.side) continue;
          decal(tex, 1.9, 0.72, fd.mtx.clone().multiply(new THREE.Matrix4().makeTranslation(face * finHt(yc), yc, zc2)).multiply(new THREE.Matrix4().makeRotationY(face * PI / 2)), fd.part);
        }
      }
    }
    if (P.bort) {
      const [x, y, z, sz] = P.bortPos;
      const tex = textTex(P.bort, P.bortCol, P.bortEdge);
      for (const side of [1, -1]) decal(tex, sz * 2.7, sz, new THREE.Matrix4().makeTranslation(side * x, y, z).multiply(new THREE.Matrix4().makeRotationY(side * PI / 2)), 'nose');
    }
  }

  // ---- stores: one mesh per missile type this jet can carry, at each station ----
  const used = new Set(); for (const L of Object.values(T.loadouts)) for (const s of L.st) if (s) used.add(s);
  const stations = wreck ? [] : T.stations.map(([x, y, z, kind]) => {
    const st = {};
    if (kind === 'bay') return st; // internal: out of sight until launch
    for (const mk of used) {
      const m = buildMissileMesh(mk);
      m.position.set(x, y, z);
      m.visible = false; m.traverse((o) => { o.userData.part = 'store'; }); g.add(m); st[mk] = m;
    }
    if (kind === 'wing' || kind === 'body') {
      const ph = kind === 'wing' ? Math.max(0.2, (M.wing.y || 0) - y - 0.1) : 0.25;
      const py = new THREE.Mesh(new THREE.BoxGeometry(0.12, ph, 1.5), paint); py.position.set(x, y + 0.1 + ph / 2, z);
      py.userData.part = kind === 'wing' ? (x > 0 ? 'wingR' : 'wingL') : 'core'; g.add(py);
    } else if (kind === 'tip') {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 2.6), paint); rail.position.set(x, y, z);
      rail.userData.part = x > 0 ? 'wingR' : 'wingL'; g.add(rail);
    }
    return st;
  });

  g.traverse((o) => { o.frustumCulled = true; });
  return {
    group: g, type: key, flames, canopy, model: M,
    cockpit: [0, C.y - 0.15, C.z + 0.2],
    setStores(stores) { stations.forEach((st, i) => { for (const k2 in st) st[k2].visible = !!stores && stores[i] === k2; }); },
    setThrottle(eng, t) {
      const ab = Math.max(0, (eng - 1) / 0.2);
      const flick = 0.9 + 0.1 * Math.sin(t * 60) + 0.05 * Math.sin(t * 97);
      const len = (0.25 + eng * 0.35 + ab * 1.2) * flick;
      for (const f of flames) {
        f.visible = eng > 0.05;
        const b = f.userData.base;
        f.scale.set(b.x * (0.8 + ab * 0.25), b.y * (0.8 + ab * 0.25), len);
      }
      flameMats.outer.opacity = 0.15 + ab * 0.5;
      flameMats.inner.opacity = 0.25 + ab * 0.55;
      flameMats.disc.opacity = 0.35 + eng * 0.3 + ab * 0.3;
    },
    dispose() {
      g.traverse((o) => { if (o.geometry && o.userData.part !== 'store') o.geometry.dispose(); });
      paint.dispose(); paintS.dispose(); radome.dispose(); for (const m of Object.values(flameMats)) m.dispose();
    },
  };
}

// Small torn-metal fragments (shared geometry).
export const FRAGMENT_GEOS = [
  new THREE.BoxGeometry(0.9, 0.06, 0.6), new THREE.BoxGeometry(0.4, 0.05, 1.3),
  new THREE.TetrahedronGeometry(0.5), new THREE.BoxGeometry(0.35, 0.35, 0.8),
];

// Ejection seat with pilot, and a round canopy parachute with its rigging lines.
export function buildPilot() {
  const g = new THREE.Group();
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2c, roughness: 0.8, flatShading: true });
  const suit = new THREE.MeshStandardMaterial({ color: 0x4d5a3a, roughness: 0.9, flatShading: true });
  const helmet = new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.5 });
  const seat = new THREE.Group();
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.15, 0.18), seatMat); back.position.set(0, 0.35, 0.32); seat.add(back);
  const pan = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.62), seatMat); pan.position.set(0, -0.2, 0.05); seat.add(pan);
  g.add(seat);
  const man = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.3), suit); torso.position.set(0, 0.2, 0.08); man.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), helmet); head.position.set(0, 0.68, 0.06); man.add(head);
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.75), suit); leg.position.set(s * 0.12, -0.12, -0.3); man.add(leg);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), suit); arm.position.set(s * 0.3, 0.2, 0.06); man.add(arm);
  }
  g.add(man);

  // parachute (origin at the pilot; canopy ~7 m above)
  const chute = new THREE.Group();
  const cg = new THREE.SphereGeometry(4.2, 16, 6, 0, Math.PI * 2, 0, Math.PI * 0.42);
  cg.scale(1, 0.55, 1);
  const cols = []; const pos = cg.attributes.position;
  const orange = new THREE.Color(0xf26b1d), white = new THREE.Color(0xf2efe6);
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i));
    const c = Math.floor(((a + Math.PI) / (Math.PI * 2)) * 8) % 2 ? orange : white;
    cols.push(c.r, c.g, c.b);
  }
  cg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const canopyMesh = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, flatShading: true }));
  canopyMesh.position.y = 7.2 - 4.2 * 0.55 * Math.cos(Math.PI * 0.42);
  chute.add(canopyMesh);
  const rim = 4.2 * Math.sin(Math.PI * 0.42), rimY = 7.2 - 4.2 * 0.55 * Math.cos(Math.PI * 0.42) + 4.2 * 0.55 * Math.cos(Math.PI * 0.42);
  const lp = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; lp.push(0, 0.5, 0, Math.cos(a) * rim, rimY - 0.05, Math.sin(a) * rim); }
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  chute.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.6 })));
  chute.visible = false;
  g.add(chute);
  return { group: g, seat, man, chute };
}

// Nose art decals on both sides of the forward fuselage (j: a buildJet result).
export function addNoseArt(j, typeKey, art) {
  if (!art) return;
  const M = MODELS[typeKey] || MODELS[DEFAULT_JET], F = M.fus, prof = F.prof;
  const rAt = (z) => {
    for (let i = 1; i < prof.length; i++) if (prof[i][1] >= z) { const [r0, z0] = prof[i - 1], [r1, z1] = prof[i]; return r0 + (r1 - r0) * ((z - z0) / Math.max(1e-6, z1 - z0)); }
    return prof[prof.length - 1][0];
  };
  // just aft of the radome, below the cockpit; the decal leans in to follow the taper of the nose
  const zt = prof[0][1], radLen = Math.min(2.4, (F.split - zt) * 0.55);
  const len = Math.max(1.2, Math.min(1.9, rAt(zt + radLen + 1) * 2.4)), hgt = len * 0.625;
  const zf = zt + radLen + 0.3, zb = zf + len, rf = rAt(zf) * F.sx, rb = rAt(zb) * F.sx;
  const lean = Math.atan2(rb - rf, len);
  for (const side of [-1, 1]) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
    drawArt(cv.getContext('2d'), 256, 160, art, side > 0);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, hgt), mat);
    mesh.position.set(side * ((rf + rb) / 2 + 0.05), (F.y || 0) - rAt(zf + len / 2) * F.sy * 0.12, zf + len / 2);
    mesh.rotation.y = side * (Math.PI / 2 + lean);
    mesh.userData.part = 'nose';
    mesh.userData.art = true;
    j.group.add(mesh);
  }
}
