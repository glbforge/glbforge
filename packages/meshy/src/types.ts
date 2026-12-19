/** Task families: each has its own create endpoint; v2 reads them all through one route. */
export type TaskKind = 'text-to-3d' | 'image-to-3d' | 'remesh' | 'retexture';

export type TaskStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELED';

export interface ModelUrls {
  glb?: string;
  fbx?: string;
  usdz?: string;
  obj?: string;
  mtl?: string;
  stl?: string;
  '3mf'?: string;
}

/** Texture models API v2 accepts. A textured request must name one. */
export type TextureModel = 'meshy-7' | 'meshy-n1' | 'meshy-6-lite';

/** Output formats. v2 generates only GLB unless `target_formats` asks for more. */
export type TargetFormat = 'glb' | 'obj' | 'fbx' | 'stl' | 'usdz' | '3mf';

export interface MeshyTaskError {
  message?: string;
  /** v2: the error family, e.g. `invalid_input`, `timeout`. */
  type?: string;
  /** v2: the specific error, e.g. `moderation_blocked`. */
  code?: string | null;
  doc_url?: string | null;
}

/**
 * A task as this client returns it. API v2 nests a task's results under
 * `output`; `getTask` lifts them to the top level, where v1 had them, so
 * `model_urls` reads the same whichever API version created the task. v2's
 * `input` (an echo of the request, data-URI image included) is not carried.
 */
export interface MeshyTask {
  id: string;
  /** v2 task type, e.g. `image-to-3d`, `text-to-3d` (one call), `remesh`. */
  type?: string;
  status: TaskStatus;
  /** 0-100 */
  progress: number;
  model_urls?: ModelUrls;
  /** One entry per material; a map Meshy did not produce is null. */
  texture_urls?: Array<Record<string, string | null>>;
  thumbnail_url?: string | null;
  /** Null unless the task FAILED. */
  task_error?: MeshyTaskError | null;
  /** Meshy credits the task used; 0 for a failed task. */
  consumed_credits?: number;
  /** Unix milliseconds. v2 reports the three below as null until set. */
  created_at?: number;
  started_at?: number | null;
  finished_at?: number | null;
  expires_at?: number | null;
}

/**
 * Text to 3D in one call: a textured model, or the bare mesh with
 * `should_texture: false`. A one-call request answers 400 to any parameter
 * Text to 3D does not define, which includes the ones the two-step request
 * tolerated and ignored: `art_style`, `symmetry_mode`, `negative_prompt`,
 * and `seed` (not a v2 Text to 3D parameter at all).
 */
export interface TextTo3DParams {
  /** Up to 800 characters; longer text is a 400. */
  prompt: string;
  /** Geometry model. Defaults to Meshy's `latest`. */
  ai_model?: string;
  /** Default true. `false` returns the mesh only, at the price of the old preview. */
  should_texture?: boolean;
  /** Required by v2 when texturing; the client sends `meshy-7` if you leave it out. */
  texture_model?: TextureModel;
  /** Guides the texture. Send this or `texture_image_url`, not both (400). */
  texture_prompt?: string;
  texture_image_url?: string;
  enable_pbr?: boolean;
  /** Meshy's default is false (true on `meshy-6-lite`); a standard model that is not remeshed ignores `topology`. */
  should_remesh?: boolean;
  topology?: 'quad' | 'triangle';
  target_polycount?: number;
  pose_mode?: 'a-pose' | 't-pose';
  /** Text to 3D still makes glb, obj, fbx, stl and usdz when this is left out. */
  target_formats?: TargetFormat[];
}

/**
 * @deprecated Meshy stops accepting `mode: "preview"` on 2027-03-15. Use
 * {@link TextTo3DParams} with `should_texture: false`.
 */
export interface TextTo3DPreviewParams {
  prompt: string;
  /** Meshy ignores this on a request with `mode`, and v2 has no art styles. */
  art_style?: 'realistic' | 'sculpture';
  /** Not a v2 Text to 3D parameter: ignored on a request with `mode`. */
  seed?: number;
  topology?: 'quad' | 'triangle';
  target_polycount?: number;
  /** Meshy ignores this on a request with `mode`. */
  symmetry_mode?: 'off' | 'auto' | 'on';
}

/**
 * @deprecated Meshy stops accepting `mode: "refine"` on 2027-03-15, and a
 * one-call task cannot be refined. Use {@link TextTo3DParams}, or
 * `createRetexture` with the mesh task's id to texture an existing mesh.
 */
export interface TextTo3DRefineParams {
  preview_task_id: string;
  enable_pbr?: boolean;
  texture_prompt?: string;
}

export interface ImageTo3DParams {
  /** Public URL or data URI. */
  image_url: string;
  ai_model?: string;
  topology?: 'quad' | 'triangle';
  target_polycount?: number;
  should_remesh?: boolean;
  should_texture?: boolean;
  /** Required by v2 when texturing; the client sends `meshy-7` if you leave it out. */
  texture_model?: TextureModel;
  enable_pbr?: boolean;
  texture_prompt?: string;
  /** Texture from a reference image instead of `texture_prompt` (not both). */
  texture_image_url?: string;
  pose_mode?: 'a-pose' | 't-pose';
  /** Defaults to `['glb']` on v2 (v1 generated every format). */
  target_formats?: TargetFormat[];
}

export interface WaitOptions {
  /** Base polling interval; backs off on 429. Default 5000ms. */
  pollIntervalMs?: number;
  /** Give up after this long. Default 20 minutes. */
  timeoutMs?: number;
  onProgress?: (task: MeshyTask) => void;
}

export interface RemeshParams {
  /** Finished task to remesh (or provide model_url). */
  input_task_id?: string;
  model_url?: string;
  /** Defaults to `['glb']` on v2. */
  target_formats?: Array<TargetFormat | 'blend'>;
  topology?: 'quad' | 'triangle';
  target_polycount?: number;
  /** 1 (ultra) to 4 (low); when set, Meshy ignores `target_polycount`. */
  decimation_mode?: 1 | 2 | 3 | 4;
}

export interface RetextureParams {
  /** Finished task to retexture (or provide model_url). */
  input_task_id?: string;
  model_url?: string;
  /** Describe the new look, e.g. "weathered bronze statue". One of this or `texture_image_url`. */
  texture_prompt?: string;
  texture_image_url?: string;
  /** Required by v2; the client sends `meshy-7` if you leave it out. */
  texture_model?: TextureModel;
  uv_mode?: 'auto' | 'preserve' | 'regenerate';
  enable_pbr?: boolean;
  target_formats?: TargetFormat[];
  /** @deprecated v1 name; sent as `texture_prompt`. */
  text_style_prompt?: string;
  /** @deprecated v1 name; sent as `texture_image_url`. */
  image_style_url?: string;
  /** @deprecated v1 name; `true` is sent as `uv_mode: 'preserve'`. */
  enable_original_uv?: boolean;
}
