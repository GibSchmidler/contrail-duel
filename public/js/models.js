// Procedural low-poly jets and missiles (nose points to -Z). Each jet is built from its
// MODELS entry: fuselage, intakes, wings, canards, tails, nozzles, canopy and sensors, with a
// camouflage shader and national markings. Every mesh carries userData.part so a wreck can
// break the airframe apart along real seams (nose, wings, tails).
import * as THREE from 'three';
import { jetOf, DEFAULT_JET } from './aircraft.js';
import { MODELS } from './models_jets.js';
import { drawArt } from './noseart.js';
import { liveryOf } from './liveries.js';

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
const foilShape = (v) => 2.6 * Math.sqrt(Math.max(0, v)) * (1 - Math.min(1, v));
// Local thickness of a surface at span station x: thinner toward the tip, like a real wing.
function foilT(pts, t, x) {
  const xs = pts.map((p) => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs), e = (x1 - x0) * 1e-3;
  const [a0, b0] = chordAt(pts, x0 + e), [a, b] = chordAt(pts, Math.min(x1 - e, Math.max(x0 + e, x)));
  return t * Math.max(0.35, Math.min(1, (b - a) / Math.max(1e-3, b0 - a0)));
}
// A surface over span stations xs: chord(x) -> [z leading, z trailing], half(x) -> half
// thickness, shape(v, x) -> thickness fraction along the chord. Span along x, chord along z,
// thickness along y. Root, tip, leading and trailing edges are closed with their own (flat) caps.
function surfaceGeo(xs, chord, half, shape, nv = 8) {
  const pos = [], idx = [], W = nv + 1;
  const vOf = (j) => { const v = j / nv; return v * v * (3 - 2 * v) * 0.6 + v * 0.4; };   // bunch points at the edges
  const P = (top) => {
    const base = pos.length / 3;
    for (const x of xs) {
      const [za, zb] = chord(x), h = half(x);
      for (let j = 0; j <= nv; j++) { const v = vOf(j); pos.push(x, (top ? 1 : -1) * h * shape(v, x), za + (zb - za) * v); }
    }
    return base;
  };
  const T = P(true), B = P(false), n = xs.length;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < nv; j++) {
    const a = i * W + j, b = a + W, c = b + 1, d = a + 1;
    idx.push(T + a, T + d, T + b, T + b, T + d, T + c);
    idx.push(B + a, B + b, B + d, B + b, B + c, B + d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // caps: separate vertices so they don't bend the surface normals
  const cp = [], cn = [];
  const vtx = (k) => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]];
  const quad = (a, b, c, d, nrm) => { for (const k of [a, b, c, a, c, d]) { cp.push(...vtx(k)); cn.push(...nrm); } };
  for (let j = 0; j < nv; j++) { quad(T + j, T + j + 1, B + j + 1, B + j, [-1, 0, 0]); const o = (n - 1) * W; quad(T + o + j, B + o + j, B + o + j + 1, T + o + j + 1, [1, 0, 0]); }
  for (let i = 0; i < n - 1; i++) {
    const a = i * W, b = a + W;
    quad(T + a, B + a, B + b, T + b, [0, 0, -1]);
    quad(T + a + nv, T + b + nv, B + b + nv, B + a + nv, [0, 0, 1]);
  }
  const caps = new THREE.BufferGeometry();
  caps.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3));
  caps.setAttribute('normal', new THREE.Float32BufferAttribute(cn, 3));
  return mergeGeos([g.toNonIndexed(), caps]);
}
function mergeGeos(list) {
  const pos = [], nrm = [];
  for (const g of list) {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    pos.push(...ng.attributes.position.array); nrm.push(...ng.attributes.normal.array);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return orient(g);
}
const spanRange = (pts) => { const xs = pts.map((p) => p[0]); return [Math.min(...xs), Math.max(...xs)]; };
// A plain lifting surface from a polygon [[span, chord]...].
function foil(pts, t, nu = 5, nv = 8) {
  const [x0, x1] = spanRange(pts), e = (x1 - x0) * 1e-3;
  const xs = Array.from({ length: nu + 1 }, (_, i) => x0 + e + (x1 - x0 - 2 * e) * (i / nu));
  return surfaceGeo(xs, (x) => chordAt(pts, x), (x) => foilT(pts, t, x) / 2, (v) => foilShape(v), nv);
}
// A lifting surface with hinged trailing-edge control surfaces. cuts: [{a, b, kind}] span ranges
// (absolute) where the rear `H` of the chord is a separate moving surface.
// Returns the fixed part and each control surface with its hinge line ([span, chord] ends).
const HINGE = 0.24;
function controlSurface(pts, t, cuts, H = HINGE, nu = 7) {
  const [x0, x1] = spanRange(pts), e = (x1 - x0) * 1e-3, eps = 0.004, gap = 0.012;
  const inCut = (x) => cuts.some((c) => x > c.a && x < c.b);
  const st = new Set(Array.from({ length: nu + 1 }, (_, i) => x0 + e + (x1 - x0 - 2 * e) * (i / nu)));
  for (const c of cuts) for (const x of [c.a - eps, c.a + eps, c.b - eps, c.b + eps]) if (x > x0 + e && x < x1 - e) st.add(x);
  const xs = [...st].sort((a, b) => a - b);
  const half = (x) => foilT(pts, t, x) / 2;
  const main = surfaceGeo(xs, (x) => { const [a, b] = chordAt(pts, x); return [a, inCut(x) ? b - H * (b - a) : b]; }, half,
    (v, x) => (inCut(x) ? foilShape(v * (1 - H)) : foilShape(v)));
  const parts = cuts.map((c) => {
    const ca = c.a + gap, cb = c.b - gap;
    const xs2 = Array.from({ length: 4 }, (_, i) => ca + (cb - ca) * (i / 3));
    const geo = surfaceGeo(xs2, (x) => { const [a, b] = chordAt(pts, x); return [b - H * (b - a) + 0.01, b]; }, half, (v) => foilShape(1 - H + v * H), 4);
    const hz = (x) => { const [a, b] = chordAt(pts, x); return b - H * (b - a); };
    return { geo, kind: c.kind, a: [ca, hz(ca)], b: [cb, hz(cb)] };
  });
  return { main, parts };
}
// Fuselage section: a lathe whose cross-section is a superellipse (n = 2 round, < 2 chined
// diamond, > 2 boxier). Shares the seam so normals are smooth all round.
function fuselageGeo(prof, segs, sx, sy, y = 0, n = 2) {
  const pos = [], idx = [];
  const ex = 2 / n;
  for (const [r0, z] of prof) {
    const r = Math.max(r0, 0.001);
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(Math.sign(c) * Math.abs(c) ** ex * r * sx, y + Math.sign(s) * Math.abs(s) ** ex * r * sy, z);
    }
  }
  for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < segs; k++) {
    const a = i * segs + k, b = i * segs + ((k + 1) % segs), c = a + segs, d = b + segs;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  // the normals should point outward: flip them if the ring winding made them point in
  const P = g.attributes.position, N = g.attributes.normal, mid = Math.floor(prof.length / 2) * segs;
  if (N.getX(mid) * P.getX(mid) + N.getY(mid) * (P.getY(mid) - y) < 0) { for (let i = 0; i < N.array.length; i++) N.array[i] *= -1; }
  return orient(g);
}
// Engine intake / nacelle: a rounded-rectangle tube from the raked mouth at z0 back to z1, with a
// lip and a dark duct. Corner points are offset per intake type (the rake of the mouth).
function nacelleGeo(n) {
  const K = 28, hw = n.w / 2, hh = n.h / 2, hw1 = n.w1 / 2, hh1 = n.h1 / 2, L = n.lip;
  const sq = n.intake === 'caret' ? 2.6 : n.intake === 'chin' || n.intake === 'chin2' ? 3.4 : 3.0;
  const rake = (u, v) => n.intake === 'rect' || n.intake === 'dsi' ? L * (1 - v) / 2
    : n.intake === 'chin' || n.intake === 'chin2' ? L * (1 + v) / 2
    : n.intake === 'caret' ? L * (0.5 - 0.25 * u - 0.25 * v) : 0;
  const ring = (cw, ch, zf, zAt) => {
    const out = [];
    for (let k = 0; k < K; k++) {
      const a = (k / K) * PI * 2, c = Math.cos(a), s = Math.sin(a);
      const u = Math.sign(c) * Math.abs(c) ** (2 / sq), v = Math.sign(s) * Math.abs(s) ** (2 / sq);
      out.push([n.x + u * cw, n.y + v * ch, zAt(u, v, zf)]);
    }
    return out;
  };
  const zMid = n.z0 + L + (n.z1 - n.z0) * 0.25;
  const rings = [
    ring(hw, hh, n.z0, (u, v) => n.z0 + rake(u, v)),
    ring(hw * 1.01, hh * 1.01, zMid, () => zMid),
    ring(hw1, hh1, n.z1, () => n.z1),
  ];
  const tube = (rs, close) => {
    const pos = [], idx = [];
    for (const r of rs) for (const p of r) pos.push(...p);
    for (let i = 0; i < rs.length - 1; i++) for (let k = 0; k < K; k++) {
      const a = i * K + k, b = i * K + ((k + 1) % K), c = a + K, d = b + K;
      idx.push(a, b, c, b, d, c);
    }
    if (close) { const base = pos.length / 3, last = rs[rs.length - 1]; const cx = last.reduce((s, p) => s + p[0], 0) / K, cy = last.reduce((s, p) => s + p[1], 0) / K; pos.push(cx, cy, last[0][2]); for (let k = 0; k < K; k++) idx.push(base, (rs.length - 1) * K + k, (rs.length - 1) * K + ((k + 1) % K)); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const outer = tube(rings, false);
  // flip the normals outward if needed (compare against the ring centre)
  { const P = outer.attributes.position, N = outer.attributes.normal, i = K + 3; if (N.getX(i) * (P.getX(i) - n.x) + N.getY(i) * (P.getY(i) - n.y) < 0) for (let j = 0; j < N.array.length; j++) N.array[j] *= -1; }
  const inner = (s) => ring(hw * s, hh * s, 0, (u, v) => n.z0 + rake(u, v));
  const lipRing = inner(0.84), duct = [lipRing, ring(hw * 0.8, hh * 0.78, 0, (u, v) => n.z0 + rake(u, v) + 0.9)];
  const lip = tube([rings[0], lipRing], false);
  return { outer: orient(outer), lip: orient(lip), duct: tube(duct, true) };
}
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

// ---------------- paint ----------------
// Military paint is matte and non-metallic. Colours come from the paint scheme (counter-shaded
// top and belly, plus camouflage), and every jet type has its own detail maps (panel lines,
// control-surface hinges, rivets, access panels, stencils, fluid streaks, exhaust soot) projected
// from above, below and the side in body space, so they stay put when a wreck breaks up.
// uScorch blackens it for burnt wreckage.
const PATTERN = { plain: 0, blotch: 1, splinter: 2, digital: 3, spine: 4 };
function paintUniforms(p, scorch = 0) {
  return {
    uTop: { value: new THREE.Color(p.top) }, uBelly: { value: new THREE.Color(p.belly) },
    uPatch: { value: new THREE.Color(p.patch ?? p.top) }, uPatch2: { value: new THREE.Color(p.patch2 ?? p.patch ?? p.top) },
    uPattern: { value: typeof p.pattern === 'number' ? p.pattern : PATTERN[p.pattern] || 0 }, uScale: { value: p.scale || 0.2 }, uScorch: { value: scorch },
    uDetT: { value: null }, uDetB: { value: null }, uDetS: { value: null }, uBox: { value: new THREE.Vector4(8, -10, 10, 1) }, uBoxY: { value: new THREE.Vector2(-2, 4) }, uDet: { value: 0 },
  };
}
function paintMaterial(p, U, smooth = false) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.68, metalness: p.metal ?? 0.04, flatShading: !smooth, side: THREE.DoubleSide, envMapIntensity: 0.7 });
  m.userData.uniforms = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody; varying vec3 vBodyN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position; vBodyN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vBody; varying vec3 vBodyN;
