// Runs eye.js in the background, so that finding the mat does not make the camera view stutter. A classic worker, because OpenCV.js needs importScripts.
importScripts('../vendor/opencv.js');
const eye = (async () => { let cv = self.cv; if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise(r => { cv.onRuntimeInitialized = r; }); const m = await import('./eye.js'); return m.makeEye(cv); })();
eye.then(() => postMessage({ ready: true }), e => postMessage({ failed: String(e) }));
onmessage = async ({ data: { id, f, a } }) => { try { postMessage({ id, r: await (await eye)[f](a) }); } catch (e) { postMessage({ id, e: String(e.message || e) }); } };
