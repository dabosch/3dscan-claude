// Finds how the object was turned between two positions: rigid motion that lays scan B onto scan A. The scale is already known from the mat.
// Scan: {f, w, gray, n, O, h, trunc, pts} = signed field, confidence, brightness, grid, and observed surface points.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mul = (A, B) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]); return o; };
const app = (R, p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]], tr = R => [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
function quat(x, y, z, w) { const n = Math.hypot(x, y, z, w); x /= n; y /= n; z /= n; w /= n; return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]; }
function edt(on, n) { // exact distance in voxels to the nearest set voxel
  const [X, Y, Z] = n, g = new Float32Array(on.length), INF = 1e10; for (let i = 0; i < g.length; i++) g[i] = on[i] ? 0 : INF; const M = Math.max(X, Y, Z), v = new Int32Array(M), z = new Float64Array(M + 1), a = new Float64Array(M);
  const line = (o, s, m) => {
    let k = -1; for (let q = 0; q < m; q++) { const fq = a[q] = g[o + q * s]; if (fq >= INF) continue; let x = -Infinity; while (k >= 0) { const p = v[k]; x = (fq + q * q - a[p] - p * p) / (2 * q - 2 * p); if (x > z[k]) break; k--; x = -Infinity; } v[++k] = q; z[k] = x; z[k + 1] = Infinity; }
    if (k < 0) return; for (let q = 0, j = 0; q < m; q++) { while (z[j + 1] < q && j < k) j++; g[o + q * s] = (q - v[j]) ** 2 + a[v[j]]; }
  };
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) line((k * Y + j) * X, 1, X); for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) line(k * X * Y + i, X, Y); for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) line(j * X + i, X * Y, Z);
  return g.map(Math.sqrt);
}
function contrast(gray, n) { // brightness minus its local average, so that only the surface pattern is left, not light and shade
  const [X, Y, Z] = n, a = gray.map(v => v < 0 ? 0 : v), m = gray.map(v => v < 0 ? 0 : 1), L = 2;
  const blur = q => { for (const [st, len, o1, n1, o2, n2] of [[1, X, X, Y, X * Y, Z], [X, Y, 1, X, X * Y, Z], [X * Y, Z, 1, X, X, Y]]) { const t = new Float32Array(len); for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) { const o = i * o1 + j * o2; let s = 0; for (let k = 0; k < Math.min(L, len); k++) s += q[o + k * st]; for (let k = 0; k < len; k++) { if (k + L < len) s += q[o + (k + L) * st]; if (k > L) s -= q[o + (k - L - 1) * st]; t[k] = s; } for (let k = 0; k < len; k++) q[o + k * st] = t[k]; } } };
  blur(a); blur(m); return gray.map((v, i) => v < 0 || m[i] < .5 ? 0 : v - a[i] / m[i]);
}
export function prepare(s) { // signed distance in mm everywhere, sharpened by the measured field near the surface
  const inside = Uint8Array.from(s.f, v => v < 0 ? 1 : 0), out = edt(inside, s.n), inn = edt(inside.map(v => 1 - v), s.n), sd = new Float32Array(s.f.length);
  for (let i = 0; i < sd.length; i++) { const e = (inside[i] ? .5 - inn[i] : out[i] - .5) * s.h; sd[i] = s.w[i] >= .3 && Math.abs(s.f[i]) < .8 ? s.f[i] * s.trunc : e; }
  const c = [0, 0, 0]; let m = 0; for (let i = 0; i < sd.length; i++) if (inside[i]) { c[0] += i % s.n[0]; c[1] += ((i / s.n[0]) | 0) % s.n[1]; c[2] += (i / s.n[0] / s.n[1]) | 0; m++; } s.c = c.map((v, k) => (v / m + .5) * s.h + s.O[k]); s.sd = sd;
  // Solid space that no photo measured is only filled in: the side the object lies on, for example. The other scan may well see a surface there.
  const seen = edt(Uint8Array.from(s.f, (v, i) => s.gray[i] >= 0 ? 1 : 0), s.n); s.guess = Uint8Array.from(sd, (v, i) => v < 1.5 * s.h && seen[i] * s.h > Math.abs(v) + 2 * s.h ? 1 : 0);
  // Outline: how far a place is outside the space that the photos leave for the object, and the whole surface that has to stay within it.
  s.air = { ...s, sd: edt(Uint8Array.from(s.b, v => v < 2.5 ? 1 : 0), s.n).map(v => v * s.h) }; const skin = [], [X, Y, Z] = s.n;
  for (let z = 1, m = 0; z < Z - 1; z++) for (let y = 1; y < Y - 1; y++) for (let x = 1; x < X - 1; x++) { const i = (z * Y + y) * X + x; if (!inside[i] || inside[i - 1] && inside[i + 1] && inside[i - X] && inside[i + X] && inside[i - X * Y] && inside[i + X * Y] || m++ % 3) continue; const p = [x, y, z].map((v, k) => (v + .5) * s.h + s.O[k]), d = look(s, ...p); skin.push(p[0] - G[1] * d, p[1] - G[2] * d, p[2] - G[3] * d); } s.skin = new Float32Array(skin);
  s.tex = contrast(s.gray, s.n); return s;
}
function guessed(s, x, y, z) { const i = Math.floor((x - s.O[0]) / s.h), j = Math.floor((y - s.O[1]) / s.h), k = Math.floor((z - s.O[2]) / s.h); return i >= 0 && j >= 0 && k >= 0 && i < s.n[0] && j < s.n[1] && k < s.n[2] && s.guess[(k * s.n[1] + j) * s.n[0] + i]; }
const UNKNOWN = .4; // cost of a point where the other scan knows nothing: worse than a match, better than a contradiction
const G = [0, 0, 0, 0]; // value and gradient of the last lookup
function look(s, x, y, z) {
  const [X, Y, Z] = s.n, u = [(x - s.O[0]) / s.h - .5, (y - s.O[1]) / s.h - .5, (z - s.O[2]) / s.h - .5], c = [0, 0, 0], e = [0, 0, 0]; let ex = 0;
  for (let k = 0; k < 3; k++) { c[k] = Math.max(0, Math.min(s.n[k] - 1.001, u[k])); e[k] = u[k] - c[k]; ex += e[k] * e[k]; }
  const i = c[0] | 0, j = c[1] | 0, k = c[2] | 0, a = c[0] - i, b = c[1] - j, d = c[2] - k, o = (k * Y + j) * X + i, q = s.sd, P = X * Y;
  const x00 = q[o] + (q[o + 1] - q[o]) * a, x10 = q[o + X] + (q[o + X + 1] - q[o + X]) * a, x01 = q[o + P] + (q[o + P + 1] - q[o + P]) * a, x11 = q[o + P + X] + (q[o + P + X + 1] - q[o + P + X]) * a, y0 = x00 + (x10 - x00) * b, y1 = x01 + (x11 - x01) * b;
  G[0] = y0 + (y1 - y0) * d; G[3] = (y1 - y0) / s.h; G[2] = ((x10 - x00) * (1 - d) + (x11 - x01) * d) / s.h; G[1] = (((q[o + 1] - q[o]) * (1 - b) + (q[o + X + 1] - q[o + X]) * b) * (1 - d) + ((q[o + P + 1] - q[o + P]) * (1 - b) + (q[o + P + X + 1] - q[o + P + X]) * b) * d) / s.h;
  if (ex > 0) { const L = Math.sqrt(ex); G[0] += L * s.h; for (let m = 0; m < 3; m++) G[m + 1] += e[m] / L; } return G[0];
}
function solve6(A, b) { // Gaussian elimination with a small damping
  for (let i = 0; i < 6; i++) A[i * 6 + i] = A[i * 6 + i] * 1.001 + 1e-9; for (let i = 0; i < 6; i++) { for (let r = i + 1; r < 6; r++) { const f = A[r * 6 + i] / A[i * 6 + i]; for (let c = i; c < 6; c++) A[r * 6 + c] -= f * A[i * 6 + c]; b[r] -= f * b[i]; } } for (let i = 5; i >= 0; i--) { for (let c = i + 1; c < 6; c++) b[i] -= A[i * 6 + c] * b[c]; b[i] /= A[i * 6 + i]; } return b;
}
function fit(A, B, T, m, iters, c0, c1) { // m points from each side, robust distance falls from c0 to c1 mm
  let { R, t } = T, cost = 0; const sa = Math.max(1, Math.floor(A.pts.length / 3 / m)), sb = Math.max(1, Math.floor(B.pts.length / 3 / m));
  for (let it = 0; it <= iters; it++) {
    const c = it === iters ? 1.5 : c0 * (c1 / c0) ** (it / Math.max(1, iters - 1)), H = new Float64Array(36), g = new Float64Array(6), J = [0, 0, 0, 0, 0, 0]; cost = 0; let k = 0;
    const add = (r, no) => { if (no) { cost += UNKNOWN; k++; return; } const q = r * r / (c * c); cost += q / (1 + q); k++; const w = 1 / (1 + q) ** 2; for (let i = 0; i < 6; i++) { g[i] -= w * J[i] * r; for (let j = 0; j < 6; j++) H[i * 6 + j] += w * J[i] * J[j]; } };
    for (let i = 0; i < B.pts.length; i += 3 * sb) { const v = app(R, [B.pts[i], B.pts[i + 1], B.pts[i + 2]]), r = look(A, v[0] + t[0], v[1] + t[1], v[2] + t[2]), n = [G[1], G[2], G[3]], x = cross(v, n); for (let q = 0; q < 3; q++) { J[q] = x[q]; J[q + 3] = n[q]; } add(r, guessed(A, v[0] + t[0], v[1] + t[1], v[2] + t[2])); }
    const Rt = tr(R); for (let i = 0; i < A.pts.length; i += 3 * sa) { const v = [A.pts[i] - t[0], A.pts[i + 1] - t[1], A.pts[i + 2] - t[2]], p = app(Rt, v), r = look(B, p[0], p[1], p[2]), n = app(R, [G[1], G[2], G[3]]), x = cross(v, n); for (let q = 0; q < 3; q++) { J[q] = -x[q]; J[q + 3] = -n[q]; } add(r, guessed(B, p[0], p[1], p[2])); }
    cost /= k; if (it === iters) break; const d = solve6(H, g), a = Math.hypot(d[0], d[1], d[2]); if (!Number.isFinite(a)) return { R, t, cost: 9 };
    const lim = Math.min(1, .35 / Math.max(a, 1e-9)), h = a * lim / 2, s = a > 1e-12 ? Math.sin(h) / a : 0; R = mul(quat(d[0] * s, d[1] * s, d[2] * s, Math.cos(h)), R); t = t.map((v, i) => v + d[3 + i] * lim); // rotation about the origin of A applied to R only
  }
  return { R, t, cost };
}
function texture(A, B, { R, t }) { // correlation of the surface pattern where both scans measured the same spot
  const at = (s, p) => { const q = p.map((x, k) => Math.floor((x - s.O[k]) / s.h)); if (q.some((x, k) => x < 0 || x >= s.n[k])) return 0; const o = (q[2] * s.n[1] + q[1]) * s.n[0] + q[0]; return s.w[o] < .3 ? 0 : s.tex[o]; };
  let ab = 0, aa = 0, bb = 0, n = 0; for (let i = 0; i < B.pts.length; i += 3) {
    const p = [B.pts[i], B.pts[i + 1], B.pts[i + 2]], b = at(B, p); if (!b) continue; const v = app(R, p).map((x, k) => x + t[k]), a = at(A, v); if (!a || Math.abs(look(A, ...v)) > 1.2) continue; ab += a * b; aa += a * a; bb += b * b; n++;
  } return { corr: n < 200 ? 0 : ab / Math.sqrt(aa * bb + 1e-12), n };
}
function outside(A, B, { R, t }) { // how much of each surface lies where the photos of the other position see past the object, 0 to 1
  let c = 0, n = 0; const at = (s, p) => { const r = look(s.air, ...p); c += r * r / (r * r + 1); n++; }, Rt = tr(R);
  for (let i = 0; i < B.skin.length; i += 3) at(A, app(R, [B.skin[i], B.skin[i + 1], B.skin[i + 2]]).map((x, k) => x + t[k])); for (let i = 0; i < A.skin.length; i += 3) at(B, app(Rt, [A.skin[i] - t[0], A.skin[i + 1] - t[1], A.skin[i + 2] - t[2]])); return c / n;
}
const turn = (P, Q) => { const M = mul(P, tr(Q)); return Math.acos(Math.max(-1, Math.min(1, (M[0] + M[4] + M[8] - 1) / 2))) * 180 / Math.PI; };
export async function register(A, B, progress = () => { }) { // -> {R, t, fit (median mm), inliers, shared (part of B that A knows about), corr, unsure}
  const N = 1000, first = [], phi = Math.SQRT2, psi = 1.533751168755204288118041; let last = performance.now();
  for (let i = 0; i < N; i++) { // evenly spread rotations (super-Fibonacci spiral)
    const s = i + .5, r = Math.sqrt(s / N), q = Math.sqrt(1 - s / N), a = 2 * Math.PI * s / phi, b = 2 * Math.PI * s / psi, R = quat(r * Math.sin(a), r * Math.cos(a), q * Math.sin(b), q * Math.cos(b)), v = app(R, B.c);
    first.push(fit(A, B, { R, t: A.c.map((x, k) => x - v[k]) }, 150, 6, 12, 5)); if (performance.now() - last > 60) { progress(i / N * .8); await new Promise(r => setTimeout(r)); last = performance.now(); }
  }
  const pick = (list, m, ang) => { const o = []; for (const x of list.sort((a, b) => a.cost - b.cost)) { if (o.length >= m) break; if (!o.some(y => turn(x.R, y.R) < ang)) o.push(x); } return o; };
  const second = []; for (const x of pick(first, 60, 6)) { second.push(fit(A, B, x, 500, 14, 5, 1.2)); await new Promise(r => setTimeout(r)); progress(.85); }
  const third = pick(second, 8, 8).map(x => { const y = fit(A, B, x, 4000, 12, 1.5, .6), c = texture(A, B, y); return { ...y, ...c, score: (y.cost + outside(A, B, y)) * (1 - .5 * Math.max(0, Math.min(1, c.corr / .25))) }; }).sort((a, b) => a.score - b.score); progress(1);
  const T = third[0], r = []; for (let i = 0; i < B.pts.length; i += 3) { const v = app(T.R, [B.pts[i], B.pts[i + 1], B.pts[i + 2]]); if (!guessed(A, v[0] + T.t[0], v[1] + T.t[1], v[2] + T.t[2])) r.push(Math.abs(look(A, v[0] + T.t[0], v[1] + T.t[1], v[2] + T.t[2]))); } r.sort((a, b) => a - b);
  return { R: T.R, t: T.t, fit: r[r.length >> 1], inliers: r.filter(v => v < 1.5).length / r.length, shared: r.length / (B.pts.length / 3), corr: T.corr, unsure: third.some(x => turn(x.R, T.R) > 8 && x.score < T.score * 1.15), tries: third.map(x => [x.cost, x.corr, x.score, turn(x.R, T.R)]) };
}
export const joinPoint = ({ R, t }, p) => app(R, p).map((v, k) => v + t[k]);
export const joinCamera = ({ R, t }, v) => ({ ...v, C: joinPoint({ R, t }, v.C), R: mul(v.R, tr(R)) });
export const chain = (a, b) => ({ R: mul(a.R, b.R), t: joinPoint(a, b.t) }); // b first, then a
// Final adjustment: each position in turn is fitted to all others at once, so small errors do not add up along the chain. The first one stays put.
const OUT = 3; // weight of the outline against the measured surface
export function settle(scans, Ts) {
  const I = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, T = Ts.map(x => x ? { ...x } : { ...I }), each = (s, f, P = s.pts) => { const st = Math.max(1, Math.floor(P.length / 3 / 4000)); for (let i = 0; i < P.length; i += 3 * st) f([P[i], P[i + 1], P[i + 2]]); };
  const back = (T, x) => app(tr(T.R), x.map((v, k) => v - T.t[k]));
  for (let round = 0; round < 25; round++) for (let q = 1; q < scans.length; q++) {
    const c = round < 6 ? 1.5 : .6, H = new Float64Array(36), g = new Float64Array(6), B = scans[q], Q = T[q];
    const add = (v, n, sign, r, k = 1) => { const x = cross(v, n), J = [...x, ...n], w = k / (1 + r * r / (c * c)) ** 2; for (let i = 0; i < 6; i++) { g[i] -= w * sign * J[i] * r; for (let j = 0; j < 6; j++) H[i * 6 + j] += w * J[i] * J[j]; } };
    for (let p = 0; p < scans.length; p++) if (p !== q) {
      const A = scans[p], P = T[p];
      each(B, b => { const v = app(Q.R, b), a = back(P, v.map((x, k) => x + Q.t[k])); if (guessed(A, ...a)) return; const r = look(A, ...a); add(v, app(P.R, [G[1], G[2], G[3]]), 1, r); });
      each(A, a => { const v = joinPoint(P, a).map((x, k) => x - Q.t[k]), b = app(tr(Q.R), v); if (guessed(B, ...b)) return; const r = look(B, ...b); add(v, app(Q.R, [G[1], G[2], G[3]]), -1, r); });
      each(B, b => { const v = app(Q.R, b), r = look(A.air, ...back(P, v.map((x, k) => x + Q.t[k]))); if (r > .05) add(v, app(P.R, [G[1], G[2], G[3]]), 1, r, OUT); }, B.skin);
      each(A, a => { const v = joinPoint(P, a).map((x, k) => x - Q.t[k]), r = look(B.air, ...app(tr(Q.R), v)); if (r > .05) add(v, app(Q.R, [G[1], G[2], G[3]]), -1, r, OUT); }, A.skin);
    }
    const d = solve6(H, g), a = Math.hypot(d[0], d[1], d[2]); if (!Number.isFinite(a) || a > .1) continue; const s = a > 1e-12 ? Math.sin(a / 2) / a : 0; T[q] = { ...Q, R: mul(quat(d[0] * s, d[1] * s, d[2] * s, Math.cos(a / 2)), Q.R), t: Q.t.map((x, k) => x + d[3 + k]) };
  }
  return T;
}