uniform vec3 uTop, uBelly, uPatch, uPatch2; uniform float uPattern, uScale, uScorch, uDet;
uniform sampler2D uDetT, uDetB, uDetS; uniform vec4 uBox; uniform vec2 uBoxY;
float gDet = 1.0;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
// splinter camouflage: the cell of the nearest jittered point, so every patch is a straight-edged polygon
float splinter(vec2 p){ vec2 i = floor(p), f = fract(p); float best = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(h2(i + g), h2(i + g + 17.3));
    vec2 d = g + o - f; float dd = dot(d, d); if (dd < best) { best = dd; id = h2(i + g + 41.7); } }
  return id; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 bp = vec3(abs(vBody.x), vBody.y, vBody.z); // symmetric left/right like real schemes
  vec3 bn = normalize(vBodyN), an = abs(bn);
  float topness = max(smoothstep(-0.35, 0.2, bn.y), smoothstep(1.4, 2.0, vBody.y)); // fins carry the upper scheme
  vec3 col = mix(uBelly, uTop, topness);
  vec2 pp = an.y > max(an.x, an.z) ? bp.xz : bp.zy;            // the plane the pattern is painted in
  if (uPattern > 0.5 && uPattern < 1.5) {                       // soft-edged blotches (sprayed freehand)
    float n = vn(bp * uScale + 3.1) * 0.7 + vn(bp * uScale * 2.1 + 9.7) * 0.3;
    float n2 = vn(bp * uScale * 1.3 + 21.0) * 0.7 + vn(bp * uScale * 2.7 + 2.0) * 0.3;
    col = mix(col, uPatch, smoothstep(0.53, 0.555, n) * topness);
    col = mix(col, uPatch2, smoothstep(0.64, 0.665, n2) * topness * step(0.01, distance(uPatch2, uPatch)));
  } else if (uPattern > 1.5 && uPattern < 2.5) {                // hard-edged splinter
    float id = splinter(pp * uScale);
    col = mix(col, uPatch, step(0.42, id) * topness);
    col = mix(col, uPatch2, step(0.78, id) * topness);
  } else if (uPattern > 2.5 && uPattern < 3.5) {                // digital pixels
    vec2 q = floor(pp * uScale * 6.0) / 6.0;
    float n = vn(vec3(q * 2.2, 0.5)) * 0.75 + h2(q * 13.0) * 0.25;
    col = mix(col, uPatch, step(0.5, n) * topness);
    col = mix(col, uPatch2, step(0.7, n) * topness);
  } else if (uPattern > 3.5) {                                  // darker grey along the top of the fuselage
    float m = (1.0 - smoothstep(0.5, 0.8, bp.x)) * smoothstep(0.25, 0.65, bn.y);
    col = mix(col, uPatch, m);
  }
  if (uDet > 0.5) {
    float wT = pow(max(bn.y, 0.0), 4.0), wB = pow(max(-bn.y, 0.0), 4.0), wS = pow(an.x, 4.0) + 0.5 * pow(an.z, 4.0);
    float u = (vBody.z - uBox.y) / (uBox.z - uBox.y);
    vec2 uvT = vec2(u, 1.0 - bp.x / uBox.x), uvS = vec2(u, (vBody.y - uBoxY.x) / (uBoxY.y - uBoxY.x));
    float d = (texture2D(uDetT, uvT).r * wT + texture2D(uDetB, uvT).r * wB + texture2D(uDetS, uvS).r * wS) / (wT + wB + wS + 1e-4);
    gDet = d / 0.627;
    col *= gDet;
  }
  col *= 0.96 + 0.08 * vn(bp * 0.9 + 4.0);                       // large, faint fading of the paint
  float sn = vn(bp * 1.4 + 7.0);
  col = mix(col, vec3(0.055, 0.05, 0.045), clamp(uScorch * (0.55 + sn * 0.6), 0.0, 1.0));
  diffuseColor.rgb = col;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (1.0 - gDet) * 0.35, 0.3, 1.0);   // grime and streaks are duller`);
  };
  m.customProgramCacheKey = () => (smooth ? 'paintS' : 'paint');
  return m;
}
// Paint for one jet: faceted for flat panels and blocks, smooth for the fuselage and wings.
function paintSet(p, scorch = 0) {
  const U = paintUniforms(p, scorch);
  return { U, flat: paintMaterial(p, U, false), smooth: paintMaterial(p, U, true) };
}

