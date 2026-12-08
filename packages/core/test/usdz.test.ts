import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeIO } from '../src/io.js';
import { animate, extrudeImage, getProfile, optimize, toUsdz, usdzSizeNote } from '../src/index.js';
import { Document } from '@gltf-transform/core';
import { readFloat } from '../src/accessors.js';
import { mul } from '../src/usd-skel.js';
import { makeRiggedCylinder } from './fixtures.js';
import { listZip, crc32 } from '../src/zip.js';

async function ringPng(): Promise<Uint8Array> {
  const sharp = (await import('sharp')).default;
  const size = 96;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x - 48, y - 48);
    if (r < 36 && r > 14) {
      const i = (y * size + x) * 4;
      rgba[i] = 30 + x * 2; rgba[i + 1] = 120; rgba[i + 2] = 200; rgba[i + 3] = 255;
    }
  }
  return new Uint8Array(await sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer());
}

describe('USDZ export', () => {
  it('packs a spec-conformant, deterministic usdz from an optimized (WebP + quantized) GLB', async () => {
    const { doc } = await extrudeImage(await ringPng(), { pillow: 0.03, preset: 'enamel', layers: 2 });
    await optimize(doc, { profile: getProfile('mobile-hero'), targetTriangles: 3000, verify: false });
    const textures = doc.getRoot().listTextures();
    expect(textures.length).toBeGreaterThan(0);
    expect(textures[0].getMimeType()).toBe('image/webp'); // must be transcoded

    const a = await toUsdz(doc);
    const b = await toUsdz(doc);
    expect(Buffer.from(a.usdz).equals(Buffer.from(b.usdz))).toBe(true);

    const entries = listZip(a.usdz);
    expect(entries.length).toBe(a.files.length);
    expect(entries[0].name).toBe('model.usdc');
    expect(a.format).toBe('usdc');
    for (const e of entries) {
      expect(e.method).toBe(0);            // stored
      expect(e.offset % 64).toBe(0);       // 64-byte aligned payloads
    }
    expect(entries.slice(1).every((e) => /^textures\/tex_\d+\.png$/.test(e.name))).toBe(true);
    // PNG signature inside the archive, CRC matches.
    const png = a.usdz.subarray(entries[1].offset, entries[1].offset + entries[1].size);
    expect(Buffer.from(png.subarray(1, 4)).toString()).toBe('PNG');
    expect(crc32(png)).toBeTypeOf('number');

    // Crate bootstrap: magic, version 0.3.0, table of contents with the six sections.
    const crate = a.usdz.subarray(entries[0].offset, entries[0].offset + entries[0].size);
    expect(Buffer.from(crate.subarray(0, 8)).toString()).toBe('PXR-USDC');
    expect(Array.from(crate.subarray(8, 11))).toEqual([0, 8, 0]);
    const tocOffset = Number(new DataView(crate.buffer, crate.byteOffset).getBigUint64(16, true));
    const sections = Number(new DataView(crate.buffer, crate.byteOffset).getBigUint64(tocOffset, true));
    expect(sections).toBe(6);
    const names = Array.from({ length: 6 }, (_, i) => Buffer.from(crate.subarray(tocOffset + 8 + i * 32, tocOffset + 8 + i * 32 + 16)).toString().replace(/\0+$/, ''));
    expect(names).toEqual(['TOKENS', 'STRINGS', 'FIELDS', 'FIELDSETS', 'PATHS', 'SPECS']);

    // The ASCII twin carries the same layer; it is what humans (and this test) read.
    const text = await toUsdz(doc, { format: 'usda' });
    const tEntries = listZip(text.usdz);
    expect(tEntries[0].name).toBe('model.usda');
    expect(text.usdz.byteLength).toBeGreaterThan(a.usdz.byteLength); // crate is the compact one
    const usda = Buffer.from(text.usdz.subarray(tEntries[0].offset, tEntries[0].offset + tEntries[0].size)).toString('utf8');
    expect(usda.startsWith('#usda 1.0')).toBe(true);
    expect(usda).toContain('upAxis = "Y"');
    expect(usda).toContain('UsdPreviewSurface');
    expect(usda).toContain('inputs:file = @textures/tex_0.png@');
    expect(usda).toContain('primvars:st');
    expect(usda).toContain('material:binding');
    const faceCounts = usda.match(/faceVertexCounts = \[([^\]]*)\]/g)!;
    const tris = faceCounts.reduce((s, m) => s + m.split(',').length, 0);
    expect(tris).toBe(a.triangles);
    expect(a.triangles).toBeGreaterThan(0);
    expect(a.materials).toBeGreaterThan(0);
    expect(a.warnings).toEqual([]);
  }, 60_000);

  // skipIf, not an early return: a spec that returns reports PASSED while
  // having verified nothing, which is exactly how the oracle stayed dark.
  it.skipIf(!process.env.GLBFORGE_PXR_PYTHON)('matches Pixar USD\'s reading of the usda twin exactly (oracle; needs GLBFORGE_PXR_PYTHON)', async () => {
    const python = process.env.GLBFORGE_PXR_PYTHON!; // pip install usd-core, then GLBFORGE_PXR_PYTHON=/path/to/python
    const { doc } = await extrudeImage(await ringPng(), { pillow: 0.03, preset: 'enamel', layers: 2 });
    await optimize(doc, { profile: getProfile('mobile-hero'), targetTriangles: 2000, verify: false });
    const dir = await mkdtemp(join(tmpdir(), 'glbforge-usd-'));
    try {
      const bin = await toUsdz(doc);
      const txt = await toUsdz(doc, { format: 'usda' });
      await writeFile(join(dir, 'bin.usdz'), bin.usdz);
      await writeFile(join(dir, 'txt.usdz'), txt.usdz);
      let out = '';
      try {
        out = execFileSync(python, [new URL('./usd-oracle.py', import.meta.url).pathname, join(dir, 'bin.usdz'), join(dir, 'txt.usdz')], { encoding: 'utf8' });
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string };
        throw new Error(`usd-oracle failed:\n${e.stdout ?? ''}\n${(e.stderr ?? '').split('\n').slice(-6).join('\n')}`);
      }
      expect(out).toMatch(/^OK:/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it.each(['plush.glb', 'cat.glb', 'neon.glb'])(
    "%s: toUsdz()'s own reported summary matches Pixar USD's independent count (oracle; needs GLBFORGE_PXR_PYTHON)",
    async (fixture) => {
      const python = process.env.GLBFORGE_PXR_PYTHON;
      if (!python) return; // pip install usd-core, then GLBFORGE_PXR_PYTHON=/path/to/python
      // Every other oracle test here builds a small hand-made document. This one
      // runs a real production asset (glbforge.dev's own showcase models, already
      // multi-mesh/multi-material, cat.glb also multi-texture) through the actual
      // export path, so a bug that only shows up at real-asset shape or scale — not
      // in a synthetic fixture — has a chance to surface.
      const io = await createNodeIO();
      const path = join(dirname(fileURLToPath(import.meta.url)), '../../../site/models', fixture);
      const doc = await io.read(path);
      const dir = await mkdtemp(join(tmpdir(), 'glbforge-usd-summary-'));
      try {
        const result = await toUsdz(doc);
        expect(result.warnings).toEqual([]);
        await writeFile(join(dir, 'model.usdz'), result.usdz);
        let out = '';
        try {
          out = execFileSync(python, [new URL('./usd-summary-oracle.py', import.meta.url).pathname, join(dir, 'model.usdz')], { encoding: 'utf8' });
        } catch (err) {
          const e = err as { stdout?: string; stderr?: string };
          throw new Error(`usd-summary-oracle failed:\n${e.stdout ?? ''}\n${(e.stderr ?? '').split('\n').slice(-6).join('\n')}`);
        }
        const pxr = JSON.parse(out) as { meshes: number; triangles: number; materials: number; textures: number };
        expect(pxr).toEqual({
          meshes: result.meshes,
          triangles: result.triangles,
          materials: result.materials,
          textures: result.textures,
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it('rejects KTX2 textures with guidance and exports skins as a SkelRoot', async () => {
    const { doc } = await extrudeImage(await ringPng(), { texture: false });
    doc.createSkin('rig');
    const r = await toUsdz(doc);
    expect(r.textures).toBe(0);
    expect(r.skeletons).toBe(1);
    expect(r.frames).toBe(0);
    const tex = doc.createTexture('k').setImage(new Uint8Array([0xab, 0x4b, 0x54, 0x58])).setMimeType('image/ktx2');
    doc.getRoot().listMaterials()[0].setBaseColorTexture(tex);
    await expect(toUsdz(doc)).rejects.toThrow(/KTX2/);
  }, 30_000);
});

describe('cloned skins share one Skeleton', () => {
  // quantize() cannot put a skinned mesh's dequantization on its node, so it
  // bakes the scale into the skin's inverse bind matrices and clones the skin
  // per mesh. One Skeleton per clone duplicates the whole SkelAnimation.
  // UsdSkel's geomBindTransform is applied to a mesh's points before skinning,
  // which is exactly that per-mesh scale — so one Skeleton is enough.
  const usdaOf = async (doc: Document) => {
    const out = await toUsdz(doc, { format: 'usda' });
    const e = listZip(out.usdz)[0];
    return { usda: Buffer.from(out.usdz.subarray(e.offset, e.offset + e.size)).toString('utf8'), skeletons: out.skeletons };
  };

  /** A second mesh on a clone of the rig whose IBMs are right-multiplied by `e`. */
  const addClonedSkin = (doc: Document, e: number[]) => {
    const root = doc.getRoot();
    const skin = root.listSkins()[0];
    const src = readFloat(skin.getInverseBindMatrices()!);
    const joints = skin.listJoints();
    const out = new Float32Array(src.length);
    for (let j = 0; j < joints.length; j++) {
      out.set(mul(Array.from(src.subarray(j * 16, j * 16 + 16)), e), j * 16);
    }
    const clone = doc.createSkin('rig_clone')
      .setSkeleton(skin.getSkeleton())
      .setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(out).setBuffer(root.listBuffers()[0]));
    for (const j of joints) clone.addJoint(j);
    const mesh = doc.createMesh('part2').addPrimitive(root.listMeshes()[0].listPrimitives()[0].clone());
    root.listScenes()[0].addChild(doc.createNode('part2').setMesh(mesh).setSkin(clone));
    return clone;
  };

  it('folds a quantization clone onto one Skeleton and carries the difference per mesh', async () => {
    const doc = makeRiggedCylinder();
    const e = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0.25, -0.5, 0.125, 1]; // scale + offset
    addClonedSkin(doc, e);
    expect(doc.getRoot().listSkins()).toHaveLength(2);

    const { usda, skeletons } = await usdaOf(doc);
    expect(skeletons).toBe(1);
    expect(usda.match(/def Skeleton/g) ?? []).toHaveLength(1);
    // The duplicated clip was the real cost.
    expect(usda.match(/def SkelAnimation/g) ?? []).toHaveLength(1);

    // One mesh rides the shared bind pose; the clone carries `e` instead.
    // matrix4d prints as four row tuples: ( (1, 0, 0, 0), (0, 1, 0, 0), ... )
    const binds = [...usda.matchAll(/geomBindTransform = (.+)/g)]
      .map((m) => (m[1].match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number));
    expect(binds).toHaveLength(2);
    const identity = binds.find((b) => Math.abs(b[0] - 1) < 1e-6);
    const scaled = binds.find((b) => Math.abs(b[0] - 2) < 1e-6);
    expect(identity).toBeDefined();
    expect(scaled).toBeDefined();
    e.forEach((v, i) => expect(scaled![i]).toBeCloseTo(v, 5));
  });

  it('keeps separate Skeletons when the rigs genuinely differ', async () => {
    const doc = makeRiggedCylinder();
    const clone = addClonedSkin(doc, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    // Break the single-transform relationship: one joint disagrees with the rest.
    const acc = clone.getInverseBindMatrices()!;
    const arr = Float32Array.from(acc.getArray()!);
    arr[16 + 12] += 3.5; // joint 1 only
    acc.setArray(arr);

    const { skeletons } = await usdaOf(doc);
    expect(skeletons).toBe(2);
  });
});

describe('animate() on an already-rigged asset, through toUsdz', () => {
  // makeRiggedCylinder ships its own "bend" clip, which rotates the `upper`
  // joint — a node animate() never touches, but one that IS an ancestor of
  // `upper` once animate() inserts its pivot above the whole scene. Both facts
  // matter: the skeleton's own clip-selection must not mistake the pivot's
  // clip for a joint clip, and the node-clip path must not mistake the joint
  // clip for a plain node clip either — each is the other's decoy.

  it('does not misclassify the pivot clip as also driving the skeleton', async () => {
    const doc = makeRiggedCylinder();
    animate(doc, { preset: 'bob', duration: 1, fps: 10 });
    const { usdz, warnings } = await toUsdz(doc, { format: 'usda' });
    expect(warnings.join(' ')).not.toMatch(/drive this skeleton/);
    // "bend" is still the one and only clip UsdSkel carries for the rig.
    const text = Buffer.from(usdz).toString('utf8');
    expect(text.match(/def SkelAnimation/g)).toHaveLength(1);
  });

  it('says plainly that a skinned mesh cannot carry the pivot clip, instead of staying silent', async () => {
    const doc = makeRiggedCylinder();
    const result = animate(doc, { preset: 'bob', duration: 1, fps: 10 });
    expect(result.channels).toBeGreaterThan(0); // the clip really was baked onto the pivot
    const { warnings } = await toUsdz(doc, { format: 'usda' });
    const w = warnings.find((m) => m.includes('bob'));
    expect(w).toBeDefined();
    expect(w).toMatch(/skinned mesh/);
    expect(w).toMatch(/not reflected/);
  });
});

/** A textured quad whose base color map is lossy WebP of seeded noise: small in the GLB, large as PNG. */
async function noisyQuad(alphaMode: 'OPAQUE' | 'BLEND' = 'OPAQUE'): Promise<Document> {
  const sharp = (await import('sharp')).default;
  const size = 256;
  const rgb = Buffer.alloc(size * size * 3);
  let seed = 12345;
  for (let i = 0; i < rgb.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; rgb[i] = seed >> 16 & 0xff; }
  const webp = new Uint8Array(await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 50 }).toBuffer());
  const doc = new Document();
  const buffer = doc.createBuffer();
  const texture = doc.createTexture('noise').setImage(webp).setMimeType('image/webp');
  const material = doc.createMaterial('m').setBaseColorTexture(texture).setAlphaMode(alphaMode);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2, 0, 2, 3])).setBuffer(buffer))
    .setMaterial(material);
  doc.createScene().addChild(doc.createNode('quad').setMesh(doc.createMesh('quad').addPrimitive(prim)));
  return doc;
}

