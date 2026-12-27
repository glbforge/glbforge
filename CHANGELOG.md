# Changelog

## Unreleased

### Added

- **A guide for the MCP server**, at
  `glbforge.dev/guides/glbforge-mcp-server-claude-code/`: the install line for
  Claude Code, `glbforge init --client both` for a project, the JSON entry for
  any other client, the tools grouped by what they do, and one real `inspect`
  reply. The 2026-12-27 visibility run found that Google rewrites "GLBForge"
  to "GLOWForge" in the question "How do I use the GLBForge MCP server with
  Claude Code" and answers about other products, and that glbforge.dev had no
  page titled for its MCP server. Linked from the landing page's FAQ,
  `llms.txt`, the README and the sitemap.

## 0.11.0 — 2026-12-25 — Meshy text-to-3D in one call, unnamed materials, guides

What moves for an existing user: MCP `meshy_create_task` with a text prompt
now returns a **textured** model, so the same call costs what preview plus
refine did, and `refine_from` is refused before anything is sent.
`glbforge meshy text` starts one task instead of two. In the analysis report
each primitive gains `materialIndex`, and `materialName` reads `"(unnamed)"`
where it used to be `""`. Budget profiles and rule packs are unchanged.

### Added

- **Guides on glbforge.dev.** Four pages under `/guides/`, each answering one
  question people ask before they know the tool exists, with commands that
  were run and output that was copied: GLB to USDZ without a Mac, shrinking
  an AI-generated model (a worked example, 89.4 MB to 2.4 MB at 96.9% SSIM),
  linting GLB files in CI, and gltfpack vs glTF Transform vs GLBForge on one
  file. The comparison is measured and says what it found: at the same
  triangle count the three outputs score the same and GLBForge's file is 19
  to 39% larger (it generates missing normals and keeps normal maps at a
  higher quality); what differs is that only GLBForge takes its numbers from
  a budget and measures the result. The pages are generated from
  `docs/guides/*.md` by `pnpm docs:sync`, and `pnpm docs:check` fails when a
  page, the index or the sitemap is out of step. `scripts/markdown.mjs`
  renders fenced code blocks for them.
- **`glama.json`** names the maintainer for the Glama MCP directory.
- `glbforge init` ends with one line asking for a star, when it changed
  something and is not in `--json` or `--dry-run`.

### Changed

- **The hosted worker (`r7`) makes no Meshy v1 request.** For its first days
  on Meshy API v2 (`r6`, in 0.10.0) the worker retried a 404 from
  `/openapi/v2/tasks/{id}` on the v1 route, so a generation in flight across
  that deploy still resolved. Meshy keeps a finished task for 3 days, so no
  v1-created task is left for either route to return, and the retry is gone.
  A task Meshy no longer has answers as before: 502
  `status check failed (HTTP 404)`, no refund, not reported as failed.
- **Meshy text-to-3D is one request, not preview then refine.** Meshy stops
  accepting `mode: "preview"` and `mode: "refine"` on March 15, 2027; the
  replacement is one `POST /openapi/v2/text-to-3d` that returns the textured
  model, or the bare mesh with `should_texture: false`. Meshy prices the one
  call the same as a preview plus a refine, and a mesh-only call the same as a
  preview. Run once against the live API (2026-12-18): a textured
  `glbforge meshy text` generation was accepted, read back through
  `/openapi/v2/tasks/{id}` and downloaded as a GLB with its base-color
  texture attached. The mesh-only form is exercised against mocked responses
  only.
  - `glbforge meshy text "<prompt>"` starts one task instead of two and prints
    one task id. `--no-texture` makes the bare mesh; `--no-refine` still works
    as its deprecated alias. `--art-style` and `--seed` are accepted, warn on
    stderr, and are no longer sent: v2 has no art styles and its text-to-3D
    takes no seed, Meshy already ignored both on a request with `mode`, and a
    one-call request answers 400 to a parameter it does not define. Put the
    style in the prompt.
  - MCP `meshy_create_task` with `kind: "text-to-3d"` now returns a
    **textured** model by default (it used to start the untextured preview),
    so the same call costs what preview plus refine did. `should_texture` and
    `enable_pbr` now apply to it; `should_texture: false` is the old
    preview. `refine_from` is refused before anything is sent or spent: a
    text-to-3D task cannot be refined. The error says the task is already
    textured unless it was started with `should_texture: false` and points
    to `meshy_download`, and names `kind: "retexture"` with `input_task_id`
    only for an untextured mesh. The tool count is unchanged.
  - `@glbforge/meshy` gains `createTextTo3D(params)` and `TextTo3DParams`
    (`prompt`, `should_texture`, `texture_model`, `texture_prompt`,
    `texture_image_url`, `enable_pbr`, `ai_model`, `should_remesh`,
    `topology`, `target_polycount`, `pose_mode`, `target_formats`). It sends
    `texture_model: "meshy-7"` when texturing unless you name one, like
    `createImageTo3D`. `createTextTo3DPreview` and `createTextTo3DRefine`
    still exist and still send `mode`; they are marked `@deprecated` and stop
    working when Meshy retires `mode`.

### Fixed

