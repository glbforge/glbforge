# @glbforge/meshy

Typed [Meshy](https://meshy.ai) API client used by
[glbforge](https://www.npmjs.com/package/glbforge).

- `createImageTo3D` / `createTextTo3DPreview` / `createTextTo3DRefine`
- `createRemesh` / `createRetexture` / `getBalance`
- `waitForTask` — polling with exponential backoff on 429/5xx
- `downloadModel` — glb by default; pass `target_formats` on the create call
  for fbx/usdz/obj/stl/3mf

Talks to Meshy API v2 (`/openapi/v2/…`). A textured request needs a
`texture_model`; the client sends `meshy-7` when you don't name one.

Auth via `MESHY_API_KEY` (or `new MeshyClient({apiKey})`).

Docs: **https://github.com/glbforge/glbforge**
