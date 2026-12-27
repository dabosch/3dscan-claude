// Loads OpenCV.js once, when first needed. Resolves to [cv]: the module itself has a then(), so it can't be a promise's value.
let p;
export function loadCV() {
  return p ??= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = 'vendor/opencv.js'; s.onerror = () => { p = null; no(new Error('The marker detector could not be loaded.')); };
    s.onload = async () => { try { let cv = self.cv; if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise(r => { cv.onRuntimeInitialized = r; }); ok([cv]); } catch (e) { no(e); } }; document.head.append(s);
  });
}
