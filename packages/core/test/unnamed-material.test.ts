import { describe, it, expect } from 'vitest';
import { Document, type Material } from '@gltf-transform/core';
import { analyze, getProfile } from '../src/index.js';

/**
 * A material without a `name` is still a material.
 *
 * glTF does not require one and AI generators routinely leave it out: a Meshy
 * text-to-3D export has `material: 0` on its only primitive, that material
 * has a base-color texture, and the report said the primitive "has no material
 * and will render with the default white PBR material". gltf-transform reads
 * an absent name as `''`, the primitive record kept only that name, and the
 * rules asked `!materialName`: "unnamed" and "none" were the same falsy value.
 *
 * The UV rule had the same join one step further on. It looked the material
 * up by name in the material list, where an unnamed one is listed as
 * "(unnamed)", so `''` found nothing and a textured primitive with no UVs was
 * reported as having no material; and a name two materials share finds the
 * first of them for both. The link is `materialIndex` now, and the name is
 * for display.
 */

/** A real 1x1 PNG: analyze reads image headers, so a stub buffer will not do. */
const PNG_1X1 = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
));

type Kind = 'none' | 'flat' | 'textured';
interface PrimSpec { material: Kind; name?: string; uvs?: boolean }

/** One mesh, one triangle per spec, each with its OWN material object. */
function scene(specs: PrimSpec[]): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh('m');
  for (const spec of specs) {
    const prim = doc.createPrimitive().setAttribute('POSITION', doc.createAccessor().setType('VEC3')
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer));
    if (spec.uvs) {
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2')
        .setArray(new Float32Array([0, 0, 1, 0, 0, 1])).setBuffer(buffer));
    }
    if (spec.material !== 'none') {
      // No argument = no name, which is what an exporter that omits it produces.
      const mat: Material = spec.name === undefined ? doc.createMaterial() : doc.createMaterial(spec.name);
      mat.setBaseColorFactor([1, 0.2, 0.4, 1]);
      if (spec.material === 'textured') {
        mat.setBaseColorTexture(doc.createTexture().setMimeType('image/png').setImage(PNG_1X1));
      }
      prim.setMaterial(mat);
    }
    mesh.addPrimitive(prim);
  }
  doc.createScene().addChild(doc.createNode('n').setMesh(mesh));
  return doc;
}

const report = (specs: PrimSpec[]) => analyze(scene(specs), { profile: getProfile('mobile-hero') });
const of = (r: ReturnType<typeof report>, ruleId: string) => r.findings.filter((f) => f.ruleId === ruleId);

describe('mat/no-material counts primitives without a material, not without a name', () => {
  it('says nothing about a primitive whose textured material is unnamed', () => {
    // The Meshy file: one primitive, material 0, a base-color texture, no name.
    const r = report([{ material: 'textured', uvs: true }]);
    expect(of(r, 'mat/no-material')).toHaveLength(0);
  });

  it('still fires when the primitive really has no material', () => {
    const [f, ...rest] = of(report([{ material: 'none', uvs: true }]), 'mat/no-material');
    expect(rest).toHaveLength(0);
    expect(f.severity).toBe('info');
    expect(f.message).toMatch(/^1 primitive\(s\) have no material/);
    expect(f.data).toEqual({ primitives: 1 });
  });

  it('counts only the bare primitive among named, unnamed and bare ones', () => {
    const [f] = of(report([
      { material: 'flat', name: 'Body', uvs: true },
      { material: 'textured', uvs: true },
      { material: 'flat', uvs: true },
      { material: 'none', uvs: true },
    ]), 'mat/no-material');
    expect(f.data).toEqual({ primitives: 1 });
  });
});

describe('a primitive record names its material by index', () => {
  it('points at the material list and repeats that entry\'s display name', () => {
    const r = report([
      { material: 'flat', name: 'Body', uvs: true },
      { material: 'none', uvs: true },
      { material: 'textured', uvs: true },
    ]);
    const [named, bare, unnamed] = r.geometry.primitives;
    expect(named).toMatchObject({ materialIndex: 0, materialName: 'Body' });
    expect(bare).toMatchObject({ materialIndex: null, materialName: null });
    expect(unnamed).toMatchObject({ materialIndex: 1, materialName: '(unnamed)' });
    for (const p of r.geometry.primitives) {
      if (p.materialIndex !== null) expect(r.materials[p.materialIndex].name).toBe(p.materialName);
    }
    expect(r.materials[1].textureSlots).toEqual(['baseColor']);
  });
});

describe('geo/missing-uvs judges each primitive by its own material', () => {
  it('is the error, not "no material", when an unnamed material samples a texture', () => {
    const [f, ...rest] = of(report([{ material: 'textured' }]), 'geo/missing-uvs');
    expect(rest).toHaveLength(0);
    expect(f.severity).toBe('error');
    expect(f.message).toMatch(/^1 primitive\(s\) have no TEXCOORD attribute but their material samples 1 texture slot\(s\) \(baseColor\)/);
  });

  it('is information, not "no material", when an unnamed material is a flat colour', () => {
    const [f, ...rest] = of(report([{ material: 'flat' }]), 'geo/missing-uvs');
    expect(rest).toHaveLength(0);
    expect(f.severity).toBe('info');
    expect(f.message).toMatch(/nothing reads UVs/);
  });

  it('splits two unnamed materials by what each one samples', () => {
    const found = of(report([{ material: 'textured' }, { material: 'flat' }]), 'geo/missing-uvs');
    expect(found.map((f) => [f.severity, (f.data as { primitives: number }).primitives])).toEqual([
      ['error', 1],
      ['info', 1],
    ]);
  });

  it('splits two materials that share a name the same way, in either order', () => {
    // A lookup by name returns the first match for both primitives.
    for (const order of [['flat', 'textured'], ['textured', 'flat']] as const) {
      const found = of(report(order.map((material) => ({ material, name: 'Material' }))), 'geo/missing-uvs');
      expect(found.map((f) => [f.severity, (f.data as { primitives: number }).primitives])).toEqual([
        ['error', 1],
        ['info', 1],
      ]);
    }
  });

  it('keeps the bare primitive a warning beside an unnamed textured one', () => {
    const found = of(report([{ material: 'none' }, { material: 'textured' }]), 'geo/missing-uvs');
    expect(found.map((f) => [f.severity, (f.data as { primitives: number }).primitives])).toEqual([
      ['error', 1],
      ['warn', 1],
    ]);
  });
});
