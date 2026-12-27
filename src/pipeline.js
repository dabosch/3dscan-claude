// cameras + photos -> closed mesh in millimetres
import { Recon } from './gpu.js';
import { smooth, components, extract } from './mesh.js';
import { MW, MH } from './mat.js';
export async function reconstruct({ cams, getPhoto, matScale = [1, 1], S = 768, vox = 200, height = 180, canvas, log = () => { }, progress = () => { }, keep }) {
  const R = new Recon(canvas), t0 = performance.now(), T = m => log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${m}`);
  try {
    T('Graphics: ' + R.gpuName);
    if (cams.length > R.maxViews) { T(`Using ${R.maxViews} of ${cams.length} photos, the limit of this graphics chip`); cams = Array.from({ length: R.maxViews }, (_, i) => cams[Math.floor(i * cams.length / R.maxViews)]); }
    // 1. coarse hull over the whole mat
    const S0 = 384, tgt = [0, 0, 40], vc0 = R.aim(cams, tgt, 135, S0), img0 = await R.warp(cams, vc0, S0, getPhoto, matScale, (i, n) => progress('Separating object and mat', i / n)); if (keep) await keep(R, { img: img0, S: S0, name: 'coarse' });
    const h0 = 3, n0 = [Math.ceil(MW / h0), Math.ceil(MH / h0), Math.ceil(height / h0)], O0 = [-MW / 2, -MH / 2, 0], hu = await R.hull(vc0, img0, S0, O0, n0, h0); R.free(img0);
    const { lab, size } = components(hu, n0); // largest component that stands near the middle
    let best = 0; const cent = size.map(() => [0, 0]); lab.forEach((l, i) => { if (l) { cent[l][0] += (i % n0[0]); cent[l][1] += ((i / n0[0]) | 0) % n0[1]; } });
    let bs = 0; for (let l = 1; l < size.length; l++) { const d = Math.hypot((cent[l][0] / size[l] + .5) * h0 - MW / 2, (cent[l][1] / size[l] + .5) * h0 - MH / 2), sc = size[l] / (1 + (d / 50) ** 2); if (sc > bs) { bs = sc; best = l; } }
    if (!best || size[best] < 8) throw new Error('No object found on the mat.');
    const lo = [1e9, 1e9, 1e9], hi = [-1, -1, -1]; lab.forEach((l, i) => { if (l === best) { const p = [i % n0[0], ((i / n0[0]) | 0) % n0[1], (i / n0[0] / n0[1]) | 0]; p.forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }); } });
    const a = lo.map((v, k) => O0[k] + (v - 1.5) * h0), b = hi.map((v, k) => O0[k] + (v + 2.5) * h0); a[2] = 0; const ext = b.map((v, k) => v - a[k]), c = a.map((v, k) => (v + b[k]) / 2);
    T(`Rough object box ${ext.map(v => v.toFixed(0)).join(' x ')} mm`);
    // 2. fine views aimed at the object
    const vc = R.aim(cams, c, Math.hypot(...ext) / 2 * 1.02, S), img = await R.warp(cams, vc, S, getPhoto, matScale, (i, n) => progress('Preparing photos', i / n));
    const dil = new Uint8Array(hu.length); lab.forEach((l, i) => { if (l === best) { const x = i % n0[0], y = ((i / n0[0]) | 0) % n0[1], z = (i / n0[0] / n0[1]) | 0; for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let q = -1; q < 2; q++) { const X = x + q, Y = y + j, Z = z + k; if (X >= 0 && Y >= 0 && Z >= 0 && X < n0[0] && Y < n0[1] && Z < n0[2]) dil[(Z * n0[1] + Y) * n0[0] + X] = 1; } } });
    T('Views ready');
    const dep = await R.depth(vc, img, S, c, dil, O0, n0, h0, (i, n) => progress('Measuring depth', i / n)); T('Depth done');
    if (keep) await keep(R, { vc, img, dep, S });
    const h = Math.max(Math.max(...ext) / vox, .15), n = ext.map(v => Math.ceil(v / h)), vol = await R.fuse(vc, img, dep, S, a, n, h, Math.max(3 * h, 1), (i, n) => progress('Merging', i / n)); T(`Volume ${n.join(' x ')} at ${h.toFixed(2)} mm`);
    R.free(img, dep); progress('Building surface', 0); await new Promise(r => setTimeout(r));
    const m = extract(smooth(vol, n, 6, .25), n, a, h); if (!m) throw new Error('No closed surface found.'); T(`Surface ${m.tri.length / 3} triangles`); return { ...m, voxel: h };
  } finally { R.dispose(); }
}
