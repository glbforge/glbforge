/**
 * `meshy_create_task` against a mocked `fetch`: what the tool sends to Meshy
 * for each text-to-3d input. No request leaves the process — the global
 * `fetch` is replaced for the whole file, and the key is a placeholder.
 * Response shapes are the ones documented at docs.meshy.ai/en/api/v2/text-to-3d.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.js';

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean };

const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(
  JSON.stringify({ id: 'tt_1', type: 'text-to-3d', status: 'PENDING', progress: 0, output: null, result: 'tt_1' }),
  { status: 202 },
));
const savedKey = process.env.MESHY_API_KEY;
let client: Client;

const call = async (args: Record<string, unknown>) => {
  const r = await client.callTool({ name: 'meshy_create_task', arguments: args }) as Result;
  return JSON.parse(r.content[0].text!) as { ok: boolean; data?: Record<string, unknown>; errors?: Array<{ message: string }> };
};
const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) }));

beforeAll(async () => {
  vi.stubGlobal('fetch', fetchMock);
  process.env.MESHY_API_KEY = 'msy_test_placeholder';
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

beforeEach(() => fetchMock.mockClear());

afterAll(async () => {
  await client.close();
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.MESHY_API_KEY;
  else process.env.MESHY_API_KEY = savedKey;
});

describe('meshy_create_task, kind text-to-3d', () => {
  it('makes the textured model in one request: no `mode`, a texture model named', async () => {
    const r = await call({ kind: 'text-to-3d', prompt: 'a brass lantern' });
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ taskId: 'tt_1', kind: 'text-to-3d' });
    expect(sent()).toEqual([{
      url: 'https://api.meshy.ai/openapi/v2/text-to-3d',
      body: { prompt: 'a brass lantern', should_texture: true, enable_pbr: false, texture_model: 'meshy-7' },
    }]);
  });

  it('should_texture=false asks for the bare mesh; enable_pbr and target_polycount go through', async () => {
    await call({ kind: 'text-to-3d', prompt: 'a brass lantern', should_texture: false, target_polycount: 8000 });
    await call({ kind: 'text-to-3d', prompt: 'a brass lantern', enable_pbr: true });
    const [mesh, pbr] = sent();
    expect(mesh.body).toEqual({ prompt: 'a brass lantern', should_texture: false, enable_pbr: false, target_polycount: 8000 });
    expect(pbr.body).toEqual({ prompt: 'a brass lantern', should_texture: true, enable_pbr: true, texture_model: 'meshy-7' });
  });

  it('refuses refine_from without spending anything, and names the replacement call', async () => {
    for (const args of [
      { kind: 'text-to-3d', refine_from: 'pv_9' },
      { kind: 'text-to-3d', refine_from: 'pv_9', prompt: 'a brass lantern' },
    ]) {
      const r = await call(args);
      expect(r.ok).toBe(false);
      // Download comes first: an id from a default call is already textured,
      // and a caller must not be steered into paying to retexture it.
      expect(JSON.stringify(r.errors)).toMatch(
        /refine_from is no longer accepted.*nothing was sent or spent.*pv_9.*already textured.*meshy_download.*Only if.*untextured mesh.*retexture.*pv_9/,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still requires a prompt', async () => {
    const r = await call({ kind: 'text-to-3d' });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.errors)).toMatch(/requires \\"prompt\\"/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
