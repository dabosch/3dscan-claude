// Camera positions and lens calibration from mat corners: homography start, then joint Levenberg-Marquardt.
// View: {ids, pts, w, h, key, f0?}. Result per view: {R (3x3 row major, world->camera), C, f, cx, cy, k1, k2, rms, n, bump}
// bump: height of each mat corner above the mean plane in mm, row by row from the top left
import { cornerXY, SX, SY } from './mat.js';
const CORNERS = (SX - 1) * (SY - 1);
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
  // Paper is never quite flat: every corner gets its own height, one set per object position.
  const passes = [...new Set(views.map(v => v.pass ?? 0))], nZ = CORNERS * passes.length, nL = 5 * groups.length, nS = nL + nZ;
  let hts = new Float64Array(nZ); for (const c of cams) { c.zo = CORNERS * passes.indexOf(c.v.pass ?? 0); c.Z = Array.from(c.v.ids, i => c.zo + i); }
  // SIG: corner noise in pixels. LF: focusing changes the focal length a little from photo to photo.
  // (A free image centre per photo fits the mat better, but made real photos agree less on the object itself.)
  // HZ, HD: expected height of a corner, and height difference between neighbouring corners, in mm.
  const SIG = 0.3, LF = 0.01, HZ = 2, HD = 0.7, sPrior = g => [0.3, 0.03 * g.w, 0.03 * g.w, 0.15, 0.15], mean = g => [Math.log(g.f0), (g.w - 1) / 2, (g.h - 1) / 2, 0, 0];
  const pairs = []; for (let k = 0; k < passes.length; k++) for (let i = 0; i < CORNERS; i++) { const o = k * CORNERS + i; if ((i + 1) % (SX - 1)) pairs.push([o, o + 1]); if (i + SX - 1 < CORNERS) pairs.push([o, o + SX - 1]); }
  function resid(c, R, t, lf, s, hz, out) {
    const f = Math.exp(s[0] + lf);
    for (let i = 0; i < c.n; i++) {
      const [X, Y] = c.X[i], Z = hz[c.Z[i]], z = R[6] * X + R[7] * Y + R[8] * Z + t[2], x = (R[0] * X + R[1] * Y + R[2] * Z + t[0]) / z, y = (R[3] * X + R[4] * Y + R[5] * Z + t[1]) / z;
      const r = x * x + y * y, d = 1 + r * (s[3] + s[4] * r);
      out[2 * i] = (f * x * d + s[1] - c.v.pts[2 * i]) / SIG; out[2 * i + 1] = (f * y * d + s[2] - c.v.pts[2 * i + 1]) / SIG;
    }
    return out;
  }
  const at = (c, sh, hz) => resid(c, c.R, c.t, c.lf, sh[c.g], hz, new Float64Array(2 * c.n));
  const HUB = 3; // robust limit, in sigmas
  const cost = r => { let s = 0; for (let i = 0; i < r.length; i += 2) { const e = Math.hypot(r[i], r[i + 1]); s += e < HUB ? e * e : HUB * (2 * e - HUB); } return s; };
  const total = (cs, sh, hz) => {
    let s = 0; for (const c of cs) s += cost(at(c, sh, hz)) + (c.lf / LF) ** 2;
    sh.forEach((p, g) => { const pr = sPrior(groups[g]), m = mean(groups[g]); p.forEach((v, i) => s += ((v - m[i]) / pr[i]) ** 2); });
    for (const z of hz) s += (z / HZ) ** 2; for (const [a, b] of pairs) s += ((hz[a] - hz[b]) / HD) ** 2; return s;
  };
  const NC = 7, NP = NC + 5; // unknowns per photo: rotation, shift, focal length; and per lens
  const step = (c, d) => ({ R: mul3(expm([d[0], d[1], d[2]]), c.R), t: [c.t[0] + d[3], c.t[1] + d[4], c.t[2] + d[5]], lf: c.lf + d[6] });
  let lam = 1e-3, cur = total(cams, shared, hts);
  for (let it = 0; it < 60; it++) {
    const S0 = new Float64Array(nS * nS), g0 = new Float64Array(nS), blocks = [];
    shared.forEach((p, g) => { const pr = sPrior(groups[g]), m = mean(groups[g]); for (let i = 0; i < 5; i++) { S0[(g * 5 + i) * (nS + 1)] += 1 / pr[i] ** 2; g0[g * 5 + i] += (p[i] - m[i]) / pr[i] ** 2; } });
    hts.forEach((z, i) => { S0[(nL + i) * (nS + 1)] += 1 / HZ ** 2; g0[nL + i] += z / HZ ** 2; });
    for (const [a, b] of pairs) { const w = 1 / HD ** 2, i = nL + a, j = nL + b, e = (hts[a] - hts[b]) * w; S0[i * (nS + 1)] += w; S0[j * (nS + 1)] += w; S0[i * nS + j] -= w; S0[j * nS + i] -= w; g0[i] += e; g0[j] -= e; }
    for (const c of cams) {
      const s = shared[c.g], N = 2 * c.n, r = at(c, shared, hts), J = [], M = NP + c.n, idx = [];
      for (let i = 0; i < 5; i++) idx.push(c.g * 5 + i); for (const z of c.Z) idx.push(nL + z);
      const eps = [1e-6, 1e-6, 1e-6, 1e-4, 1e-4, 1e-4, 1e-6, 1e-6, 1e-3, 1e-3, 1e-5, 1e-5];
      const diff = (fn, h) => { const p = fn(h), q = fn(-h); return p.map((v, i) => (v - q[i]) / (2 * h)); };
      for (let k = 0; k < NP; k++) J.push(diff(h => { const d = new Array(NC).fill(0), q = s.slice(); if (k < NC) d[k] = h; else q[k - NC] += h; const e = step(c, d); return resid(c, e.R, e.t, e.lf, q, hts, new Float64Array(N)); }, eps[k]));
      const Jz = diff(h => resid(c, c.R, c.t, c.lf, s, hts.map(z => z + h), new Float64Array(N)), 1e-3); // each corner only depends on its own height
      const w = new Float64Array(N); for (let i = 0; i < N; i += 2) { const e = Math.hypot(r[i], r[i + 1]); w[i] = w[i + 1] = e < HUB ? 1 : HUB / e; }
      const A = new Float64Array(M * M), b = new Float64Array(M);
      for (let a = 0; a < NP; a++) {
        for (let i = 0; i < N; i++) b[a] += J[a][i] * w[i] * r[i];
        for (let q = a; q < NP; q++) { let t = 0; for (let i = 0; i < N; i++) t += J[a][i] * w[i] * J[q][i]; A[a * M + q] = A[q * M + a] = t; }
        for (let i = 0; i < c.n; i++) A[a * M + NP + i] = A[(NP + i) * M + a] = J[a][2 * i] * w[2 * i] * Jz[2 * i] + J[a][2 * i + 1] * w[2 * i] * Jz[2 * i + 1];
      }
      for (let i = 0; i < c.n; i++) { A[(NP + i) * (M + 1)] = w[2 * i] * (Jz[2 * i] ** 2 + Jz[2 * i + 1] ** 2); b[NP + i] = w[2 * i] * (Jz[2 * i] * r[2 * i] + Jz[2 * i + 1] * r[2 * i + 1]); }
      A[6 * (M + 1)] += 1 / LF ** 2; b[6] += c.lf / LF ** 2;
      blocks.push({ A, b, M, idx });
    }
    let ok = false;
    for (let tr = 0; tr < 8 && !ok; tr++) {
      const S = S0.slice(), gS = g0.slice(), back = []; let bad = false;
      for (const { A, b, M, idx } of blocks) { // eliminate the unknowns of this photo
        const m = M - NC, q = m + 1, U = new Float64Array(NC * NC), W = new Float64Array(NC * q);
        for (let i = 0; i < NC; i++) { for (let j = 0; j < NC; j++) U[i * NC + j] = A[i * M + j] * (i === j ? 1 + lam : 1); for (let j = 0; j < m; j++) W[i * q + j] = A[i * M + NC + j]; W[i * q + m] = b[i]; }
        if (!solveDense(U, W, NC)) { bad = true; break; } back.push(W);
        for (let i = 0; i < m; i++) { let s = b[NC + i]; for (let k = 0; k < NC; k++) s -= A[k * M + NC + i] * W[k * q + m]; gS[idx[i]] += s; for (let j = 0; j < m; j++) { let v = A[(NC + i) * M + NC + j]; for (let k = 0; k < NC; k++) v -= A[k * M + NC + i] * W[k * q + j]; S[idx[i] * nS + idx[j]] += v; } }
      }
      for (let i = 0; i < nS; i++) S[i * (nS + 1)] *= 1 + lam;
      const ds = bad ? null : solveDense(S, gS, nS); if (!ds) { lam *= 10; continue; }
      const sh = shared.map((p, g) => p.map((v, i) => v - ds[g * 5 + i])), hz = hts.map((z, i) => z - ds[nL + i]);
      const nc = cams.map((c, k) => { const W = back[k], { idx } = blocks[k], m = idx.length, d = []; for (let i = 0; i < NC; i++) { let v = W[i * (m + 1) + m]; for (let j = 0; j < m; j++) v -= W[i * (m + 1) + j] * ds[idx[j]]; d.push(-v); } return { ...c, ...step(c, d) }; });
      const t = total(nc, sh, hz);
      if (t < cur) { ok = true; const gain = cur - t; cams.splice(0, cams.length, ...nc); shared.splice(0, shared.length, ...sh); hts = hz; cur = t; lam = Math.max(lam / 10, 1e-9); if (gain < 1e-6 * cur) it = 99; } else lam *= 10;
    }
    if (!ok) break;
  }
  const bumps = passes.map((_, k) => Array.from(hts.subarray(k * CORNERS, (k + 1) * CORNERS)));
  return cams.map(c => {
    const s = shared[c.g], r = at(c, shared, hts), R = c.R, t = c.t;
    const e = []; for (let i = 0; i < c.n; i++) e.push(Math.hypot(r[2 * i], r[2 * i + 1]) * SIG); e.sort((a, b) => a - b);
    return { view: c.v, R, C: [0, 1, 2].map(i => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2])), f: Math.exp(s[0] + c.lf), cx: s[1], cy: s[2], k1: s[3], k2: s[4], w: c.v.w, h: c.v.h, n: c.n, rms: e[e.length >> 1], bump: bumps[c.zo / CORNERS] };
  });
}
// Rough camera centre of a single view with a typical phone lens, good to a few degrees. For live guidance only.
export function quickPose(ids, pts, w, h, f = .74) {
  if (ids.length < 8) return null; const M = Math.max(w, h), X = ids.map(i => cornerXY(i));
  const H = homography(X.map(p => [p[0] / 100, p[1] / 100]), X.map((_, i) => [(pts[2 * i] - (w - 1) / 2) / M, (pts[2 * i + 1] - (h - 1) / 2) / M])); if (!H) return null;
  const { R, t } = poseFromH(H, f), C = [0, 1, 2].map(i => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2])); return C.every(Number.isFinite) && C[2] > 0 ? C : null;
}
