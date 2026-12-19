/**
 * `glbforge meshy text` against a mocked `fetch`: which request each flag
 * turns into. No request leaves the process — the global `fetch` is replaced
 * for the whole file, and the key is a placeholder. Response shapes are the
 * ones documented at docs.meshy.ai/en/api/v2/text-to-3d.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { registerMeshyCommands } from '../src/meshy-cmd.js';

const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** One whole generation: the create, one poll that finds it finished, the download. */
const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST') {
    return json({ id: 'tt_1', type: 'text-to-3d', status: 'PENDING', progress: 0, output: null, result: 'tt_1' }, 202);
  }
  if (u.endsWith('/openapi/v2/tasks/tt_1')) {
    return json({
      id: 'tt_1', type: 'text-to-3d', status: 'SUCCEEDED', progress: 100,
      output: { model_urls: { glb: 'https://assets.meshy.ai/tt_1/model.glb' }, thumbnail_url: null, texture_urls: [] },
    });
  }
  if (u === 'https://assets.meshy.ai/tt_1/model.glb') return new Response(GLB);
  throw new Error(`unexpected request in a test: ${init?.method ?? 'GET'} ${u}`);
});

const saved = { key: process.env.MESHY_API_KEY, training: process.env.GLBFORGE_TRAINING_DIR };
const dir = mkdtempSync(join(tmpdir(), 'glbforge-meshy-text-'));
const out = join(dir, 'out.glb');
let stderr: string[] = [];

async function run(...args: string[]) {
  const program = new Command().exitOverride();
  registerMeshyCommands(program, async () => true);
  await program.parseAsync(['node', 'glbforge', 'meshy', 'text', ...args, '-o', out]);
  const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
  return posts.map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) }));
}

beforeAll(() => {
  vi.stubGlobal('fetch', fetchMock);
  process.env.MESHY_API_KEY = 'msy_test_placeholder';
  delete process.env.GLBFORGE_TRAINING_DIR;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { stderr.push(a.join(' ')); });
});

beforeEach(() => { fetchMock.mockClear(); stderr = []; });

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [name, value] of [['MESHY_API_KEY', saved.key], ['GLBFORGE_TRAINING_DIR', saved.training]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('glbforge meshy text', () => {
  it('makes the textured model with one task, and saves its GLB', async () => {
    const posts = await run('a brass lantern');
    expect(posts).toEqual([{
      url: 'https://api.meshy.ai/openapi/v2/text-to-3d',
      body: { prompt: 'a brass lantern', should_texture: true, texture_model: 'meshy-7' },
    }]);
    expect(new Uint8Array(readFileSync(out))).toEqual(GLB);
    expect(stderr).toEqual([]);
  });

  it('--no-texture asks for the bare mesh', async () => {
    const posts = await run('a brass lantern', '--no-texture');
    expect(posts.map((p) => p.body)).toEqual([{ prompt: 'a brass lantern', should_texture: false }]);
    expect(stderr).toEqual([]);
  });

  it('--no-refine still works, as --no-texture, and says it is deprecated', async () => {
    const posts = await run('a brass lantern', '--no-refine');
    expect(posts.map((p) => p.body)).toEqual([{ prompt: 'a brass lantern', should_texture: false }]);
    expect(stderr.join('\n')).toMatch(/--no-refine is deprecated: use --no-texture/);
  });

  it('--art-style and --seed are accepted, warned about, and never sent (a one-call request answers 400 to them)', async () => {
    const posts = await run('a brass lantern', '--art-style', 'sculpture', '--seed', '7');
    expect(posts.map((p) => p.body)).toEqual([{ prompt: 'a brass lantern', should_texture: true, texture_model: 'meshy-7' }]);
    expect(stderr.join('\n')).toMatch(/--art-style is ignored/);
    expect(stderr.join('\n')).toMatch(/--seed is ignored/);
  });
});
