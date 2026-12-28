import { matPDF } from './mat.js';
import { detect } from './detect.js';
import { calibrate } from './solve.js';
import { reconstruct } from './pipeline.js';
import { stl, closedAsSTL } from './mesh.js';
import { exif } from './exif.js';
import { viewer } from './viewer.js';
import { loadCV } from './cv.js';
import { capture } from './capture.js';
import { all, wipe } from './store.js';
import { zip, unzip } from './zip.js';
const $ = id => document.getElementById(id), MAXSIDE = 4096, tick = () => new Promise(r => setTimeout(r));
let sides = [{ files: [], slots: [] }], cur = 0, running = false, result = null, full = null, debug = []; // sides: one per object position

// saving: through claude.ai when hosted there, otherwise a normal browser download
const claudeSave = self.claude?.use ? self.claude.use('downloads').catch(() => null) : Promise.resolve(null);
async function save(filename, data, type) {
  if (self.claude?.use) {
    const d = await claudeSave; if (!d) throw new Error('Saving files is not available in this view. Open the page on claude.ai in a browser.');
    try { await d.save({ filename, data: new Blob([data], { type }) }); if (/Android/.test(navigator.userAgent)) note(`If the file arrives without a proper name, rename it to ${filename}, or use the scanner at ${document.body.dataset.link} instead.`); } catch (e) { if (e.code !== 'declined') throw e; } return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 12e4);
}
const note = (t, bad) => { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; if (bad) $('msg').scrollIntoView({ block: 'center' }); };
const guard = f => async () => { try { await f(); } catch (e) { note(e.message || String(e), true); } };
const bar = (label, v) => { $('step').textContent = label; $('bar').value = v; };
const log = t => { $('log').textContent += t + '\n'; };

