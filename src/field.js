// Votes of all photos per voxel -> a smooth field, negative inside.
// s, ww: distance to the measured surface and its weight. fr: rays that passed through. b: photos that show the mat behind. seen: enough photos see the place.
// below: how far under the mat in any position.
// even: how much calmer the surface gets, in mm. 0 returns the votes as they are.
// once: the votes are not needed afterwards, so their memory can be reused.
export function settleField(votes, n, h, { once = false, solid = .15, even = .2, rounds = 30 } = {}) {
  let { s, ww, fr, b, seen, below } = votes; const N = s.length, W = once ? ww : new Float32Array(N), T = once ? s : new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = ww[i] > 4 ? 4 / ww[i] : 1, m = ww[i] * c, p = Math.min(Math.max(0, fr[i] - .3) * .3, m > .2 ? m * .5 : 3) + Math.min(Math.max(0, b[i] - 1) * .6, 3) + (seen[i] ? 0 : 2);
    let w = m + p + solid, t = (s[i] * c + p - solid) / w; if (below[i] > 0 && below[i] > t) { t = Math.min(1, below[i]); w = Math.max(w, 3); } W[i] = w; T[i] = t;
  }
  if (!even) return T;
  if (once) { for (const k in votes) delete votes[k]; } s = ww = fr = b = seen = below = null;
  return calm(W, T, n, even / h, rounds);
}
// Total variation: the calmest surface that the measurements allow (Chambolle and Pock). Starts from the same on half the size, which is much faster.
function calm(W, T, n, lam, rounds) {
  const [X, Y, Z] = n, XY = X * Y, N = X * Y * Z; let u;
  if (Math.min(X, Y, Z) > 24) {
    const m = n.map(v => (v + 1) >> 1), M = m[0] * m[1] * m[2], w = new Float32Array(M), t = new Float32Array(M), at = (x, y, z) => ((z >> 1) * m[1] + (y >> 1)) * m[0] + (x >> 1);
    for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) { const j = at(x, y, z); w[j] += W[i] / 8; t[j] += W[i] * T[i] / 8; } for (let j = 0; j < M; j++) t[j] /= w[j] || 1;
    const c = calm(w, t, m, lam / 2, rounds); u = new Float32Array(N); for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) u[i] = c[at(x, y, z)];
  } else u = T.slice();
  const v = u.slice(), px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N), tau = .3, sig = .27;
  for (let k = 0; k < rounds; k++) {
    for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
      const a = px[i] + (x < X - 1 ? sig * (v[i + 1] - v[i]) : 0), c = py[i] + (y < Y - 1 ? sig * (v[i + X] - v[i]) : 0), d = pz[i] + (z < Z - 1 ? sig * (v[i + XY] - v[i]) : 0), m = Math.max(1, Math.sqrt(a * a + c * c + d * d) / lam); px[i] = a / m; py[i] = c / m; pz[i] = d / m;
    }
    for (let z = 0, i = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++, i++) {
      const div = px[i] - (x ? px[i - 1] : 0) + py[i] - (y ? py[i - X] : 0) + pz[i] - (z ? pz[i - XY] : 0), q = (u[i] + tau * (div + W[i] * T[i])) / (1 + tau * W[i]); v[i] = 2 * q - u[i]; u[i] = q;
    }
  }
  // Round off the last steps between voxels.
  let o = u; u = v; for (let k = 0; k < 4; k++) { u.set(o); for (let z = 1; z < Z - 1; z++) for (let y = 1; y < Y - 1; y++) for (let x = 1, i = z * XY + y * X + 1; x < X - 1; x++, i++) u[i] = o[i] * .4 + .1 * (o[i - 1] + o[i + 1] + o[i - X] + o[i + X] + o[i - XY] + o[i + XY]); [o, u] = [u, o]; }
  return o;
}