- **A material without a name was reported as no material.** glTF does not
  require `name` on a material and AI generators routinely leave it out: a
  Meshy text-to-3D export whose only primitive has `material: 0`, with a
  base-color texture, got `mat/no-material` ("1 primitive(s) have no material
  and will render with the default white PBR material"). `analyze` kept only
  the material's name on each primitive, an absent name reads as `''`, and the
  rule tested the name. `geo/missing-uvs` joined on the same name and was
  wrong in two ways: a primitive with no UVs and an unnamed material was
  called "no material" (a warning) whether that material samples a texture
  (which is the error) or is a flat colour (information), and two materials
  sharing a name were both judged by the first one. Each primitive in the
  report now carries `materialIndex`, its position in `materials` or `null`
  when it has none, and both rules use it. `materialName` stays, for display,
  and is now the same string `materials` lists (`"(unnamed)"`, where it used
  to be `""`). Neither rule's id, severity or wording changed and no rule
  pack or profile version moves: the `inspect` path behind the packs already
  bound by index, so the frozen example table is untouched. The Studio's
  stored-report `SCHEMA` stays at 1: its Inspector does not read the
  primitive records, and a bump would delete every asset a browser has
  cached. An asset cached before this fix keeps the finding it was stored
  with until it is dropped in again.

## 0.10.0 — 2026-12-10 — smaller files, a provider leaves, Meshy moves to v2

What moves for an existing user: every optimized file is smaller and its
bytes differ from 0.9.0's (same decoder, same measured fidelity), so a pinned
`sha256` of an earlier output will not match. `triposr` is no longer a model
you can ask for. `@glbforge/meshy` talks to Meshy's API v2, which changes a
few parameters and types (listed under Changed). Budget profiles and rule
packs are unchanged.

### Removed

- **TripoSR is gone from every surface that offered it.** fal.ai stopped
  hosting `fal-ai/triposr`: a submit now answers 404 `Application "triposr"
  not found`, so `glbforge gen --model triposr`, `ship --model triposr`, the
  MCP's `generate_image_to_3d` with `model: "triposr"` and the hosted Studio's
  "TripoSR — fastest" option could only fail. The model is removed from
  `FAL_MODELS` in `@glbforge/meshy`, from the CLI and MCP model lists (the
  MCP's input schema now accepts `hunyuan | trellis`), from the hosted
  worker's provider list and prices, and from the docs. The CLI says why when
  asked for it by name. Hunyuan3D-2 and TRELLIS are unchanged. `detectGenerator`
  still recognises a Tripo-family export: that is about files, not about what
  can be generated.

### Changed

- **The companion's gestures move like something alive, and a model can bring
  its own.** The procedural gestures used to shift the model as a block from
  its centre. They now turn and squash about its base, gather before they go,
  stretch in the air and squash where they land, and are chased through a
  spring so every stop overshoots and settles. Five new ones give each hook
  kind its own move: `cheer` when a session finishes (a hop with a full
  turn), `beckon` when it needs you, `slump` on an API failure, `perk` when
  one starts, `bow` when one closes (`/emote`, `companion_emote` and the
  embedded brain accept all ten). A model that has a clip named for a gesture
  plays it in place of the procedural move, for `/emote`, clicks, fidgets and
  hooks alike, and a clip named for a hook kind (`done`, `attention`, `error`,
  `info`, `bye`) plays for that kind: a rigged character waves an arm where a
  statue rocks. Fixed on the way: a one-shot clip now holds its last frame
  while idle fades back in, so a skinned model no longer flashes its bind
  pose for a quarter of a second after every reaction.
- **USDZ export says where the bytes went.** USDZ cannot carry WebP, so an
  optimized GLB's color maps grow back to PNG size on export: a 0.5 MB
  `.web.glb` with one 236 KB WebP map came out at 5.7 MB, 4.3 MB of it one
  lossless PNG, and nothing said so. `glbforge usdz` and `export_usdz` now
  report it in one line and name the option (`--jpeg` / `jpeg=true`, 1.9 MB
  for that asset) whenever PNG color maps that could be JPEG are at least a
  tenth of the package. `export_usdz` also returns `texture_bytes` (`source`,
  `packed`, `jpeg_eligible`); `toUsdz` returns the same as `textureBytes`.
  The exported bytes are unchanged, and the default stays lossless PNG.

- **The Studio offers its options for an SVG too.** A dropped SVG used to be
  forged on sight, so its forge options (layers, pillow, relief, material) and
  the generators could never be reached. It now opens the same panel a PNG
  does. Choosing a generator sends a PNG of the SVG — its own aspect ratio,
  1536 px on the longest side, transparent where the artwork is — because the
  generators take raster input; the forge still traces the SVG itself. "Try an
  example" still forges straight away.
- **The Studio's generator dropdown has a label**, and a hosted generation is
  named after the provider that made it (`trellis-01a2520e`), in "Your
  generations" and when imported. Every one used to be called `meshy-…`.

- **Meshy generation moves to Meshy API v2.** Meshy has announced that every
  v1 endpoint stops working on March 15, 2027. The hosted worker (now `r6`)
  and `@glbforge/meshy` create image-to-3D, remesh and retexture tasks under
  `/openapi/v2/`, read the balance from `/openapi/v2/balance`, and read every
  task through v2's single route, `/openapi/v2/tasks/{id}`. Meshy documents
  that route as serving ids created on v1; the worker also retries a 404 on
  the v1 route, so a generation in flight across the deploy still resolves.
  Refunds are unchanged: a `FAILED` or `CANCELED` task is paid back once.
  What differs for a caller of `@glbforge/meshy`:
  - v2 will not texture without a named texture model. The client and the
    worker send `texture_model: "meshy-7"` unless told otherwise; pass
    `texture_model` to choose another.
  - v2 generates GLB only unless `target_formats` asks for more (v1 produced
    every format), so `downloadModel(task, 'fbx')` needs
    `target_formats: ['glb', 'fbx']` on the create call.
  - `MeshyTask` keeps `model_urls`, `texture_urls` and `thumbnail_url` at the
    top level — the client lifts them out of v2's `output` — and gains
    `type`, `consumed_credits` and `expires_at`. Timestamps can be `null`.
  - Retexture parameters are renamed to v2's (`texture_prompt`,
    `texture_image_url`, `uv_mode`); the v1 names are still accepted and
    translated. `RemeshParams` loses `resize_height` and `origin_at`, and
    `ImageTo3DParams` loses `symmetry_mode`: v2 answers 400 to all three.
  - Not moved: `glbforge meshy text` and MCP `meshy_create_task` with
    `kind: "text-to-3d"` still use the two-step `mode: preview | refine`
    request, which Meshy retires on the same date.

- **The hosted API answers 502, not 500, when a provider will not take a
  generation**, and the message says the credits were not charged (they were
  already returned before 0.9.0; only the status and wording change). An
  empty or over-12 MB image is a 400.

- **`optimize` compresses geometry harder.** Meshopt compression moves from
  gltf-transform's `medium` level (plain quantization) to `high` (filtered —
  octahedral normals — which is what gltf-transform's own CLI and `gltfpack
  -cc` use). On the two Meshy fixtures, at unchanged triangle counts, the
  optimized file goes 952,880 → 648,644 bytes (−32%) and 3,429,356 →
  2,525,976 bytes (−26%). Fidelity measured on the written file against the
  source is unchanged — weakest-view SSIM 0.9796 → 0.9795 and 0.961 → 0.961
  — and the report card is identical. The output needs the same
  `EXT_meshopt_compression` decoder as before. Every optimized file's bytes
  change, so a pinned `sha256` of an earlier output will not match.

### Fixed

- **The verification renderer ignored `KHR_texture_transform`.** Tools that
  atlas or tile textures (gltfpack among them) rely on that extension to say
  which texel a UV samples, and a renderer that ignores it samples the wrong
  one — so the SSIM gate, thumbnails and `verify` could score a correct asset
  as ruined, or a wrong one as fine. The base-colour texture's offset,
  rotation and scale are now applied the way the glTF spec composes them.
  Pixels change only for assets that use the extension: none of the fixtures
  or committed assets do, and the two calibration fixtures measure the same
  SSIM before and after (0.9795 and 0.961, weakest view), so no profile
  moves.

## 0.9.0 — 2026-12-04 — measurements that mean what they say, motion, and a subject lift

Upgrade if you run the CLI or the MCP server on files you did not author:
0.8.0 could be made to read files outside an asset's folder (see Security).

What moves for an existing user: budget profiles are at `@3` (no cap changed;
the renderer's colour handling and the way instanced assets are counted did,
and `docs/BUDGETS.md` has both tables), `optimize` now finishes at the cap
instead of 10% over it, and a score is the same number on every surface. Six
packages release together from this version: `@glbforge/companion` is new.

### Security

- **A crafted `.gltf` or `.usda` could read files outside its own folder.**
  `loadScene()` resolved `buffers[].uri` / `images[].uri` and USD external
  asset paths against the asset's directory with no containment check, so a
  `../` or absolute URI pulled another file's bytes into the document, where
  they were recoverable through accessor values — shown through the bounding
  box `glbforge inspect --json` prints for a crafted file. Nearly every CLI
  command and MCP tool reads through that function. Resolved paths are now
  held to the asset's own directory, and anything that escapes is reported
  exactly like a missing file (`BUFFER_UNRESOLVED`, or an unresolved
  texture). Confirmed present in 0.8.0.

### Added

- **`inspect` says whether an asset moves.** `inspectScene` (CLI `inspect`,
  MCP `inspect`) reports `animation: { has_animation, clip_count,
  moving_clip_count, duration_seconds }`, a sentence in the summary and an
  `Animation` section in the CLI output — so a call straight after `animate`
  or a rig edit shows the clip landed, not just a node count. Skeletons,
  blend shapes and root motion stay `inspect_animation`'s job.
- **A report says which rules it did not run.** `AnalysisResult.skipped`
  lists every unevaluated rule, and the CLI, the Studio and the MCP envelope
  label a partial run beside its score. The topology pass is skippable for
  speed, and skipping it used to lift the score by 5 points per rule removed
  with nothing saying why.
- **A pinned profile says when a newer version exists.**
  `getProfile('mobile-hero@1')` pins a contract on purpose and was silent
  about it forever after. The CLI report prints `(v<n> available)` beside the
  pinned label, the MCP compact report carries `profileLatestVersion`, and
  core exports `latestProfileVersion(name)`.
- **`optimize` says its output needs a decoder.** Output is compressed with
  `EXT_meshopt_compression` unless you pass `--no-compress` / `compress:
  false`, and neither `<model-viewer>` nor a plain three.js `GLTFLoader`
  loads that until a decoder is wired in. The CLI prints the wiring for both
  after an optimize, `--json` and MCP `optimize_glb` carry it as `hint`, and
  core exports `MESHOPT_DECODER_HINT`.
- **`TRANSMISSION_DRAW_COST_UNCOUNTED`** (info, `analyze_performance`). A
  material using `KHR_materials_transmission` — the forge's `acrylic` preset
  — costs a real-time renderer an extra pass over the scene's opaque objects,
  which `draw_call_estimate` cannot count from this asset alone. The
  diagnostic names the materials and says the estimate leaves that out.
- **`glbforge scaffold` names the asset's mesh nodes.** The emitted
  `src/App.tsx` lists the named mesh nodes (the first 24, then a count of the
  rest) and shows how to reach one through the `nodes` / `materials` maps
  `useGLTF` already returns. Names come from the file, so they are written as
  escaped string literals: a node name cannot end the comment it sits in and
  become code in the generated project.
- **The Studio's first minute.** The whole window takes a drop and says so
  while you drag; "Try an example" forges the cube mark through the same path
  a dropped logo takes; and budget caps the in-browser optimizer has no lever
  for (GPU memory without a KTX2 encoder, draw calls below the number of
  distinct materials) are named before the click instead of after it.
- **The companion loads KTX2-textured GLBs**, which is what `optimize
  --ktx2` writes. Its renderer registers three.js's `KTX2Loader`; without it
  `GLTFLoader` threw before drawing anything.
- **`animate`: motion without a rig.** `glbforge animate model.web.glb`
  (MCP `animate`, core `animate()`) bakes a looping procedural clip — idle,
  bob, spin, sway, breathe, hop — as ordinary glTF animation channels on a
  pivot pair inserted at the base centre of the asset. Originals, skins and
  authored clips are untouched; re-running with the same clip name replaces
  the clip instead of stacking pivots; every curve is closed so looping never
  pops; amplitudes are fractions of the measured height, so the same input
  and settings give identical bytes on the CLI and the MCP. The reply states
  what was baked (rise in mm, yaw / tilt in degrees, scale change) and runs
  `inspect_animation` on the written file to confirm it moves.
- **USDZ carries node animation.** `toUsdz` bakes the first clip that moves a
  node as `xformOp:transform` time samples at 30 fps on every mesh Xform under
  it, so AR Quick Look plays an `animate` clip; the pure-TS USD reader turns
  the samples back into a moving clip. Previously "node animations without a
  skin are not exported".
- **Desktop companion** (`companion/`, standalone, not in the workspace
  lockfile): an Electron window — transparent, frameless, always on top,
  hidden from the Dock — renders a GLB with its clips, turns toward the cursor,
  hops when clicked, drags anywhere. A localhost HTTP surface
  (`/load /play /emote /say /move /snapshot /quit`) and an MCP bridge
  (`companion_*`, snapshot returned as an image block) let an agent use the
  model on screen as its face. macOS tested; nothing leaves 127.0.0.1.
- **The companion has a brain.** Double-click the window (or press `/`) and
  type: an embedded Claude agent on the Claude Agent SDK answers in the
  bubble, gestures, plays clips, can look at itself and inspect its own mesh
  with glbforge's tools — and has no shell or filesystem. It runs on the
  Claude CLI's login; when that is missing, `/state` says so with the fix and
  typed messages queue for an external brain instead of being lost. Any MCP
  client can be that brain: `companion_listen` hands it what the user typed
  (or an event a hook posted with `companion_event`), `companion_reply`
  answers. Every mutating call now returns the body's state after the call
  plus advisory notes; `/events` is the log of clicks, drags, messages,
  replies and tool calls. The window fidgets when ignored, leans into a
  drag, and shows a thinking indicator while the brain works.
- **`glbforge companion model.glb`** and **`npx -y @glbforge/companion`**:
  the companion is a published package with a `bin`; the CLI launches it
  from the checkout when built there and through npx otherwise, passes the
  glbforge MCP server so the character can inspect itself, and `--mcp`
  registers the bridge in `.mcp.json`. Six packages release together now.
- **Claude Code hooks: every session on the machine has a face.**
  `glbforge companion --hooks` (or `npx -y @glbforge/companion hooks install`)
  merges five hooks into `~/.claude/settings.json` — Stop, StopFailure,
  Notification, SessionStart, SessionEnd — that post to the window as body
  reactions: hop and quote the last line when a session finishes, wave when
  one is waiting on a permission, shake on an API failure. No brain turn, no
  cost, exits 0 in under 3 s with or without the companion running.
  Idempotent, backed up, `hooks remove` undoes it. `POST /event` and
  `companion_event` gained `react: body | brain` and a `kind`.
- **The brain got cheap.** One persistent Claude Code session (streaming
  input) instead of a process per message, and one lazy `inspect_self` tool
  instead of glbforge's whole 28-tool server in the prompt: the prefix every
  call re-reads went from 23,676 tokens to 6,821, a follow-up turn is ~1.5
  cents at list instead of ~9, and `/state` reports measured tokens per turn.
- **Random agent tasks** (`pnpm random-task`, `docs/agent-tasks/`): seeded
  draws of source × goal × constraint × twist, walked as an agent with a
  verdict per step. First walk: `2026-09-22-badge-companion.md`, T1–T7.
- **Auto-tune: the matte picks its own tolerance.** The one knob a lift has
  cannot be known in advance — too tight leaves background welded on, too
  loose eats the object, and where those meet depends entirely on the
  photograph. But `confidence` already falls off at both ends, so the knob can
  be swept and scored instead of guessed. `tuneMatte` walks an eight-rung
  ladder (12→64), keeps the best-scoring cut, ties going to the lower (more
  conservative) tolerance, and returns the whole ladder as the evidence behind
  the pick. Deterministic, and a few milliseconds at preview resolution.
  The Studio tunes on drop, so the slider opens at the right value with an
  "auto" tag and a "reset to auto" link once you move it; `--matte-tolerance
  auto` on the CLI prints the ladder it scored
  (`12:94% 18:99% 24:100% 30:100% …`); `matte_tolerance: "auto"` on
  `extrude_image`, and `matte_preview` tunes by default — an agent asking what
  an image looks like cut out is really asking what the best cut is. When
  every rung scores below the floor the reply stops suggesting the same knob
  and says so: crop closer, or generate instead of forging.


- **See the cut before forging it** — `--matte-preview <file.png>` (CLI),
  `matte_preview: true` on the MCP `extrude_image`, and a live redraw in the
  Studio under the "cut tolerance" slider. Choosing a tolerance previously
  meant forging, rendering, squinting at a 3D thumbnail, undoing and guessing
  again — and the thumbnail does not even show the thing being judged, which
  is *which pixels survived*. All three now answer that directly: the subject
  at full opacity, the removed background ghosted (`cutoutRgba`), with
  coverage, pieces, holes and confidence beside it. The preview decodes at the
  same 1024px ceiling the forge traces at, so it is the cut the forge would
  make and not a different one at a different scale; the Studio works at 256px
  so it can re-mask on every slider step. The MCP reply carries `nextActions`
  naming the tolerance to try next — higher when the background did not
  separate, lower when the cut ate into the object, or generation when the
  image is a scene rather than an object. `matte_tolerance` / `--matte-
  tolerance` expose the knob itself.
  `@glbforge/core` gained `./matte` and `./sniff` subpath exports so a browser
  can take the lift without pulling the pipeline into its main bundle — via
  the barrel it cost the Studio 128 kB gzip, via the subpath 4.5 kB.


- **Subject lifting: `--matte auto`, the forge's third mask mode** (`matte/border@2`). A
  photograph carries no alpha and no white ground, so the forge refuses it —
  correct, and a dead end for the most common thing anyone points a camera at.
  `core/src/extrude/matte.ts` takes the frame edge as the background, grows it inward through pixels of that colour, and calls what
  survives the subject: the idea behind a phone's "lift subject", done with
  plain connectivity rather than a segmentation model, so it adds no download,
  runs identically in Node and the browser, and stays byte-for-byte
  deterministic.

  Colour classifies each pixel and connectivity decides what to do about it,
  which is the part that matters: an enclosed region of *background colour*
  is a hole, so a mug keeps its handle, while an enclosed region of subject
  colour is subject. Small enclosed regions (a highlight, JPEG speckle) are
  filled so the tracer is not handed hundreds of contours; small disconnected
  pieces are dropped as debris and never refilled. Seeds are taken only from
  edge pixels that match the background, so an object running off the frame is
  not eaten from the outside in.

  A mask is an **inference**, and reports like one — coverage, pieces, holes,
  and a confidence built from edge uniformity x cut contrast x size sanity,
  with the reasons in plain language. Under 0.4 the forge refuses and says
  which of the three failed, instead of returning a blob. The MCP marks an
  accepted lift with a new `SUBJECT_LIFTED` diagnostic, so an agent chaining
  on the result knows the silhouette was inferred rather than read.

  Surfaces: `glbforge extrude --matte auto`, `matte` on the MCP
  `extrude_image`, and **✂ Lift subject and forge** in the Studio — offered
  exactly where the photographic refusal used to leave you stuck. Measured on
  a synthetic mug-on-a-desk: refused outright before, now one watertight shell
  of 3,584 triangles with the handle's hole intact, confidence 85%. Eleven
  tests freeze the behaviour (`core/test/matte.test.ts`), including hole vs
  speckle, debris vs a second real piece, a cropped subject, a shaded ground
  scoring lower than a flat one, and a textured scene being refused.


- **`ship --json`**: one document, not two — the route taken (`forge` /
  `generation` / `glb`), what the forge decided (intermediate path, triangles,
  layers, and the measured flatness that chose them), the output path,
  `passed`, and the full optimization report nested under `optimize`. The
  decision half is not recoverable from the optimize report, and parsing it
  out of prose was the only way to read it before. Progress lines on the
  generative routes go quiet under `--json` so stdout stays parseable.

### Changed

- **Budget profiles are at `@3`: triangles and draw calls are counted over
  the scene, not the mesh list.** Each mesh used to be counted once however
  many times the scene placed it, which is the opposite of what a renderer
  does: the Khronos chess set reported 573,952 triangles and ~15 draw calls
  while its 49 nodes draw 1,499,072 triangles in 49 calls, so it passed a cap
  it exceeded 2.6x. `uniqueTriangles` / `uniqueVertices` keep the mesh-list
  figures for the things that follow them (topology, file size). **No cap
  moved**; the profiles are republished with restated rationale. Table:
  `docs/BUDGETS.md`.
- **`optimize` finishes at the cap, and the fidelity floor wins.** The
  simplify ladder stopped at 1.1x the target, so `optimize --profile
  mobile-hero` ended 7% over the cap and handed back a
  `perf/triangle-budget` error telling you to simplify. It now targets the
  cap. Where the cap and the SSIM floor cannot both hold, the ladder measures
  fidelity while the previous rung can still be restored and backs off rather
  than crossing the floor, and a missed floor is attributed to the stage that
  spent it (geometry or textures).
- **`optimize` welds again after simplifying and after quantizing.**
  Collapsed vertices and the zero-area triangles between them survived into
  the output, and most of them are made by meshopt quantization snapping
  distinct floats onto the same int16, which no earlier weld could see. On the
  chess set: 944,100 vertices down to 114,500.
- **A texture re-encode has to be smaller to be kept.** Normal maps were
  encoded near-lossless, which on a detailed 2K map is larger than the source
  JPEG — one asset's texture payload grew from 18.1 MB to 24.2 MB while the
  command reported an optimization. They are encoded at quality 95, and any
  re-encode that comes out bigger than its source is discarded. With the two
  changes above, the same asset goes 41.0 MB → 10.8 MB where it used to
  manage 26.4 MB.
- **`optimize` bakes instanced placements into one primitive when the
  triangle budget has room.** That clears a draw-call overage `join()` could
  not touch, because dedup had already collapsed the copies into one mesh
  placed by many nodes. When the budget has no room the asset stays instanced
  and the suggestion names `EXT_mesh_gpu_instancing`.
- **MCP tools write their output files atomically.** Each write goes to a
  sibling temp file and is renamed over `out`, so a process killed mid-write
  leaves either the previous file or the new one, never a truncated file
  sitting where a caller's `existsSync(out)` says the job is done.
- **The fidelity verdict for KTX2 output says what was measured.** With
  `textureFormat: 'ktx2'` the textures are not decoded for the comparison, so
  the finding now reads "Geometry/shading SSIM … texture-encode quality was
  not measured" instead of "no visible loss by measurement".
- **The GPU-memory estimate prices KTX2 colour maps and normal maps
  separately.** `ktx2Compress` encodes colour maps as ETC1S and normal maps as
  UASTC, which transcode to roughly 4 and 8 bits per pixel, but `estimateVram`
  charged every KTX2 texture at the UASTC rate — overstating colour maps
  about twofold. A KTX2 asset's `textureVramTotal` is lower than 0.8.0
  reported for the same file, so it can pass a GPU-memory cap it used to
  miss. No cap or profile version moved.
- **`extrude` and `extrude_image` state their resolution ceiling.** SVG is
  rasterized at 300 dpi before tracing, but a PNG/JPEG/WebP traces at its own
  pixel size, so a curved silhouette under ~500 px across facets measurably;
  the descriptions now say to export raster art at 512 px or more.
- **`analyze()`'s topology pass is faster, with identical numbers.** The
  position and all-attribute welds use hashed open addressing instead of a
  string key per vertex, and edge incidence uses the radix-sorted pair pass
  `inspect` already had. `canonicalByPosition` got the same hash finalizer,
  which matters on quantized positions.
- **The test suite checks against outside references.** GLBForge's SSIM is
  compared with `ssim.js` (the Wang et al. reference), shipped bytes go
  through the official glTF validator, forge output through the Manifold
  geometry kernel, and the USD writers through Pixar's own reader — which CI
  now runs as its own workflow and fails rather than skips when the reader is
  missing. Tests also pin three things the SSIM gate cannot see, documented in
  `CLAUDE.md`: normal-map quality, metallic-roughness and emissive maps, and
  KTX2 texture quality.
- **What the project says about itself is generated or gated.** `pnpm
  docs:sync` writes the derivable parts (the profile tables in
  `docs/BUDGETS.md`, all of `site/budgets/`), and `pnpm docs:check` fails CI
  when the README, `site/llms.txt`, the landing page or the MCP README
  disagree with the code on tool count, CLI verbs, versions or profile and
  pack versions.
- **The public description now says what the tool is, not what it was.**
  `glbforge.dev`, `site/llms.txt`, the root and per-package READMEs, the npm
  `description` fields and `server.json` all described the 0.4-era product —
  analyze, optimize, scaffold a viewer — with no mention of `inspect`,
  `diff`, `ship`, USDZ, skinned assets, the open-model generators, or the
  other 19 MCP tools added since. An agent asked "what is glbforge.dev"
  answered from the conception, which is the one audience that cannot check.
  The landing page now leads with the two jobs (the agent's eyes during
  authoring, the gate before shipping), carries an *In the edit loop* section
  with real `inspect` / `diff` output, states that "no visible loss" is a
  measured SSIM, and ends with a **Where it is today** block: what ships, what
  is deliberately out of scope, and the known gaps (USD composition arcs are
  reported not resolved, LOD chains are not perceptually scored, no MCP
  progress streaming). `llms.txt` gains the same gap list, the `ship` entry,
  `inspect` / `diff` / `usage` commands, and an anchor to the branch rather
  than a stale "as of v0.6.x". Latency claims are re-measured end-to-end
  (~0.1 s for `inspect` on a 150k-triangle asset, ~0.8 s at 2M) instead of
  quoting the topology pass alone, and the KTX2 GPU-memory figure reads 4-8x on
  the public pages, matching `docs/BUDGETS.md` rather than the npm README's
  bare 4x.
- **Site and Studio palette moves from orange/amber to violet and blue.** One
  token swap (`--accent` `#7c5cff`, `--accent-2` `#63b3ff`, cooled greys, a
  blue-black ground) applied to all four static pages and
  `packages/studio/src/styles.css`, so the Studio build in `site/studio/` was
  regenerated (`pnpm --filter @glbforge/studio build:site`). Semantic colours
  are unchanged where they carry meaning: emerald for a pass, amber for a
  warning, red for a failure inside the Studio.
