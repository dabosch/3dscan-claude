// The mat match in gpu.js needs a clear neighbourhood, so it stops a few millimetres short of the object. Closer in, single pixels still tell
// something: black where the mat is black, or white where it is white. One such pixel may also be a dark or a light object. But a place that
// looks black on black from some sides and white on white from others is empty. gpu.js counts both per place.
// px: RGBA bytes per pixel, colour and expected mat brightness (0: no mat here, else 1 + 254 * brightness).
// bg: 1 for recognised mat. Returns 255 for recognised mat, 102 for white on white, 51 for black on black, 0 for anything else.
export function sortPixels(px, bg, S) {
  const B = 16, G = Math.ceil(S / B), levels = [0, 1].map(() => ({ c: new Float32Array(G * G * 3), n: new Float32Array(G * G) }));
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) { // average white and black around every place
    const t = px[4 * i + 3]; if (!bg[i] || !t || t > 40 && t < 215) continue; const L = levels[t > 127 ? 1 : 0], g = ((y / B) | 0) * G + ((x / B) | 0); L.n[g]++; for (let k = 0; k < 3; k++) L.c[3 * g + k] += px[4 * i + k];
  }
  for (const L of levels) {
    if (!L.n.some(v => v)) return bg.map(v => v * 255); const c = L.c, n = L.n;
    for (let g = 0; g < n.length; g++) if (n[g]) { for (let k = 0; k < 3; k++) c[3 * g + k] /= n[g]; n[g] = 1; }
    for (let left = true; left;) { left = false; const add = []; for (let g = 0; g < n.length; g++) if (!n[g]) { // spread into covered places
      const x = g % G, y = (g / G) | 0, s = [0, 0, 0]; let m = 0; for (const [q, ok] of [[g - 1, x > 0], [g + 1, x < G - 1], [g - G, y > 0], [g + G, y < G - 1]]) if (ok && n[q]) { m++; for (let k = 0; k < 3; k++) s[k] += c[3 * q + k]; } if (m) add.push([g, s.map(v => v / m)]); left = true; }
      for (const [g, s] of add) { n[g] = 1; c.set(s, 3 * g); } }
  }
  // Drop specks, which can lie on the object.
  const out = new Uint8Array(S * S), seen = new Uint8Array(S * S), [K, W] = levels.map(L => L.c);
  for (let i = 0; i < S * S; i++) if (bg[i] && !seen[i]) {
    seen[i] = 1; const part = [i]; for (let k = 0; k < part.length; k++) { const p = part[k], x = p % S; for (const [q, on] of [[p - 1, x > 0], [p + 1, x < S - 1], [p - S, p >= S], [p + S, p < S * S - S]]) if (on && bg[q] && !seen[q]) { seen[q] = 1; part.push(q); } }
    if (part.length >= S * S / 1000) for (const q of part) out[q] = 255;
  }
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) {
    const t = px[4 * i + 3]; if (!t || out[i] || t >= 40 && t <= 215) continue; const g = 3 * (((y / B) | 0) * G + ((x / B) | 0)), d = [0, 1, 2].map(k => (px[4 * i + k] - K[g + k]) / Math.max(20, W[g + k] - K[g + k]));
    if (t < 40 ? Math.max(...d) < .08 : Math.min(...d) > .6) out[i] = t < 40 ? 51 : 102;
  }
  return out;
}
