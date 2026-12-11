# Reduce the file size of an AI-generated 3D model for the web

Image-to-3D and text-to-3D generators (Meshy, TRELLIS, Hunyuan3D and others) export far more than a web page can afford: millions of triangles and 4K textures. Three commands take such a file to a stated budget and tell you what the reduction cost.

The numbers below are from one real file, a textured Meshy export: 89.4 MB, 1,993,468 triangles, three textures up to 4096 px.

## 1. See what is wrong

```
npx glbforge analyze model.glb --profile mobile-hero
```

```
  Score 20/100   Profile mobile-hero@3   ✗ over budget
  Geometry
    triangles      1,993,468  ✗ > 150,000
    draw calls     ~1  ✓ ≤ 4
  Materials & textures
    textures       3 (17.5MB)  ✗ > 4.0MB
    est. GPU mem   191.5MB  ✗ > 128.0MB
    file size      89.4MB  ✗ > 6.0MB
```

Each failed line comes with a named rule and a fix. The command exits non-zero when the asset is over budget.

## 2. Optimize to the budget

```
npx glbforge optimize model.glb --profile mobile-hero
```

```
    triangles         1,993,468  →       149,968
    vertices          1,073,437  →       111,405
    texture bytes        17.5MB  →         1.1MB
    file size            89.4MB  →         2.4MB
    score                20/100  →        95/100
  visual fidelity ✓ SSIM 96.9%  weakest view 96.1% @ verify_135 · floor 94.0% · geometric deviation ≤ 0.1%
  ✓ within mobile-hero@3 budget   (97.3% smaller)
```

That writes `model.web.glb`. On this file the steps were: remove duplicates and unused data, weld vertices, simplify to the triangle budget, resize textures to 2048 px and encode them as WebP, then compress the geometry with meshopt.

## 3. The fidelity number

`optimize` renders the original and the result from four fixed cameras and compares them with SSIM. The profile sets a floor (94% for `mobile-hero`); below it, the command fails instead of quietly shipping a worse model. To measure any two files yourself:

```
npx glbforge verify model.web.glb model.glb
```

```
  mean 96.9%   min 96.1% @ verify_135   floor 94.0%
  ✓ no visible loss by measurement
```

What this measurement covers: the model's shape and its base color. It does not shade with normal or roughness maps, so damage to those maps would not show in the number.

## Loading the result

The output uses meshopt compression, which three.js and `<model-viewer>` decode once a decoder is wired in:

```
import { MeshoptDecoder } from 'meshoptimizer';
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
```

Pass `--no-compress` to `optimize` to skip compression instead.

## Choosing a budget

`mobile-hero`, `desktop-hero` and `product-configurator` are published profiles with a rationale for every cap: [budget profiles](/budgets/). Profiles are versioned, so `mobile-hero@3` means the same thing next year.

## Without installing anything

The same pipeline runs in the browser at [glbforge.dev/studio](/studio/): drop a GLB, read the report, optimize, compare before and after. Files are not uploaded.

Related: [how this compares with gltfpack and glTF Transform](/guides/gltfpack-vs-gltf-transform-vs-glbforge/), [export the result to USDZ](/guides/glb-to-usdz/), [all guides](/guides/).