- `srgbToLinear` / `linearToSrgb` are published from `@glbforge/core`
  (`packages/core/src/color.ts`), replacing three private copies of the
  transfer function.
- **pnpm 12 and `pnpm/setup@v2`.** `pnpm/action-setup` is superseded by
  `pnpm/setup`, which installs pnpm and the runtime in one step, caches the
  store keyed on the lockfile, and runs the install itself: three workflow
  steps become two in `ci.yml` and one in `action-selftest.yml`. `release.yml` keeps
  `actions/setup-node` — npm OIDC trusted publishing needs the `.npmrc` its
  `registry-url` writes, which `pnpm/setup` does not produce. The install stays an explicit
    `pnpm install --frozen-lockfile` step: the released `v2` tag has no
    `require-lockfile` input (that one is on the action's default branch), and
    a plain install resolves from the registry when no lockfile is present.
  - `pnpm/setup@v2` installs pnpm 11+ only, so `packageManager` moves from
    `pnpm@10.15.1` to `pnpm@12.4.1`. `pnpm-lock.yaml` stays at
    `lockfileVersion: '9.0'` and the diff is purely additive (+158 lines of
    `configDependencies` / `packageManagerDependencies` metadata, 0 removed).
  - pnpm 12 turns ignored build scripts from a warning into an error, and
    keeps the decision in `pnpm-workspace.yaml` rather than `package.json`:
    `allowBuilds: { esbuild: false }` records what pnpm 10 already did
    silently. esbuild's binary comes from its `@esbuild/*` optional
    dependency, so nothing needs the script — the Studio's Vite build is
    unchanged.
  - **Upgrading locally takes one command.** pnpm 10's `packageManager`
    self-switch cannot bootstrap pnpm 11 or 12 on macOS arm64: it fetches
    `@pnpm/macos-arm64`, which stopped publishing at 11.26.0 and whose 11.x
    artifact is missing its binary (the failure mode `pnpm/setup@v2`'s release
    notes describe). pnpm 12 ships as `@pnpm/exe.darwin-arm64` instead. Install
    pnpm 11+ by any other route once — `npm install -g pnpm@12` — and the
    `packageManager` pin governs from there. CI is unaffected: `pnpm/setup`
    downloads the binary itself.
- **Every GitHub Action dependency moves to its Node 24 major.** The Node 20
  runtime is deprecated and the runner was already force-migrating these, so
  the versions now say what actually runs. Workflows: `actions/checkout@v7`,
  `actions/setup-node@v7`, `pnpm/action-setup@v6`. The **published action**
  (`action.yml`), which runs on consumers' runners: `actions/cache@v6`,
  `actions/upload-artifact@v7`, `actions/github-script@v9`,
  `peter-evans/create-pull-request@v8`.
  - **Self-hosted runners need Actions Runner 2.327.1 or later** to use the
    GLBForge action from this version on; GitHub-hosted runners already
    qualify. This is the only consumer-visible change — no input, output or
    behaviour moves.
  - Checked rather than assumed: `github-script@v9` breaks
    `require('@actions/github')` and scripts that redeclare `getOctokit`; our
    comment script uses neither (only `require('fs')`, `github.rest.*` and
    `context`). `setup-node@v5+` caches automatically when `packageManager`
    is set — ours already passes `cache: pnpm` explicitly and installs pnpm
    first. `checkout@v7` blocks fork checkout for `pull_request_target` /
    `workflow_run`, neither of which this repo uses.
  - `pnpm/action-setup` now points users at a successor action
    (`pnpm/setup`); staying on `action-setup` for now, that migration is its
    own change.

### Fixed

- **Skinned assets failed their own fidelity gate.** glTF ignores a skinned
  node's transform, so quantization bakes the dequantization scale into the
  skin's inverse bind matrices — and four call sites (the verify renderer,
  `inspect`'s bounds, the report's scale block, `animate`'s pivot) read
  positions through the node matrix and saw the raw quantization cube. A
  148,984-triangle rigged character already under budget came back as SSIM
  0.221 "visibly lossy", 2.00 m across and "origin not at base", while the
  file it had just written rendered correctly in three.js. It now measures
  SSIM 0.9995 and 0.43 × 1.57 × 0.35 m. Unskinned assets are byte-identical.
- **`topo/unwelded` counted vertices `weld()` would never merge.** It
  described its count as identical across all attributes while keying on
  position, UV and normal alone, so any asset with `TANGENT` read as mostly
  waste: the chess set showed 60% redundant where the truth is 438 vertices.
  It keys on every attribute now, which is what its own fix (weld) removes.
- **The same file scored differently depending on who asked.** `optimize`'s
  before/after cards used a different rule set from `analyze` and printed
  "35 → 35" for a pair that went 30 → 20. The Studio skipped topology on
  files over 40 MB but ran it from Re-analyze, so an asset scored 35 on drop
  and 30 a click later, and optimizing looked like it lowered the score.
  Every surface now evaluates the same rules on the same bytes, and a derived
  asset keeps the rule set its parent was scored with.
- **`nextActions` promised repairs `optimize_glb` has no step for.**
  `resolves` is machine-readable — an agent runs the action and branches on
  whether the rule cleared — and it listed every error on the card. On ten
  identical meshes over the draw-call cap, and on a 31-primitive rigged
  character, `optimize_glb` returned `ok` without moving the count and handed
  back the same promise about its own output. `perf/draw-calls` now reports
  `instancedNodes`, `skinnedPrimitives`, `joinFloor` and `joinable`, its
  suggestion names what would actually work, and the promise is withheld when
  the floor is over budget. An empty `nextActions` is the answer when nothing
  automated applies.
- **An explicit triangle target could be missed tenfold on a skinned mesh,
  silently.** Joint-boundary vertices are locked so a collapse cannot shear
  the rig, and no error tolerance crosses that floor. `OptimizeSummary.boundBy`
  gains `'locked'`, the steps say "stopped short of target" with both counts
  and the number of locked vertices, and the CLI prints it as a miss.
- **USDZ: a rigged character shipped one Skeleton per mesh.** Quantization
  clones the skin per mesh, and the exporter wrote a `Skeleton` and a copy of
  the `SkelAnimation` for each: 31 of each on one character, 12 MB from the
  optimized GLB against 8.5 MB from the unoptimized source. Skins that share
  joints and differ by one transform now fold onto one Skeleton, with the
  difference carried as each mesh's `geomBindTransform`. That file is 7.5 MB,
  and `UsdzResult.skeletons` reports the Skeletons actually written.
- **USDZ: a node clip on a rigged asset was dropped behind the wrong
  warning.** A skeleton claimed any clip that touched an ancestor of its
  joints, so the node-clip path never saw `animate`'s pivot clip. A skeleton
  now claims only motion between its own joints, and when a clip moves an
  ancestor of a skinned mesh the export says plainly that UsdSkel has no
  placement transform to carry it.
- **With `basisu` as the encoder, `--ktx2` wrote a file that was not KTX2.**
  `basisu` writes its native `.basis` container unless it is passed `-ktx2`,
  whatever extension the output path has, so the bytes failed the KTX2
  identifier check that three.js's `KTX2Loader`, Babylon and model-viewer all
  make — despite `image/ktx2` and `KHR_texture_basisu` being set correctly.
  The flag is passed now. The one test covering this had been skipping
  wherever no encoder was installed. The `toktx` path is unchanged.
- **`analyze()` called a texture it had just encoded to KTX2 undecodable.**
  Reading KTX2 dimensions depends on `KHRTextureBasisu.register()`, which
  normally runs as a side effect of reading a file through `NodeIO` /
  `WebIO`. A document compressed in memory and analyzed straight after never
  triggered it, so the report showed no dimensions and 0 GPU memory.
  `ktx2Compress` registers it itself.
- **`export_stl` could call a part watertight when the geometry it wrote was
  not.** Watertightness was measured per source mesh, so the seam between two
  layer meshes of a layered or pillowed extrusion never counted. It is
  measured on the merged, printed geometry now (`StlResult.topology`). The
  forge's generator note, the tool description, the README and `llms.txt` no
  longer say "watertight by construction" without qualification: a flat
  single-layer forge is edge-closed, a layered one can have that seam, and a
  beveled rim can self-intersect at a deeply concave corner, which no
  edge-count check can see.
- **The Studio at glbforge.dev/studio/ was a blank page for two days.** The
  committed site build was made without `--base=/studio/`, so the page asked
  for its bundle at a path that 404s. Underneath, a stale core build crashed
  the Inspector, and reports replayed from IndexedDB could crash it again on
  every load with no UI left to clear them. The site build is frozen by a
  test, and stored reports carry a schema stamp and are dropped on mismatch.
- **Eight CLI commands answered a malformed GLB with a bare `TypeError`.**
  `Cannot read properties of undefined (reading 'buffer')`, with no file
  name. They now report `<file> could not be parsed as glb: <reason>`, the
  framing `inspect` and `diff` already used.
- **A relative path given to the MCP server failed without saying where it
  looked.** It resolves against the server process's own working directory,
  which a host rarely pins to the project. The error now carries the resolved
  path and the cwd.
- **One `NaN` vertex component gave `inspect` a `NaN` centroid beside a clean
  bounding box.** A vertex with any non-finite component is left out of the
  extent entirely, so every field it feeds is finite or null.
- **`extrude --json --matte` printed the per-pixel alpha channel**, turning a
  15 KB result into megabytes of `"0": 0, "1": 0, …`. The matte summary is
  printed; the mask is not.
- **`glbforge scaffold`'s viewer failed its own `build`, and its install
  step could install nothing.** The emitted app imported three's `KTX2Loader`
  where drei's loader wants `three-stdlib`'s, which type-checks under `vite
  build` and fails `tsc -b`. And inside an existing pnpm workspace a plain
  `pnpm install` resolved to the outer workspace and exited 0 having
  installed nothing; the printed next step is now `pnpm install
  --ignore-workspace`.
- `inspect_animation` called a closed-loop bob "root motion" and advised
  stripping it. Root motion now means net travel: the root ends the clip more
  than 1 mm from where it started, and the message carries the distance.
- Clip ranges were reported with float32 noise (`1.2000000476837158`); the
  IR rounds key-time ranges to microseconds.
- **A texture that could not be decoded killed the tools that explain
  assets.** `ImageUtils.getSize` reads a DataView straight off an image
  header, so a truncated or corrupt embedded PNG threw `Offset is outside the
  bounds of the DataView` — and nothing caught it. That escaped from
  `analyze_glb` *and* from `validate`, naming no file, no texture and no
  reason, from the two tools whose whole job is saying why an asset is broken.
  All three glTF/USD read paths now go through one guarded `imageSize`, and
  bytes-present-but-unreadable is reported as the new `TEXTURE_UNDECODABLE`
  error, naming the texture, its mime type and its byte count. `validate`
  still says the file `opens` — the container parses; one texture is broken,
  and those are different claims — while marking it not AR Quick Look
  compatible. A format we simply cannot measure is not reported as damage.

- **`UV_MISSING` called our own optimizer's output a defect.** `prune` folds a
  single-colour base-color texture into the material factor and drops the UV
  set that existed only to sample it — free, and measured at SSIM 0.9998 on a
  forged logo. The linter then warned that the asset "cannot be textured
  as-is" and advised running a texture stage or unwrapping in a DCC: undoing a
  lossless win to fix a non-problem, with a warning counted against the score
  that gates CI. Missing UVs are only a defect when something wants to read
  them, so the rule asks the material now — **error** when it samples a
  texture it cannot apply (that really does render wrong, and used to be a
  mere warning), **warning** when there is no material yet (a pre-texture
  export, unchanged), **information** when the colour is a flat factor and
  nothing reads UVs at all. Folding a texture into a factor was also the one
  thing the pipeline did to an asset without reporting a code for it; it now
  says so with `TEXTURES_FOLDED`, naming the UV set that went with it.

- **`matte_preview` never worked over MCP.** The preview deliberately returns a
  different shape from a forge — it writes no file, so it has no `out`, no
  `diff` and nothing to validate — but the tool's output schema described only
  the forge. Every preview call failed structured-output validation, so the
  feature could not be reached by any client that checks.

- **A matte forge shipped the mask itself.** `stats.matte` carries one alpha
  byte per traced pixel: a quarter of a million numbers at the default trace
  size, ~1.5 MB of JSON per call, burying the answer and an agent's context
  under a silhouette it cannot read. The numbers that decide anything travel;
  the pixels stay home, and `matte_preview` already returns the mask as a
  picture. A forge reply is 4 KB now. The forged bytes are unchanged.

- **A hairline became the heaviest thing in the mesh.** A stroke narrower than
  the simplify tolerance collapses both halves of its split contour to their
  own endpoints, and the fallback answered that by keeping the raw per-pixel
  contour — abandoning simplification for exactly the mark that needed it. A
  1px line came back at 13,108 triangles and 788 KB where the same line 2px
  wide came back at 12 and 3 KB, and it was not even monotonic in the knob:
  `simplify` 0.5 gave 12, while 1.2, 3 and 10 all gave 13,108. The tolerance
  now backs off by halving until the loop survives. `simplify: 0` still means
  what it says.

- **A mistyped colour was written into the file as `null`.** The CLI and the
  MCP server each padded a hex string to six digits and ran `parseInt` over
  the pieces, which rejected nothing: `color: "zzz"` became `NaN` and reached
  the GLB as `baseColorFactor: [null, null, 0, 1]`, which no strict loader
  will open and which our own `post_validation` passed. The same padding read
  `#abc` as `#abc000` rather than the `#aabbcc` every other tool means by it.
  One strict parser in core now, refusing what it cannot read.

- **The forge's refusals pointed at the paid path before the free one.** Both
  refusals — full-bleed canvas, too many contours — recommended a generative
  model and offered only `mode`/`threshold` locally. Neither mentioned matte,
  which is the actual answer for the most common input that lands there: an
  object on a plain background. Measured on a JPEG of a disc on a flat ground,
  the default call refuses and recommends generation, while `matte: "auto"`
  forges it at 100% confidence in half a second, for nothing.

- **A missing output directory cost a whole pipeline run.** Every mutating MCP
  tool writes its `out` last, so `out` pointing into a folder that did not
  exist yet — exactly what "optimize it and save it to `public/`" produces —
  raised a bare `ENOENT` *after* the work was done: 40 seconds of optimizing a
  77 MB, 2M-triangle asset thrown away to learn the path was wrong, reported
  as a generic `TOOL_ERROR`. Output paths are now settled up front, before
  anything is read or rendered: the directory is created (the tool owns the
  path it was handed), and what a `mkdir` cannot fix — an `out` that is itself
  a directory, a file standing where a directory should be, a parent this
  process cannot write — fails in milliseconds with the new
  `OUTPUT_NOT_WRITABLE` code and the path it could not use. `dry_run` writes
  nothing and so creates nothing. Covers `optimize_glb` (and its `lods`
  siblings), `ship_asset`, `extrude_image`, `export_stl`, `export_usdz`,
  `meshy_download`, `generation_status`, `render` and `render_preview`.

- **The shadow rule could eat the whole subject** (`matte/border@2`, found in
  testing before release). A neutral object *darker* than a neutral ground is
  chromatically identical to a shadow of that ground — a grey laptop on a
  white desk — so the shadow arm absorbed it entirely and the lift returned
  nothing. Nothing local distinguishes the two cases, but the outcome does: a
  shadow is part of the scene around an object, so removing it should cost a
  fraction of the object and never most of it. The lift now builds both cuts
  and keeps the shadow-aware one only while it leaves at least 30% of what the
  strict cut kept, saying so in its notes when it falls back. Both floods are
  O(pixels), so the second pass is cheap.


- **The Studio asked for four colour layers on everything.** `ship` learned in
  this same release that k-means returns four clusters whether or not the
  artwork has four colours — a gradient becomes stacked slabs with noisy
  contours — and started passing `layers: 'auto'`. The Studio was still
  hardcoding 4, so "layered colors" (on by default) failed or produced junk on
  exactly the images people drop most: photos and gradients. It now passes
  `'auto'` like everything else, and the Inspector shows the measurement
  behind the decision: a gradient star reports *"1 layer — not flat-coloured:
  its 4 dominant colours cover only 43%"* and forges at 220 triangles, while a
  genuinely flat emblem still layers.
- **A cast shadow was welded onto the subject it came from** (`matte/border@2`).
  RGB distance cannot tell a shadow from an object: it is the ground's own
  colour with the light taken away, it touches the subject, and the flood
  therefore stopped at it and kept it. Background matching is now
  chromaticity-based as well — a pixel also counts as background when it is
  chromatically close to a reference *and darker than it*, down to 45% of its
  brightness. The one-sidedness is the point: darker-and-same-hue is a shadow,
  brighter-and-same-hue is a white mug on a grey desk, which must stay. A 3x3
  majority filter (2 passes) then smooths the mask before anything is traced,
  because JPEG ringing along an edge otherwise becomes hundreds of tiny
  contours. Measured on a mug with a cast shadow: the shadow is background,
  the handle's hole survives, and the rim traces to 872 triangles instead of a
  frayed several thousand. The version moves to @2 because the pixels it
  produces are part of the deterministic output; @1 shipped hours earlier and
  was never pinnable.
- **The Studio could not say why a forge did what it did.** Assets made by the
  forge now carry a note the Inspector renders: which mask produced the
  silhouette, and for a lifted one its confidence, coverage, pieces, holes and
  the reasons behind the score — with a "cut tolerance" slider beside the lift
  button to act on it. The note lives on the asset record, not on the call's
  return value, because the UI re-fetches by id after every run.


- **"Invalid glTF 2.0 binary" on an image the picker mislabelled.** Ingest
  routed on the filename and the MIME type, and on a phone both are routinely
  wrong or absent — a picker can hand over `image` with no extension and an
  empty `type`. Anything the name and type failed to identify fell through to
  the GLB branch and died in the glTF parser, which was answering the wrong
  question truthfully. The bytes are now the authority (`sniffFileKind` in
  `@glbforge/core`: glTF, PNG, JPEG, WebP, GIF, BMP, TIFF, HEIC/HEIF, AVIF,
  SVG, USDZ/USDC/USDA by magic number, including the ISO-BMFF `ftyp` brand an
  iPhone photo carries), with name and type kept only as the fallback for a
  format the sniffer does not know. A file that is neither is now named for
  what it is — or, when nothing matches, reported with its leading bytes
  instead of a parser error. Re-encoding decisions follow the sniffed kind
  too, so a PNG typed `application/octet-stream` is no longer needlessly
  transcoded.


- **USDZ export on an iPhone landed in Downloads instead of opening in AR.**
  The iOS button said "open in AR Quick Look" but ran the same
  `<a download>` as every other export, so the file went to the downloads
  list and AR was a second, manual tap away. Safari opens AR Quick Look in
  place when the click lands on an `<a rel="ar">` whose only child is an
  `<img>` — the img is load-bearing, and a `download` attribute suppresses
  the whole behaviour. iOS now takes that path — and gets a second button,
  because AR is the *view* path, not the save path: Quick Look's share
  button re-shares the URL it was opened with, and a blob URL has no file
  behind it, so the only thing that leaves the AR view is a dead link.
  `viewUsdzInAr` opens it, `downloadUsdz` keeps it (Files › Downloads on
  iOS, a plain download elsewhere), and one cached build serves both, since
  exporting a textured USDZ in the browser takes seconds and tapping both is
  the expected sequence.
- **…and the save then failed on iOS, because a click is not the download.**
  Safari answers a download click with a confirmation sheet and fetches the
  href only when the user taps Download — easily a minute later. The helper
  revoked its object URL 5 seconds after the click, so the file was gone
  before the tap and the download died with nothing to explain it. Desktop
  browsers start immediately and never saw it. Object URLs are now retained
  for ten minutes, and the anchor is attached to the document before the
  click, which some iOS versions require.
- **A photo that filled the frame dead-ended in the Studio.** The forge
  traces a silhouette, so core refuses a full-bleed image — correctly, and
  in CLI terms: "pass an explicit --mode/--threshold". Inside a browser that
  is no help, and the phone case makes it common, since most of what a camera
  roll holds is photographs. The CLI's `ship` answers the same refusal by
  routing to a generator; the Studio cannot do that silently because
  generation spends credits, so it now offers instead: the choice panel comes
  back with the reason, Generate true 3D becomes the primary button, and the
  message is written for the UI. Where no generator is configured (pure local
  mode) neither the button nor the advice appears — it says to use artwork
  with a clear background instead.
- **…and then could not forge a photo from one.** Removing `accept` fixed the
  picker but changed what iOS hands over: with no filter to transcode for, a
  camera-roll pick arrives as the original `IMG_1234.HEIC`. The rail routed
  images by filename extension alone, so a HEIC fell through to the GLB
  branch and died on "Invalid glTF 2.0 binary" — the forge path was
  unreachable from an iPhone's photo library. Routing now asks the OS
  (`file.type`) and keeps the extension list as a fallback for providers that
  send no type, and anything outside png/jpeg/webp/svg is re-encoded to PNG
  once at the door (`normalizeImage`) so both the forge and the generators
  get something they can read.
- **The Studio could not take a GLB from a phone.** The drop zone's file input
  carried `accept=".glb,.png,…"`, and iOS and Android filter the picker by the
  UTI/MIME each extension maps to — `.glb` maps to nothing, so every GLB in
  Files rendered greyed out and untappable. There is no drag-and-drop on a
  phone either, so the tap-to-browse path was the only one, and it was the
  broken one. `accept` is now omitted on touch devices (kept on desktop, where
  filtering costs nothing) and the drop zone reads "Tap to choose" rather than
  "Drop a GLB" when there is nothing to drop with.
- **Exports were named `<asset>.web.stl`.** `.web` / `.forge` / `.gen` /
  `.lodN` are GLBForge's markers on a *GLB*; they say nothing about an STL or a
  USDZ, and they leave a second dot before the extension, which iOS Files and
  most mail clients read as a double extension. `downloadGlb` already worked
  around this on its own; the rule is now one `derivedName()` helper used by
  all three, so `cat.web.glb` exports as `cat-web.stl` / `cat-web.usdz` /
  `cat-web.glb`, and `cat.web.lod1.glb` as `cat-web-lod1.glb`.

- **Forged assets no longer fail the perceptual gate on a texture artifact.**
  `extrude` projects the source artwork as an OPAQUE base-color texture, but
  artwork with a transparent background carries no colour outside its
  silhouette — those texels decode to `(0,0,0,0)`. The wall and bevel UVs
  sample exactly that 1-2 px antialiased boundary, and `optimize`'s WebP
  pass both rings across the hard art/void discontinuity and discards the
  RGB of fully transparent texels (libwebp cleans them to compress the alpha
  plane). A 1 px texture error became a stippled band along the whole rim:
  a 70 mm beveled enamel badge measured 92.3% min SSIM against the 94%
  floor, 86.6% flat and 86.7% with a pillow, while the same asset scored
  99.7% with `--no-textures`.
  The forge now pads the artwork's colour out past the silhouette (nearest
  fully opaque texel, exact EDT) and flattens the projection to opaque
  before embedding it — `flattenProjection` in `core/src/extrude/bleed.ts`,
  shared by the CLI/MCP path and the Studio. The same badge now measures
  99.8-99.9% min SSIM, and the optimized asset is *smaller*, because a
  padded exterior costs the encoder almost nothing where the discontinuity
  cost it a lot (18.3 KB → 9.3 KB beveled, 16.1 KB → 7.1 KB flat).
  Forge geometry is byte-identical — positions, normals, UVs and indices all
  hash the same before and after, so the frozen dogfood table does not move:
  28 forge builds (4 source images x plain / bevel / layered / neon-3 /
  plush-4 / pillow / emboss), each linted under `authoring@1` as forged and
  again after a `mobile-hero` pass, produce identical rule sets and identical
  geometry hashes on both sides. The six `guardian.*` / `veiled-guardian.*`
  rows — the only rows whose source is checked in — were rebuilt from
  `fixtures/veiled-guardian-tex4k.glb` and still read exactly as frozen
  (152 non-manifold edges, 32 degenerate, one shell; lod1 39,952 tris, lod2
  9,970).
  One second-order effect, on single-colour artwork only: the flattened
  projection is a solid texture, so `prune()` now folds it into
  `baseColorFactor` (sRGB-correct) and drops the texture and its UV set.
  `assets/sample-ring.glb` is regenerated (`extrude assets/ci-ring.png
  --bevel 0.01`); its geometry hash, 2,048 triangles and watertight topology
  are unchanged, the embedded PNG shrinks 694 B -> 524 B.
