// cameras + photos -> closed mesh in millimetres. Photos of several object positions are joined.
import { Recon } from './gpu.js';
import { smooth, components, extract } from './mesh.js';
import { prepare, register, joinPoint } from './register.js';
import { MW, MH } from './mat.js';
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
  const a = lo.map((v, k) => O0[k] + (v - 1.5) * h0), b = hi.map((v, k) => O0[k] + (v + 2.5) * h0); a[2] = 0; const ext = b.map((v, k) => v - a[k]), c = a.map((v, k) => (v + b[k]) / 2);
  T(`${name}: rough object box ${ext.map(v => v.toFixed(0)).join(' x ')} mm`);
  const vc = R.aim(cams, c, Math.hypot(...ext) / 2 * 1.02, S), img = await R.warp(cams, vc, S, getPhoto, matScale, (i, n) => progress(`${name}: preparing photos`, i / n));
  if (debug) for (const [i, q] of cams.entries()) debug('3-object-close-up/' + stem(q), await R.picture(img, i, S));
  const dil = new Uint8Array(hu.length); lab.forEach((l, i) => { if (l === best) { const x = i % n0[0], y = ((i / n0[0]) | 0) % n0[1], z = (i / n0[0] / n0[1]) | 0; for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let q = -1; q < 2; q++) { const X = x + q, Y = y + j, Z = z + k; if (X >= 0 && Y >= 0 && Z >= 0 && X < n0[0] && Y < n0[1] && Z < n0[2]) dil[(Z * n0[1] + Y) * n0[0] + X] = 1; } } });
  const dep = await R.depth(vc, img, S, c, dil, O0, n0, h0, (i, n) => progress(`${name}: measuring depth`, i / n)); T(`${name}: depth done`);
  if (debug) for (const [i, q] of cams.entries()) debug('4-depth/' + stem(q), await R.picture(dep, i, S, 'depth'));
  return { name, vc, img, dep, a, b, ext };
}
// Small single position scan, only used to work out how the object was turned.
async function sketch(R, p, S) {
  const h = Math.max(Math.max(...p.ext) / 110, .3), O = [p.a[0] - 2 * h, p.a[1] - 2 * h, -3 * h], n = p.b.map((v, k) => Math.ceil((v - O[k]) / h) + 2), trunc = Math.max(3 * h, 1), v = await R.fuse([p], S, O, n, h, trunc, null, true), f = smooth(v, n, 4, .25), m = extract(f, n, O, h); if (!m) throw new Error(p.name + ': no closed surface found.');
  const inside = components(Uint8Array.from(f, x => x < 0 ? 1 : 0), n), big = inside.size.indexOf(Math.max(...inside.size)); for (let i = 0; i < f.length; i++) if (f[i] < 0 && inside.lab[i] !== big) f[i] = 1;
  const pts = [], idx = []; for (let i = 0; i < m.vert.length; i += 3) { const q = [m.vert[i], m.vert[i + 1], m.vert[i + 2]], o = q.map((x, k) => Math.floor((x - O[k]) / h)), j = (o[2] * n[1] + o[1]) * n[0] + o[0]; if (q[2] > 1.5 && v.w[j] >= .5) idx.push(q); }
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
      const ok = [ps[0]]; for (let i = 1; i < ps.length; i++) {
        const m = sk[i].pts.length < 900 || sk[0].pts.length < 900 ? null : await register(sk[0], sk[i], v => progress(`Working out how the object was turned for position ${i + 1}`, v)), good = m && m.inliers > .55;
        if (m) T(`Position ${i + 1} fits position 1 within ${m.fit.toFixed(2)} mm, ${(m.inliers * 100).toFixed(0)}% of the surface matches, surface pattern match ${m.corr.toFixed(2)}`);
        if (!good) { warn(`Position ${i + 1} could not be joined to position 1, so it was left out. The two positions need plenty of surface in common.`); R.free(ps[i].img, ps[i].dep); continue; }
        if (m.unsure) warn(`Position ${i + 1} fits in more than one way, because the object looks similar from several sides. Check the result.`); ps[i].T = m; ok.push(ps[i]);
      } ps = ok;
    }
    let { a, b } = ps[0], h; a = [...a]; b = [...b]; // common box: where all positions agree the object can be
    for (const p of ps.slice(1)) { const c = []; for (let i = 0; i < 8; i++) c.push(joinPoint(p.T, [i & 1 ? p.b[0] : p.a[0], i & 2 ? p.b[1] : p.a[1], i & 4 ? p.b[2] : p.a[2]])); for (let k = 0; k < 3; k++) { a[k] = Math.max(a[k], Math.min(...c.map(q => q[k]))); b[k] = Math.min(b[k], Math.max(...c.map(q => q[k]))); } }
    h = Math.max(Math.max(...b.map((v, k) => v - a[k])) / vox, .15); if (ps.length > 1) { a = a.map(v => v - 3 * h); b = b.map(v => v + 3 * h); a[2] = Math.min(a[2], -3 * h); }
    const n = b.map((v, k) => Math.ceil((v - a[k]) / h)), vol = await R.fuse(ps, S, a, n, h, Math.max(3 * h, 1), (i, m) => progress('Merging', i / m)); T(`Volume ${n.join(' x ')} at ${h.toFixed(2)} mm`);
    for (const p of ps) R.free(p.img, p.dep); progress('Building surface', 0); await new Promise(r => setTimeout(r));
    const m = extract(smooth(vol, n, 6, .25), n, a, h); if (!m) throw new Error('No closed surface found.'); T(`Surface ${m.tri.length / 3} triangles`); return { ...m, voxel: h, positions: ps.length };
  } finally { R.dispose(); }
}