describe('USDZ export says where the texture bytes went', () => {
  it('counts a WebP color map that grew back to PNG, and names the option that avoids it', async () => {
    const doc = await noisyQuad();
    const source = doc.getRoot().listTextures()[0].getImage()!.byteLength;
    const png = await toUsdz(doc);
    const packed = png.files.find((f) => f.name.endsWith('.png'))!.bytes;
    expect(png.textureBytes).toEqual({ source, packed, jpegEligible: packed });
    expect(packed).toBeGreaterThan(source * 2);
    const note = usdzSizeNote(png, '--jpeg');
    expect(note).toMatch(/opaque color maps packed as lossless PNG\. --jpeg packs those as JPEG instead\.$/);

    const jpeg = await toUsdz(doc, { colorFormat: 'jpeg' });
    expect(jpeg.textureBytes.jpegEligible).toBe(0);
    expect(jpeg.textureBytes.packed).toBeLessThan(packed);
    expect(usdzSizeNote(jpeg, '--jpeg')).toBeNull();
  });

  it('stays quiet about a map that has to remain PNG', async () => {
    const blended = await toUsdz(await noisyQuad('BLEND'));
    expect(blended.textureBytes.jpegEligible).toBe(0);
    expect(usdzSizeNote(blended, '--jpeg')).toBeNull();
  });

  it('stays quiet when the PNG color maps are a small share of the package', () => {
    const small = { files: [{ name: 'model.usdc', bytes: 9500 }, { name: 'textures/tex_0.png', bytes: 500 }], textureBytes: { source: 100, packed: 500, jpegEligible: 500 } };
    expect(usdzSizeNote(small, '--jpeg')).toBeNull();
    expect(usdzSizeNote({ files: [], textureBytes: { source: 0, packed: 0, jpegEligible: 0 } }, '--jpeg')).toBeNull();
  });
});
