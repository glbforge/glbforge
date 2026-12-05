/**
 * A GLB's node names are data from whoever authored the file — a download,
 * a generator, another agent. `glbforge scaffold` writes them into the
 * emitted `src/App.tsx`, so they must never be able to become source code
 * there. The names sit in `//` comments, and a `//` comment ends at ANY
 * JavaScript line terminator: LF, CR, U+2028 and U+2029. A name carrying one
 * used to end the comment and put the rest of the name on a line of its own,
 * as code the scaffolded project then built and ran.
 */
import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { scaffoldViewer } from '../src/scaffold.js';

/** Every way ECMAScript ends a line, and so ends a `//` comment. */
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const LINE_TERMINATORS = new RegExp('\\r\\n|[\\n\\r' + LS + PS + ']');

async function scaffoldWithNodeNames(names: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'glbforge-scaffold-escape-'));
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  for (const name of names) {
    const position = doc.createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buffer);
    const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', position));
    scene.addChild(doc.createNode(name).setMesh(mesh));
  }
  const glb = join(dir, 'hostile.glb');
  await new NodeIO().write(glb, doc);
  const out = join(dir, 'viewer');
  await scaffoldViewer(glb, out);
  return readFile(join(out, 'src', 'App.tsx'), 'utf8');
}

/** Lines of the emitted source that mention the marker but are not comments. */
function escapedLines(app: string, marker: string): string[] {
  return app.split(LINE_TERMINATORS).filter((line) => line.includes(marker) && !line.trimStart().startsWith('//'));
}

const TERMINATORS: Array<[string, string]> = [
  ['LF', '\n'],
  ['CR', '\r'],
  ['CRLF', '\r\n'],
  ['U+2028 LINE SEPARATOR', LS],
  ['U+2029 PARAGRAPH SEPARATOR', PS],
];

describe('glbforge scaffold: node names stay data in the emitted source', () => {
  for (const [label, terminator] of TERMINATORS) {
    it(`a name containing ${label} cannot end the comment it is written into (several nodes)`, async () => {
      const app = await scaffoldWithNodeNames([`first${terminator}export const PWNED = 1; //`, 'second']);
      expect(escapedLines(app, 'PWNED')).toEqual([]);
    });

    it(`a name containing ${label} cannot end the comment it is written into (one node)`, async () => {
      const app = await scaffoldWithNodeNames([`only${terminator}export const PWNED = 1; //`]);
      expect(escapedLines(app, 'PWNED')).toEqual([]);
    });
  }

  it('still shows the name, escaped, so a reader can see what the asset called its node', async () => {
    const app = await scaffoldWithNodeNames(['top\nbottom', 'plain']);
    expect(app).toContain('"top\\nbottom"');
    expect(app).toContain('"plain"');
  });

  it('lists a bounded number of names for an asset with very many mesh nodes', async () => {
    const names = Array.from({ length: 300 }, (_, i) => `part-${i}`);
    const app = await scaffoldWithNodeNames(names);
    expect(app).toContain('300 named mesh nodes');
    expect(app).toContain('"part-0"');
    expect(app).not.toContain('"part-299"');
    expect(app).toMatch(/and \d+ more/);
  });
});