- **`ship` no longer overwrites `<input>.glb`.** The forge route wrote its
  intermediate to the input's name with a `.glb` extension, so
  `glbforge ship logo.png` silently replaced a `logo.glb` the user had
  authored. Intermediates now use GLBForge's own namespace — `*.forge.glb`
  for the forge route, `*.gen.glb` for the generative ones (both skipped by
  `audit` and `watch`, like `*.web.glb`) — and the final output is named for
  the input on every route.
- **`ship` stops slicing gradients into stacked slabs.** It forged every image
  with a hardcoded `layers: 4`, and k-means returns four clusters whether or
  not the artwork has four colours: a gradient logo became four layers with
  noisy contours (190k triangles from a five-point star, 5.3 MB, simplified
  back to the budget and then failing the SSIM gate at 82.5%). `layers: 'auto'`
  (new; also `glbforge extrude --layers auto`) measures the artwork first —
  coarse colour histogram of the solid pixels, layered only when a few flat
  colours cover ≥85% of it — and reports the decision. That star now forges
  as one shell at 2,760 triangles; a genuinely flat three-colour emblem still
  layers.
- **Relief subdivision has a ceiling** (`maxReliefTriangles`, asset-wide across
  layers and caps). Pillow/emboss caps subdivide uniformly 4:1, which cost a
  three-colour emblem 247,376 triangles through `ship`; it forges at 22,144 now
  with the same measured fidelity (SSIM 96.8%, weakest view 94.5% vs 94.6%).
  `extrude`'s own defaults are unchanged.
