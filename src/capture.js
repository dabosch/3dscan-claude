// Live camera view: finds the mat, shows which angles are missing and takes a photo when the phone is still.
import { detect } from './detect.js';
import { quickPose } from './solve.js';
import { loadCV } from './cv.js';
import { keep, drop } from './store.js';
const $ = id => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
// rings: lowest and highest angle above the table, number of photos, radius in the diagram
export const RINGS = [{ lo: 15, hi: 40, n: 16, r: 88, name: 'low' }, { lo: 40, hi: 65, n: 12, r: 56, name: 'middle' }, { lo: 65, hi: 91, n: 3, r: 22, name: 'top' }];
export const TOTAL = RINGS.reduce((s, r) => s + r.n, 0);
const deg = 180 / Math.PI, mod = (a, n) => ((a % n) + n) % n;
export function slot(C) { // camera centre in mm -> ring and place in it
  const h = C[2] - 20, d = Math.hypot(C[0], C[1], h), el = Math.asin(h / d) * deg, az = mod(Math.atan2(C[1], C[0]) * deg, 360), ring = RINGS.findIndex(r => el >= r.lo && el < r.hi);
  return { el, az, d, ring, k: ring < 0 ? -1 : Math.floor(az / 360 * RINGS[ring].n) };
}
export function advice(s, corners, filled, ringFull) {
  if (!s || corners < 12) return 'Show more of the mat';
  if (s.d > 600) return 'Move closer'; if (s.d < 150) return 'Move back a little'; if (s.ring < 0) return 'Hold the phone higher';
  if (!filled) return 'Hold still'; if (!ringFull(s.ring)) return 'Move on around the object';
  const next = RINGS.findIndex((_, i) => !ringFull(i)); if (next < 0) return 'All angles done'; return next > s.ring ? 'Circle done. Go higher and look down more' : 'Circle done. Go lower';
}
function sharp(g, w, h, pts) { // median edge steepness at the mat corners, 1 = one pixel wide edge
  const v = [];
  for (let i = 0; i < pts.length; i += 2) {
    const x = Math.round(pts[i]), y = Math.round(pts[i + 1]), R = 8; if (x < R + 1 || y < R + 1 || x > w - R - 2 || y > h - R - 2) continue; let lo = 255, hi = 0, m = 0;
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const o = ((y + b) * w + x + a) * 4 + 1, q = g[o]; lo = Math.min(lo, q); hi = Math.max(hi, q); m = Math.max(m, Math.abs(g[o + 4] - q), Math.abs(g[o + 4 * w] - q)); }
    if (hi - lo > 25) v.push(m / (hi - lo));
  }
  return v.sort((a, b) => a - b)[v.length >> 1] || 0;
}
export async function capture(onDone, have = [], pass = 0) { // have: places already photographed, as 'ring/place'
  // rejects if the camera cannot be opened
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No camera access'), { name: 'NotAllowedError' });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  const box = $('cam'), video = $('video'), track = stream.getVideoTracks()[0], shots = [], taken = new Set(have), cn = new OffscreenCanvas(1, 1), cx = cn.getContext('2d', { willReadFrequently: true });
  let live = true, busy = false, still = null, wake = null, prev = null, stillFor = 0, retryAt = 0, now = null;
  const ringFull = i => { let n = 0; for (const t of taken) if (t.startsWith(i + '/')) n++; return n >= RINGS[i].n; }, id = s => `${s.ring}/${s.k}`, say = t => { if ($('camSay').textContent !== t) $('camSay').textContent = t; };
  const stop = () => { if (!live) return; live = false; track.stop(); video.srcObject = null; box.hidden = true; document.body.style.overflow = ''; wake?.release?.().catch(() => { }); if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); removeEventListener('keydown', esc); onDone(shots.map(s => s.file), [...taken]); };
  const esc = e => { if (e.key === 'Escape') stop(); };
  function grab(max) { // current video frame as pixels
    const s = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight)), w = cn.width = Math.round(video.videoWidth * s), h = cn.height = Math.round(video.videoHeight * s); cx.drawImage(video, 0, 0, w, h); return cx.getImageData(0, 0, w, h);
  }
  async function photo() { // full resolution still if the phone offers it, otherwise the video frame; one source per session keeps the lens model consistent
    if (still) try { return await Promise.race([still.takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 5000))]); } catch { still = null; }
    const c = new OffscreenCanvas(video.videoWidth, video.videoHeight); c.getContext('2d').drawImage(video, 0, 0); return c.convertToBlob({ type: 'image/jpeg', quality: .95 });
  }
  function ring() { // diagram with the camera always at the bottom
    const g = $('camDots'), a0 = now?.az ?? 270, out = [];
    RINGS.forEach((r, i) => { for (let k = 0; k < r.n; k++) { const a = ((k + .5) / r.n * 360 - a0) / deg, c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', Math.sin(a) * r.r); c.setAttribute('cy', Math.cos(a) * r.r); c.setAttribute('r', i === 2 ? 6 : 7); c.setAttribute('class', taken.has(`${i}/${k}`) ? 'have' : now?.ring === i && now.k === k ? 'here' : 'miss'); out.push(c); } });
    if (now) { const r = Math.max(8, Math.min(100, 100 * Math.cos(now.el / deg))), c = document.createElementNS(NS, 'path'); c.setAttribute('d', `M0 ${r - 9}l8 14h-16z`); c.setAttribute('class', 'me'); out.push(c); }
    g.replaceChildren(...out); $('camCount').textContent = `${shots.length} photos, ${taken.size} of ${TOTAL} angles`;
  }
  async function shoot(cv, manual) {
    if (busy) return; busy = true;
    try {
      say('Taking photo'); const blob = await photo(); if (!live) return; box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
      const b = await createImageBitmap(blob), s = Math.min(1, 2000 / Math.max(b.width, b.height)), W = b.width, H = b.height, w = cn.width = Math.round(W * s), h = cn.height = Math.round(H * s); cx.drawImage(b, 0, 0, w, h); b.close();
      const im = cx.getImageData(0, 0, w, h), d = detect(cv, im), q = sharp(im.data, w, h, d.pts), C = quickPose(d.ids, d.pts, w, h), at = C && slot(C);
      if (d.ids.length < 12 || !at || at.ring < 0) { say('The mat was not clear in that photo. Try again'); retryAt = performance.now() + 900; return; }
      if (q < .1) { say('Blurred. Hold still'); retryAt = performance.now() + 900; return; }
      if (!manual && taken.has(id(at))) { retryAt = performance.now() + 400; return; }
      const file = new File([blob], `shot-${String(Date.now()).slice(-8)}.jpg`, { type: blob.type || 'image/jpeg' }), key = await keep(file, { slot: id(at), pass }); file.slot = id(at);
      shots.push({ file, key, slot: id(at), fresh: !taken.has(id(at)) }); taken.add(id(at)); $('camUndo').disabled = false; navigator.vibrate?.(40); ring(); if (taken.size === TOTAL) say('All angles done');
    } catch (e) { say('That photo failed: ' + (e.message || e)); retryAt = performance.now() + 1500; } finally { busy = false; prev = null; stillFor = 0; }
  }
  // show the view, then watch for the mat
  box.hidden = false; document.body.style.overflow = 'hidden'; addEventListener('keydown', esc); video.srcObject = stream; track.onended = stop; $('camStop').onclick = stop; $('camUndo').disabled = true; $('camUndo').onclick = () => { const s = shots.pop(); if (!s) return; drop(s.key); if (s.fresh && !shots.some(o => o.slot === s.slot)) taken.delete(s.slot); $('camUndo').disabled = !shots.length; ring(); };
  box.requestFullscreen?.().catch(() => { }); navigator.wakeLock?.request('screen').then(l => { wake = l; if (!live) l.release(); }).catch(() => { });
  try {
    say('Loading the marker detector'); ring(); await video.play(); const [cv] = await loadCV(); if (!live) return;
    if (self.ImageCapture) try { still = new ImageCapture(track); } catch { }
    const cap = track.getCapabilities?.() || {}, set = {}; if (cap.zoom && cap.zoom.min <= 1 && cap.zoom.max >= 1) set.zoom = 1; if (cap.focusMode?.includes('continuous')) set.focusMode = 'continuous'; if (Object.keys(set).length) await track.applyConstraints({ advanced: [set] }).catch(() => { });
    $('camShot').onclick = () => shoot(cv, true);
    (async () => {
      while (live) {
        await new Promise(r => setTimeout(r, 30)); if (busy || document.hidden || !video.videoWidth) continue;
        const im = grab(960), d = detect(cv, im), C = d.ids.length >= 8 ? quickPose(d.ids, d.pts, im.width, im.height) : null; if (!live || busy) continue; now = C && slot(C);
        const t = performance.now(), at = new Map(d.ids.map((v, i) => [v, [d.pts[2 * i], d.pts[2 * i + 1]]])); let move = Infinity;
        if (prev) { const m = []; for (const [k, p] of at) { const o = prev.at.get(k); if (o) m.push(Math.hypot(p[0] - o[0], p[1] - o[1])); } if (m.length > 6) move = m.sort((a, b) => a - b)[m.length >> 1] / im.width / Math.max(.05, (t - prev.t) / 1000); }
        prev = { at, t }; stillFor = move < .025 ? stillFor + 1 : 0; ring(); const full = now && taken.has(id(now)); if (t < retryAt) continue; const tip = advice(now, d.ids.length, full, ringFull); say(tip);
        if (tip === 'Hold still' && stillFor >= 2) await shoot(cv, false);
      }
    })().catch(e => { say('Stopped: ' + (e.message || e)); });
  } catch (e) { stop(); throw e; }
}
