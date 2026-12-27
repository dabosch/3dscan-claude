// cameras + photos -> closed mesh in millimetres. Photos of several object positions are joined.
import { Recon } from './gpu.js';
import { smooth, components, extract } from './mesh.js';
import { prepare, register, joinPoint, chain, settle } from './register.js';
import { MW, MH } from './mat.js';
// Box around the main cluster of measured points, or null when there are too few to tell.
function tightBox(pts, O, n, h) {
  const cnt = new Float32Array(n[0] * n[1] * n[2]), need = Math.max(4, pts.length / 3 * 2e-4), on = new Uint8Array(cnt.length); if (pts.length < 3 * 3000) return null;
  for (let i = 0; i < pts.length; i += 3) { const x = Math.floor((pts[i] - O[0]) / h), y = Math.floor((pts[i + 1] - O[1]) / h), z = Math.floor((pts[i + 2] - O[2]) / h); if (x > 0 && y > 0 && z >= 0 && x < n[0] - 1 && y < n[1] - 1 && z < n[2] - 1) cnt[(z * n[1] + y) * n[0] + x]++; }
  cnt.forEach((v, i) => { if (v >= need) for (const d of [0, 1, -1, n[0], -n[0], n[0] * n[1], -n[0] * n[1]]) if (i + d >= 0 && i + d < on.length) on[i + d] = 1; }); // bridge small gaps
  const { lab, size } = components(on, n), sum = size.map(() => 0); let all = 0; lab.forEach((l, i) => { if (l) { sum[l] += cnt[i]; all += cnt[i]; } });
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; lab.forEach((l, i) => { if (l && sum[l] > all * .02) [i % n[0], ((i / n[0]) | 0) % n[1], (i / n[0] / n[1]) | 0].forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }); });
  return { lo: lo.map((v, k) => O[k] + (v - 2) * h), hi: hi.map((v, k) => O[k] + (v + 3) * h) };
}
// One position: find the object on the mat, then measure depth in every photo.
async function measure(R, { cams, name, getPhoto, matScale, S, height, T, progress, debug }) {
  const S0 = 384, tgt = [0, 0, 40], stem = c => `${name.replace(' ', '-').toLowerCase()}/${c.view.file?.name?.replace(/\.\w+$/, '') ?? c.view.i}.jpg`;
  if (cams.length > R.maxViews) { T(`${name}: using ${R.maxViews} of ${cams.length} photos, the limit of this graphics chip`); const all = cams; cams = Array.from({ length: R.maxViews }, (_, i) => all[Math.floor(i * all.length / R.maxViews)]); }
  const vc0 = R.aim(cams, tgt, 135, S0), img0 = await R.warp(cams, vc0, S0, getPhoto, matScale, (i, n) => progress(`${name}: separating object and mat`, i / n));
  if (debug) for (const [i, c] of cams.entries()) debug('2-mat-found-red/' + stem(c), await R.picture(img0, i, S0));
  const h0 = 3, n0 = [Math.ceil(MW / h0), Math.ceil(MH / h0), Math.ceil(height / h0)], O0 = [-MW / 2, -MH / 2, 0], hu = await R.hull(vc0, img0, S0, O0, n0, h0); R.free(img0);
  const { lab, size } = components(hu, n0), cent = size.map(() => [0, 0]); let best = 0, bs = 0; // the largest part that stands near the middle
  lab.forEach((l, i) => { if (l) { cent[l][0] += (i % n0[0]); cent[l][1] += ((i / n0[0]) | 0) % n0[1]; } });
  for (let l = 1; l < size.length; l++) { const d = Math.hypot((cent[l][0] / size[l] + .5) * h0 - MW / 2, (cent[l][1] / size[l] + .5) * h0 - MH / 2), sc = size[l] / (1 + (d / 50) ** 2); if (sc > bs) { bs = sc; best = l; } }
  if (!best || size[best] < 8) throw new Error(`${name}: no object found on the mat.`);
  const lo = [1e9, 1e9, 1e9], hi = [-1, -1, -1]; lab.forEach((l, i) => { if (l === best) { const p = [i % n0[0], ((i / n0[0]) | 0) % n0[1], (i / n0[0] / n0[1]) | 0]; p.forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }); } });
  const a = lo.map((v, k) => O0[k] + (v - 1.5) * h0), b = hi.map((v, k) => O0[k] + (v + 2.5) * h0), box = () => { ext = b.map((v, k) => v - a[k]); c = a.map((v, k) => (v + b[k]) / 2); }; let ext, c; a[2] = 0; box();
  T(`${name}: rough object box ${ext.map(v => v.toFixed(0)).join(' x ')} mm`);
  const dil = new Uint8Array(hu.length); lab.forEach((l, i) => { if (l === best) { const x = i % n0[0], y = ((i / n0[0]) | 0) % n0[1], z = (i / n0[0] / n0[1]) | 0; for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let q = -1; q < 2; q++) { const X = x + q, Y = y + j, Z = z + k; if (X >= 0 && Y >= 0 && Z >= 0 && X < n0[0] && Y < n0[1] && Z < n0[2]) dil[(Z * n0[1] + Y) * n0[0] + X] = 1; } } });
  // The outline is loose where the mat does not form the background. A quick small measurement shows where the object really ends, so the main one can zoom in.
  {
    const S1 = Math.min(S, 384), v1 = R.aim(cams, c, Math.hypot(...ext) / 2 * 1.02, S1), im = await R.warp(cams, v1, S1, getPhoto, matScale, (i, n) => progress(`${name}: first look at the object`, i / n * .4)), d1 = await R.depth(v1, im, S1, c, dil, O0, n0, h0, (i, n) => progress(`${name}: first look at the object`, .4 + .6 * i / n), 4), fit = tightBox(R.points(v1, d1, S1), O0, n0, h0); R.free(im, d1);
    if (fit) { for (let k = 0; k < 3; k++) { a[k] = Math.max(a[k], fit.lo[k]); b[k] = Math.min(b[k], fit.hi[k]); } a[2] = 0; box(); T(`${name}: object box ${ext.map(v => v.toFixed(0)).join(' x ')} mm`); for (let i = 0; i < dil.length; i++) if (dil[i]) { const p = [i % n0[0], ((i / n0[0]) | 0) % n0[1], (i / n0[0] / n0[1]) | 0]; if (p.some((v, k) => O0[k] + (v + 1) * h0 < a[k] || O0[k] + v * h0 > b[k])) dil[i] = 0; } }
  }
  const vc = R.aim(cams, c, Math.hypot(...ext) / 2 * 1.02, S), img = await R.warp(cams, vc, S, getPhoto, matScale, (i, n) => progress(`${name}: preparing photos`, i / n));
  if (debug) for (const [i, q] of cams.entries()) debug('3-object-close-up/' + stem(q), await R.picture(img, i, S));
  const dep = await R.depth(vc, img, S, c, dil, O0, n0, h0, (i, n) => progress(`${name}: measuring depth`, i / n * .8));
  // Smooth surfaces have too little detail inside a small patch. The same patch on a half size picture covers twice the area.
  // Below 256 pixels this only blurs edges.
  let more = null; if (S >= 512) {
    const S2 = S >> 1, v2 = R.aim(cams, c, Math.hypot(...ext) / 2 * 1.02, S2), i2 = await R.warp(cams, v2, S2, getPhoto, matScale), d2 = await R.depth(v2, i2, S2, c, dil, O0, n0, h0, (i, n) => progress(`${name}: measuring smooth surfaces`, .8 + .2 * i / n));
    more = { vc: v2, img: i2, dep: d2, S: S2, extra: true };
  } T(`${name}: depth done`);
  if (debug) for (const [i, q] of cams.entries()) debug('4-depth/' + stem(q), await R.picture(dep, i, S, 'depth'));
  return { name, vc, img, dep, a, b, ext, more };
}
const layers = ps => ps.flatMap(p => p.more ? [p, { ...p.more, T: p.T }] : [p]), drop = (R, p) => R.free(p.img, p.dep, ...(p.more ? [p.more.img, p.more.dep] : []));
// Small single position scan, only used to work out how the object was turned.
async function sketch(R, p, S) {
  const h = Math.max(Math.max(...p.ext) / 110, .3), O = [p.a[0] - 2 * h, p.a[1] - 2 * h, -3 * h], n = p.b.map((v, k) => Math.ceil((v - O[k]) / h) + 2), trunc = Math.max(3 * h, 1), v = await R.fuse(layers([p]), S, O, n, h, trunc, null, true), f = smooth(v, n, 4, .25), m = extract(f, n, O, h); if (!m) throw new Error(p.name + ': no closed surface found.');
  const inside = components(Uint8Array.from(f, x => x < 0 ? 1 : 0), n), big = inside.size.indexOf(Math.max(...inside.size)); for (let i = 0; i < f.length; i++) if (f[i] < 0 && inside.lab[i] !== big) f[i] = 1;
  const pts = [], idx = []; for (let i = 0; i < m.vert.length; i += 3) { const q = [m.vert[i], m.vert[i + 1], m.vert[i + 2]], o = q.map((x, k) => Math.floor((x - O[k]) / h)), j = (o[2] * n[1] + o[1]) * n[0] + o[0]; if (q[2] > 1.5 && v.gray[j] >= 0) idx.push(q); } // measured surface only, not filled in
  let s = 7; for (let i = idx.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) % 2147483648; const j = s % (i + 1);[idx[i], idx[j]] = [idx[j], idx[i]]; } for (const q of idx) { pts.push(q[0], q[1], q[2]); }
  return prepare({ f, w: v.w, gray: v.gray, n, O, h, trunc, pts: new Float32Array(pts) });
}
export async function reconstruct({ cams, getPhoto, matScale = [1, 1], S = 768, vox = 200, height = 180, canvas, log = () => { }, progress = () => { }, warn = () => { }, debug, keep }) {
  const R = new Recon(canvas), t0 = performance.now(), T = m => log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${m}`);
  try {
    T('Graphics: ' + R.gpuName); const ids = [...new Set(cams.map(c => c.view.pass ?? 0))].sort((p, q) => p - q); let ps = [];
    for (const k of ids) ps.push(await measure(R, { cams: cams.filter(c => (c.view.pass ?? 0) === k), name: `Position ${k + 1}`, getPhoto, matScale, S, height, T, progress, debug }));
    if (ps.length > 1) {
      const sk = []; for (const p of ps) { progress(`${p.name}: rough shape`, sk.length / ps.length); sk.push(await sketch(R, p, S)); } if (keep) await keep(sk);
      // Two positions may share too little, like an object lying on one side and then on the other. So each one may join through any other.
      const tried = new Map(), pair = async (p, q) => { // how q lies on p
        const key = p + '>' + q; if (tried.has(key)) return tried.get(key); let m = null;
        if (sk[p].pts.length >= 900 && sk[q].pts.length >= 900) { m = await register(sk[p], sk[q], v => progress(`Working out how the object was turned: position ${q + 1} on ${p + 1}`, v)); T(`Position ${q + 1} on position ${p + 1}: fits within ${m.fit.toFixed(2)} mm, ${(m.inliers * 100).toFixed(0)}% of the shared surface matches, ${(m.shared * 100).toFixed(0)}% shared, surface pattern match ${m.corr.toFixed(2)}`); if (m.inliers < .55 || m.shared < .25) m = null; }
        tried.set(key, m); return m;
      };
      let group = [0]; for (let root = 0; root < ps.length - 1; root++) {
        const g = [root], left = ps.map((_, i) => i).filter(i => i !== root); ps[root].T = undefined;
        for (;;) { let best = null; for (const q of left) for (const p of g) { const m = await pair(p, q); if (m && (!best || m.inliers > best.m.inliers)) best = { m, p, q }; } if (!best) break;
          const { m, p, q } = best, t = ps[p].T; ps[q].T = t ? { ...m, ...chain(t, m) } : m; g.push(q); left.splice(left.indexOf(q), 1); }
        if (g.length > 1) { group = g; break; }
      }
      ps.forEach((p, i) => { if (!group.includes(i)) { warn(`Position ${i + 1} could not be joined to the others, so it was left out. Every position needs plenty of surface in common with at least one other.`); drop(R, p); } else if (p.T?.unsure) warn(`Position ${i + 1} fits in more than one way, because the object looks similar from several sides. Check the result.`); });
      if (group[0]) warn(`Position 1 did not join, so the model stands as in position ${group[0] + 1}.`); if (group.length > 1) settle(group.map(i => sk[i]), group.map(i => ps[i].T)).forEach((T, k) => { if (k) ps[group[k]].T = T; });
      ps = group.map(i => ps[i]);
    }
    let { a, b } = ps[0], h; a = [...a]; b = [...b]; // common box: where all positions agree the object can be
    for (const p of ps.slice(1)) { const c = []; for (let i = 0; i < 8; i++) c.push(joinPoint(p.T, [i & 1 ? p.b[0] : p.a[0], i & 2 ? p.b[1] : p.a[1], i & 4 ? p.b[2] : p.a[2]])); for (let k = 0; k < 3; k++) { a[k] = Math.max(a[k], Math.min(...c.map(q => q[k]))); b[k] = Math.min(b[k], Math.max(...c.map(q => q[k]))); } }
    h = Math.max(Math.max(...b.map((v, k) => v - a[k])) / vox, .15); if (ps.length > 1) { a = a.map(v => v - 3 * h); b = b.map(v => v + 3 * h); a[2] = Math.min(a[2], -3 * h); }
    // A quick coarse pass finds where the object really is, so the fine volume wastes nothing on empty space.
    const hc = Math.max(...b.map((v, k) => v - a[k])) / 80, nc = b.map((v, k) => Math.ceil((v - a[k]) / hc)), co = await R.fuse(layers(ps), S, a, nc, hc, 3 * hc), part = components(Uint8Array.from(co.f, v => v < 0 ? 1 : 0), nc), big = part.size.indexOf(Math.max(...part.size.slice(1)));
    if (big > 0) { const lo = [1e9, 1e9, 1e9], hi = [-1, -1, -1]; part.lab.forEach((l, i) => { if (l === big) [i % nc[0], ((i / nc[0]) | 0) % nc[1], (i / nc[0] / nc[1]) | 0].forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }); }); const a0 = a; b = b.map((v, k) => Math.min(v, a0[k] + (hi[k] + 4) * hc)); a = a0.map((v, k) => lo[k] < 4 && k === 2 ? v : Math.max(v, v + (lo[k] - 3) * hc)); h = Math.max(Math.max(...b.map((v, k) => v - a[k])) / vox, .15); T(`Object box ${b.map((v, k) => (v - a[k]).toFixed(0)).join(' x ')} mm`); }
    const n = b.map((v, k) => Math.ceil((v - a[k]) / h)), vol = await R.fuse(layers(ps), S, a, n, h, Math.max(3 * h, 1), (i, m) => progress('Merging', i / m)); T(`Volume ${n.join(' x ')} at ${h.toFixed(2)} mm`);
    for (const p of ps) drop(R, p); progress('Building surface', 0); await new Promise(r => setTimeout(r));
    const m = extract(smooth(vol, n, 6, .25), n, a, h); if (!m) throw new Error('No closed surface found.'); T(`Surface ${m.tri.length / 3} triangles`); return { ...m, voxel: h, positions: ps.length };
  } finally { R.dispose(); }
}
