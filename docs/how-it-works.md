# How it works

1. **Mat detection.** Each photo is searched for the mat's coded squares. The mat is a ChArUco board: 9 × 13 squares of 20 mm, 15 mm markers, dictionary `DICT_5X5_100`, 180 × 260 mm in total. Changing this layout makes printed mats unusable.
2. **Cameras.** The corner positions are known in millimetres, so they give the camera position of each photo directly, along with focal length and lens distortion. All photos are solved together. Paper is never quite flat, so the height of every mat corner is worked out too. Photos that don't fit are dropped and listed. This also sets the scale, corrected by the two measured lengths.
3. **Object and mat separation.** Where a photo looks like the printed pattern, the camera sees past the object. That needs a few millimetres of clear pattern, so closer in the page looks at single pixels. A dark object can look like a black square and a light one like paper. But a place that shows black where the mat is black from some sides, and white where it is white from others, is empty. All photos together leave a space that the object must fit in, even without surface texture.
4. **Depth.** For each photo, every pixel is matched against up to six neighbouring photos (PatchMatch stereo with tilted patches). Only depths confirmed by at least two other photos are kept. A quick first look finds the box around the object, so the main measurement can zoom in on it. The large shape is found on small copies of the photos and refined on larger ones. Neighbouring pixels are pulled together where a patch is plain, and plain patches with nothing to match are assumed to lie on the outline space. Light and shade don't count as detail, because they move when you turn the mat.
5. **Joining positions.** With two or more positions, each gets a rough scan of its own. The page then tries 1000 orientations, refines the best ones, and picks the one where shape and surface pattern agree. The size is already known from the mat, so only rotation and shift are searched. Every position may join through any other one, and all of them are then adjusted together, so that no part of one scan lies where another position sees past the object. Surface that was only filled in, because no camera saw it, doesn't count. A position that doesn't fit is left out with a warning.
6. **Fusion.** The photos of all positions vote in a voxel grid: here is the surface, a camera looks through here, the mat shows behind here. Space without votes counts as solid. The page then picks the calmest surface that agrees with the votes (total variation), so noise disappears and edges stay. The result is always closed.
7. **Mesh.** The surface is extracted, simplified so that it moves by no more than the chosen distance (0.1 mm unless you change it), reduced to the largest part, and checked: every edge must have exactly two faces after the STL round trip, because OpenSCAD rejects anything else.

## Measured accuracy

Distance from the scanned surface to the true shape:

| Run | Half of the surface within | 90% within |
| --- | --- | --- |
| This page, textured object, 18 photos, "Quick" setting (512 px) | 0.07 mm | 0.3 mm |
| This page, textured object, images 256 px | 0.17 mm | 0.7 mm |
| This page, plain grey object, images 256 px | 0.45 mm | 1.7 mm |
| This page, two joined positions, 18 photos each, images 256 px | 0.16 mm | 0.7 mm |
| OpenMVS 2.4.0 (native), textured object, images 1000 px, same camera positions | 0.02 mm | 0.2 mm |

In an earlier two-position test, the second position was placed within 0.15° and 0.1 mm of the truth, and a 6 mm deep pocket in the underside came out 5 to 6 mm deep.

The largest errors sit in the hole, the inner corners and where the object meets the mat. "Quick" was tested only on the textured object. OpenMVS took about 7 minutes on the test machine. An earlier version of this page did less smoothing and reached 0.02 mm and 0.15 mm with 36 photos, but plain surfaces came out so rough that a simple case took 900,000 triangles. It now takes about 45,000.

These numbers come from 36 simulated photos, unless the table says otherwise, (2000 × 1500 pixels, with noise, blur, shadows, lens distortion and focus variation) of a 69 × 56 × 45 mm test object. Real photos are worse: print errors, motion blur and shiny surfaces all add error. The first real scan, a 12 cm smooth plastic animal on wavy paper (31 phone photos), gave a clearly recognisable model. There is no exact reference for it, so its accuracy is not known. Thin parts, such as antlers and hooves, come out thinner than they are.

The page was tested in Chrome on a machine without a graphics card, using software rendering. On a Pixel 10 Pro, an earlier version took 23 minutes at the "Fine" setting, 15 of them for fusion. Fusion has since been rewritten to read results back in large sheets, and to cover only the object. The new time on a phone is not measured yet. Without a graphics chip, 62 photos at the "Quick" picture size took under 30 minutes.

## Debug images

The debug zip holds one image per photo and step:

- `1-corners-found`: the photo with the detected mat corners in pink
- `2-mat-found-red`: the whole mat, with everything recognised as mat in red. The object should stay grey.
- `3-object-close-up`: the same for the close-up used to measure depth
- `4-depth`: measured depth as colour. Black means no reliable depth.
- `cameras.json`, `log.txt` and, if it got that far, `scan.stl`

## Known limits

- The object must fit on the mat with a good part of the pattern still visible around it.
- Plain surfaces follow the outline of the object. Hollows in them, such as the inside of a smooth lid, come out too shallow or filled in, because no outline shows them. Tape with a pattern or chalk dust gives the page something to measure.
- Two positions can only be joined if they share enough visible surface. A very symmetric object without surface pattern can be joined the wrong way round. The page warns when several orientations fit almost equally well.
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
