# Lint and validate glTF / GLB files in CI

A 3D asset can break a page the same way an oversized image can, and nothing in a normal CI run notices. This is a check that fails the build when a GLB is over a stated budget, and says which rule it broke and how to fix it.

## One file

```
npx glbforge analyze model.glb --profile mobile-hero
```

The command exits 0 when the asset is within the budget and 1 when it is not. On an 89.4 MB generator export:

```
  Score 20/100   Profile mobile-hero@3   ✗ over budget
    triangles      1,993,468  ✗ > 150,000
    textures       3 (17.5MB)  ✗ > 4.0MB
    file size      89.4MB  ✗ > 6.0MB
  Findings (7)
   ERROR  perf/triangle-budget
     1,993,468 triangles exceeds the mobile-hero budget of 150,000 (13.3x over).
     → Simplify to ~150,000 triangles (glbforge optimize applies meshopt simplification), or switch to a profile with more headroom.
   ERROR  tex/oversized
     Texture "base_color" is 4096x4096 (8.8MB); profile cap is 2048px. Used by: material/baseColor.
     → Resize to 2048px and re-encode (WebP/KTX2). Detail loss is rarely visible at hero-asset screen sizes.
```

Add `--json` for a machine-readable report with the same findings.

## A whole directory

```
npx glbforge audit public/models --recursive
```

It analyzes every GLB under the directory and exits non-zero when any of them fails. Files this tool wrote itself (`*.web.glb`, `*.forge.glb`, `*.gen.glb`) are skipped. As a package script:

```
"scripts": { "glb:check": "glbforge audit public/models --recursive" }
```

## Rules and budgets you can pin

- Rule ids such as `perf/triangle-budget` and `tex/oversized` are a public, stable interface. The full list is in [error-codes.md](https://github.com/glbforge/glbforge/blob/main/docs/error-codes.md).
- Budgets are named profiles: `mobile-hero`, `desktop-hero`, `product-configurator`. Each cap has a published reason: [budget profiles](/budgets/).
- Profiles are versioned and a published version never changes. `--profile mobile-hero@3` keeps a pipeline on exactly today's caps; the bare name follows the latest.

## Structure, not just weight

`analyze` is about performance budgets. For the mesh itself (open edges, non-manifold geometry, separate shells, scale, up axis, origin) there is a second read:

```
npx glbforge inspect model.glb
```

It reports each finding with a rule id, whether it was measured or inferred, and a suggested fix. It also reads `.gltf`, `.usdz`, `.usda` and `.usdc`.

## GitHub Action

```
# .github/workflows/assets.yml
on: pull_request
permissions: { contents: write, pull-requests: write }
jobs:
  assets:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0, lfs: true }
      - uses: glbforge/glbforge@main
        with:
          profile: mobile-hero
          optimize: true      # open a PR with the web-ready files
```

The Action looks only at the GLB and glTF files a pull request changed. It posts one report-card comment and gates the check on the budget. With `optimize: true` it also optimizes each failing asset, measures the visual difference, and opens a pull request against your branch with the fixed files.

## Fix what it finds

`npx glbforge optimize model.glb --profile mobile-hero` brings an asset inside the same budget and fails if the visual difference is over the profile's floor: [worked example](/guides/shrink-ai-generated-3d-model/).

Related: [all guides](/guides/).
