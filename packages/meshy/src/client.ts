import type {
  ImageTo3DParams,
  MeshyTask,
  ModelUrls,
  RemeshParams,
  RetextureParams,
  TaskKind,
  TextTo3DParams,
  TextTo3DPreviewParams,
  TextTo3DRefineParams,
  TextureModel,
  WaitOptions,
} from './types.js';

export class MeshyError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'MeshyError';
  }
}

export interface MeshyClientOptions {
  /** Defaults to process.env.MESHY_API_KEY. */
  apiKey?: string;
  baseUrl?: string;
  /** Injectable for tests. */
  fetch?: typeof globalThis.fetch;
}

/**
 * Create endpoint per task family, all on API v2 (v1 stops working on
 * 2027-03-15). Reads do not go through these: v2 has one route for every
 * task type, `/openapi/v2/tasks/{id}`, and it also serves ids created on v1.
 */
const TASK_PATHS: Record<TaskKind, string> = {
  'text-to-3d': '/openapi/v2/text-to-3d',
  'image-to-3d': '/openapi/v2/image-to-3d',
  remesh: '/openapi/v2/remesh',
  retexture: '/openapi/v2/retexture',
};

/**
 * v2 answers 400 to a textured request that names no texture model, where v1
 * chose one. `meshy-7` is what Meshy's migration guide says to send for a
 * Retexture that used v1's default, and what its Image to 3D example and
 * price table use.
 */
const DEFAULT_TEXTURE_MODEL: TextureModel = 'meshy-7';

/** A task as v2 sends it: results under `output` (v1 had them at the top level). */
type WireTask = MeshyTask & {
  output?: Pick<MeshyTask, 'model_urls' | 'texture_urls' | 'thumbnail_url'> | null;
};

function fromWire(wire: WireTask): MeshyTask {
  const out = wire.output ?? {};
  return {
    id: wire.id,
    type: wire.type,
    status: wire.status,
    progress: wire.progress,
    model_urls: (out.model_urls ?? wire.model_urls) as ModelUrls | undefined,
    texture_urls: out.texture_urls ?? wire.texture_urls,
    thumbnail_url: out.thumbnail_url ?? wire.thumbnail_url,
    task_error: wire.task_error,
    consumed_credits: wire.consumed_credits,
    created_at: wire.created_at,
    started_at: wire.started_at,
    finished_at: wire.finished_at,
    expires_at: wire.expires_at,
  };
}

