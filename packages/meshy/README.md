# @glbforge/meshy

Typed [Meshy](https://meshy.ai) API client used by
[glbforge](https://www.npmjs.com/package/glbforge).

- `createImageTo3D` / `createTextTo3D` (one call: textured, or the bare mesh
  with `should_texture: false`)
- `createRemesh` / `createRetexture` / `getBalance`
- `waitForTask` — polling with exponential backoff on 429/5xx
- `downloadModel` — glb by default; pass `target_formats` on the create call
  for fbx/usdz/obj/stl/3mf

Talks to Meshy API v2 (`/openapi/v2/…`). A textured request needs a
`texture_model`; the client sends `meshy-7` when you don't name one.

`createTextTo3DPreview` and `createTextTo3DRefine` are deprecated: Meshy stops
accepting the two-step `mode` request on 2027-03-15. A one-call task cannot be
refined; to look at the mesh before paying for a texture, create it with
`should_texture: false`, then pass its id to `createRetexture`.

Auth via `MESHY_API_KEY` (or `new MeshyClient({apiKey})`).

Docs: **https://github.com/glbforge/glbforge**
