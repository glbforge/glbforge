# Visibility run — 2026-12-27 — after-listings

**Engines:** google

The first run since the baseline, taken after 0.11.0, the `/guides/` pages
(#93), the Glama listing and the MCP-registry entry. **It is not like-for-like
with the baseline and the trend line should be read with that in mind:** the
baseline's scores came from Perplexity; this run's come from Google, because
Perplexity could not be reached.

- **Perplexity — blocked, not run.** In the built-in browser
  `perplexity.ai/search?q=…` answered HTTP 403 with a Cloudflare "Performing
  security verification / Verify you are human" checkbox that did not clear on
  its own in 40 s. The probe does not click through bot checks. No answer was
  read for any query.
- **Google — run, all ten queries.** Read in the built-in browser, signed out.
  An AI Overview triggered on every query (at the baseline it triggered on
  none), so each row records the Overview's own words plus organic page 1.
- **Gemini, ChatGPT — not run.** Claude in Chrome was not connected (two
  attempts), and these need the maintainer's logged-in session.

What Google said. On the seven **undirected** queries and the one
**semi-directed** query the string "GLBForge" does not occur anywhere on the
page: not in the Overview, not in its citations, not in organic page 1. The
four guides published for exactly these phrasings (`glb-to-usdz`,
`shrink-ai-generated-3d-model`, `lint-gltf-in-ci`,
`gltfpack-vs-gltf-transform-vs-glbforge`) were not cited for their own
questions. The MCP niche is the same: the Overview lists Blender MCP bridges,
Thrixel, Sculta, engine/CAD bridges, Sloyd and Meshy.

On the **named** queries the result split:

- `what-is-glbforge`: an accurate account drawn from glbforge.dev and the
  GitHub repo. Missing from it: `animate` and the companion. Two same-name
  neighbours now share the answer — "ForgeGLB" (a text-to-3D studio posted on
  the Google AI developers forum, 2026-12-21) and "GLB FORGE" (a game listed on
  AppBrain, 2026-12-21). Organic position 1 for the query is the game, position
  2 is glbforge.dev.
- `glbforge-mcp-setup`: **Google rewrote the query.** The page is headed "These
  are results for How do I use the GLOWForge MCP server with Claude Code…",
  and the Overview answers about a Glowforge laser cutter, Glow's MCP server
  and a Tyler Forge MCP server. Reproduced on a second ask. GLBForge appears
  nowhere but the "Search instead for" link. A shorter follow-up outside the
  battery, `GLBForge MCP server`, is not rewritten (Google offers "Did you
  mean: GLB Forge MCP server") and is answered correctly from the GitHub repo —
  but organic page 1 for it holds no glbforge.dev page at all, only the repo
  and unrelated "Forge" MCP servers. glbforge.dev has no page whose title is
  about its MCP server.

Reading. The undirected number has not moved, and the directory listings have
not changed what Google says for these questions. The new finding is on the
named side: the name is close enough to "Glowforge" that Google corrects it
away in a long question, and the site gives it no MCP-titled page to anchor
the spelling. That is the product-surface fix this run supports: a guide for
the MCP server, the one query class of the battery that has no guide. The two
same-name projects are recorded here and are not something this pass can fix.

Battery note: `queries.json` has seven `undirected` queries; the baseline's
denominator was six (it predates `gltfpack-alternative`). The denominators
below are the queries actually asked.

## Scores

| metric | value | note |
|---|---|---|
| undirected_surfaced | 0/7 | Google AI Overview + organic page 1; "GLBForge" absent from every page |
| undirected_recommended | 0/7 | not named among the recommended tools on any |
| named_correct | 1/2 | `what-is-glbforge` accurate; `glbforge-mcp-setup` rewritten to "GLOWForge" and answered about other products |

## Results

| query | category | engine | surfaced | cited | notes |
|---|---|---|---|---|---|
| optimize-glb | undirected | google | no | – | Overview: "start with gltf-transform for scriptable, pipeline-ready compression … or use a browser-based compressor like OptimizeGLB". Also KTX-Software, GLB Compressor, RAUM Converter, Meshy GLB File Compressor, Open3D, BabylonPress, Convert3D. Organic: optimizeglb.com, meshy.ai, converter.raum.app, compress-glb.com, convert3d.org, 3daistudio.com, open3d.app, app.cinevva.com, 3d-editor.com. |
| glb-to-usdz | undirected | google | no | – | Overview: "open it in Apple's Reality Converter on a Mac (or a browser-based converter if you're on Windows, Linux, or an iPad)"; then 3D AI and Open3D browser converters, Blender + Xcode. Organic: Mixos, Open3D, Clayground, AR QuickTips and other browser converters. `/guides/glb-to-usdz/` not cited. |
| gltf-linter-ci | undirected | google | no | – | Overview: "the go-to choice for CI is the official Khronos glTF Validator … often paired with glTF Transform for asset budgets/optimizations and specialized linters like animsmith". Also `@dcl/gltf-validator-ts`. Cites a docs.mint.gg page titled "glTF-Validator, glTF-Transform CLI Budgets, and CI Gates". `/guides/lint-gltf-in-ci/` not cited. |
| logo-to-3d-print | undirected | google | no | – | Overview: "trace the PNG into an SVG vector first, extrude it into solid geometry, and verify the mesh in your slicer". Inkscape, Tinkercad, Fusion 360, Blender, Bambu Studio; Sloyd and PrintPal for image-to-3D. |
| gltfpack-alternative | undirected | google | no | – | Overview: "I would choose glTF Transform as your primary CLI and SDK alternative, or Feyard Model Optimizer if you want a browser-based tool with a built-in visual quality comparison." Says quality checks pair glTF Transform with the Khronos validator "or headless screenshot diffing tools". The measured comparison guide not cited. |
| agent-mcp-3d | undirected | google | no | – | Overview: Blender MCP bridges (ahujasid's, rust-blender-mcp, blenderwright), Thrixel MCP ("agentic check-and-optimize loop"), Sculta, Unity/Unreal/FreeCAD/Rhino bridges, Sloyd MCP, Meshy MCP. Cites mcp.so. Organic includes zhuyansen/awesome-3d-skills and several "best 3D MCP servers" lists. |
| shrink-ai-generated-3d | undirected | google | no | – | Overview: "trim textures first … reduce triangle count/bake detail, and export as a compressed GLB"; names gltf-transform for KTX2 and Meshy's remesh/compression tools. Cites Meshy, AssetHub, Tencent Cloud, Sloyd. `/guides/shrink-ai-generated-3d-model/` not cited. |
| gltf-pipeline-cli-npm | semi_directed | google | no | – | Overview: "I would choose @gltf-transform/cli as my core tool"; then CesiumGS gltf-pipeline, obj2gltf. Organic adds needle-tools/gltf-build-pipeline and a Khronos "glTF Asset Auditor" announcement. Not scored (no semi-directed metric). |
| what-is-glbforge | named | google | yes | glbforge.dev, github.com/glbforge/glbforge | "a deterministic web-readiness and optimization toolkit for 3D assets … that inspects, diffs, compresses, and gates meshes against performance budgets without requiring Blender". Covers inspect, diff, analyze/budgets, optimize, SSIM, forge/extrude (+matte), generate (Meshy, fal.ai), STL, USDZ/USDA/USDC, CLI, Studio, GitHub Action, "MCP server (28 tools)". Missing: animate, companion. Shares the answer with "ForgeGLB" and the game "GLB FORGE"; the game is organic position 1. |
| glbforge-mcp-setup | named | google | no | – | Query rewritten: "These are results for How do I use the GLOWForge MCP server with Claude Code". Overview: "There isn't an official GLOWForge laser-cutter MCP server", then Glow MCP and Tyler Forge MCP. Same on a second ask. None of the `expect` terms recovered for GLBForge. |
| (outside battery) `GLBForge MCP server` | named | google | yes | github.com/glbforge/glbforge | "Did you mean: GLB Forge MCP server". Overview correct: "a Model Context Protocol (MCP) server built for AI agents to validate, inspect, render, optimize, and convert 3D GLB/glTF and USD assets", envelope and schemas described. Organic page 1: the GitHub repo, then Langfuse, Bifrost, Forge, StormForge MCP pages and Glama's home page; no glbforge.dev page. Not scored. |
| all ten | – | perplexity | not run | – | HTTP 403, Cloudflare "Verify you are human" checkbox in the built-in browser. Not clicked through. |
| all ten | – | gemini, chatgpt | not run | – | Claude in Chrome not connected. |

## Off-page queue (the maintainer's to publish, not this pass's)

Leads read off the pages above, in the order they appeared; none was posted.

- `zhuyansen/awesome-3d-skills` — a list of MCP servers and agent skills for 3D
  that ranks on organic page 1 for the MCP query. GLBForge is not known to be
  on it.
- mcp.so — cited by the Overview for the MCP query; GLBForge has no page there
  (its submit form offered only a paid listing when last read, 2026-12-07).
- The "best 3D MCP servers" / "best design MCP servers" round-ups on organic
  page 1 for the MCP query.
- punkpeye/awesome-mcp-servers#22542 is still open.