export class MeshyClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetch: typeof globalThis.fetch;

  constructor(opts: MeshyClientOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.MESHY_API_KEY;
    if (!apiKey) {
      throw new MeshyError(
        'Missing Meshy API key. Set MESHY_API_KEY (e.g. in .env — see .env.example) ' +
          'or pass { apiKey } explicitly. Keys: https://app.meshy.ai/settings/api',
      );
    }
    this.apiKey = apiKey;
    this.baseUrl = (opts.baseUrl ?? 'https://api.meshy.ai').replace(/\/$/, '');
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await this.fetch(this.baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }

    if (!res.ok) {
      const message =
        (json as { message?: string } | undefined)?.message ??
        `Meshy API ${method} ${path} failed with HTTP ${res.status}`;
      throw new MeshyError(message, res.status, json);
    }
    return json as T;
  }

  /**
   * Start a task and return its id. A v2 create answers with the whole task
   * object (id under `id`); v1 answered `{ result: id }`, and Text to 3D
   * still repeats the id there.
   */
  private async create(kind: TaskKind, body: unknown): Promise<string> {
    const res = await this.request<{ id?: string; result?: string } | undefined>(
      'POST',
      TASK_PATHS[kind],
      body,
    );
    const id = res?.id ?? res?.result;
    if (typeof id !== 'string' || !id) {
      throw new MeshyError(`Meshy accepted the ${kind} request but returned no task id`, undefined, res);
    }
    return id;
  }

  /**
   * Text to 3D in one call: a textured model, or the bare mesh with
   * `should_texture: false`. This is the request without `mode`, the only
   * form Meshy accepts after 2027-03-15. The task cannot be refined later;
   * to texture a mesh made with `should_texture: false`, pass its id to
   * `createRetexture`.
   */
  async createTextTo3D(params: TextTo3DParams): Promise<string> {
    const textured = params.should_texture !== false;
    return this.create('text-to-3d', {
      ...params,
      ...(textured && { texture_model: params.texture_model ?? DEFAULT_TEXTURE_MODEL }),
    });
  }

  /**
   * Stage 1 of the two-step text-to-3D: the untextured mesh.
   * @deprecated Meshy stops accepting `mode` on 2027-03-15. Use
   * `createTextTo3D({ prompt, should_texture: false })`.
   */
  async createTextTo3DPreview(params: TextTo3DPreviewParams): Promise<string> {
    return this.create('text-to-3d', { mode: 'preview', ...params });
  }

  /**
   * Stage 2 of the two-step text-to-3D: texture a finished preview.
   * @deprecated Meshy stops accepting `mode` on 2027-03-15. Use
   * `createTextTo3D` for a textured model in one call, or `createRetexture`
   * to texture a mesh that already exists.
   */
  async createTextTo3DRefine(params: TextTo3DRefineParams): Promise<string> {
    return this.create('text-to-3d', { mode: 'refine', ...params });
  }

  async createImageTo3D(params: ImageTo3DParams): Promise<string> {
    const textured = params.should_texture !== false;
    return this.create('image-to-3d', {
      ...params,
      ...(textured && { texture_model: params.texture_model ?? DEFAULT_TEXTURE_MODEL }),
    });
  }

  /** Retopologize a finished task's model (quad topology, polycount targets). */
  async createRemesh(params: RemeshParams): Promise<string> {
    return this.create('remesh', params);
  }

  /** Re-texture a finished task's model from a style prompt or reference image. */
  async createRetexture(params: RetextureParams): Promise<string> {
    // v2 answers 400 to the v1 parameter names, so they are renamed here.
    const { text_style_prompt, image_style_url, enable_original_uv, ...rest } = params;
    return this.create('retexture', {
      ...rest,
      texture_prompt: rest.texture_prompt ?? text_style_prompt,
      texture_image_url: rest.texture_image_url ?? image_style_url,
      uv_mode: rest.uv_mode ?? (enable_original_uv ? 'preserve' : undefined),
      texture_model: rest.texture_model ?? DEFAULT_TEXTURE_MODEL,
    });
  }

  /** Remaining Meshy credits. */
  async getBalance(): Promise<number> {
    const res = await this.request<{ balance: number }>('GET', '/openapi/v2/balance');
    return res.balance;
  }

  /**
   * Read a task of any kind. `kind` no longer picks the route (v2 has one for
   * every task type); it stays in the signature for existing callers.
   */
  async getTask(_kind: TaskKind, id: string): Promise<MeshyTask> {
    return fromWire(await this.request<WireTask>('GET', `/openapi/v2/tasks/${id}`));
  }

  /**
   * Poll until the task reaches a terminal state. Backs off on 429 and
   * transient network errors rather than failing a 10-minute generation
   * over one dropped poll.
   */
  async waitForTask(
    kind: TaskKind,
    id: string,
    opts: WaitOptions = {},
  ): Promise<MeshyTask> {
    const interval = opts.pollIntervalMs ?? 5000;
    const deadline = Date.now() + (opts.timeoutMs ?? 20 * 60 * 1000);
    let backoff = interval;

    while (true) {
      if (Date.now() > deadline) {
        throw new MeshyError(`Timed out waiting for ${kind} task ${id}`);
      }
      let task: MeshyTask | null = null;
      try {
        task = await this.getTask(kind, id);
        backoff = interval; // healthy poll resets backoff
      } catch (err) {
        const transient =
          err instanceof MeshyError &&
          (err.status === 429 || (err.status ?? 0) >= 500);
        if (!transient) throw err;
        backoff = Math.min(backoff * 2, 60_000);
      }

      if (task) {
        opts.onProgress?.(task);
        if (task.status === 'SUCCEEDED') return task;
        if (task.status === 'FAILED' || task.status === 'CANCELED') {
          throw new MeshyError(
            `Task ${id} ${task.status.toLowerCase()}: ${task.task_error?.message ?? 'no error message'}`,
          );
        }
      }
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }

  /** Download a generated model; format defaults to glb. */
  async downloadModel(
    task: MeshyTask,
    format: keyof NonNullable<MeshyTask['model_urls']> = 'glb',
  ): Promise<Uint8Array> {
    const url = task.model_urls?.[format];
    if (!url) {
      throw new MeshyError(
        `Task ${task.id} has no ${format} URL (available: ${Object.keys(task.model_urls ?? {}).join(', ') || 'none'})`,
      );
    }
    const res = await this.fetch(url);
    if (!res.ok) {
      throw new MeshyError(`Model download failed: HTTP ${res.status}`, res.status);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
}
