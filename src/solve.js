// Camera positions and lens calibration from mat corners: homography start, then joint Levenberg-Marquardt.
// View: {ids, pts, w, h, key, f0?}. Result per view: {R (3x3 row major, world->camera), C, f, cx, cy, k1, k2, rms, n}
import { cornerXY } from './mat.js';
export function solveDense(A, b, n) { // in place Cholesky, A symmetric positive definite, b has m right hand sides (row major n*m)
  const m = b.length / n;
  for (let j = 0; j < n; j++) {
    let s = A[j * n + j]; for (let k = 0; k < j; k++) s -= A[j * n + k] ** 2;
    if (!(s > 0)) return null; const d = Math.sqrt(s); A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) { let t = A[i * n + j]; for (let k = 0; k < j; k++) t -= A[i * n + k] * A[j * n + k]; A[i * n + j] = t / d; }
  }
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < n; i++) { let t = b[i * m + c]; for (let k = 0; k < i; k++) t -= A[i * n + k] * b[k * m + c]; b[i * m + c] = t / A[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let t = b[i * m + c]; for (let k = i + 1; k < n; k++) t -= A[k * n + i] * b[k * m + c]; b[i * m + c] = t / A[i * n + i]; }
  }
  return b;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => Math.hypot(...a), unit = a => { const n = norm(a); return a.map(v => v / n); };