- **`optimize` no longer reports a fidelity failure as "still over budget".**
  The perceptual floor is not a budget row: when every cap passes and only
  `fidelity/perceptual` fails, the verdict now reads "within <profile> budget,
  but visibly lossy" (`analyze` on the same file said `100/100 ✓ ship it`).
- **A closed stdout no longer crashes the CLI.** `glbforge ship x.png | head -1`
  died with an unhandled `EPIPE` and a stack trace — a crash report for
  something the user asked for. Both output streams now swallow `EPIPE`, and
  deliberately do *not* call `process.exit(0)` the way the common idiom does:
  this CLI's exit code is its contract, so a budget or expectation failure
  piped into `head` still exits 1 rather than being laundered into success.
- **`diff/origin-moved` stopped calling a relabel a regression.** An origin
  landmark is a classification, and adding vertices can move the vertex
  centroid onto the origin with nothing moving at all — the rule then warned
  "The geometry moved 0.00 mm". A landmark change with no displacement is now
  reported at info, stating what was measured; a real shift beyond
  `originTolerance` still warns. `origin.moved` in the report is displacement,
  not "the rule fired".
- **Perceptual verification scored base color across two transfer curves.**
  The software renderer sampled base-color *textures* as if their bytes were
  already linear, while `baseColorFactor` is stored and used as linear. Any
  surface that moved between those two slots was compared against itself
  through two different curves — and the pipeline moves colour between them
  on its own: `prune()` folds a base-color texture that is one solid colour
  into the factor and drops the image. That asset is correct and smaller, but
  `optimize` reported visible loss and failed the budget. Isolated, the fold
  scored 0.9045; it now scores 1.0000.

  The renderer now decodes texels through sRGB, composes `factor * texture`
  the way glTF defines it (it previously let the texture replace a non-white
  factor entirely), shades in linear light, resolves supersamples in linear
  light, and sRGB-encodes the output — so rendered previews and dataset pairs
  are display-referred too, not just internally consistent.

  This moves every SSIM the tool reports, which is why `verifyRig()` is
  documented as frozen. The floors were re-derived rather than assumed: on
  the Meshy 7 fixture the mobile-hero budget pass goes 0.9594 → 0.9637 (4K
  textures) and the 40k counter-example 0.8999 → 0.9132, so 0.94 still sits
  between them. **No cap changed**, but all three profiles are republished as
  `@2` so the rationale text matches the measurement and `@1` keeps meaning
  what CI recorded before this release. Full table: `docs/BUDGETS.md`.
