# Use the GLBForge MCP server with Claude Code, Cursor and other agents

GLBForge (one word: GLB, the binary glTF format, plus forge) has an MCP server, `@glbforge/mcp`. It lets a coding agent inspect, render, compare, optimize and export 3D models (`.glb`, `.gltf`, `.usdz`, `.usda`, `.usdc`) on the machine it runs on. It is MIT licensed, runs on Node with no Blender and no GPU, and is in the official MCP registry as `dev.glbforge/glbforge`.

## Add it to Claude Code

```
claude mcp add glbforge -- npx -y @glbforge/mcp
```

Restart Claude Code, or reload MCP servers, and the tools are available. Nothing else is installed and no account is needed.

## Add it to a project, for Claude Code and Cursor

```
npx glbforge init --client both
```

Run in a project directory, it printed:

```
  glbforge init — profile mobile-hero, assets in assets/
  + CLAUDE.md          created  agent instructions between <!-- glbforge:start/end --> markers
  ~ package.json       updated  added glbforge to devDependencies — run your package manager's install
  + .mcp.json          created  mcpServers.glbforge → npx -y @glbforge/mcp
  + .cursor/mcp.json   created  mcpServers.glbforge → npx -y @glbforge/mcp
```

`--client claude` (the default) writes only `.mcp.json`, `--client cursor` only `.cursor/mcp.json`. `--dry-run` shows the changes without writing. The command can be run again without duplicating anything.

## Any other MCP client

The server speaks MCP over stdio. A client that takes a JSON server entry needs this, which is what `init` writes:

```
{
  "mcpServers": {
    "glbforge": {
      "command": "npx",
      "args": ["-y", "@glbforge/mcp"]
    }
  }
}
```

## The tools it exposes

| Group | Tools | Changes files |
|---|---|---|
| Read a model | `inspect`, `diff`, `validate`, `inspect_all`, `inspect_geometry`, `inspect_animation`, `inspect_materials`, `analyze_performance` | no |
| Check a web budget | `analyze_glb`, `inspect_report`, `audit_directory`, `list_profiles`, `compare_glb` | no |
| See it | `render`, `render_preview`, `render_animation_strip` | only when asked to save the image |
| Make it web-ready | `optimize_glb`, `ship_asset` | writes a new file |
| Make a model from 2D | `extrude_image` | writes a new file |
| Add motion | `animate` | writes a new file |
| Export | `export_usdz`, `export_stl` | writes a new file |
| Generate (needs your own API key) | `generate_image_to_3d`, `generation_status`, `meshy_create_task`, `meshy_task_status`, `meshy_download` | writes a new file |
| Ask what is available | `capabilities` | no |

The read-only tools are marked `readOnlyHint`, so a client can approve them automatically. Tools that write a model file accept `dry_run`, which reports what would change without writing it.

It also ships four prompts: `web-ready-mobile-hero`, `logo-keychain`, `audit-and-fix-folder`, `ar-ready-usdz`.

## What a call returns

Every tool answers with the same envelope: `{ ok, summary, duration_ms, errors[], data }`. This is `inspect` on a 149,928-triangle character, with the `errors` list shortened to its first entry:

```
{
  "ok": true,
  "summary": "1 mesh, 149,928 triangles, 1.13 × 1.90 × 0.44 m, Y-up. One shell, not watertight. Origin at the bounding-box centre, 0.95 m above the base. 2 nodes (depth 9), transforms applied. 9 clips, 4.0 s, all moving. Front: unknown (declare it with an expectation). WARNING topo/open-edges: Mesh_0 is not a closed surface: 62 boundary loops totalling 124 open edges after welding by position. ...",
  "duration_ms": 186,
  "errors": [
    {
      "code": "TOPO_OPEN_EDGES",
      "severity": "warning",
      "prim_path": "/Asset/Body_21/Prim_0",
      "message": "Mesh_0 is not a closed surface: 62 boundary loops totalling 124 open edges after welding by position.",
      "suggested_fix": "Fill the holes (Blender: select non-manifold → Mesh › Clean Up › Fill Holes, or F on the boundary loop). Welding is already exact-position, so only true gaps remain.",
      "data": {
        "rule": "topo/open-edges",
        "pack": "core-geometry@1",
        "certainty": "measured",
        "likely_cause": "Many small openings: faces dropped by a modifier or a decimation, or geometry that was never joined.",
        "cause_confidence": 0.5
      }
    }
  ]
}
```

An agent branches on `code` and `rule`, which are stable, and goes back to the part named by `prim_path`. A message states what was measured; a `likely_cause` is an inference and carries its own confidence. Tools that read or write a model can also return a rendered PNG, so the agent sees the result.

## Three things to know

- **Pass absolute paths.** Relative paths resolve against the server process's working directory, which most clients do not set to your project. A miss returns `FILE_NOT_FOUND` with the path it tried.
- **Generation is optional and uses your own keys.** `capabilities` reports which providers have a key (`FAL_KEY`, `MESHY_API_KEY`) and whether a KTX2 encoder is installed. Everything else runs locally, needs no key, and uploads nothing.
- **Same input, same output.** Analysis, optimization, extrusion and rendering are deterministic, and every written file comes back with its `sha256`. Generation is the one step that is not.

## A first request

After adding the server, ask the agent in plain words:

```
Inspect /absolute/path/to/model.glb, then make it fit the mobile-hero budget and show me the before and after.
```

The agent calls `inspect` and `analyze_glb`, then `optimize_glb` or `ship_asset`, which report the size, the triangle count and the measured visual difference (SSIM) against the profile's floor.

Related: [what the budgets are](/budgets/), [the same checks in CI](/guides/lint-gltf-in-ci/), [all guides](/guides/). Source and tool schemas: https://github.com/glbforge/glbforge
