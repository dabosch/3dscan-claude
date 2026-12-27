// Live camera view: finds the mat, shows which angles are missing and keeps a sharp video frame for every new angle.
// Frames instead of still photos: a phone needs a second or more for a still, and freezes the view meanwhile.
import { makeEye } from './eye.js';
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
  if (!filled) return 'Slowly'; if (!ringFull(s.ring)) return 'Move on around the object';
  const next = RINGS.findIndex((_, i) => !ringFull(i)); if (next < 0) return 'All angles done'; return next > s.ring ? 'Circle done. Go higher and look down more' : 'Circle done. Go lower';
}
async function openEye() { // in the background if possible, else in the page itself
  try {
    const w = new Worker(new URL('./eye-worker.js', import.meta.url)), wait = new Map(); let n = 0;
    await new Promise((ok, no) => { setTimeout(() => no(new Error('timeout')), 30000); w.onerror = no; w.onmessage = e => e.data.ready ? ok() : no(new Error(e.data.failed)); }).catch(e => { w.terminate(); throw e; });
    w.onmessage = ({ data: { id, r, e } }) => { const [ok, no] = wait.get(id); wait.delete(id); e ? no(new Error(e)) : ok(r); };
    const ask = (f, a, move) => new Promise((ok, no) => { wait.set(++n, [ok, no]); w.postMessage({ id: n, f, a }, move); });
    return { look: b => ask('look', b, [b]), take: q => ask('take', q), close: () => w.terminate() };
  } catch { const [cv] = await loadCV(); return { ...makeEye(cv), close() { } }; }
}
export async function capture(onDone, have = [], pass = 0) { // have: places already photographed, as 'ring/place'
  // rejects if the camera cannot be opened
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('No camera access'), { name: 'NotAllowedError' });
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 }, frameRate: { ideal: 30 } } });
  const box = $('cam'), video = $('video'), track = stream.getVideoTracks()[0], shots = [], taken = new Set(have), good = [];
  let live = true, eye = null, wake = null, prev = null, blurred = 0, now = null, manual = false;
  const ringFull = i => { let n = 0; for (const t of taken) if (t.startsWith(i + '/')) n++; return n >= RINGS[i].n; }, id = s => `${s.ring}/${s.k}`, say = t => { if ($('camSay').textContent !== t) $('camSay').textContent = t; };
  const stop = () => { if (!live) return; live = false; track.stop(); eye?.close(); video.srcObject = null; box.hidden = true; document.body.style.overflow = ''; wake?.release?.().catch(() => { }); if (document.fullscreenElement) document.exitFullscreen().catch(() => { }); removeEventListener('keydown', esc); onDone(shots.map(s => s.file), [...taken]); };
  const esc = e => { if (e.key === 'Escape') stop(); };
  function ring() { // diagram with the camera always at the bottom
    const g = $('camDots'), a0 = now?.az ?? 270, out = [];
    RINGS.forEach((r, i) => { for (let k = 0; k < r.n; k++) { const a = ((k + .5) / r.n * 360 - a0) / deg, c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', Math.sin(a) * r.r); c.setAttribute('cy', Math.cos(a) * r.r); c.setAttribute('r', i === 2 ? 6 : 7); c.setAttribute('class', taken.has(`${i}/${k}`) ? 'have' : now?.ring === i && now.k === k ? 'here' : 'miss'); out.push(c); } });
    if (now) { const r = Math.max(8, Math.min(100, 100 * Math.cos(now.el / deg))), c = document.createElementNS(NS, 'path'); c.setAttribute('d', `M0 ${r - 9}l8 14h-16z`); c.setAttribute('class', 'me'); out.push(c); }
    g.replaceChildren(...out); $('camCount').textContent = `${shots.length} photos, ${taken.size} of ${TOTAL} angles`;
  }
  async function shoot(byHand) { // keeps the frame that was just looked at
    try { // sharp compared with the last good photos; after a few tries anything that is not a smear will do
      const usual = [...good].sort((a, b) => a - b)[good.length >> 1] || 0, { q, blob } = await eye.take(byHand ? 0 : blurred > 5 ? .1 : Math.max(.1, .7 * usual)); if (!live) return;
      if (!blob) { if (++blurred > 1) say('A bit blurred. Slow down'); return; }
      blurred = 0; good.push(q); if (good.length > 7) good.shift(); box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); navigator.vibrate?.(40);
      const place = id(now), file = new File([blob], `shot-${String(Date.now()).slice(-8)}.jpg`, { type: 'image/jpeg' }), shot = { file, key: null, slot: place, fresh: !taken.has(place) }; file.slot = place;
      shots.push(shot); taken.add(place); $('camUndo').disabled = false; ring(); if (taken.size === TOTAL) say('All angles done'); shot.key = keep(file, { slot: place, pass }); await shot.key;
    } catch (e) { say('That photo failed: ' + (e.message || e)); }
  }
  // show the view, then watch for the mat
  box.hidden = false; document.body.style.overflow = 'hidden'; addEventListener('keydown', esc); video.srcObject = stream; track.onended = stop; $('camStop').onclick = stop; $('camUndo').disabled = true; $('camUndo').onclick = () => { const s = shots.pop(); if (!s) return; Promise.resolve(s.key).then(drop); if (s.fresh && !shots.some(o => o.slot === s.slot)) taken.delete(s.slot); $('camUndo').disabled = !shots.length; ring(); };
  box.requestFullscreen?.().catch(() => { }); navigator.wakeLock?.request('screen').then(l => { wake = l; if (!live) l.release(); }).catch(() => { });
  try {
    say('Loading the marker detector'); ring(); await video.play();
    const cap = track.getCapabilities?.() || {}, set = {}; if (cap.zoom && cap.zoom.min <= 1 && cap.zoom.max >= 1) set.zoom = 1; if (cap.focusMode?.includes('continuous')) set.focusMode = 'continuous'; if (Object.keys(set).length) await track.applyConstraints({ advanced: [set] }).catch(() => { });
    eye = await openEye(); if (!live) return eye.close();
    $('camShot').onclick = () => { manual = true; };
    if (video.requestVideoFrameCallback) (async () => { // too slow for a steady view? Then a smaller picture is better
      let n = 0; const t = performance.now(), tick = () => { n++; if (live) video.requestVideoFrameCallback(tick); }; video.requestVideoFrameCallback(tick); await new Promise(r => setTimeout(r, 2000));
      if (live && !shots.length && !document.hidden && n / (performance.now() - t) * 1000 < 14 && video.videoWidth * video.videoHeight > 3e6) await track.applyConstraints({ width: { ideal: 1920 }, height: { ideal: 1440 }, frameRate: { ideal: 30 }, advanced: [set] });
    })().catch(() => { });
    (async () => {
      while (live) {
        await new Promise(r => setTimeout(r, 15)); if (document.hidden || !video.videoWidth) continue;
        const t = performance.now(), d = await eye.look(await createImageBitmap(video)), C = d.ids.length >= 8 ? quickPose(d.ids, d.pts, d.w, d.h) : null; if (!live) return; now = C && slot(C);
        const at = new Map(d.ids.map((v, i) => [v, [d.pts[2 * i], d.pts[2 * i + 1]]])); let move = Infinity; // picture widths per second
        if (prev) { const m = []; for (const [k, p] of at) { const o = prev.at.get(k); if (o) m.push(Math.hypot(p[0] - o[0], p[1] - o[1])); } if (m.length > 6) move = m.sort((a, b) => a - b)[m.length >> 1] / d.w / Math.max(.01, (t - prev.t) / 1000); }
        prev = { at, t }; ring(); const full = now && taken.has(id(now)), usable = now && now.ring >= 0 && d.ids.length >= 12;
        if (manual) { manual = false; if (usable) await shoot(true); else say('Show more of the mat'); continue; }
        const tip = advice(now, d.ids.length, full, ringFull); if (tip !== 'Slowly') { blurred = 0; say(tip); continue; }
        if (move < .08) await shoot(false); else say(move < Infinity ? 'Slow down a little' : 'Keep going, slowly');
      }
    })().catch(e => { if (live) say('Stopped: ' + (e.message || e)); });
  } catch (e) { stop(); throw e; }
}