async function decode(file) { // upright bitmap, at most MAXSIDE long
  const b = await createImageBitmap(file), s = Math.min(1, MAXSIDE / Math.max(b.width, b.height)); if (s === 1) return b;
  const c = new OffscreenCanvas(Math.round(b.width * s), Math.round(b.height * s)); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close(); return c.transferToImageBitmap();
}
const total = () => sides.reduce((n, p) => n + p.files.length, 0);
function show() {
  const n = sides[cur].files.length; $('count').textContent = n ? `${n} photos` : 'No photos yet'; $('clear').hidden = $('savezip').hidden = !total();
  $('tabs').replaceChildren(...sides.map((p, i) => { const b = document.createElement('button'); b.textContent = `Position ${i + 1}: ${p.files.length}`; b.setAttribute('aria-pressed', i === cur); b.onclick = () => { cur = i; show(); }; return b; }));
  $('tabs').hidden = sides.length < 2; $('turned').hidden = !cur; $('turn').textContent = sides.length < 2 ? 'Turn the object for the underside' : 'Add another position'; $('turn').hidden = sides[sides.length - 1].files.length < 8; $('go').disabled = running || !sides.some(p => p.files.length >= 8);
}
function addFiles(list, side = sides[cur]) {
  const seen = new Set(side.files.map(f => f.name + f.size)); for (const f of list) if (/^image\//.test(f.type) && !seen.has(f.name + f.size)) { seen.add(f.name + f.size); side.files.push(f); }
  show(); const n = side.files.length; note(n && n < 8 ? 'At least 8 photos are needed for each position. 30 to 50 work best.' : '');
}
const sets = new Map(); // zip parts of one scan belong to the same positions
async function addAny(list) { // photos, or a zip saved by this page
  const zips = []; for (const f of list) if (!/^image\//.test(f.type) && new TextDecoder().decode(await f.slice(0, 4).arrayBuffer()) === 'PK\x03\x04') zips.push(f); // by content: some phones drop the file name
  addFiles([...list].filter(f => !zips.includes(f)));
  for (const z of zips) {
    const e = await unzip(z), info = e.find(x => /(^|\/)scan\.json$/.test(x.name)), pics = e.filter(x => /\.(jpe?g|png|webp)$/i.test(x.name)); if (!pics.length) throw new Error(z.name + ' holds no photos.');
    const meta = info ? JSON.parse(await info.blob.text()) : {}, start = sets.get(meta.set) ?? (total() ? sides.length : 0); if (!total()) sides = []; if (meta.set) sets.set(meta.set, start);
    for (const x of pics) { const m = /position-(\d+)\//.exec(x.name), k = start + (m ? +m[1] - 1 : 0); if (k > 20) continue; while (sides.length <= k) sides.push({ files: [], slots: [] }); const name = x.name.split('/').pop(); if (sides[k].files.some(f => f.name === name && f.size === x.blob.size)) continue; sides[k].files.push(new File([x.blob], name, { type: /png$/i.test(name) ? 'image/png' : /webp$/i.test(name) ? 'image/webp' : 'image/jpeg' })); const sl = meta.slots?.[(m ? m[0] : '') + name]; if (sl) sides[k].slots.push(sl); }
    for (const id of ['mw', 'mh', 'maxh']) if (meta[id] > 0) { $(id).value = meta[id]; $(id).dispatchEvent(new Event('change')); } cur = Math.min(start, sides.length - 1); show(); note('');
  }
}
function dome(pos, cams, bad) { // camera positions seen from above
  const m = Math.max(...cams.map(c => Math.hypot(c.C[0], c.C[1])), 150) * 1.1, k = 100 / m, NS = 'http://www.w3.org/2000/svg', g = document.createElementNS(NS, 'svg'), many = sides.length > 1; g.setAttribute('viewBox', '-112 -112 224 224'); g.setAttribute('class', 'dome'); g.setAttribute('role', 'img'); g.setAttribute('aria-label', `Camera positions from above, position ${pos + 1}`); $('domes').append(g);
  const el = (n, a) => { const e = document.createElementNS(NS, n); for (const q in a) e.setAttribute(q, a[q]); g.append(e); };
  el('rect', { x: -105 * k, y: -148.5 * k, width: 210 * k, height: 297 * k, class: 'sheet' }); for (const c of cams) { el('line', { x1: 0, y1: 0, x2: c.C[0] * k, y2: -c.C[1] * k, class: 'ray' }); el('circle', { cx: c.C[0] * k, cy: -c.C[1] * k, r: 3.2, class: 'cam' }); }
  const az = cams.filter(c => Math.hypot(c.C[0], c.C[1]) > 60).map(c => Math.atan2(c.C[1], c.C[0]) * 180 / Math.PI).sort((a, b) => a - b); let gap = az.length ? 0 : 360; az.forEach((a, i) => { gap = Math.max(gap, i ? a - az[i - 1] : a + 360 - az[az.length - 1]); });
  const low = cams.filter(c => c.C[2] / Math.hypot(...c.C) < .6).length, high = cams.filter(c => c.C[2] / Math.hypot(...c.C) > .85).length, tips = [];
  if (gap > 45) tips.push(`There is a ${Math.round(gap)}° gap in the circle around the object. Add photos there.`); if (low < 8) tips.push('Few low photos. Sides and undercuts need a circle from about 30° above the table.'); if (!high) tips.push('No photo from almost straight above. Add two or three.');
  if (bad.length) tips.push(`Not used, too little of the mat visible or sharp: ${bad.join(', ')}.`); $('tips').append(...tips.map(t => { const li = document.createElement('li'); li.textContent = (many ? `Position ${pos + 1}: ` : '') + t; return li; })); $('views').hidden = false;
}
// Fewer triangles, as long as the surface moves by no more than the chosen distance. OpenSCAD gets slow with many.
function reduce() {
  const goal = +$('exact').value; let M, o; for (const t of [1, .9, 1.1, .75, .5, .25, .1, 0]) { M = t ? full.simplify(goal * t) : full; o = M.getMesh(); if (closedAsSTL(o.vertProperties, o.triVerts)) break; }
  M = M.decompose().sort((p, q) => q.volume() - p.volume())[0]; o = M.getMesh(); result = { vert: o.vertProperties, tri: o.triVerts, volume: M.volume() }; const bb = M.boundingBox();
  $('dims').textContent = [0, 1, 2].map(k => (bb.max[k] - bb.min[k]).toFixed(1)).join(' × ') + ' mm'; $('vol').textContent = (result.volume / 1000).toFixed(1) + ' cm³'; $('count3').textContent = (o.triVerts.length / 3).toLocaleString('en'); viewer($('view'), result.vert, result.tri);
}
async function run() {
  if (running) return; running = true; let wake; navigator.wakeLock?.request('screen').then(l => { wake = l; if (!running) l.release(); }).catch(() => { }); // a sleeping screen slows the work down a lot
  $('go').disabled = true; $('work').hidden = false; $('done').hidden = true; $('log').textContent = ''; $('domes').replaceChildren(); $('tips').replaceChildren(); $('warn').replaceChildren(); debug = []; $('savedebug').hidden = true; note('');
  const wantDebug = $('dbg').checked, keepDebug = (name, data) => { debug.push({ name, data }); }, warn = t => { const e = document.createElement('p'); e.textContent = t; $('warn').append(e); };
  try {
    const sx = +$('mw').value / 180, sy = +$('mh').value / 260; if (!(Math.abs(sx - 1) < .15 && Math.abs(sy - 1) < .15)) throw new Error('Check the two scale lengths: they should be close to 180 and 260 mm.');
    bar('Loading the marker detector', 0); const [cv] = await loadCV(), views = [], bad = sides.map(() => []), files = sides.flatMap((p, pass) => p.files.length >= 8 ? p.files.map(file => ({ file, pass })) : []), cn = new OffscreenCanvas(1, 1), cx = cn.getContext('2d', { willReadFrequently: true });
    for (const [k, p] of sides.entries()) if (p.files.length && p.files.length < 8) warn(`Position ${k + 1} has fewer than 8 photos and was skipped.`);
    for (const [i, { file, pass }] of files.entries()) {
      bar(`Finding the mat in photo ${i + 1} of ${files.length}`, i / files.length); let b; try { b = await decode(file); } catch { bad[pass].push(file.name + ' (unreadable)'); continue; }
      const s = Math.min(1, 2400 / Math.max(b.width, b.height)), w = cn.width = Math.round(b.width * s), h = cn.height = Math.round(b.height * s), W = b.width, H = b.height; cx.drawImage(b, 0, 0, w, h); b.close();
      const d = detect(cv, cx.getImageData(0, 0, w, h)), e = await exif(file); 
      if (wantDebug) { cx.fillStyle = '#ff2e7e'; for (let q = 0; q < d.pts.length; q += 2) { cx.beginPath(); cx.arc(d.pts[q], d.pts[q + 1], w / 250, 0, 7); cx.fill(); } const o = new OffscreenCanvas(Math.round(w / 2), Math.round(h / 2)); o.getContext('2d').drawImage(cn, 0, 0, o.width, o.height); keepDebug(`1-corners-found/position-${pass + 1}/${file.name.replace(/\.\w+$/, '')}.jpg`, await o.convertToBlob({ type: 'image/jpeg', quality: .85 })); }
      if (d.ids.length < 10) { bad[pass].push(file.name); continue; }
      const f0 = e?.f35 ? e.f35 / 43.27 * Math.hypot(W, H) : 0;
      views.push({ ids: d.ids, pts: d.pts.map((v, k) => (v + .5) * (k & 1 ? H / h : W / w) - .5), w: W, h: H, key: `${W}x${H}/${e?.focal || 0}/${e?.f35 || 0}`, f0, file, pass }); await tick();
    }
    if (views.length < 8) throw new Error(`The mat was only found in ${views.length} photos. Keep most of the checker pattern in view and in focus.`);
    bar('Working out the camera positions', .5); await tick(); let cams = calibrate(views, [sx, sy]); const med = cams.map(c => c.rms).sort((a, b) => a - b)[cams.length >> 1];
    cams = cams.filter(c => { const ok = c.rms < Math.max(4 * med, 2) && c.C[2] > 0; if (!ok) bad[c.view.pass].push(c.view.file.name); return ok; });
    if (wantDebug) keepDebug('cameras.json', JSON.stringify({ matScale: [sx, sy], unused: bad, cameras: cams.map(({ view, ...c }) => ({ photo: view.file.name, position: view.pass + 1, ...c })) }, null, 1));
    for (const k of new Set(cams.map(c => c.view.pass))) { const n = cams.filter(c => c.view.pass === k).length; if (n < 8) { warn(`Position ${k + 1}: only ${n} usable photos, so it was skipped.`); cams = cams.filter(c => c.view.pass !== k); } }
    if (cams.length < 8) throw new Error('Too few photos fit together. Did the object stay still on the mat?');
    log(`${cams.length} photos used, mat fits within ${med.toFixed(2)} pixels`); const b = cams.flatMap(c => c.bump), dev = Math.max(...b) - Math.min(...b); if (dev > 1) log(`The paper is wavy by ${dev.toFixed(1)} mm. The scanner allows for that, but gluing it to a flat board makes the scan better.`); if (med > 1.5) log('That is a loose fit.'); for (const k of new Set(cams.map(c => c.view.pass))) dome(k, cams.filter(c => c.view.pass === k), bad[k]);
    const [S, vox] = $('detail').value.split(',').map(Number), limit = Math.max(20, +$('maxh').value || 180);
    const m = await reconstruct({ cams, getPhoto: v => decode(v.file), matScale: [sx, sy], S, vox, height: limit, canvas: new OffscreenCanvas(1, 1), log, progress: bar, warn, debug: wantDebug ? keepDebug : null });
    bar('Simplifying the mesh', .5); await tick(); const { default: Module } = await import('../vendor/manifold.js'), w = await Module(); w.setup(); full?.delete();
    let M = new w.Manifold(new w.Mesh({ numProp: 3, vertProperties: m.vert, triVerts: m.tri })); if (M.status() !== 'NoError') throw new Error('The surface is not closed: ' + M.status()); full = M.decompose().sort((p, q) => q.volume() - p.volume())[0];
    reduce(); log(`${result.tri.length / 3} triangles after simplifying`); $('used').textContent = cams.length; $('zed').hidden = m.positions > 1; $('done').hidden = false; bar('Finished', 1); $('done').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  } finally { running = false; wake?.release().catch(() => { }); show(); $('savedebug').hidden = !debug.length; }
}
$('files').onchange = async e => { const l = [...e.target.files]; e.target.value = ''; await guard(() => addAny(l))(); };
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); }; $('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); const l = [...e.dataTransfer.files]; guard(() => addAny(l))(); };
$('clear').onclick = () => { sets.clear(); $('photoparts').replaceChildren(); sides = [{ files: [], slots: [] }]; cur = 0; wipe(); show(); note(''); };
$('turn').onclick = () => { sides.push({ files: [], slots: [] }); cur = sides.length - 1; show(); $('turned').scrollIntoView({ block: 'center' }); };
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
// Some phone browsers (DuckDuckGo) turn a saved file into one long text first and run out of memory on large files. So phones save large zips in parts.
const PART = 2e7;
async function saveZip(stem, entries, box, common) { // common: entry that goes into every part
  const name = `${stem}-${stamp()}`, size = e => e.data.size ?? e.data.byteLength ?? e.data.length, groups = [[]], add = common ? [common] : []; let sum = 0; box.replaceChildren();
  if (/Android|iPhone|iPad/.test(navigator.userAgent)) for (const e of entries) { if (sum && sum + size(e) > PART) { groups.push([]); sum = 0; } groups[groups.length - 1].push(e); sum += size(e); } else groups[0] = entries;
  if (groups.length < 2) return save(name + '.zip', await zip([...entries, ...add]), 'application/zip');
  const t = document.createElement('p'); t.textContent = `This is too large for one file on a phone, so it comes in ${groups.length} parts. Save them one after the other, and wait until each one has finished.`; box.append(t);
  groups.forEach((g, i) => { const b = document.createElement('button'), label = `part ${i + 1} of ${groups.length}`; b.textContent = 'Save ' + label; b.onclick = guard(async () => { b.disabled = true; try { await save(`${name}-part${i + 1}.zip`, await zip([...g, ...add]), 'application/zip'); b.textContent = `Save ${label} again`; } finally { b.disabled = false; } }); box.append(b); }); box.scrollIntoView({ block: 'nearest' });
}
$('savezip').onclick = guard(async () => {
  const e = [], slots = {}, set = Math.random().toString(36).slice(2); for (const [k, p] of sides.entries()) { const used = new Set(); for (const f of p.files) { let n = f.name.replace(/[^\w.-]+/g, '_'); while (used.has(n)) n = '_' + n; used.add(n); n = `position-${k + 1}/${n}`; e.push({ name: n, data: f }); if (f.slot) slots[n] = f.slot; } }
  await saveZip('scan-photos', e, $('photoparts'), { name: 'scan.json', data: JSON.stringify({ set, mw: +$('mw').value, mh: +$('mh').value, maxh: +$('maxh').value, slots }) });
});
$('savedebug').onclick = guard(async () => saveZip('scan-debug', [...debug, { name: 'log.txt', data: [$('log').textContent, $('warn').innerText, $('msg').textContent, $('tips').innerText].join('\n') }, ...(result && !$('done').hidden ? [{ name: 'scan.stl', data: stl(result.vert, result.tri) }] : [])], $('debugparts')));
$('one').onchange = $('files').onchange;
$('shoot').onclick = async () => {
  note('');
  try { const side = sides[cur]; await capture((f, taken) => { side.slots = taken; addFiles(f, side); if (f.length) $('turn').scrollIntoView({ block: 'center' }); }, side.slots, cur); }
  catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return note('No camera was found on this device.', true);
    if (e.name !== 'NotAllowedError') return note('The camera could not start: ' + (e.message || e.name), true); $('nocam').hidden = false; $('nocam').scrollIntoView({ block: 'center' });
  }
};
$('copy').onclick = async () => { const u = self.claude?.use ? document.body.dataset.link : location.href; try { await navigator.clipboard.writeText(u); $('copy').textContent = 'Link copied'; } catch { $('link').textContent = u; } };
$('go').onclick = guard(async () => { try { await run(); } catch (e) { bar('Stopped', 0); throw e; } });
$('mat').onclick = guard(() => save('marker-mat-A4.pdf', matPDF(), 'application/pdf'));
$('exact').onchange = guard(() => { if (full) reduce(); });
$('stl').onclick = guard(() => save('scan.stl', stl(result.vert, result.tri), 'model/stl'));
for (const id of ['mw', 'mh', 'detail', 'maxh', 'exact']) { try { const v = localStorage.getItem('scan-' + id); if (v) $(id).value = v; } catch { } $(id).addEventListener('change', () => { try { localStorage.setItem('scan-' + id, $(id).value); } catch { } }); }
for (const id of ['dbg']) { try { const v = localStorage.getItem('scan-' + id); if (v) $(id).checked = v === '1'; } catch { } $(id).addEventListener('change', () => { try { localStorage.setItem('scan-' + id, $(id).checked ? '1' : '0'); } catch { } }); }
show(); all().then(o => {
  if (!o.length || total()) return; for (const x of o) { const k = x.info?.pass || 0; while (sides.length <= k) sides.push({ files: [], slots: [] }); if (x.info?.slot) { x.file.slot = x.info.slot; sides[k].slots.push(x.info.slot); } sides[k].files.push(x.file); }
  show(); $('count').textContent += ' from your last camera session';
});
self.scanReady = true;