- Nearest-neighbour, mip-free texture sampling is now documented as a
  deliberate determinism trade-off (`sampleTexel` in
  `packages/core/src/harness/render.ts`) rather than an accident: the
  renderer is blind to minification aliasing a viewer would show, blunted by
  the decoder's 512px downscale and 2x supersampling.

## 0.8.0 — 2026-09-11 — inspect: the after-every-edit read for agents

For agents editing assets in a loop. Rule ids and packs: `docs/error-codes.md`
(the `rule` column). Schemas: `schemas/inspect.*.json`, `schemas/diff.*.json`.

### Added

- **`inspect`** (CLI `glbforge inspect <file>`, MCP `inspect`, read-only):
  one pass over a GLB / glTF / USDZ / USDA / USDC that returns measured facts
  and findings, with a one-paragraph summary an agent reads first. Facts:
  shells and watertightness per mesh and scene, bounds in metres, up axis
  with its source, front always `unknown`, origin landmark
  (base-center | center | centroid | elsewhere) with the translation that
  puts it at the base centre, and hierarchy (unapplied transforms with
  rotation angle, non-uniform scale, mirrored nodes). Flags:
  `--profile authoring|<budget>[@N]`, `--packs`, `--no-topology` (rules
  reported as skipped, never silently absent), `--strict` (exit 1 on
  warnings), `--json` (report + `duration_ms`). ~100 ms of inspection on
  the 150k-triangle hero. `inspect_geometry` and `inspect_all` now point
  the edit loop at `inspect`.
