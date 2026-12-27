// Geometry of the marker mat (ChArUco board). World frame: mm, origin at the mat centre, X right, Y up the sheet, Z out of the paper.
import MARKERS from './markers.js';
export const SX = 9, SY = 13, SQ = 20, MK = 15, PAGE = [210, 297];
export const MW = SX * SQ, MH = SY * SQ;
// inner chessboard corner id -> world position (nominal, before the print correction)
export function cornerXY(id, scale = [1, 1]) {
  const c = id % (SX - 1), r = Math.floor(id / (SX - 1));
  return [((c + 1) * SQ - MW / 2) * scale[0], (MH / 2 - (r + 1) * SQ) * scale[1]];
}
// black rectangles in mat millimetres, x right, y down from the top left corner of the board
export function blackRects() {
  const out = []; let id = 0; const b = MK / 7, o = (SQ - MK) / 2;
  for (let r = 0; r < SY; r++) for (let c = 0; c < SX; c++) {
    if ((r + c) % 2 === 0) { out.push([c * SQ, r * SQ, SQ, SQ]); continue; }
    const bits = MARKERS[id++], x = c * SQ + o, y = r * SQ + o;
    for (let j = 0; j < 7; j++) for (let i = 0, run = 0; i <= 7; i++) {
      const black = i < 7 && (j === 0 || j === 6 || i === 0 || i === 6 || bits[(j - 1) * 5 + i - 1] === '0');
      if (black) run++;
      else if (run) { out.push([x + (i - run) * b, y + j * b, run * b, b]); run = 0; }
    }
  }
  return out;
}
export function drawMat(ctx, pxPerMm) { // board only
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, MW * pxPerMm, MH * pxPerMm); ctx.fillStyle = '#000';
  for (const [x, y, w, h] of blackRects()) ctx.fillRect(x * pxPerMm, y * pxPerMm, w * pxPerMm, h * pxPerMm);
}
export function matPDF() { // vector PDF, A4, true size
  const k = 72 / 25.4, n = v => (v * k).toFixed(4), x0 = (PAGE[0] - MW) / 2, y0 = (PAGE[1] - MH) / 2;
  let s = '0 g\n';
  for (const [x, y, w, h] of blackRects()) s += `${n(x0 + x)} ${n(PAGE[1] - y0 - y - h)} ${n(w)} ${n(h)} re\n`;
  // centimetre rulers along the board edges, to compare with a real ruler after printing
  const bar = (x, y, w, h) => { s += `${n(x)} ${n(PAGE[1] - y - h)} ${n(w)} ${n(h)} re\n`; }, L = .2; // mm from the top left of the page
  const yr = y0 + MH + 4.5, xr = 8.5, len = i => i % 10 === 0 ? 3.5 : i % 5 === 0 ? 2.5 : 1.6;
  for (let i = 0; i <= MW; i++) bar(x0 + i - L / 2, yr, L, len(i));
  for (let i = 0; i <= MH; i++) bar(xr - len(i), y0 + i - L / 2, len(i), L);
  s += 'f\n';
  const t = (x, y, size, txt) => { s += `BT /F1 ${size} Tf ${n(x)} ${n(PAGE[1] - y)} Td (${txt}) Tj ET\n`; }, dw = (txt, size) => txt.length * size * .556 / k;
  for (let c = 0; c <= MW / 10; c++) t(x0 + c * 10 - dw(String(c), 8) / 2, yr + 6.6, 8, String(c));
  for (let c = 0; c <= MH / 10; c++) t(xr + .8, y0 + c * 10 + .9, 7, String(c));
  t(x0 + MW + 3, yr + 6.6, 8, 'cm');
  t(x0, 9.5, 9, 'Print on A4 at 100% (actual size). Check with a ruler: bottom scale 18 cm, left scale 26 cm.');
  t(x0, 14, 9, 'If the print is off, note both measured lengths. Glue the sheet flat. The object goes in the middle.');
  const objs = ['<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${n(PAGE[0])} ${n(PAGE[1])}]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>`,
    `<</Length ${s.length}>>\nstream\n${s}endstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let pdf = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}
