// Focal length from a JPEG's metadata (null when missing).
export async function exif(file) {
  try {
    const d = new DataView(await file.slice(0, 262144).arrayBuffer()); if (d.getUint16(0) !== 0xFFD8) return null;
    for (let p = 2; p < d.byteLength - 12;) {
      const m = d.getUint16(p), len = d.getUint16(p + 2);
      if (m === 0xFFE1 && d.getUint32(p + 4) === 0x45786966) {
        const t = p + 10, le = d.getUint16(t) === 0x4949, u16 = o => d.getUint16(t + o, le), u32 = o => d.getUint32(t + o, le);
        const ifd = o => { const r = {}; for (let i = 0, n = u16(o); i < n; i++) { const e = o + 2 + 12 * i, ty = u16(e + 2); r[u16(e)] = ty === 3 ? u16(e + 8) : ty === 5 ? u32(u32(e + 8)) / u32(u32(e + 8) + 4) : u32(e + 8); } return r; };
        const a = ifd(u32(4)), b = a[0x8769] ? ifd(a[0x8769]) : {}; return { focal: b[0x920A] || 0, f35: b[0xA405] || 0 };
      }
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) break; p += 2 + len;
    }
  } catch { } return null;
}