const mul3 = (A, B) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]); return o; };
function expm(w) {
  const t = norm(w); if (t < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = w.map(v => v / t), c = Math.cos(t), s = Math.sin(t), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}
function homography(X, x) { // mat mm -> centred normalised image, least squares with h22 = 1
  const A = new Float64Array(64), b = new Float64Array(8);
  for (let i = 0; i < X.length; i++) {
    const [X0, Y0] = X[i], [u, v] = x[i];
    for (const [r, t] of [[[X0, Y0, 1, 0, 0, 0, -u * X0, -u * Y0], u], [[0, 0, 0, X0, Y0, 1, -v * X0, -v * Y0], v]])
      for (let a = 0; a < 8; a++) { b[a] += r[a] * t; for (let c = 0; c < 8; c++) A[a * 8 + c] += r[a] * r[c]; }
  }
  for (let a = 0; a < 8; a++) A[a * 9] += 1e-10;
  const h = solveDense(A, b, 8); return h && [...h, 1];
}
function poseFromH(H, f) { // H maps mm/100 to pixels relative to the image centre divided by max(w,h)
  let a = [H[0] / f, H[3] / f, H[6]], b = [H[1] / f, H[4] / f, H[7]], t = [H[2] / f, H[5] / f, H[8]];
  let s = 2 / (norm(a) + norm(b)); if (t[2] < 0) s = -s;
  a = a.map(v => v * s); b = b.map(v => v * s); t = t.map(v => v * s * 100);
  const z = unit(cross(a, b)), m = unit(unit(a).map((v, i) => v + unit(b)[i])), p = unit(cross(z, m)), q = Math.SQRT1_2;
  const r1 = m.map((v, i) => (v - p[i]) * q), r2 = m.map((v, i) => (v + p[i]) * q);
  return { R: [r1[0], r2[0], z[0], r1[1], r2[1], z[1], r1[2], r2[2], z[2]], t };
}
export function calibrate(views, matScale = [1, 1]) {
  const keys = [...new Set(views.map(v => v.key))], groups = keys.map(key => {
    const v = views.filter(v => v.key === key), w = v[0].w, h = v[0].h; return { key, w, h, f0: v[0].f0 || 0 };
  });
  const cams = views.map(v => {
    const X = v.ids.map(i => cornerXY(i, matScale)), M = Math.max(v.w, v.h);
    const H = homography(X.map(p => [p[0] / 100, p[1] / 100]), X.map((_, i) => [(v.pts[2 * i] - (v.w - 1) / 2) / M, (v.pts[2 * i + 1] - (v.h - 1) / 2) / M]));
    return { v, X, H, g: keys.indexOf(v.key), n: X.length };
  }).filter(c => c.H);
  // starting focal length: photo metadata, else the one that makes the homographies most rigid
  for (const [gi, g] of groups.entries()) if (!g.f0) {
    let best = [Infinity, 1];
    for (let f = 0.5; f < 5; f *= 1.03) {
      const e = cams.filter(c => c.g === gi).map(({ H }) => {
        const a = [H[0] / f, H[3] / f, H[6]], b = [H[1] / f, H[4] / f, H[7]], na = norm(a), nb = norm(b);
        return ((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / na / nb) ** 2 + (Math.log(na / nb)) ** 2;
      }).sort((x, y) => x - y);
      const m = e.slice(0, Math.ceil(e.length * 0.7)).reduce((x, y) => x + y, 0); if (m < best[0]) best = [m, f];
    }
    g.f0 = best[1] * Math.max(g.w, g.h);
  }
  const shared = groups.map(g => [Math.log(g.f0), (g.w - 1) / 2, (g.h - 1) / 2, 0, 0]);
  for (const c of cams) { const g = groups[c.g]; Object.assign(c, poseFromH(c.H, g.f0 / Math.max(g.w, g.h)), { lf: 0 }); }
  const SIG = 0.3, sPrior = g => [0.3, 0.03 * g.w, 0.03 * g.w, 0.15, 0.15], LF = 0.01;
  function resid(c, R, t, lf, s, out) {
    const f = Math.exp(s[0] + lf);
    for (let i = 0; i < c.n; i++) {
      const [X, Y] = c.X[i], z = R[6] * X + R[7] * Y + t[2], x = (R[0] * X + R[1] * Y + t[0]) / z, y = (R[3] * X + R[4] * Y + t[1]) / z;
      const r = x * x + y * y, d = 1 + r * (s[3] + s[4] * r);
      out[2 * i] = (f * x * d + s[1] - c.v.pts[2 * i]) / SIG; out[2 * i + 1] = (f * y * d + s[2] - c.v.pts[2 * i + 1]) / SIG;
    }
    return out;
  }
  const HUB = 3; // robust limit, in sigmas
  const cost = r => { let s = 0; for (let i = 0; i < r.length; i += 2) { const e = Math.hypot(r[i], r[i + 1]); s += e < HUB ? e * e : HUB * (2 * e - HUB); } return s; };
  const total = (cs, sh) => {
    let s = 0; for (const c of cs) s += cost(resid(c, c.R, c.t, c.lf, sh[c.g], new Float64Array(2 * c.n))) + (c.lf / LF) ** 2;
    sh.forEach((p, g) => { const pr = sPrior(groups[g]), m = [Math.log(groups[g].f0), (groups[g].w - 1) / 2, (groups[g].h - 1) / 2, 0, 0]; p.forEach((v, i) => s += ((v - m[i]) / pr[i]) ** 2); }); return s;
  };
  const step = (c, d) => ({ R: mul3(expm([d[0], d[1], d[2]]), c.R), t: [c.t[0] + d[3], c.t[1] + d[4], c.t[2] + d[5]], lf: c.lf + d[6] });
  const nS = 5 * groups.length; let lam = 1e-3, cur = total(cams, shared);
  for (let it = 0; it < 60; it++) {
    const S0 = new Float64Array(nS * nS), g0 = new Float64Array(nS), blocks = [];
    shared.forEach((p, g) => { const pr = sPrior(groups[g]), m = [Math.log(groups[g].f0), (groups[g].w - 1) / 2, (groups[g].h - 1) / 2, 0, 0]; for (let i = 0; i < 5; i++) { S0[(g * 5 + i) * (nS + 1)] += 1 / pr[i] ** 2; g0[g * 5 + i] += (p[i] - m[i]) / pr[i] ** 2; } });
    for (const c of cams) {
      const s = shared[c.g], N = 2 * c.n, r = resid(c, c.R, c.t, c.lf, s, new Float64Array(N)), J = [];
      const eps = [1e-6, 1e-6, 1e-6, 1e-4, 1e-4, 1e-4, 1e-6, 1e-6, 1e-3, 1e-3, 1e-5, 1e-5];
      for (let k = 0; k < 12; k++) {
        const o = [1, -1].map(sg => { const d = [0, 0, 0, 0, 0, 0, 0], q = s.slice(); if (k < 7) d[k] = sg * eps[k]; else q[k - 7] += sg * eps[k]; const e = step(c, d); return resid(c, e.R, e.t, e.lf, q, new Float64Array(N)); });
        J.push(o[0].map((v, i) => (v - o[1][i]) / (2 * eps[k])));
      }
      const w = new Float64Array(N); for (let i = 0; i < N; i += 2) { const e = Math.hypot(r[i], r[i + 1]); w[i] = w[i + 1] = e < HUB ? 1 : HUB / e; }
      const A = new Float64Array(144), b = new Float64Array(12);
      for (let a = 0; a < 12; a++) { for (let i = 0; i < N; i++) b[a] += J[a][i] * w[i] * r[i]; for (let q = a; q < 12; q++) { let t = 0; for (let i = 0; i < N; i++) t += J[a][i] * w[i] * J[q][i]; A[a * 12 + q] = A[q * 12 + a] = t; } }
      A[6 * 13] += 1 / LF ** 2; b[6] += c.lf / LF ** 2; blocks.push({ A, b, g: c.g });
    }
    let ok = false;
    for (let tr = 0; tr < 8 && !ok; tr++) {
      const S = S0.slice(), gS = g0.slice(), back = []; let bad = false;
      for (const { A, b, g } of blocks) {
        const U = new Float64Array(49), W = new Float64Array(42);
        for (let i = 0; i < 7; i++) { for (let j = 0; j < 7; j++) U[i * 7 + j] = A[i * 12 + j] * (i === j ? 1 + lam : 1); for (let j = 0; j < 5; j++) W[i * 6 + j] = A[i * 12 + 7 + j]; W[i * 6 + 5] = b[i]; }
        if (!solveDense(U, W, 7)) { bad = true; break; } back.push(W); const o = g * 5;
        for (let i = 0; i < 5; i++) { let s = b[7 + i]; for (let k = 0; k < 7; k++) s -= A[k * 12 + 7 + i] * W[k * 6 + 5]; gS[o + i] += s; for (let j = 0; j < 5; j++) { let v = A[(7 + i) * 12 + 7 + j]; for (let k = 0; k < 7; k++) v -= A[k * 12 + 7 + i] * W[k * 6 + j]; S[(o + i) * nS + o + j] += v; } }
      }
      for (let i = 0; i < nS; i++) S[i * (nS + 1)] *= 1 + lam;
      const ds = bad ? null : solveDense(S, gS, nS); if (!ds) { lam *= 10; continue; }
      const sh = shared.map((p, g) => p.map((v, i) => v - ds[g * 5 + i]));
      const nc = cams.map((c, k) => { const W = back[k], d = []; for (let i = 0; i < 7; i++) { let v = W[i * 6 + 5]; for (let j = 0; j < 5; j++) v -= W[i * 6 + j] * ds[c.g * 5 + j]; d.push(-v); } return { ...c, ...step(c, d) }; });
      const t = total(nc, sh);
      if (t < cur) { ok = true; const gain = cur - t; cams.splice(0, cams.length, ...nc); shared.splice(0, shared.length, ...sh); cur = t; lam = Math.max(lam / 10, 1e-9); if (gain < 1e-6 * cur) it = 99; } else lam *= 10;
    }
    if (!ok) break;
  }
  return cams.map(c => {
    const s = shared[c.g], r = resid(c, c.R, c.t, c.lf, s, new Float64Array(2 * c.n)), R = c.R, t = c.t;
    const e = []; for (let i = 0; i < c.n; i++) e.push(Math.hypot(r[2 * i], r[2 * i + 1]) * SIG); e.sort((a, b) => a - b);
    return { view: c.v, R, C: [0, 1, 2].map(i => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2])), f: Math.exp(s[0] + c.lf), cx: s[1], cy: s[2], k1: s[3], k2: s[4], w: c.v.w, h: c.v.h, n: c.n, rms: e[e.length >> 1] };
  });
}
// Rough camera centre of a single view with a typical phone lens, good to a few degrees. For live guidance only.
export function quickPose(ids, pts, w, h, f = .74) {
  if (ids.length < 8) return null; const M = Math.max(w, h), X = ids.map(i => cornerXY(i));
  const H = homography(X.map(p => [p[0] / 100, p[1] / 100]), X.map((_, i) => [(pts[2 * i] - (w - 1) / 2) / M, (pts[2 * i + 1] - (h - 1) / 2) / M])); if (!H) return null;
  const { R, t } = poseFromH(H, f), C = [0, 1, 2].map(i => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2])); return C.every(Number.isFinite) && C[2] > 0 ? C : null;
}
