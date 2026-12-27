// Minimal zip files: writes stored entries (photos are already compressed), reads stored and deflated ones.
const TAB = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = TAB[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export async function zip(entries) { // [{name, data: Blob|string|ArrayBuffer}] -> Blob
  const parts = [], dir = []; let off = 0; const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate();
  for (const { name, data } of entries) {
    const blob = data instanceof Blob ? data : new Blob([data]), c = crc(new Uint8Array(await blob.arrayBuffer())), n = new TextEncoder().encode(name);
    const head = (sig, central) => { const v = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0; const w = (x, s) => { s === 4 ? v.setUint32(p, x, true) : v.setUint16(p, x, true); p += s; }; w(sig, 4); if (central) w(20, 2); w(20, 2); w(0x800, 2); w(0, 2); w(time, 2); w(date, 2); w(c, 4); w(blob.size, 4); w(blob.size, 4); w(n.length, 2); w(0, 2); if (central) { w(0, 2); w(0, 2); w(0, 2); w(0, 4); w(off, 4); } return v.buffer; };
    dir.push(head(0x02014B50, true), n); parts.push(head(0x04034B50, false), n, blob); off += 30 + n.length + blob.size;
  }
  const size = dir.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054B50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer], { type: 'application/zip' });
}
export async function unzip(file) { // -> [{name, blob}]
  const tail = Math.max(0, file.size - 65558), t = new DataView(await file.slice(tail).arrayBuffer()); let p = t.byteLength - 22; while (p >= 0 && t.getUint32(p, true) !== 0x06054B50) p--;
  if (p < 0) throw new Error(file.name + ' is not a readable zip file.');
  const n = t.getUint16(p + 10, true), at = t.getUint32(p + 16, true), d = new DataView(await file.slice(at, at + t.getUint32(p + 12, true)).arrayBuffer()), out = [];
  for (let i = 0, q = 0; i < n; i++) {
    const how = d.getUint16(q + 10, true), size = d.getUint32(q + 20, true), nl = d.getUint16(q + 28, true), start = d.getUint32(q + 42, true), name = new TextDecoder().decode(new Uint8Array(d.buffer, q + 46, nl)); q += 46 + nl + d.getUint16(q + 30, true) + d.getUint16(q + 32, true);
    if (name.endsWith('/')) continue; const h = new DataView(await file.slice(start, start + 30).arrayBuffer()), b = start + 30 + h.getUint16(26, true) + h.getUint16(28, true); let blob = file.slice(b, b + size);
    if (how === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob(); else if (how) throw new Error(file.name + ' uses a compression this page cannot read.'); out.push({ name, blob });
  }
  return out;
}