// ---------------- detail maps ----------------
// Drawn once per jet type into three greyscale canvases (top, bottom and side projections):
// mid grey is "no change", darker is grime / lines, lighter is worn paint.
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const strHash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const _detCache = new Map();
function detailMaps(key, M, box, cuts) {
  if (_detCache.has(key)) return _detCache.get(key);
  if (typeof document === 'undefined') return null;
  const rnd = mulberry(strHash(key));
  const TW = 1024, TH = 512, SH = 384, Lz = box.zmax - box.zmin;
  const U = (z) => ((z - box.zmin) / Lz) * TW, X = (x) => (x / box.xmax) * TH, Y = (y) => ((box.ymax - y) / (box.ymax - box.ymin)) * SH;
  const pxm = TW / Lz;                                   // pixels per metre
  const mk = (h) => { const c = document.createElement('canvas'); c.width = TW; c.height = h; const x = c.getContext('2d'); x.fillStyle = 'rgb(160,160,160)'; x.fillRect(0, 0, TW, h); return x; };
  const top = mk(TH), bot = mk(TH), side = mk(SH);
  const F = M.fus, prof = F.prof, zN = prof[0][1], zT = prof[prof.length - 1][1];
  const rAt = (z) => { if (z <= zN) return 0; for (let i = 1; i < prof.length; i++) if (prof[i][1] >= z) { const [r0, z0] = prof[i - 1], [r1, z1] = prof[i]; return r0 + (r1 - r0) * ((z - z0) / Math.max(1e-6, z1 - z0)); } return prof[prof.length - 1][0]; };
  // how far out from the centreline the body (not the wings) reaches at z
  const bodyW = (z) => {
    let w = rAt(z) * F.sx;
    for (const P of [M.body, M.lerx]) if (P) { const [a, b] = [Math.min(...P.pts.map((p) => p[1])), Math.max(...P.pts.map((p) => p[1]))]; if (z > a && z < b) w = Math.max(w, Math.max(...P.pts.map((p) => p[0])) * (M.lerx === P ? 0.85 : 1)); }
    for (const n of M.nacelles || []) if (z > n.z0 && z < n.z1 + 1) w = Math.max(w, n.x + n.w / 2);
    return Math.min(w, box.xmax);
  };
  const stroke = (c, pts, a = 0.5, w = 1.1, col = '40,40,40') => { c.strokeStyle = `rgba(${col},${a})`; c.lineWidth = w; c.beginPath(); pts.forEach(([u, v], i) => (i ? c.lineTo(u, v) : c.moveTo(u, v))); c.stroke(); };
  // an engraved panel line: soft grime wash, the dark line, a faint light edge
  const pline = (c, pts, strength = 1) => {
    c.save(); c.filter = 'blur(2px)'; stroke(c, pts, 0.16 * strength, 4); c.restore();
    stroke(c, pts, 0.55 * strength, 1.1);
    stroke(c, pts.map(([u, v]) => [u + 0.8, v + 0.8]), 0.1 * strength, 0.8, '255,255,255');
  };
  const rivets = (c, pts, a = 0.22, step = 5) => {
    c.fillStyle = `rgba(50,50,50,${a})`;
    for (let i = 0; i < pts.length - 1; i++) {
      const [u0, v0] = pts[i], [u1, v1] = pts[i + 1], L = Math.hypot(u1 - u0, v1 - v0);
      for (let s = 0; s < L; s += step) c.fillRect(u0 + ((u1 - u0) * s) / L - 0.5, v0 + ((v1 - v0) * s) / L - 0.5, 1.1, 1.1);
    }
  };
  const panel = (c, u, v, w, h, a = 1) => {
    pline(c, [[u, v], [u + w, v], [u + w, v + h], [u, v + h], [u, v]], 0.8 * a);
    c.fillStyle = `rgba(45,45,45,${0.35 * a})`;
    for (const [px, py] of [[u + 2, v + 2], [u + w - 2, v + 2], [u + 2, v + h - 2], [u + w - 2, v + h - 2], [u + w / 2, v + 2], [u + w / 2, v + h - 2]]) c.fillRect(px - 0.7, py - 0.7, 1.4, 1.4);
  };
  // mottled, faded paint and streaks running back with the airflow
  const weather = (c, h, streaks, dark) => {
    for (let i = 0; i < 160; i++) {
      const x = rnd() * TW, y = rnd() * h, r = 12 + rnd() * 60, lt = rnd() < 0.45;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, lt ? `rgba(255,255,255,${0.035 + rnd() * 0.03})` : `rgba(0,0,0,${0.03 + rnd() * 0.035})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < streaks; i++) {
      const x = rnd() * TW, y = rnd() * h, L = 20 + rnd() * 140;
      const g = c.createLinearGradient(x, 0, x + L, 0);
      g.addColorStop(0, `rgba(20,20,18,${(0.04 + rnd() * 0.06) * dark})`); g.addColorStop(1, 'rgba(20,20,18,0)');
      c.fillStyle = g; c.fillRect(x, y, L, 0.8 + rnd() * 1.8);
    }
  };
  // ---- lifting surfaces, seen from above / below ----
  const wingLines = (c, S, cut, lefl, bottom) => {
    const pts = S.pts, [x0, x1] = spanRange(pts), e = (x1 - x0) * 0.01;
    const along = (f, xa = x0 + e, xb = x1 - e, n = 12) => Array.from({ length: n + 1 }, (_, i) => { const x = xa + ((xb - xa) * i) / n, [a, b] = chordAt(pts, x); return [U(a + (b - a) * f), X(x)]; });
    // leading-edge wear: a faint lighter band
    stroke(c, along(0.015), 0.12, 3, '255,255,255');
    if (lefl) pline(c, along(0.14));
    for (const cs of cut || []) {
      pline(c, along(1 - HINGE, cs.a, cs.b, 6), 1.2);
      for (const x of [cs.a, cs.b]) { const [a, b] = chordAt(pts, x); pline(c, [[U(b - HINGE * (b - a)), X(x)], [U(b), X(x)]], 1.2); }
      // actuator fairings under the wing
      if (bottom) for (const f of [0.3, 0.7]) { const x = cs.a + (cs.b - cs.a) * f, [a, b] = chordAt(pts, x), z = b - HINGE * (b - a); c.fillStyle = 'rgba(60,60,60,0.35)'; c.fillRect(U(z) - 6, X(x) - 2, 12, 4); }
    }
    // ribs and spars between the leading-edge line and the hinge
    for (const f of [0.33, 0.62]) { const x = x0 + (x1 - x0) * f, [a, b] = chordAt(pts, x); pline(c, [[U(a + (b - a) * 0.14), X(x)], [U(b - (b - a) * HINGE), X(x)]], 0.7); }
    pline(c, along(0.45, x0 + e, x0 + (x1 - x0) * 0.8, 8), 0.6);
    // access panels and fuel caps
    for (let i = 0; i < 4; i++) {
      const x = x0 + (x1 - x0) * (0.15 + rnd() * 0.6), [a, b] = chordAt(pts, x), z = a + (b - a) * (0.25 + rnd() * 0.35);
      const w = (0.3 + rnd() * 0.5) * pxm, h = (0.25 + rnd() * 0.4) * (TH / box.xmax);
      panel(c, U(z) - w / 2, X(x) - h / 2, w, h, 0.8);
    }
    rivets(c, along(0.2, x0 + e, x1 - e, 10), 0.16);
    rivets(c, along(0.7, x0 + e, x1 - e, 10), 0.16);
  };
  for (const [c, bottom] of [[top, false], [bot, true]]) {
    wingLines(c, M.wing, cuts.wing, true, bottom);
    if (M.stab) wingLines(c, M.stab, null, false, bottom);
    if (M.canard) wingLines(c, M.canard, null, false, bottom);
    // ---- fuselage, seen from above / below ----
    const frames = [0.08, 0.16, 0.24, 0.31, 0.39, 0.47, 0.55, 0.63, 0.71, 0.79, 0.87, 0.94];
    for (const f of frames) {
      const z = zN + (zT - zN) * f, w = bodyW(z);
      if (w < 0.05) continue;
      pline(c, [[U(z), 0], [U(z), X(w)]], 0.9);
      if (f > 0.2 && f < 0.9 && Math.round(f * 100) % 2) rivets(c, [[U(z) + 3, 0], [U(z) + 3, X(w)]], 0.2);
    }
    const lng = (fx) => { const pts = []; for (let i = 0; i <= 24; i++) { const z = zN + (zT - zN) * (0.1 + 0.85 * (i / 24)); pts.push([U(z), X(bodyW(z) * fx)]); } return pts; };
    pline(c, lng(0.18), 0.7); pline(c, lng(0.62), 0.8); rivets(c, lng(0.4), 0.15);
    for (let i = 0; i < 14; i++) {
      const z = zN + (zT - zN) * (0.12 + rnd() * 0.75), w = bodyW(z) * (0.15 + rnd() * 0.65);
      const pw = (0.35 + rnd() * 0.9) * pxm, ph = (0.2 + rnd() * 0.45) * (TH / box.xmax);
      panel(c, U(z) - pw / 2, X(w) - ph / 2, pw, ph, 0.9);
    }
    weather(c, TH, bottom ? 420 : 220, bottom ? 1.5 : 1);
  }
  // under the fuselage: landing gear doors, gun and weapons bays, fluid stains behind them
  {
    const c = bot, zg = cuts.mainGearZ, zn = cuts.noseGearZ, xg = cuts.mainGearX;
    panel(c, U(zn - 0.7), 0, 1.4 * pxm, X(0.22), 1.2);
    panel(c, U(zg - 1.0), X(Math.max(0, xg - 0.45)), 2.0 * pxm, X(0.9), 1.2);
    const stain = (z, x, w) => { const g = c.createLinearGradient(U(z), 0, U(z) + 120, 0); g.addColorStop(0, 'rgba(25,22,18,0.22)'); g.addColorStop(1, 'rgba(25,22,18,0)'); c.fillStyle = g; c.fillRect(U(z), X(x) - w / 2, 120, w); };
    stain(zg + 1, xg, 16); stain(zn + 0.7, 0.05, 10);
    if (F.segs <= 8) {   // stealth: internal bays with sawtooth door edges
      const za = zN + (zT - zN) * 0.32, zb = zN + (zT - zN) * 0.55, w = bodyW((za + zb) / 2) * 0.7;
      const zig = []; for (let i = 0; i <= 16; i++) zig.push([U(za + ((zb - za) * i) / 16), X(w) + (i % 2 ? 4 : -4)]);
      pline(c, [[U(za), 0], ...zig, [U(zb), 0]], 1.3); pline(c, [[U(za), X(w * 0.5)], [U(zb), X(w * 0.5)]], 1);
    }
  }
  // ---- side: fuselage frames, fin, stencils ----
  {
    const c = side, fy = F.y || 0;
    const frames = [0.08, 0.16, 0.24, 0.31, 0.39, 0.47, 0.55, 0.63, 0.71, 0.79, 0.87, 0.94];
    for (const f of frames) { const z = zN + (zT - zN) * f, r = rAt(z) * F.sy; if (r > 0.05) pline(c, [[U(z), Y(fy + r * 1.15)], [U(z), Y(fy - r * 1.4)]], 0.9); }
    const lng = (dy) => { const pts = []; for (let i = 0; i <= 24; i++) { const z = zN + (zT - zN) * (0.1 + 0.85 * (i / 24)); pts.push([U(z), Y(fy + rAt(z) * F.sy * dy)]); } return pts; };
    pline(c, lng(0.35), 0.8); pline(c, lng(-0.45), 0.7); rivets(c, lng(0.05), 0.15);
    for (const n of M.nacelles || []) { pline(c, [[U(n.z0 + n.lip + 0.4), Y(n.y + n.h / 2)], [U(n.z0 + n.lip + 0.4), Y(n.y - n.h / 2)]], 1); pline(c, [[U(n.z0 + 1), Y(n.y)], [U(n.z1), Y(n.y)]], 0.6); }
    for (let i = 0; i < 12; i++) { const z = zN + (zT - zN) * (0.15 + rnd() * 0.7), r = rAt(z) * F.sy, y = fy + (rnd() - 0.4) * r * 1.4; const pw = (0.3 + rnd() * 0.8) * pxm, ph = (0.2 + rnd() * 0.4) * (SH / (box.ymax - box.ymin)); panel(c, U(z) - pw / 2, Y(y) - ph / 2, pw, ph, 0.9); }
    // vertical tail: rudder hinge, tip cap, a rib
    const fs = M.fins, fy0 = fs.y0, ck = Math.cos(fs.cant || 0), fp = fs.pts.map(([z, y]) => [y, z]), [h0, h1] = spanRange(fp), hh = h1 - h0;
    const at = (h, f) => { const [a, b] = chordAt(fp, h); return [U(a + (b - a) * f), Y(fy0 + h * ck)]; };
    const r0 = h0 + hh * 0.08, r1 = h0 + hh * 0.78;
    pline(c, [at(r0, 1 - HINGE), at(r1, 1 - HINGE)], 1.2); pline(c, [at(r1, 1 - HINGE), at(r1, 1)], 1.2); pline(c, [at(r0, 1 - HINGE), at(r0, 1)], 1);
    pline(c, [at(h0 + hh * 0.9, 0), at(h0 + hh * 0.9, 1)], 0.9); pline(c, [at(h0 + hh * 0.45, 0.05), at(h0 + hh * 0.45, 1 - HINGE)], 0.7);
    rivets(c, [at(h0 + hh * 0.05, 0.3), at(h0 + hh * 0.88, 0.3)], 0.18);
    // stencils: rescue arrow under the cockpit, warning triangles by the intakes, small data blocks
    const cz = M.canopy.z, cy = fy + rAt(cz) * F.sy * 0.2;
    c.fillStyle = 'rgba(40,40,40,0.5)';
    c.beginPath(); c.moveTo(U(cz) - 10, Y(cy)); c.lineTo(U(cz) + 6, Y(cy) - 5); c.lineTo(U(cz) + 6, Y(cy) + 5); c.closePath(); c.fill();
    c.fillRect(U(cz) + 6, Y(cy) - 1, 18, 2);
    for (let i = 0; i < 10; i++) { const z = zN + (zT - zN) * (0.1 + rnd() * 0.8), y = fy + (rnd() - 0.5) * rAt(z) * F.sy; for (let k = 0; k < 3; k++) c.fillRect(U(z), Y(y) + k * 2.4, 6 + rnd() * 10, 0.9); }
    for (const n of M.nacelles || []) { const u = U(n.z0 + 0.8), v = Y(n.y + n.h * 0.2); c.strokeStyle = 'rgba(40,40,40,0.45)'; c.lineWidth = 1; c.beginPath(); c.moveTo(u, v - 5); c.lineTo(u + 5, v + 4); c.lineTo(u - 5, v + 4); c.closePath(); c.stroke(); }
    weather(c, SH, 260, 1);
  }
  // ---- exhaust soot around the nozzles (all three views) and gun gas staining ----
  for (const n of M.nozzles) {
    const zs = n.z - n.len * 0.5, xs = [Math.abs(n.x)];
    for (const [c, Vf, h] of [[top, X, TH], [bot, X, TH], [side, Y, SH]]) {
      const v = c === side ? Y(n.y) : Vf(xs[0]), r = (c === side ? SH / (box.ymax - box.ymin) : TH / box.xmax) * n.r * 1.6;
      const g = c.createLinearGradient(U(zs - 1.6), 0, U(zs + n.len), 0);
      g.addColorStop(0, 'rgba(20,18,16,0)'); g.addColorStop(0.7, 'rgba(20,18,16,0.3)'); g.addColorStop(1, 'rgba(20,18,16,0.5)');
      c.fillStyle = g; c.fillRect(U(zs - 1.6), v - r, U(zs + n.len) - U(zs - 1.6), r * 2);
    }
  }
  const tex = (c) => { const t = new THREE.CanvasTexture(c.canvas); t.anisotropy = 4; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; };
  const out = { top: tex(top), bot: tex(bot), side: tex(side) };
  _detCache.set(key, out);
  return out;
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
    case 'de': // low-visibility Balkenkreuz: black cross with a white border
      return [canvasTex('de', 256, 256, (c, w, h) => {
        const cross = (a, b) => { c.fillRect(w / 2 - a, h / 2 - b, a * 2, b * 2); c.fillRect(w / 2 - b, h / 2 - a, b * 2, a * 2); };
        c.fillStyle = '#e8e8e8'; cross(118, 46); c.fillStyle = '#1b1b1b'; cross(104, 30);
      }), 1];
    case 'it': case 'es': {
      const ring = kind === 'it' ? ['#2e7d44', '#f2f2f2', '#c8302b'] : ['#c8302b', '#e8c020', '#c8302b'];
      return [canvasTex(kind, 256, 256, (c, w, h) => {
        [120, 80, 42].forEach((r, i) => { c.fillStyle = ring[i]; c.beginPath(); c.arc(w / 2, h / 2, r, 0, PI * 2); c.fill(); });
      }), 1];
    }
    case 'cz': // Czech roundel: blue, white and red triangles in a circle
      return [canvasTex('cz', 256, 256, (c, w, h) => {
        c.save(); c.beginPath(); c.arc(w / 2, h / 2, 120, 0, PI * 2); c.clip();
        const seg = (col, a0) => { c.fillStyle = col; c.beginPath(); c.moveTo(w / 2, h / 2); c.arc(w / 2, h / 2, 130, a0, a0 + (PI * 2) / 3); c.closePath(); c.fill(); };
        seg('#f2f2f2', -PI / 2 - PI / 3); seg('#c8302b', PI / 6); seg('#2b4c9b', PI / 2 + PI / 3);
        c.restore();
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
const std = (o) => new THREE.MeshStandardMaterial(o);
const _glass = {
  smoke: std({ color: 0x24313d, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.42, depthWrite: false, envMapIntensity: 1.8 }),
  gold: std({ color: 0x7d6a34, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.7, depthWrite: false, envMapIntensity: 1.6 }),
};
const _dark = std({ color: 0x232527, roughness: 0.5, metalness: 0.7, flatShading: true, side: THREE.DoubleSide });
const _petal = std({ color: 0x5c5853, roughness: 0.42, metalness: 0.85, flatShading: true, side: THREE.DoubleSide });
const _mouth = new THREE.MeshBasicMaterial({ color: 0x0a0b0c, side: THREE.DoubleSide });
const _burnt = std({ color: 0x6b5d50, roughness: 0.45, metalness: 0.8, flatShading: true, side: THREE.DoubleSide });
const _frame = std({ color: 0x2f3237, roughness: 0.6, metalness: 0.4 });
const _tub = std({ color: 0x1b1c1e, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
const _suit = std({ color: 0x55603f, roughness: 0.95, metalness: 0 });
const _helmet = std({ color: 0xcfcbbf, roughness: 0.45, metalness: 0.05 });
const _visor = std({ color: 0x1a1d22, roughness: 0.08, metalness: 0.7, envMapIntensity: 1.4 });
const _strut = std({ color: 0xb8bcbf, roughness: 0.35, metalness: 0.8 });
const _tyre = std({ color: 0x161616, roughness: 0.92, metalness: 0 });
const _navR = new THREE.MeshBasicMaterial({ color: 0xff2a20 }), _navG = new THREE.MeshBasicMaterial({ color: 0x30ff60 }), _navW = new THREE.MeshBasicMaterial({ color: 0xffffff });
// afterburner plume: bright at the nozzle, fading out, with shock diamonds
let _plumeTex = null;
function plumeTex() {
  if (_plumeTex || typeof document === 'undefined') return _plumeTex;
  const c = document.createElement('canvas'); c.width = 8; c.height = 256;
  const x = c.getContext('2d');
  for (let i = 0; i < 256; i++) {
    const v = i / 255, fade = Math.pow(1 - v, 1.6), diamond = 0.65 + 0.35 * Math.pow(Math.abs(Math.cos(v * PI * 5.5)), 6);
    const a = Math.max(0, fade * diamond);
    x.fillStyle = `rgba(255,255,255,${a})`; x.fillRect(0, 255 - i, 8, 1);
  }
  _plumeTex = new THREE.CanvasTexture(c);
  return _plumeTex;
}
const _boxCache = new Map();

// opts.scorch (0..1) builds burnt wreckage: no flames, stores, crew or markings.
// opts.livery picks the paint scheme (liveries.js); the jet's first scheme otherwise.
export function buildJet(typeKey = DEFAULT_JET, opts = {}) {
  const key = MODELS[typeKey] ? typeKey : DEFAULT_JET;
  const M = MODELS[key], T = jetOf(key);
  const livery = liveryOf(key, opts.livery);
  // a scheme sets colours and markings; the model only says where markings sit on the airframe
  const P = livery ? { insFus: M.paint.insFus, finIns: M.paint.finIns, bortPos: M.paint.bortPos, ...livery } : M.paint;
  const wreck = opts.scorch != null;
  const scorch = wreck ? opts.scorch : 0;
  const g = new THREE.Group();
  const PS = paintSet(P, scorch), paint = PS.flat, paintS = PS.smooth;
  const FS = P.fin != null ? paintSet({ ...P, top: P.fin, belly: P.fin, patch: P.fin, patch2: P.fin, pattern: 'plain' }, scorch) : null;
  const finMat = FS ? FS.smooth : paintS;
  const F = M.fus, round = F.segs > 8;
  const radome = std({ color: P.radome, roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide, envMapIntensity: 0.7 });
  if (wreck) radome.color.lerp(new THREE.Color(0x111111), scorch * 0.8);
  const add = (geo, mat, part, parent = g) => { const m = new THREE.Mesh(geo, mat); m.userData.part = part; parent.add(m); return m; };
  const both = (geo, mat, partR, partL) => { add(geo, mat, partR); add(mirrorX(geo), mat, partL || partR); };
  // control surfaces hang on pivots so they can move; geometry stays in body space
  const movers = [];
  const pivot = (geo, mat, part, A, B, kind, side, horiz) => {
    const pv = new THREE.Group(); pv.position.copy(A); g.add(pv);
    const m = add(geo, mat, part, pv); m.position.copy(A).negate();
    const axis = B.clone().sub(A).normalize();
    movers.push({ pv, axis, kind, side, k: horiz ? -Math.sign(axis.x || 1) : Math.sign(axis.y || 1) });
  };

  // fuselage: radome, forward fuselage and the rest, split where the airframe would tear.
  // Stealth jets get a chined (diamond-ish) cross-section.
  const prof = smoothProf(F.prof), segs = round ? 28 : 24, sqn = F.n ?? (round ? 2 : 1.55);
  const sp = F.split;
  const k = prof.findIndex(([, z]) => z > sp);
  const [r0, z0] = prof[k - 1], [r1, z1] = prof[k];
  const rs = r0 + (r1 - r0) * ((sp - z0) / (z1 - z0));
  const front = [...prof.slice(0, k), [rs, sp]], back = [[rs, sp], ...prof.slice(k)];
  const radLen = Math.min(2.4, (sp - prof[0][1]) * 0.55);
  const rk = Math.max(1, front.findIndex(([, z]) => z > prof[0][1] + radLen));
  add(fuselageGeo(front.slice(0, rk + 1), segs, F.sx, F.sy, F.y || 0, sqn), radome, 'nose');
  add(fuselageGeo(front.slice(rk), segs, F.sx, F.sy, F.y || 0, sqn), paintS, 'nose');
  add(fuselageGeo(back, segs, F.sx, F.sy, F.y || 0, sqn), paintS, 'core');
  const rAt = (z) => { for (let i = 1; i < prof.length; i++) if (prof[i][1] >= z) { const [ra, za] = prof[i - 1], [rb, zb] = prof[i]; return ra + (rb - ra) * ((z - za) / Math.max(1e-6, zb - za)); } return prof[prof.length - 1][0]; };
  if (wreck) {
    const cap = new THREE.CircleGeometry(rs * 0.92, 10); cap.scale(F.sx, F.sy, 1); cap.translate(0, F.y || 0, sp);
    add(cap, _dark, 'nose'); add(cap.clone().translate(0, 0, 0.02), _dark, 'core');
  }

  // lifting body between the engines (Flankers, MiG-29, F-15), LERX, tail stinger
  if (M.body) { const b = M.body; const geo = foil(b.pts, b.t, 4, 8); geo.translate(0, b.y, 0); both(geo, paintS, 'core'); }
  if (M.lerx) { const b = M.lerx; const geo = foil(b.pts, b.t, 4, 7); geo.translate(0, b.y, 0); both(geo, paintS, 'core'); }
  if (M.stinger) {
    const s = M.stinger;
    add(lathe(smoothProf([[s.r, s.z0], [s.r * 0.95, (s.z0 + s.z1) / 2], [s.r * 0.6, s.z1 - 0.3], [0.05, s.z1]]), 16, 1, 1, s.y), paintS, 'core');
  }

  // intakes and engine nacelles: rounded, with a raked lip and a dark duct
  for (const n of M.nacelles || []) {
    const hw = n.w / 2, hh = n.h / 2, hw1 = n.w1 / 2, x = n.x, y = n.y, zf = n.z0, zb = n.z1, L = n.lip;
    const put = (geo, mat) => (x === 0 ? add(geo, mat, 'core') : both(geo, mat, 'core'));
    if (n.intake === 'round') {
      const geo = new THREE.CylinderGeometry(hw, hw1, zb - zf, 16, 1, false, PI, PI); geo.rotateX(PI / 2); geo.scale(1, hh / hw, 1); geo.translate(x - hw * 0.4, y, (zf + zb) / 2);
      put(orient(geo), paintS);
      const mouth = new THREE.CircleGeometry(hw * 0.9, 16, PI / 2, PI); mouth.scale(1, hh / hw, 1); mouth.translate(x - hw * 0.4, y, zf + 0.15); put(mouth, _mouth);
      const c = new THREE.ConeGeometry(hw * 0.45, 0.6, 12); c.rotateX(-PI / 2); c.translate(x - hw * 0.75, y, zf - 0.15); put(c, _dark);   // half shock cone (Rafale)
    } else {
      const N = nacelleGeo(n);
      put(N.outer, paintS); put(N.lip, paintS); put(N.duct, _mouth);
    }
    if (n.intake === 'dsi') { // diverterless bump ahead of the mouth
      const bump = new THREE.SphereGeometry(1, 14, 8); bump.scale(n.w * 0.32, 0.22, 0.7);
      bump.translate(x - Math.sign(x) * hw * 0.9, x === 0 ? y + hh : y + hh * 0.2, zf - 0.1);
      put(bump, paintS);
    }
    if (n.intake === 'chin2') { // Typhoon's split "smiling" intake
      const sp2 = new THREE.BoxGeometry(0.06, n.h * 0.8, 0.6); sp2.translate(0, y, zf + L * 0.5 + 0.1);
      add(sp2, paint, 'core');
    }
  }

  // nozzles and afterburner flames
  const flames = [];
  const pt = plumeTex();
  const flameMats = {
    outer: new THREE.MeshBasicMaterial({ color: 0xff9a4a, map: pt, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    inner: new THREE.MeshBasicMaterial({ color: 0xffd9a0, map: pt, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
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
      add(geo, _burnt, 'core');
      const inner = new THREE.PlaneGeometry(n.w * 0.9, n.h * 0.6); inner.translate(n.x, n.y, n.z + hz - 0.05); add(inner, _mouth, 'core');
    } else {
      // engine can, then a ring of overlapping petals ("turkey feathers") that narrows to the exit
      const can = new THREE.CylinderGeometry(n.r * 1.02, n.r * 1.0, n.len * 0.35, 20, 1, true); can.rotateX(PI / 2); can.translate(n.x, n.y, n.z - n.len * 0.32);
      add(can, n.type === 'tvc' ? _dark : _burnt, 'core');
      const pet = new THREE.CylinderGeometry(n.r * 1.0, n.r * (n.type === 'tvc' ? 0.93 : 0.86), n.len * 0.68, 16, 1, true); pet.rotateX(PI / 2); pet.translate(n.x, n.y, n.z + n.len * 0.16);
      add(pet, n.type === 'tvc' ? _burnt : _petal, 'core');
      const lip = new THREE.TorusGeometry(n.r * (n.type === 'tvc' ? 0.93 : 0.86), 0.025, 4, 20); lip.translate(n.x, n.y, n.z + n.len / 2);
      add(lip, _dark, 'core');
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
      const outer = new THREE.ConeGeometry(0.6 * sc, 4.5 * sc, 16, 1, true); outer.rotateX(PI / 2); outer.translate(0, 0, 2.25 * sc);
      const inner = new THREE.ConeGeometry(0.38 * sc, 2.6 * sc, 12, 1, true); inner.rotateX(PI / 2); inner.translate(0, 0, 1.3 * sc);
      fg.add(new THREE.Mesh(outer, flameMats.outer), new THREE.Mesh(inner, flameMats.inner), new THREE.Mesh(new THREE.CircleGeometry(0.62 * sc, 16), flameMats.disc));
      if (n.type === '2d') fg.scale.set(1.3, 0.6, 1);
      fg.userData.base = fg.scale.clone();
      fg.traverse((o) => { o.userData.part = 'flame'; });
      g.add(fg); flames.push(fg);
    }
  }

  // wings, canards, stabilators: airfoil surfaces with flaps, ailerons / elevons and all-moving tails
  const W = M.wing, [wx0, wx1] = spanRange(W.pts), ws = wx1 - wx0;
  const wingCuts = M.stab
    ? [{ a: wx0 + ws * 0.03, b: wx0 + ws * 0.5, kind: 'flap' }, { a: wx0 + ws * 0.53, b: wx0 + ws * 0.93, kind: 'aileron' }]
    : [{ a: wx0 + ws * 0.05, b: wx0 + ws * 0.5, kind: 'elevon' }, { a: wx0 + ws * 0.53, b: wx0 + ws * 0.93, kind: 'elevon' }];
  const surface = (S, partR, partL, cuts, allMoving) => {
    const base = new THREE.Matrix4().makeTranslation(0, S.y || 0, 0).multiply(new THREE.Matrix4().makeRotationZ(S.dihedral || 0));
    const res = cuts ? controlSurface(S.pts, S.t, cuts) : { main: foil(S.pts, S.t), parts: [] };
    for (const side of [1, -1]) {
      const mtx = side > 0 ? base : new THREE.Matrix4().makeScale(-1, 1, 1).multiply(base);
      const part = side > 0 ? partR : partL || partR;
      const P3 = ([x, z]) => new THREE.Vector3(x, 0, z).applyMatrix4(mtx);
      const geoOf = (g0) => { const g1 = g0.clone().applyMatrix4(mtx); return side < 0 ? orient(g1) : g1; };
      if (allMoving) {
        const [x0] = spanRange(S.pts), [a, b] = chordAt(S.pts, x0 + 0.01), zp = a + (b - a) * 0.45;
        pivot(geoOf(res.main), paintS, part, P3([x0, zp]), P3([x0 + 1, zp]), allMoving, side, true);
      } else add(geoOf(res.main), paintS, part);
      for (const c of res.parts) pivot(geoOf(c.geo), paintS, part, P3(c.a), P3(c.b), c.kind, side, true);
    }
  };
  surface(W, 'wingR', 'wingL', wingCuts);
  if (M.canard) surface(M.canard, 'nose', 'nose', null, 'canard');
  if (M.stab) surface(M.stab, 'stabR', 'stabL', null, 'stab');
  if (M.tipPods) {
    const [x, y, z, len, r] = M.tipPods;
    const pod = lathe(smoothProf([[0, z - len / 2 - 0.25], [r * 0.7, z - len / 2], [r, z - len / 2 + 0.4], [r, z + len / 2 - 0.3], [r * 0.6, z + len / 2]]), 12, 1, 1, y);
    pod.translate(x, 0, 0);
    both(pod, radome, 'wingR', 'wingL');
  }

  // vertical tails (single on the centreline, or a canted pair) with rudders, ventral fins
  const finMatrix = (x, y0, cant, side) => new THREE.Matrix4().makeTranslation(x * side, y0, 0).multiply(new THREE.Matrix4().makeRotationZ(-cant * side));
  const fs = M.fins, finPts = fs.pts.map(([z, y]) => [y, z]), [fh0, fh1] = spanRange(finPts), fhh = fh1 - fh0;
  const finCut = controlSurface(finPts, fs.t, [{ a: fh0 + fhh * 0.08, b: fh0 + fhh * 0.78, kind: 'rudder' }], HINGE, 6);
  const finParts = fs.x === 0 ? [[1, 'fin']] : [[1, 'finR'], [-1, 'finL']];
  const finDecals = [];
  for (const [side, part] of finParts) {
    const mtx = finMatrix(fs.x, fs.y0, fs.cant, side);
    const fm = mtx.clone().multiply(new THREE.Matrix4().makeRotationZ(PI / 2));
    add(finCut.main.clone().applyMatrix4(fm), finMat, part);
    for (const c of finCut.parts) {
      const P3 = ([s, z]) => new THREE.Vector3(s, 0, z).applyMatrix4(fm);
      pivot(c.geo.clone().applyMatrix4(fm), finMat, part, P3(c.a), P3(c.b), 'rudder', side, false);
    }
    finDecals.push({ mtx, part, side });
  }
  if (M.ventral) {
    const v = M.ventral;
    for (const side of [1, -1]) {
      const geo = foil(v.pts.map(([z, y]) => [y, z]), 0.08, 3, 6); geo.rotateZ(PI / 2); geo.applyMatrix4(finMatrix(v.x, v.y0, -v.cant, side));
      add(geo, paintS, 'core');
    }
  }

  // small antennas on the spine and belly
  const C = M.canopy;
  {
    const za = C.z + C.len / 2 + 1.1, ytop = (F.y || 0) + rAt(za) * F.sy, ybot = (F.y || 0) - rAt(za + 1.5) * F.sy;
    const blade = (z, y0, h) => { const geo = foil([[0, z - 0.16], [h, z + 0.02], [h, z + 0.12], [0, z + 0.2]].map(([s, c]) => [Math.abs(s), c]), 0.04, 2, 4); geo.rotateZ(PI / 2 * Math.sign(h)); geo.translate(0, y0, 0); add(geo, paintS, 'core'); };
    blade(za, ytop - 0.03, 0.26); blade(za + 1.5, ybot + 0.03, -0.2);
  }

  // canopy: tinted glass on a sill, with the pilot in the cockpit behind it
  const can = new THREE.SphereGeometry(1, 28, 16); can.scale(C.w, C.h, C.len / 2); can.translate(0, C.y, C.z);
  const canopy = add(can, wreck ? _tub : _glass[C.glass || 'smoke'], 'canopy'); canopy.renderOrder = 2;
  const sill = new THREE.TorusGeometry(1, 0.045, 4, 28); sill.rotateX(PI / 2); sill.scale(C.w, 1, C.len / 2); sill.translate(0, C.y + 0.03, C.z);
  add(sill, _frame, 'canopy');
  if (C.framed) {
    const fr = new THREE.TorusGeometry(1, 0.04, 4, 16, PI); fr.scale(C.w * 1.02, C.h * 1.02, 1); fr.translate(0, C.y, C.z - C.len * 0.18);
    add(fr, _frame, 'canopy');
  }
  const crew = new THREE.Group();
  if (!wreck) {
    const tub = new THREE.SphereGeometry(1, 20, 8, 0, PI * 2, PI / 2, PI / 2); tub.scale(C.w * 0.95, C.h * 0.9, C.len / 2 * 0.95); tub.translate(0, C.y + 0.02, C.z);
    add(tub, _tub, 'nose');
    const ftop = Math.max(C.y, (F.y || 0) + rAt(C.z) * F.sy - 0.12), topY = C.y + C.h, hv = topY - ftop;
    const hr = Math.max(0.085, Math.min(0.14, hv * 0.3)), hz = C.z + C.len * 0.06, hy = topY - 0.07 - hr - hv * 0.08;
    const coam = new THREE.BoxGeometry(C.w * 1.1, 0.12, 0.35); coam.translate(0, ftop + 0.04, C.z - C.len * 0.24); add(coam, _tub, 'nose');
    const helmet = new THREE.SphereGeometry(hr, 14, 10); helmet.translate(0, hy, hz); add(helmet, _helmet, 'canopy', crew);
    const visor = new THREE.SphereGeometry(hr * 1.03, 14, 8, PI * 0.55, PI * 0.9, PI * 0.3, PI * 0.35); visor.translate(0, hy, hz); add(visor, _visor, 'canopy', crew);
    const torso = new THREE.BoxGeometry(hr * 3.4, Math.max(0.1, hy - hr - ftop), hr * 2.4); torso.translate(0, (hy - hr + ftop) / 2, hz + hr * 0.5); add(torso, _suit, 'canopy', crew);
    const seat = new THREE.BoxGeometry(hr * 3.6, Math.max(0.15, hy + hr * 1.4 - ftop), 0.1); seat.translate(0, (hy + hr * 1.4 + ftop) / 2, hz + hr * 2.1); add(seat, _tub, 'canopy', crew);
    g.add(crew);
  }
  if (M.irst) { const b = new THREE.SphereGeometry(0.17, 12, 8); b.translate(...M.irst); add(b, _glass.gold, 'nose'); }
  if (M.probe) {
    const len = 1.3, pr = new THREE.CylinderGeometry(0.03, 0.05, len, 8); pr.rotateX(PI / 2);
    if (M.probe === 'side') pr.translate(0.45, 0.55, prof[0][1] + 2.2); else pr.translate(0, F.y || 0, prof[0][1] - len / 2 + 0.05);
    add(pr, _dark, 'nose');
  }

  // navigation lights: red on the left wingtip, green on the right, white on the tail
  if (!wreck) {
    const tip = W.pts.reduce((a, b) => (b[0] > a[0] ? b : a)), [ta, tb] = chordAt(W.pts, wx1 - 0.01);
    const lx = (M.tipPods ? M.tipPods[0] + M.tipPods[4] : tip[0] + 0.03), ly = (W.y || 0) + (W.dihedral || 0) * lx;
    const lg = new THREE.SphereGeometry(0.06, 8, 6);
    add(lg.clone().translate(lx, ly, ta + (tb - ta) * 0.3), _navG, 'wingR');
    add(lg.clone().translate(-lx, ly, ta + (tb - ta) * 0.3), _navR, 'wingL');
    const ft = finPts.reduce((a, b) => (b[0] > a[0] ? b : a)), [fa, fb] = chordAt(finPts, fh1 - 0.01);
    const tl = new THREE.Vector3(0, fh1 - 0.05, fb - 0.05).applyMatrix4(finMatrix(fs.x, fs.y0, fs.cant, 1));
    add(lg.clone().translate(tl.x, tl.y, tl.z), _navW, finParts[0][1]);
    void ft; void fa;
  }

  // body extents and the detail maps for this jet type
  let box = _boxCache.get(key);
  if (!box) {
    const bb = new THREE.Box3(); g.updateMatrixWorld(true);
    g.traverse((o) => { if (o.isMesh && o.userData.part !== 'flame') bb.expandByObject(o); });
    box = { xmax: Math.max(-bb.min.x, bb.max.x) + 0.05, zmin: bb.min.z - 0.05, zmax: bb.max.z + 0.05, ymin: bb.min.y - 0.05, ymax: bb.max.y + 0.05 };
    _boxCache.set(key, box);
  }
  const zN = prof[0][1], zT = prof[prof.length - 1][1];
  const [wa, wb] = chordAt(W.pts, wx0 + 0.01), offN = (M.nacelles || []).find((n) => n.x > 0);
  const gearAt = { noseGearZ: zN + (zT - zN) * 0.27, mainGearZ: wa + (wb - wa) * 0.6, mainGearX: offN ? offN.x : Math.max(0.9, rAt(wa + (wb - wa) * 0.6) * F.sx * 0.85) };
  const det = detailMaps(key, M, box, { wing: wingCuts, ...gearAt });
  for (const S of [PS, FS]) if (S && det) {
    S.U.uDetT.value = det.top; S.U.uDetB.value = det.bot; S.U.uDetS.value = det.side; S.U.uDet.value = 1;
    S.U.uBox.value.set(box.xmax, box.zmin, box.zmax, 1); S.U.uBoxY.value.set(box.ymin, box.ymax);
  }

  // landing gear (down only when lowered): nose leg and two main legs; wheels touch 2.4 m below
  const gear = new THREE.Group(); gear.visible = false;
  if (!wreck) {
    const GH = 2.4;
    const bottomAt = (x, z) => {
      let yb = (F.y || 0) - rAt(z) * F.sy * Math.sqrt(Math.max(0.2, 1 - (x / Math.max(0.3, rAt(z) * F.sx)) ** 2));
      for (const n of M.nacelles || []) if (z > n.z0 && z < n.z1 && Math.abs(Math.abs(x) - n.x) < n.w / 2 + 0.1) yb = Math.min(yb, n.y - n.h / 2);
      if (M.body) { const b = M.body, [a2, b2] = chordAt(b.pts, Math.min(Math.abs(x), Math.max(...b.pts.map((p) => p[0])) - 0.01)); if (z > a2 && z < b2) yb = Math.min(yb, b.y - b.t / 2); }
      return yb;
    };
    const leg = (x, z, wr, ww, twin) => {
      const yb = bottomAt(x, z) + 0.05, yw = -GH + wr, h = yb - yw;
      const st = new THREE.CylinderGeometry(0.06, 0.07, h, 8); st.translate(x, yw + h / 2, z); add(st, _strut, 'core', gear);
      const wheel = new THREE.CylinderGeometry(wr, wr, ww, 16); wheel.rotateZ(PI / 2);
      for (const dx of twin ? [-ww * 0.6, ww * 0.6] : [Math.sign(x || 1) * 0.12]) { const w2 = wheel.clone(); w2.translate(x + dx, yw, z + 0.05); add(w2, _tyre, 'core', gear); }
      const door = new THREE.BoxGeometry(0.03, h * 0.75, Math.min(1.1, wr * 2.6)); door.translate(x + (x === 0 ? 0.32 : Math.sign(x) * 0.3), yb - h * 0.4, z); add(door, paint, 'core', gear);
      if (x === 0) { const d2 = door.clone().translate(-0.64, 0, 0); add(d2, paint, 'core', gear); }
    };
    leg(0, gearAt.noseGearZ, 0.28, 0.16, true);
    for (const s of [1, -1]) leg(s * gearAt.mainGearX, gearAt.mainGearZ, 0.4, 0.22, false);
    g.add(gear);
  }

  // ---- markings ----
  if (!wreck && typeof document !== 'undefined') {
    const ins = insignia(P.ins);
    const finHt = (y) => foilT(finPts, fs.t, y) / 2 + 0.015;
    const decal = (tex, w, h, mtx, part) => {
      const geo = new THREE.PlaneGeometry(w, h); geo.applyMatrix4(mtx);
      const m = new THREE.Mesh(geo, decalMat(tex)); m.userData.part = part; m.renderOrder = 1; g.add(m);
    };
    const tipX = wx1;
    const xs = tipX * 0.66, [za, zb] = chordAt(W.pts, xs), zc = za + (zb - za) * 0.42;
    if (ins) {
      const [tex, asp] = ins;
      const s = Math.min(1.5, (zb - za) * 0.62) * (asp > 1 ? 0.8 : 1);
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
        const zc2 = (fs.pts[0][0] + fs.pts[1][0] + fs.pts[2][0] + fs.pts[3][0]) / 4 - 0.2, yc = fs.pts[2][1] * 0.5;
        const sz = Math.min(1.3, fs.pts[2][1] * 0.42);
        for (const face of [1, -1]) {
          if (fs.x !== 0 && face !== fd.side) continue; // a pair of fins: outer faces only
          decal(tex, sz * asp, sz, fd.mtx.clone().multiply(new THREE.Matrix4().makeTranslation(face * finHt(yc), yc, zc2)).multiply(new THREE.Matrix4().makeRotationY(face * PI / 2)), fd.part);
        }
      }
    }
    if (P.tail) {
      const tex = textTex(P.tail, P.tailCol, null);
      const wide = P.tail.length > 3;
      for (const fd of finDecals) {
        const zc2 = (fs.pts[1][0] + fs.pts[2][0]) / 2 - 0.4 - (wide ? 0.25 : 0), yc = fs.pts[2][1] * 0.55;
        for (const face of [1, -1]) {
          if (fs.x !== 0 && face !== fd.side) continue;
          decal(tex, wide ? 1.6 : 1.9, wide ? 0.6 : 0.72, fd.mtx.clone().multiply(new THREE.Matrix4().makeTranslation(face * finHt(yc), yc, zc2)).multiply(new THREE.Matrix4().makeRotationY(face * PI / 2)), fd.part);
        }
      }
    }
    if (P.bort && P.bortPos) {
      const [x, y, z, sz] = P.bortPos;
      const tex = textTex(P.bort, P.bortCol, P.bortEdge);
      for (const side of [1, -1]) decal(tex, sz * 2.7, sz, new THREE.Matrix4().makeTranslation(side * x, y, z).multiply(new THREE.Matrix4().makeRotationY(side * PI / 2)), 'nose');
    }
  }

  // ---- stores: one mesh per missile type this jet can carry, at each station ----
  const used = new Set(); for (const L of Object.values(T.loadouts)) for (const s of L.st) if (s) used.add(s);
  const pylonGeo = (h) => { const geo = foil([[0, -0.75], [h, -0.55], [h, 0.55], [0, 0.75]], 0.1, 1, 6); geo.rotateZ(-PI / 2); return geo; };
  const stations = wreck ? [] : T.stations.map(([x, y, z, kind]) => {
    const st = {};
    if (kind === 'bay') return st; // internal: out of sight until launch
    for (const mk of used) {
      const m = buildMissileMesh(mk);
      m.position.set(x, y, z);
      m.visible = false; m.traverse((o) => { o.userData.part = 'store'; }); g.add(m); st[mk] = m;
    }
    if (kind === 'wing' || kind === 'body') {
      const ph = kind === 'wing' ? Math.max(0.2, (W.y || 0) + (W.dihedral || 0) * Math.abs(x) - y - 0.05) : 0.25;
      const geo = pylonGeo(ph); geo.translate(x, y + 0.1 + ph, z);
      add(geo, paintS, kind === 'wing' ? (x > 0 ? 'wingR' : 'wingL') : 'core');
    } else if (kind === 'tip') {
      const rail = new THREE.BoxGeometry(0.08, 0.12, 2.6); rail.translate(x, y, z);
      add(rail, paint, x > 0 ? 'wingR' : 'wingL');
    }
    return st;
  });

  g.traverse((o) => { o.frustumCulled = true; });
  const mats = [paint, paintS, radome, ...(FS ? [FS.flat, FS.smooth] : [])];
  return {
    group: g, type: key, livery: livery ? livery.id : null, flames, canopy, crew, gear, model: M,
    cockpit: [0, C.y - 0.15, C.z + 0.2],
    setStores(stores) { stations.forEach((st, i) => { for (const k2 in st) st[k2].visible = !!stores && stores[i] === k2; }); },
    // c: { pitch, roll, yaw } in -1..1 (nose up, right wing down, nose right) and flaps 0..1
    setControls(c) {
      for (const m of movers) {
        let d = 0;
        switch (m.kind) {
          case 'aileron': d = m.side * c.roll * 0.35; break;
          case 'flap': d = m.side * c.roll * 0.18 - (c.flaps || 0) * 0.5; break;
          case 'elevon': d = c.pitch * 0.3 + m.side * c.roll * 0.3; break;
          case 'stab': d = c.pitch * 0.26 + m.side * c.roll * 0.1; break;
          case 'canard': d = -c.pitch * 0.25; break;
          case 'rudder': d = c.yaw * 0.35; break;
        }
        m.pv.quaternion.setFromAxisAngle(m.axis, d * m.k);
      }
    },
    setGear(down) { gear.visible = !!down; },
    setCrew(show) { crew.visible = !!show; },
    setThrottle(eng, t) {
      const ab = Math.max(0, (eng - 1) / 0.2);
      const flick = 0.92 + 0.08 * Math.sin(t * 60) + 0.04 * Math.sin(t * 97);
      const len = (0.2 + eng * 0.3 + ab * 1.1) * flick;
      for (const f of flames) {
        f.visible = eng > 0.05;
        const b = f.userData.base;
        f.scale.set(b.x * (0.8 + ab * 0.2), b.y * (0.8 + ab * 0.2), len);
      }
      flameMats.outer.opacity = 0.08 + ab * 0.55;
      flameMats.inner.opacity = 0.15 + ab * 0.6;
      flameMats.disc.opacity = 0.35 + eng * 0.3 + ab * 0.3;
    },
    dispose() {
      g.traverse((o) => { if (o.geometry && o.userData.part !== 'store') o.geometry.dispose(); });
      for (const m of mats) m.dispose();
      for (const m of Object.values(flameMats)) m.dispose();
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
