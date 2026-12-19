import { describe, expect, it, vi } from 'vitest';
import { MeshyClient, MeshyError, type MeshyTask } from '../src/index.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** What a v2 create answers with: 202 and the new task, not `{ result: id }`. */
const v2Created = (id: string, type: string) => ({ id, type, status: 'PENDING', progress: 0, output: null });
/** A v2 error body: the same four fields whatever the status. */
const v2Error = (type: string, code: string, message: string) => ({ type, code, message, doc_url: null });

function makeClient(responses: Array<Response | (() => Response)>) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('mock fetch exhausted');
    return typeof next === 'function' ? next() : next;
  });
  return { client: new MeshyClient({ apiKey: 'msy_test', fetch }), fetch };
}

describe('MeshyClient', () => {
  it('requires an API key', () => {
    const saved = process.env.MESHY_API_KEY;
    delete process.env.MESHY_API_KEY;
    expect(() => new MeshyClient()).toThrow(/MESHY_API_KEY/);
    if (saved) process.env.MESHY_API_KEY = saved;
  });

  it('creates an image-to-3d task on v2, reads the id from the task object, and sends auth', async () => {
    const { client, fetch } = makeClient([json(v2Created('task_123', 'image-to-3d'), 202)]);
    const id = await client.createImageTo3D({ image_url: 'data:image/png;base64,x' });
    expect(id).toBe('task_123');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.meshy.ai/openapi/v2/image-to-3d');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer msy_test');
  });

  it('names a texture model on a textured request (v2 answers 400 without one), and only then', async () => {
    const created = () => json(v2Created('t', 'image-to-3d'), 202);
    const { client, fetch } = makeClient([created, created, created]);
    await client.createImageTo3D({ image_url: 'x' });
    await client.createImageTo3D({ image_url: 'x', texture_model: 'meshy-n1' });
    await client.createImageTo3D({ image_url: 'x', should_texture: false });
    const bodies = fetch.mock.calls.map((c) => JSON.parse(String((c as [string, RequestInit])[1].body)));
    expect(bodies[0].texture_model).toBe('meshy-7');
    expect(bodies[1].texture_model).toBe('meshy-n1');
    expect(bodies[2]).toEqual({ image_url: 'x', should_texture: false });
  });

  it('still reads an id sent the v1 way, and refuses a 2xx with no id in it', async () => {
    const { client } = makeClient([json({ result: 'legacy_1' }), json({})]);
    expect(await client.createTextTo3D({ prompt: 'a chair' })).toBe('legacy_1');
    await expect(client.createImageTo3D({ image_url: 'x' })).rejects.toThrow(/no task id/);
  });

  it('polls to success through the v2 tasks route and reports progress', async () => {
    const running = { id: 't1', type: 'text-to-3d-preview', status: 'IN_PROGRESS', progress: 40, output: null };
    const done = {
      id: 't1', type: 'text-to-3d-preview', status: 'SUCCEEDED', progress: 100,
      output: { model_urls: { glb: 'https://assets.meshy.ai/t1.glb' }, thumbnail_url: null, texture_urls: [] },
    };
    const { client, fetch } = makeClient([json(running), json(done)]);
    const seen: number[] = [];
    const task = await client.waitForTask('text-to-3d', 't1', {
      pollIntervalMs: 1,
      onProgress: (t) => seen.push(t.progress),
    });
    expect(task.status).toBe('SUCCEEDED');
    expect(seen).toEqual([40, 100]);
    expect(fetch.mock.calls.map((c) => (c as [string])[0])).toEqual([
      'https://api.meshy.ai/openapi/v2/tasks/t1',
      'https://api.meshy.ai/openapi/v2/tasks/t1',
    ]);
  });

  it('lifts a v2 task\'s results out of `output`, and drops the echoed request', async () => {
    const { client } = makeClient([json({
      id: 't5', type: 'image-to-3d', status: 'SUCCEEDED', progress: 100,
      created_at: 1, started_at: 2, finished_at: 3, expires_at: 4,
      preceding_tasks: [], consumed_credits: 30, task_error: null,
      input: { image_url: 'data:image/png;base64,AAAA', texture_model: 'meshy-7' },
      output: {
        model_urls: { glb: 'https://assets.meshy.ai/t5.glb' },
        thumbnail_url: 'https://assets.meshy.ai/t5.png',
        texture_urls: [{ base_color: 'https://assets.meshy.ai/t5-bc.png', normal: null }],
      },
    })]);
    const task = await client.getTask('image-to-3d', 't5');
    expect(task.model_urls).toEqual({ glb: 'https://assets.meshy.ai/t5.glb' });
    expect(task.thumbnail_url).toBe('https://assets.meshy.ai/t5.png');
    expect(task.texture_urls).toHaveLength(1);
    expect(task.consumed_credits).toBe(30);
    expect(JSON.stringify(task)).not.toContain('base64');
    expect(task).not.toHaveProperty('output');
  });

  it('reads a task in the v1 shape too (results at the top level)', async () => {
    const { client } = makeClient([json({
      id: 't6', status: 'SUCCEEDED', progress: 100, model_urls: { glb: 'https://assets.meshy.ai/t6.glb' },
    })]);
    expect((await client.getTask('image-to-3d', 't6')).model_urls?.glb).toBe('https://assets.meshy.ai/t6.glb');
  });

  it('backs off on 429 and recovers', async () => {
    const done = { id: 't2', status: 'SUCCEEDED', progress: 100, output: {} };
    const { client, fetch } = makeClient([
      json(v2Error('rate_limited', 'rate_limit_exceeded', 'rate limited'), 429),
      json(done),
    ]);
    const task = await client.waitForTask('text-to-3d', 't2', { pollIntervalMs: 1 });
    expect(task.status).toBe('SUCCEEDED');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('surfaces task failure with the API message', async () => {
    const failed = {
      id: 't3', type: 'image-to-3d', status: 'FAILED', progress: 10, consumed_credits: 0, output: null,
      task_error: { type: 'invalid_input', code: 'moderation_blocked', message: 'NSFW content detected', doc_url: null },
    };
    const { client } = makeClient([json(failed)]);
    await expect(
      client.waitForTask('image-to-3d', 't3', { pollIntervalMs: 1 }),
    ).rejects.toThrow(/NSFW content detected/);
  });

  it('throws MeshyError with status on non-2xx create', async () => {
    const { client } = makeClient([json(v2Error('unauthorized', 'api_key_invalid', 'invalid api key'), 401)]);
    await expect(client.createImageTo3D({ image_url: 'x' })).rejects.toMatchObject({
      name: 'MeshyError',
      status: 401,
      message: 'invalid api key',
    });
  });

  it('downloadModel picks the requested format or explains what exists', async () => {
    const task: MeshyTask = {
      id: 't4', status: 'SUCCEEDED', progress: 100,
      model_urls: { glb: 'https://assets.meshy.ai/t4.glb' },
    };
    const bytes = new Uint8Array([1, 2, 3]);
    const { client } = makeClient([new Response(bytes)]);
    expect(await client.downloadModel(task)).toEqual(bytes);
    await expect(client.downloadModel(task, 'fbx')).rejects.toThrow(/available: glb/);
  });
});

/**
 * Shapes below are the ones on docs.meshy.ai/en/api/v2/text-to-3d (read
 * 2026-12-08). Nothing here has been checked against the live API.
 */
describe('text-to-3d in one call', () => {
  const bodyOf = (call: unknown) => JSON.parse(String((call as [string, RequestInit])[1].body));
  /** The documented 202: the task object, with the id repeated under `result`. */
  const created = (id: string, input: Record<string, unknown>) => json({
    id, type: 'text-to-3d', status: 'PENDING', progress: 0, created_at: 1796437710584,
    started_at: null, finished_at: null, expires_at: null, preceding_tasks: 1,
    consumed_credits: 30, task_error: null, input, output: null, result: id,
  }, 202);

  it('posts the prompt without `mode`, and names a texture model', async () => {
    const { client, fetch } = makeClient([created('tt_1', { prompt: 'a chair', texture_model: 'meshy-7' })]);
    expect(await client.createTextTo3D({ prompt: 'a chair' })).toBe('tt_1');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.meshy.ai/openapi/v2/text-to-3d');
    expect(init.method).toBe('POST');
    expect(bodyOf(fetch.mock.calls[0])).toEqual({ prompt: 'a chair', texture_model: 'meshy-7' });
  });

  it('keeps a texture model the caller chose, and passes the documented parameters through', async () => {
    const { client, fetch } = makeClient([created('tt_2', {})]);
    await client.createTextTo3D({
      prompt: 'a chair', ai_model: 'meshy-7.5', should_texture: true, texture_model: 'meshy-6-lite',
      enable_pbr: true, should_remesh: true, topology: 'quad', target_polycount: 20000, target_formats: ['glb'],
    });
    expect(bodyOf(fetch.mock.calls[0])).toEqual({
      prompt: 'a chair', ai_model: 'meshy-7.5', should_texture: true, texture_model: 'meshy-6-lite',
      enable_pbr: true, should_remesh: true, topology: 'quad', target_polycount: 20000, target_formats: ['glb'],
    });
  });

  it('asks for the bare mesh with should_texture: false, and names no texture model then', async () => {
    const { client, fetch } = makeClient([created('tt_3', { prompt: 'a chair', should_texture: false })]);
    await client.createTextTo3D({ prompt: 'a chair', should_texture: false });
    expect(bodyOf(fetch.mock.calls[0])).toEqual({ prompt: 'a chair', should_texture: false });
  });

  it('reads a finished one-call task: textured results under `output`', async () => {
    const { client, fetch } = makeClient([json({
      id: 'tt_4', type: 'text-to-3d', status: 'SUCCEEDED', progress: 100,
      created_at: 1796437710584, started_at: 1796437710594, finished_at: 1796437784157, expires_at: null,
      preceding_tasks: 0, consumed_credits: 30, task_error: null,
      input: { prompt: 'a chair', should_texture: true, texture_model: 'meshy-7' },
      output: {
        model_urls: { glb: 'https://assets.meshy.ai/tt_4/model.glb', fbx: 'https://assets.meshy.ai/tt_4/model.fbx' },
        thumbnail_url: 'https://assets.meshy.ai/tt_4/preview.png',
        alpha_thumbnail_url: null,
        texture_urls: [{ base_color: 'https://assets.meshy.ai/tt_4/texture_0.png', metallic: null, roughness: null, normal: null }],
      },
    })]);
    const task = await client.waitForTask('text-to-3d', 'tt_4', { pollIntervalMs: 1 });
    expect((fetch.mock.calls[0] as [string])[0]).toBe('https://api.meshy.ai/openapi/v2/tasks/tt_4');
    expect(task.type).toBe('text-to-3d');
    expect(task.model_urls?.glb).toBe('https://assets.meshy.ai/tt_4/model.glb');
    expect(task.texture_urls?.[0].base_color).toBe('https://assets.meshy.ai/tt_4/texture_0.png');
    expect(task.consumed_credits).toBe(30);
  });

  it('surfaces the 400 Meshy gives a one-call request with a parameter it does not define', async () => {
    const { client } = makeClient([json(v2Error('invalid_request', 'parameter_unknown', 'Unknown parameter "art_style"'), 400)]);
    await expect(
      client.createTextTo3D({ prompt: 'a chair', art_style: 'realistic' } as never),
    ).rejects.toMatchObject({ name: 'MeshyError', status: 400, message: 'Unknown parameter "art_style"' });
  });

  it('the deprecated two-step methods still send `mode`, until Meshy stops taking it (2027-03-15)', async () => {
    const { client, fetch } = makeClient([created('pv_1', {}), created('rf_1', {})]);
    expect(await client.createTextTo3DPreview({ prompt: 'a chair', target_polycount: 5000 })).toBe('pv_1');
    expect(await client.createTextTo3DRefine({ preview_task_id: 'pv_1', enable_pbr: true })).toBe('rf_1');
    expect(bodyOf(fetch.mock.calls[0])).toEqual({ mode: 'preview', prompt: 'a chair', target_polycount: 5000 });
    expect(bodyOf(fetch.mock.calls[1])).toEqual({ mode: 'refine', preview_task_id: 'pv_1', enable_pbr: true });
  });
});

describe('remesh / retexture / balance', () => {
  it('creates a remesh task against the v2 endpoint', async () => {
    const { client, fetch } = makeClient([json(v2Created('rm_1', 'remesh'), 202)]);
    const id = await client.createRemesh({ input_task_id: 't1', topology: 'quad', target_polycount: 30000 });
    expect(id).toBe('rm_1');
    expect((fetch.mock.calls[0] as [string])[0]).toBe('https://api.meshy.ai/openapi/v2/remesh');
  });

  it('creates a retexture task on v2 and polls it through the shared tasks route', async () => {
    const done = { id: 'rt_1', type: 'retexture', status: 'SUCCEEDED', progress: 100, output: {} };
    const { client, fetch } = makeClient([json(v2Created('rt_1', 'retexture'), 202), json(done)]);
    const id = await client.createRetexture({ input_task_id: 't1', texture_prompt: 'bronze' });
    const task = await client.waitForTask('retexture', id, { pollIntervalMs: 1 });
    expect(task.status).toBe('SUCCEEDED');
    const [createUrl, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(createUrl).toBe('https://api.meshy.ai/openapi/v2/retexture');
    expect(JSON.parse(String(init.body))).toEqual({
      input_task_id: 't1', texture_prompt: 'bronze', texture_model: 'meshy-7',
    });
    expect((fetch.mock.calls[1] as [string])[0]).toBe('https://api.meshy.ai/openapi/v2/tasks/rt_1');
  });

  it('renames the v1 retexture parameters, which v2 answers 400 to', async () => {
    const { client, fetch } = makeClient([json(v2Created('rt_2', 'retexture'), 202)]);
    await client.createRetexture({
      input_task_id: 't1', text_style_prompt: 'bronze', enable_original_uv: true, texture_model: 'meshy-6-lite',
    });
    expect(JSON.parse(String((fetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      input_task_id: 't1', texture_prompt: 'bronze', uv_mode: 'preserve', texture_model: 'meshy-6-lite',
    });
  });

  it('reads the credit balance from v2', async () => {
    const { client, fetch } = makeClient([json({
      balance: 420, monthly_credits: 400, permanent_credits: 20, monthly_resets_at: 1793491200000,
    })]);
    expect(await client.getBalance()).toBe(420);
    expect((fetch.mock.calls[0] as [string])[0]).toBe('https://api.meshy.ai/openapi/v2/balance');
  });
});

describe('FalClient', () => {
  const fjson = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  async function makeFal(responses: Response[]) {
    const fetch = vi.fn(async () => responses.shift()!);
    const { FalClient } = await import('../src/fal.js');
    return { client: new FalClient({ apiKey: 'fal-test', fetch }), fetch };
  }

  it('submits with aliased image keys and returns the request id', async () => {
    const { client, fetch } = await makeFal([fjson({ request_id: 'req_1' })]);
    const id = await client.submit('fal-ai/trellis', 'data:image/png;base64,x');
    expect(id).toBe('req_1');
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://queue.fal.run/fal-ai/trellis');
    const body = JSON.parse(String(init.body));
    expect(body.image_url).toBe('data:image/png;base64,x');
    expect(body.input_image_url).toBe('data:image/png;base64,x');
    expect(body.textured_mesh).toBe(true); // Hunyuan paints only when asked
  });

  it('deep-scans nested results for the glb url', async () => {
    const { findGlbUrl } = await import('../src/fal.js');
    expect(findGlbUrl({
      model_mesh: { file: { url: 'https://cdn.fal.ai/x/mesh.glb?token=1' } },
      textures: ['https://cdn.fal.ai/x/tex.png'],
    })).toBe('https://cdn.fal.ai/x/mesh.glb?token=1');
    expect(findGlbUrl({ outputs: [{ url: 'https://x/y.obj' }] })).toBeNull();
  });

  it('polls status and downloads the finished glb', async () => {
    const bytes = new Uint8Array([7, 7]);
    const { client } = await makeFal([
      fjson({ status: 'IN_PROGRESS', queue_position: 2 }),
      fjson({ status: 'COMPLETED' }),
      fjson({ result: { mesh: { url: 'https://cdn.fal.ai/m.glb' } } }),
      new Response(bytes),
    ]);
    expect((await client.status('m', 'r')).status).toBe('IN_PROGRESS');
    expect((await client.status('m', 'r')).status).toBe('COMPLETED');
    const url = await client.resultGlbUrl('m', 'r');
    expect(url).toBe('https://cdn.fal.ai/m.glb');
    expect(await client.downloadGlb(url)).toEqual(bytes);
  });
});
