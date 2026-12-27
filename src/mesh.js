// Volume clean-up and triangle extraction. Marching tetrahedra: always closed and two-manifold, which OpenSCAD needs.
export function smooth({ f, w }, n, iters, lam) {
  const [X, Y, Z] = n, XY = X * Y; let a = f, b = new Float32Array(f.length);
  for (let it = 0; it < iters; it++) {
    b.set(a);
    for (let z = 0; z < Z; z++) for (let y = 1; y < Y - 1; y++) for (let x = 1, i = z * XY + y * X + 1; x < X - 1; x++, i++) {
      const up = z < Z - 1 ? a[i + XY] : 1, dn = z > 0 ? a[i - XY] : a[i]; // the cut at the mat plane must not round the bottom edge
      const s = a[i - 1] + a[i + 1] + a[i - X] + a[i + X] + up + dn; b[i] = (w[i] * f[i] + lam * s) / (w[i] + 6 * lam);
    }
    if (a === f) a = new Float32Array(f.length); [a, b] = [b, a];
  }
  return a;
}
export function components(inside, n) { // 6-connected labels, sizes
  const [X, Y, Z] = n, XY = X * Y, lab = new Int32Array(inside.length), size = [0], stack = [];
  for (let s = 0; s < inside.length; s++) if (inside[s] && !lab[s]) {
    const id = size.length; let c = 0; lab[s] = id; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % X, y = ((i / X) | 0) % Y, z = (i / XY) | 0; c++;
      const go = j => { if (inside[j] && !lab[j]) { lab[j] = id; stack.push(j); } };
      if (x) go(i - 1); if (x < X - 1) go(i + 1); if (y) go(i - X); if (y < Y - 1) go(i + X); if (z) go(i - XY); if (z < Z - 1) go(i + XY);
    }
    size.push(c);
  }
  return { lab, size };
}
export function extract(f, n, O, h) { // f < 0 inside; voxel centres at O+(i+.5)h; closed at z = 0
  const [X, Y, Z] = n, XY = X * Y, inside = new Uint8Array(f.length); for (let i = 0; i < f.length; i++) inside[i] = f[i] < 0 ? 1 : 0;
  for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++) if (!x || !y || x === X - 1 || y === Y - 1 || z === Z - 1) inside[z * XY + y * X + x] = 0;
  const { lab, size } = components(inside, n); let best = 1; for (let i = 2; i < size.length; i++) if (size[i] > size[best]) best = i;
  if (size.length < 2) return null;
  const hole = components(inside.map(v => 1 - v), n); // sealed cavities can only be noise: a camera cannot see into them
  const g = new Float32Array(f.length + XY); // extra layer below for the flat bottom
  for (let i = 0; i < f.length; i++) { let v = f[i]; if (inside[i] ? lab[i] !== best : false) v = 1; else if (!inside[i]) v = hole.lab[i] === hole.lab[f.length - 1] ? Math.max(v, 1e-3) : -1; else v = Math.min(v, -1e-3); g[i + XY] = v; }
  const zc = i => i === 0 ? -h * .5 : (i - .5) * h; for (let i = 0; i < XY; i++) g[i] = g[i + XY] < 0 ? -g[i + XY] : 1; // zero crossing at z = 0
  const vert = [], tri = [], map = new Map(), N = g.length;
  const V = (a, b) => {
    if (a > b) [a, b] = [b, a]; const k = a * N + b; let v = map.get(k); if (v !== undefined) return v;
    const t = Math.min(.98, Math.max(.02, g[a] / (g[a] - g[b]))), p = i => [i % X, ((i / X) | 0) % Y, (i / XY) | 0], A = p(a), B = p(b);
    v = vert.length / 3; const za = zc(A[2]), zb = zc(B[2]); let zz = za + (zb - za) * t; if (A[2] === 0 && B[2] === 0) zz = za;
    vert.push(O[0] + (A[0] + .5 + (B[0] - A[0]) * t) * h, O[1] + (A[1] + .5 + (B[1] - A[1]) * t) * h, O[2] + zz); map.set(k, v); return v;
  };
  const c = [0, 1, 1 + X, X, XY, 1 + XY, 1 + X + XY, X + XY], T = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
  for (let z = 0; z < Z; z++) for (let y = 0; y < Y - 1; y++) for (let x = 0; x < X - 1; x++) {
    const o = z * XY + y * X + x; let s = 0; for (let k = 0; k < 8; k++) if (g[o + c[k]] < 0) s++; if (!s || s === 8) continue;
    for (const t of T) {
      const q = t.map(k => o + c[k]), I = q.filter(i => g[i] < 0), U = q.filter(i => g[i] >= 0); if (!I.length || !U.length) continue;
      // orientation from the permutation parity of (I,U) relative to the tetrahedron
      const pm = [...I, ...U].map(i => q.indexOf(i)); let par = 0; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) if (pm[a] > pm[b]) par ^= 1;
      const put = (a, b, d) => par ? tri.push(a, d, b) : tri.push(a, b, d);
      if (I.length === 1) put(V(I[0], U[0]), V(I[0], U[1]), V(I[0], U[2]));
      else if (I.length === 3) put(V(I[0], U[0]), V(I[1], U[0]), V(I[2], U[0]));
      else { const a = V(I[0], U[0]), b = V(I[0], U[1]), d = V(I[1], U[1]), e = V(I[1], U[0]); put(a, b, d); put(a, d, e); }
    }
  }
  let vol = 0; for (let i = 0; i < tri.length; i += 3) { const [a, b, d] = [0, 1, 2].map(k => vert.slice(tri[i + k] * 3, tri[i + k] * 3 + 3)); vol += (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6; }
  if (vol < 0) for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  return { vert: new Float32Array(vert), tri: new Uint32Array(tri), volume: Math.abs(vol) };
}
// An STL stores loose corners, so readers join equal ones again. True when every edge then still has exactly two faces.
export function closedAsSTL(vert, tri) {
  const ids = new Map(), id = i => { const k = vert[3 * i] + ',' + vert[3 * i + 1] + ',' + vert[3 * i + 2]; let v = ids.get(k); if (v === undefined) ids.set(k, v = ids.size); return v; };
  const e = new Map(), N = vert.length; for (let i = 0; i < tri.length; i += 3) {
    const t = [id(tri[i]), id(tri[i + 1]), id(tri[i + 2])]; if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) return false;
    for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], q = Math.min(a, b) * N + Math.max(a, b); e.set(q, (e.get(q) || 0) + 1); }
  }
  for (const c of e.values()) if (c !== 2) return false; return true;
}
export function stl(vert, tri) {
  const n = tri.length / 3, b = new ArrayBuffer(84 + 50 * n), d = new DataView(b); d.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const p = [0, 1, 2].map(k => { const v = tri[3 * i + k] * 3; return [vert[v], vert[v + 1], vert[v + 2]]; }), u = p[1].map((v, k) => v - p[0][k]), w = p[2].map((v, k) => v - p[0][k]);
    const m = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], L = Math.hypot(...m) || 1;
    [...m.map(v => v / L), ...p.flat()].forEach((v, k) => d.setFloat32(84 + 50 * i + 4 * k, v, true));
  }
  return b;
}