- **Rule packs**: findings carry versioned slash ids (`topo/open-edges`,
  pack `core-geometry@1`) as the public API; the SCREAMING codes stay as
  aliases (`rule` column in `docs/error-codes.md`). Messages state measured
  counts only; every `likely_cause` carries its own confidence. Severity is
  the profile's call: pack defaults, overridden by the web budgets (topology
  is informational there) or the new `authoring@1` rule profile; findings
  keep `default_severity` visible.
  - `core-geometry@1`: `topo/open-edges` (with boundary-loop count),
    `non-manifold`, `floating-fragments`, `shells`, `degenerate`. Causes
    attribute optimizer provenance (meshopt + quantization signature, stated
    as a proxy) when present.
  - `core-scene@1`: `origin/outside-bounds`, `origin/not-at-base` (with the
    exact fixing translation), `xform/unapplied` (quantized meshes exempt —
    their node transform is the `KHR_mesh_quantization` encoding),
    `xform/mirrored`, `xform/non-uniform-scale`, `scale/too-small`,
    `scale/too-large`. Params: `originTolerance`, `smallScale`, `largeScale`.
- **`intent@1` / `--expect`**: a free-text or structured expectation
  ("chair, Z-up, meters, single-shell, 0.4-1.2m tall, front -Y, watertight,
  origin base") turns inspect into a contract. Measured checks fail as
  errors (`intent/shells`, `watertight`, `size`, `origin`, `units`);
  `intent/category-scale` is a heuristic warning from a size table with a
  stated confidence; `intent/up-axis` is informational on glTF (Y-up by
  definition) and a warning on USD; `front` is recorded as declared, never
  verified; unparsed tokens are reported. CLI `-e/--expect` (violations
  exit 1); MCP `inspect` takes `expect` as a string or object.
- **`diff@1`** (CLI `glbforge diff <before> <after>`, MCP `diff`, read-only):
  what changed since the last edit and what it broke. Regressions at
  warning, neutral changes at info: `diff/watertight-lost`,
  `open-edges-introduced`, `non-manifold-introduced`, `shells-changed`,
  `origin-moved`, `transform-changed` (dequantization excluded),
  `size-changed` with per-part axis wording, `triangles-changed`,
  `meshes-removed` / `added`, `topology-improved`, and opt-in
  `visual-changed` (`--visual`: front / side / top / iso SSIM with cameras
  fixed to the BEFORE framing). Meshes pair by prim path, then by unique
  name across renumbered nodes. MCP `diff` returns both sha256s as
  `lineage`. Flags: `--visual`, `--size`, `--no-topology`, `--strict`,
  `--json`.
- **Usage counter** (`glbforge usage`): local, opt-in, never networked.
  Off until `GLBFORGE_USAGE=1` or `{ "usage": true }` in
  `$GLBFORGE_CONFIG_DIR` / `~/.config/glbforge/config.json`; JSONL log; a
  failed write never reaches the tool. Every MCP tool call and the CLI
  `inspect` / `diff` / `analyze` commands record; invocations are keyed
  by lineage (same session + path, same path within 2 h, diff edges,
  explicit `--lineage` / `lineage` on inspect and diff), not by file hash,
  so a report says how many reads an asset took to finish. `capabilities`
  reports usage state and file. `--enable` / `--disable` / `--clear` /
  `--since` / `--threshold` / `--json`.

### Changed

- MCP tool count is 27 (`inspect`, `diff` added; every read-only tool is
  annotated). `schemas/` gains `inspect.*`, `diff.*`, `RuleFindingSchema`
  and `ExpectationSchema`; all `$id`s move to 0.8.0.
- `PIVOT_NOT_AT_BASE`, `SCALE_TOO_SMALL` / `SCALE_TOO_LARGE` now name their
  rule ids; new alias codes `ORIGIN_OUTSIDE_BOUNDS`, `XFORM_UNAPPLIED`,
  `XFORM_MIRRORED`, `XFORM_NON_UNIFORM_SCALE`.
- Layered forge output (`--layers N`) bakes each layer's z offset into its
  vertices; every layer node is now identity (previously a node translation,
  which `xform/unapplied` flags). Single-layer output is byte-identical.
- Welded topology (`inspect/topology.ts`) uses radix-sorted edge pairs and
  union-find shells: identical numbers, 2M-triangle fixture 1.4 s → 0.36 s.
- Dogfood policy (`test/packs.test.ts`): the finding set of every
  `examples/*.glb` under `authoring@1` is frozen; the pipeline is not exempt
  from the linter and a rule never softens to accommodate it. With the forge
  winding fix below, no known case remains where the linter and the
  pipeline's own shipping output disagree on geometry.

### Fixed

- **Forge extruder: triangle winding now agrees with the authored normals on
  every face.** Walls and bevel strips were wound toward the interior (the
  image-y flip in `pushVert` was applied to positions but not to the ring
  order), so single-sided viewers culled the near walls and showed the far
  walls' inner faces instead; `inspect` flagged every forge asset with
  `NORMALS_INVERTED`. Displaced (pillow / emboss) caps were also re-tessellated:
  earcut's tangential slivers are flipped toward Delaunay before and after each
  subdivision round, so the height field is sampled by well-shaped triangles.
  Forge output is still watertight and byte-deterministic; pillow/emboss
  vertex positions and triangle counts change (better-shaped caps), so
  re-render any pixel baselines built on them.
- Regenerated with the fixed extruder: `assets/sample-ring.glb` (the Action
  self-test asset; `--bevel 0.01` at current defaults), the landing-page
  showcase models `site/models/plush.glb` and `neon.glb`, and the Studio
  bundle under `site/studio`. The local forge examples were rebuilt the same
  way; the dogfood table's three bevel rows now read `open-edges non-manifold`,
  which the pre-fix extruder produces identically at those settings (bevel
  inset clamping on dense contours), so that is a tracked bevel limitation,
  not a winding regression.

## 0.7.0 — 2026-09-11 — agent-oriented feedback for MCP consumers

For agents driving the `@glbforge/mcp` server. Full spec background:
`docs/agent-feedback-gap-analysis.md`. Codes: `docs/error-codes.md`.
Schemas: `schemas/`.

### Changed (response shape — read this if you parse tool output)

- **Every tool now answers with one envelope**:
  `{ ok, summary, duration_ms, errors[], data }`. What a tool returned
  before is under `data`, field for field unchanged. `ok` is false only when
  the tool could not run (bad path, unreadable file, provider failure); an
  asset with problems is `ok: true` with the problems in `errors`.
- **`errors[]` is the diagnostic list, all severities**:
  `{ code, severity: error|warning|info, prim_path, property?, message, suggested_fix?, data? }`.
  Codes are enumerable and stable (see `docs/error-codes.md`); branch on
  them, not on messages. `prim_path` is the USD prim path, or for glTF
  `/Asset/<Node>_<i>/Prim_<j>`, `/Asset/Materials/<Name>_<i>`,
  `/Asset/Textures/<Name>_<i>`, `/Asset/Skel_<i>`, `/Asset/Animations/<Name>_<i>`
  (indices are also given as fields).
- `analyze_glb` / `inspect_report` / `optimize_glb` / `ship_asset` findings are
  mapped onto codes (`perf/triangle-budget` → `TRIANGLE_BUDGET_EXCEEDED`, …)
  with the worst offender's path.
- Every tool advertises an MCP `outputSchema`; the same schemas are published
  as `schemas/<tool>.output.json` (+ `<tool>.input.json`, `envelope.json`,
  `diagnostic.json`, `index.json`), regenerated by the MCP build.
- Tool names and input schemas are unchanged; inputs were only added.

### Added

- `validate(path, profile?, mode=quick|full)` — GLB, glTF, USDZ, USDA, USDC:
  opens, format, `usdz_spec_compliant` + violations (stored entries, 64-byte
  alignment, allowed types, layer first), `default_prim`, `up_axis`,
  `meters_per_unit`, `layer_stack` (declared arcs — not composed),
  `schema_errors`, `arkit_compatible` + `arkit_issues`. Quick mode is well
  under a second on a 50k-triangle asset (measured in the test suite); full
  mode adds `analyze_performance` and a front render.
- `inspect_geometry` — per mesh: counts, `is_manifold`, degenerate faces,
  `normals: authored|missing`, `inverted_normal_face_count`, UV sets with
  `out_of_range`, world bounds in metres; scene bounds, pivot, `pivot_at_base`,
  `scale_warnings` (thresholds configurable).
- `inspect_animation` — clips, `animated_prims`, skeletons (joints, bound
  meshes, max influences, unbound vertices), blend shapes with `is_driven`,
  root motion. Codes `SKELETON_UNBOUND`, `MESH_NOT_DEFORMING`,
  `BLENDSHAPE_UNDRIVEN`, `ANIMATION_ZERO_LENGTH`, `ANIMATION_NO_MOTION`.
- `inspect_materials` — materials + bindings, `unbound_meshes`, textures
  (resolved, resolution, format, bytes, channel, color space, users, memory),
  `missing_textures`, NPOT / oversized. Codes `TEXTURE_UNRESOLVED`,
  `MATERIAL_UNBOUND`, `MESH_NO_MATERIAL`, `TEXTURE_OVERSIZED`, `TEXTURE_NPOT`.
- `analyze_performance(path, profile=ios_ar|visionos|web|<budget>, custom_limits?)`
  — totals, GPU memory estimate, prim count, scene depth,
  `instancing_candidates`, `budget_check` with `worst_offender_prim_path`
  per overage. Profiles documented in `docs/performance-profiles.md`.
- `render(path, view=front|turntable|custom|thumbnail, time|frame, camera, size, angles)`
  — any supported format, optionally posed at an animation time; returns the
  camera(s) used. Turntable is one contact sheet of N angles (default 8).
- `render_animation_strip(path, frames|times, view, include_clip)` — contact
  sheet of stills; `include_clip` writes an animated GIF (no mp4 encoder in
  this stack — reported as `CLIP_FORMAT_UNSUPPORTED`).
- `inspect_all(path, profile?)` — all of the above merged, errors deduplicated.
- Mutating tools (`optimize_glb`, `ship_asset`, `extrude_image`, `export_stl`,
  `export_usdz`, `generation_status` download, `meshy_download`) accept
  `dry_run` and `render`, and return `diff { added_prims, removed_prims,
  changed_properties }` and `post_validation` (validate quick of the output;
  for `export_usdz` that is the packaging + AR Quick Look check of the
  written usdz).
- Nothing is fixed silently: generated normals, joined primitives, flattened
  hierarchy, welds, re-encoded / transcoded textures, default materials,
  flipped UVs, dropped clips / influences / node animation, axis and scale
  conversions are each an `errors[]` entry with a code.
- Core: `@glbforge/core` exports the inspect layer (`loadScene`, `fromGltf`,
  `fromUsd`, `inspectGeometry`, `inspectAnimation`, `inspectMaterials`,
  `analyzePerformance`, `validateScene`, `poseScene`, `renderScene`,
  `diffScenes`, `ERROR_CODES`) and pure-TypeScript USD readers
  (`readUsda`, `readUsdc` for crate 0.4–0.10, `readUsdz`) validated against
  Pixar-written files.
- Fixtures for every failure mode (`packages/core/test/agent-fixtures.ts`)
  and an integration test that asserts the expected code and `prim_path`
  for each, validates every response against `schemas/`, and times
  `validate(quick)`.
- New MCP prompt `ar-ready-usdz`.

### Known limits (see the gap analysis §6)

- USD composition arcs (references, payloads, sublayers, variants, clips) are
  reported, not resolved; metrics come from the single root layer.
- `.mp4` clips are not produced; GIF is.
- USD schema validation covers the structural subset AR Quick Look and the
  exporters use, not the full schema registry.
