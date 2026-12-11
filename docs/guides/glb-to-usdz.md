# Convert GLB to USDZ for iOS AR Quick Look, without a Mac

```
npx glbforge usdz model.glb
```

That writes `model.usdz` next to the input. It opens in AR Quick Look on an iPhone or iPad.

The exporter is plain TypeScript. It does not call Xcode, Reality Converter, `usdzconvert` or a Python USD install, so the same command runs on Linux, in a container and in CI. It needs Node 20 or newer and nothing else.

## What it writes

- A binary USD layer (`model.usdc`, crate version 0.8.0) with `UsdPreviewSurface` materials.
- Textures as PNG or JPEG, because those are the formats AR Quick Look reads. WebP textures in an optimized GLB are re-encoded.
- A store-only zip with every entry aligned to 64 bytes, which is what the USDZ specification requires and what generic zip tools get wrong.

The output is deterministic: the same input and options give the same bytes.

## How large the file will be

USDZ has no mesh compression and cannot carry WebP, so a USDZ is larger than the optimized GLB it came from. Two measured examples:

| Optimized GLB | USDZ, default | USDZ with `--jpeg` |
|---|---|---|
| 0.5 MB, one color map | 5.7 MB | 1.9 MB |
| 2.4 MB, color + normal + roughness maps | 14.9 MB | 12.0 MB |

By default every texture is packed as lossless PNG. `--jpeg` packs opaque color maps as JPEG instead; normal and roughness maps stay PNG. When PNG color maps are a real share of the package, the command says so:

```
  model.usdz (5.7MB)  1 mesh(es), 40,000 tris, 1 material(s), 1 texture(s)
  textures are 4.3MB of the 5.7MB package (236KB in the GLB): 4.3MB is opaque color maps packed as lossless PNG. --jpeg packs those as JPEG instead.
```

## Animation

- A skinned model exports a `UsdSkel` skeleton with its first animation clip sampled at 30 fps. Morph targets become blend shapes.
- A static model can be given a looping idle first, with no rig: `npx glbforge animate model.glb` writes `model.idle.glb`, and exporting that bakes the motion into the USDZ.
- USD carries one timeline, so one clip is exported. When a file has several, the command says which one it used.

## What does not carry over

- KTX2 textures. The command stops and asks for the WebP or PNG variant.
- Material features `UsdPreviewSurface` has no slot for. Each one is listed as a warning by name.

## Put it on a page

```
<model-viewer src="model.glb" ios-src="model.usdz" ar camera-controls></model-viewer>
```

Without a viewer library, a plain link works in Safari on iOS:

```
<a rel="ar" href="model.usdz"><img src="poster.jpg" alt="View in AR"></a>
```

## Check the result

`npx glbforge inspect model.usdz` reads the USDZ back with a separate reader and reports its meshes, size in metres and up axis. In this project's CI the writer is also checked against Pixar's own USD reader.

## For an AI agent

The same exporter is the `export_usdz` tool of the MCP server (`npx -y @glbforge/mcp`). It validates its own output and returns the file's SHA-256, the texture byte counts and a preview image.

Related: [reduce the file size first](/guides/shrink-ai-generated-3d-model/), [all guides](/guides/).
