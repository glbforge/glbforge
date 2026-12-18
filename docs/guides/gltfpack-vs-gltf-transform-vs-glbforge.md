# gltfpack vs glTF Transform vs GLBForge: same file, measured

Three open-source tools optimize a GLB for the web. This page runs all three on the same AI-generated model and measures every output the same way. The short version:

- **At the same triangle count the outputs are visually equivalent, and where the tools compress the same data their files are within about 40% of each other. GLBForge's file is not the smallest.**
- **What differs is what a tool does when you give it no numbers.** Only GLBForge picks a target from a budget, and only GLBForge measures whether the result still looks like the original and fails when it does not.

GLBForge is built on glTF Transform and on meshoptimizer, the library behind gltfpack. It is not a different compressor; it is a decision layer on top of the same ones.

## The test

- **Files:** two versions of one Meshy export from this project's test fixtures. Both have 1,993,468 triangles. One is geometry only (34.2 MB, no normals). One is textured (89.4 MB, with 4096 px color and normal maps and a 2048 px roughness map).
- **Versions:** gltfpack 1.3.0 (the npm build), glTF Transform CLI 4.5.1, GLBForge 0.10.0.
- **Measurement:** every output was measured by the same commands, `glbforge analyze` for size and triangles and `glbforge verify <output> <original>` for fidelity. Fidelity is SSIM between renders of the two files from four fixed cameras; the table gives the mean and the weakest view. Sizes use 1 MB = 1,048,576 bytes.
- **Limits of the measurement:** the renderer is GLBForge's own. It shades shape and base color only, so it cannot see differences in normal or roughness maps. Times are single runs on one laptop and are a rough guide.

## With no settings: what each tool does by default

| Command | File | Triangles | SSIM mean / weakest | Time |
|---|---|---|---|---|
| `gltfpack -cc` | 5.3 MB | 1,993,468 | 99.9% / 99.9% | 2 s |
| `gltf-transform optimize` | 2.6 MB | 847,850 | 99.5% / 99.4% | 4 s |
| `glbforge optimize --profile mobile-hero` | 0.6 MB | 149,996 | 98.1% / 98.0% | 10 s |

Geometry-only file. gltfpack compresses and leaves the triangle count alone unless asked. glTF Transform simplifies until a small error bound. GLBForge simplifies to the profile's cap of 150,000 triangles, then checks the result against the profile's fidelity floor of 94%.

The same three commands on the textured file:

| Command | File | Triangles | Textures | SSIM mean / weakest | Time |
|---|---|---|---|---|---|
| `gltfpack -cc` | 27.4 MB | 1,993,468 | 17.5 MB, unchanged | 99.5% / 99.3% | 1 s |
| `gltf-transform optimize --texture-compress webp` | 6.7 MB | 908,408 | 0.7 MB | 98.9% / 98.8% | 9 s |
| `glbforge optimize --profile mobile-hero` | 2.4 MB | 149,968 | 1.1 MB | 96.9% / 96.1% | 12 s |

Only the GLBForge output is inside the `mobile-hero` budget (150,000 triangles, 6 MB) in either table, because it is the only one of the three commands that was given a budget.

## With the same triangle target

Here the other two tools are asked for the triangle count GLBForge chose (a ratio of 0.07525).

Geometry-only file:

| Command | File | Triangles | SSIM mean / weakest |
|---|---|---|---|
| `gltfpack -cc -si 0.07525` | 455 KB | 150,002 | 98.1% / 98.0% |
| `gltf-transform optimize --simplify-ratio 0.07525 --simplify-error 0.01` | 486 KB | 150,002 | 98.1% / 98.0% |
| `glbforge optimize --profile mobile-hero` | 633 KB | 149,996 | 98.1% / 98.0% |

GLBForge's file is 39% larger than gltfpack's. The reason is one attribute: the source has no normals, GLBForge generates smooth normals so the model is lit correctly in a viewer, and the other two outputs contain positions only. gltfpack can generate normals with `-gn`.

Textured file:

| Command | File | Triangles | Textures | SSIM mean / weakest |
|---|---|---|---|---|
| `gltfpack -cc -si 0.07525` | 18.6 MB | 150,004 | 17.5 MB, unchanged | 97.5% / 97.0% |
| `gltf-transform optimize --texture-compress webp --texture-size 2048 --simplify-ratio 0.07525 --simplify-error 0.01` | 2.0 MB | 149,996 | 0.7 MB | 96.9% / 96.2% |
| `glbforge optimize --profile mobile-hero` | 2.4 MB | 149,968 | 1.1 MB | 96.9% / 96.1% |

GLBForge's file is 19% larger than glTF Transform's. The geometry is the same size in both; the difference is the textures, mostly the normal map, which GLBForge encodes at a higher WebP quality (547 KB against 186 KB). Whether that extra quality is visible is not something this measurement can tell you.

About gltfpack's textures: the npm build of gltfpack cannot write WebP and says so, which is why its textures are unchanged here. A native build can, and gltfpack can also write KTX2. Neither was measured: the first needs a separately downloaded binary, and the measuring renderer cannot decode KTX2.

## What this means in practice

- **If you already know your triangle target and texture size**, all three tools get you to an equivalent file. gltfpack is the fastest and, for geometry, the smallest.
- **If you do not**, the question is what the tool does for you. GLBForge takes the numbers from a named, versioned budget, generates what the file is missing, renders before and after, and exits non-zero when the result is over budget or under the fidelity floor. That is the part that lets it run unattended in CI or under an AI agent.
- **The measuring step works on any tool's output.** `npx glbforge verify optimized.glb original.glb` scores a file made by gltfpack or glTF Transform the same way, as it did for every row above.

## Reproduce it

```
npx gltfpack -i model.glb -o out.gltfpack.glb -cc -si 0.07525
npx @gltf-transform/cli optimize model.glb out.gt.glb --texture-compress webp --texture-size 2048 --simplify-ratio 0.07525 --simplify-error 0.01
npx glbforge optimize model.glb --profile mobile-hero
npx glbforge verify out.gltfpack.glb model.glb
```

The fixtures are `fixtures/veiled-guardian.glb` and `fixtures/veiled-guardian-tex4k.glb` in the [GLBForge repository](https://github.com/glbforge/glbforge) (Git LFS).

Related: [reduce the size of an AI-generated model](/guides/shrink-ai-generated-3d-model/), [lint GLB files in CI](/guides/lint-gltf-in-ci/), [all guides](/guides/).
