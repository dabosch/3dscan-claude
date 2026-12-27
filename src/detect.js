// Finds the mat's chessboard corners in one photo with OpenCV (WebAssembly).
import { SX, SY, SQ, MK } from './mat.js';
let det;
function detector(cv) {
  if (det) return det;
  const dict = cv.getPredefinedDictionary(cv.DICT_5X5_100 ?? cv.aruco_PredefinedDictionaryType.DICT_5X5_100.value);
  const board = new cv.aruco_CharucoBoard(new cv.Size(SX, SY), SQ, MK, dict, new cv.Mat());
  const cp = new cv.aruco_CharucoParameters(), dp = new cv.aruco_DetectorParameters();
  dp.adaptiveThreshWinSizeMax = 53; dp.adaptiveThreshWinSizeStep = 10; dp.minMarkerPerimeterRate = 0.015;
  const rp = new cv.aruco_RefineParameters(10, 3, true);
  return det = new cv.aruco_CharucoDetector(board, cp, dp, rp);
}
export function detect(cv, imageData) { // -> {ids, pts} in pixels of imageData (pixel centres at integers)
  const d = detector(cv), rgba = cv.matFromImageData(imageData), g = new cv.Mat(), pts = new cv.Mat(), ids = new cv.Mat();
  const mc = new cv.MatVector(), mi = new cv.Mat();
  try {
    cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); d.detectBoard(g, pts, ids, mc, mi);
    return { ids: Array.from(ids.data32S || []), pts: Array.from(pts.data32F || []) };
  } finally { for (const m of [rgba, g, pts, ids, mc, mi]) m.delete(); }
}
