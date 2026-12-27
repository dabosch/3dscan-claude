// Looks at camera frames: finds the mat in a small copy, and turns the very same frame into a photo on request.
import { detect } from './detect.js';
export function sharp(g, w, h, pts) { // median edge steepness at the mat corners, 1 = one pixel wide edge
  const v = [];
  for (let i = 0; i < pts.length; i += 2) {
    const x = Math.round(pts[i]), y = Math.round(pts[i + 1]), R = 8; if (x < R + 1 || y < R + 1 || x > w - R - 2 || y > h - R - 2) continue; let lo = 255, hi = 0, m = 0;
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const o = ((y + b) * w + x + a) * 4 + 1, q = g[o]; lo = Math.min(lo, q); hi = Math.max(hi, q); m = Math.max(m, Math.abs(g[o + 4] - q), Math.abs(g[o + 4 * w] - q)); }
    if (hi - lo > 25) v.push(m / (hi - lo));
  }
  return v.sort((a, b) => a - b)[v.length >> 1] || 0;
}
export function makeEye(cv) {
  const small = new OffscreenCanvas(1, 1), sx = small.getContext('2d', { willReadFrequently: true }), big = new OffscreenCanvas(1, 1), bx = big.getContext('2d'); let frame = null, seen = null;
  return {
    look(bitmap) { // -> {ids, pts, w, h}
      frame?.close(); frame = bitmap; const s = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height)), w = small.width = Math.round(bitmap.width * s), h = small.height = Math.round(bitmap.height * s);
      sx.drawImage(bitmap, 0, 0, w, h); return seen = { ...detect(cv, sx.getImageData(0, 0, w, h)), w, h };
    },
    async take(least) { // the last frame as {q, blob}, blob only if it is sharp enough
      const W = frame.width, H = frame.height, s = Math.min(1, 2000 / Math.max(W, H)), w = small.width = Math.round(W * s), h = small.height = Math.round(H * s); sx.drawImage(frame, 0, 0, w, h);
      const q = sharp(sx.getImageData(0, 0, w, h).data, w, h, seen.pts.map((v, i) => i & 1 ? v * h / seen.h : v * w / seen.w)); if (q < least) return { q };
      big.width = W; big.height = H; bx.drawImage(frame, 0, 0); return { q, blob: await big.convertToBlob({ type: 'image/jpeg', quality: .93 }) };
    },
  };
}
