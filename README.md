# 3D scan from phone photos

Turns photos of an object on a printed marker mat into a closed 3D mesh in real millimetres, ready for OpenSCAD. Everything runs in the browser. The photos are not uploaded, and no NVIDIA card is needed.

## Use it

1. **Print the mat**: [mat/marker-mat-A4.pdf](mat/marker-mat-A4.pdf), A4, at 100%. Measure the bottom scale (18 cm) and the left scale (26 cm) with a ruler. If they are off, enter the measured lengths on the page. Glue the sheet to something flat. A slightly wavy sheet works, a flat one works better.
2. **Take the photos** with the main 1× camera. The object stands in the middle of the mat and stays fixed to it. You can walk around it or turn the mat.
   - about 16 photos in a circle from about 30° above the table
   - about 16 from about 50°
   - 3 or 4 from almost straight above
3. **Open the page**, https://dabosch.github.io/3dscan-claude/, and get the photos in, one of two ways:
   - *Use the camera*: the live view finds the mat, shows which of the 31 angles are missing, and takes each photo by itself while you move slowly around the object, or slowly turn the mat with the object on it. It keeps sharp frames of the live video, about 5 megapixels each. Still photos would be larger, but a phone needs a second or more for each. Nothing ends up in your gallery. The photos are kept in the browser until you press *Remove all*, so a reload doesn't lose them.
   - *Choose photos*: pick photos you already took.

   *For the underside*, press *Turn the object for the underside*, lay the object on its side or upside down, and photograph it all around again. The page joins the positions by itself. Every position needs plenty of surface in common with at least one other. For an object that lies on one side and then on the other, add a third, standing position that links the two.

   Then press *Build the 3D model* and save the STL. *Save photos (zip)* keeps the photos, positions and mat measurements in one file, and *Choose photos or zip* loads it again. On a phone, a large scan is saved in parts of about 20 MB. Select all parts when you load them. After a run, *Save debug images (zip)* has the processed images.
4. **In OpenSCAD**: `import("scan.stl");` The mat surface of position 1 is z = 0 and the mat centre is the origin.

Run it locally from this folder, then open http://localhost:8000:

```sh
python3 -m http.server 8000
```

A web server is needed because browsers don't load the page's modules from `file://`. The browser must support WebGL2. DuckDuckGo on Android works, but it replaces the names of saved files with random ones. Chrome keeps them. The live camera needs `https://` or `localhost`. It works in Chrome, but not inside the Claude app, which doesn't give pages the camera.

## What scans well

Matte objects with visible grain, print or texture scan best. Plain surfaces give a rougher result, and patterned tape or chalk dust helps. Shiny and transparent objects don't work. Deep holes and anything no camera sees are filled in. That includes the underside if you scan only one position.

## Layout

| Path | Content |
| --- | --- |
| `index.html`, `src/app.js` | The page |
| `src/mat.js`, `src/markers.js` | Mat geometry and the PDF |
| `src/capture.js`, `src/eye.js`, `src/eye-worker.js`, `src/store.js` | Live camera view, finding the mat in the background, and keeping its photos in the browser |
| `src/detect.js` | Finds the mat in a photo (OpenCV, WebAssembly) |
| `src/solve.js` | Camera positions and lens calibration |
| `src/gpu.js` | Mat removal, depth and fusion on the graphics chip (WebGL2) |
| `src/outline.js` | Sorts single pixels into black mat, white mat or neither, close to the object |
| `src/field.js` | Turns the votes of all photos into one calm surface |
| `src/register.js` | Works out how the object was turned between positions |
| `src/mesh.js` | Closed mesh and STL |
| `src/zip.js` | Reads and writes zip files |
| `vendor/` | OpenCV.js 5.0.0-release.1 and Manifold 4.0.0, both Apache 2.0 |
| `tests/` | Simulated photos, page test, accuracy check |

See [docs/how-it-works.md](docs/how-it-works.md) for the method, measured accuracy and limits.
