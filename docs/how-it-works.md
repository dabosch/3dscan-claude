# How it works

1. **Mat detection.** Each photo is searched for the mat's coded squares. The mat is a ChArUco board: 9 × 13 squares of 20 mm, 15 mm markers, dictionary `DICT_5X5_100`, 180 × 260 mm in total. Changing this layout makes printed mats unusable.
2. **Cameras.** The corner positions are known in millimetres, so they give the camera position of each photo directly, along with focal length and lens distortion. All photos are solved together. Photos that don't fit are dropped and listed. This also sets the scale, corrected by the two measured lengths.
3. **Object and mat separation.** Where a photo looks like the printed pattern, the camera sees past the object. Combining all photos gives a rough outline of the object, even without surface texture.
4. **Depth.** For each photo, every pixel is matched against up to six neighbouring photos (PatchMatch stereo with tilted patches). Only depths confirmed by at least two other photos are kept.
5. **Fusion.** All depths are averaged in a voxel grid. Space that a camera sees through is empty, space that no camera sees counts as solid. The result is therefore always closed.
6. **Mesh.** The surface is extracted, simplified by about 0.1 voxel, reduced to the largest part, and checked: every edge must have exactly two faces after the STL round trip, because OpenSCAD rejects anything else.

## Measured accuracy

Distance from the scanned surface to the true shape:

| Run | Half of the surface within | 90% within |
| --- | --- | --- |
| This page, textured object, "Quick" setting (512 px) | 0.02 mm | 0.15 mm |
| This page, textured object, images 256 px | 0.08 mm | 0.6 mm |
| This page, plain grey object, images 256 px | 0.6 mm | 2.0 mm |
| OpenMVS 2.4.0 (native), textured object, images 1000 px, same camera positions | 0.02 mm | 0.2 mm |

The largest errors sit in the hole, the inner corners and where the object meets the mat. "Quick" was tested only on the textured object. Without a graphics chip it took 9 minutes, and OpenMVS took about 7 on the same machine.

These numbers come from 36 simulated photos (2000 × 1500 pixels, with noise, blur, shadows, lens distortion and focus variation) of a 69 × 56 × 45 mm test object. **Real photos have not been tested yet**, and will be worse: print errors, a curved mat, motion blur and shiny surfaces all add error.

The page was tested in Chrome on a machine without a graphics card, using software rendering. Speed and behaviour on a real graphics chip are not measured yet.

## Known limits

- The object must fit on the mat with a good part of the pattern still visible around it.
- One pass only: the underside is closed flat at the mat. Turning the object over and joining two scans is not supported.
- The narrow 12 mm hole through the test object was mostly filled in, by this tool and by OpenMVS alike.
- The number of photos used is limited by the graphics chip. If there are too many, the page uses an even selection and says so.

## Repeating the tests

```sh
pip install numpy opencv-contrib-python-headless open3d trimesh manifold3d scipy
for s in 0 1 2 3; do python tests/make_test_photos.py /tmp/scan textured $s 4 & done; wait
npm install playwright && node tests/page.test.mjs /tmp/scan /tmp/scan.stl 256,150
python tests/compare.py /tmp/scan.stl /tmp/scan/truth.stl
```

The third argument of the page test is image size and voxels along the longest side. The page's own settings are 512,150, 768,220 and 1024,300, which are slow without a graphics chip.
