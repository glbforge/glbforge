/**
 * GLBForge MCP server — exposes the analyze/optimize/forge/export pipeline,
 * the agent-oriented inspection tools (validate / inspect_* / render), and
 * the generation APIs as MCP tools, so agents (Claude Code, Cursor, …) can
 * take an asset from generation to web-ready or AR-ready inside one
 * conversation.
 *
 * Design notes:
 * - Every tool answers with the common envelope
 *   `{ ok, summary, duration_ms, errors[], data }`. `errors` carries every
 *   diagnostic with a stable code, a severity and the prim_path it refers
 *   to; agents branch on codes and chain inspect → fix → re-validate on
 *   paths. Pre-existing payloads live under `data` unchanged.
 * - Results are COMPACT: verdict, the numbers that drive decisions, every
 *   error plus the top findings, `nextActions`, and a `drillDown` pointer.
 *   `inspect_report` returns any full section on demand.
 * - Nothing is fixed silently: every mutation the caller did not ask for
 *   (generated normals, joined primitives, transcoded textures, …) is an
 *   entry in `errors` with its own code.
 * - Mutating tools accept `dry_run` (return the diff, write nothing) and
 *   `render` (checkpoint image), and return `diff` + `post_validation`.
 * - Renders are deterministic PNGs from the software rasterizer; a failing
 *   SSIM returns a reference | result | change sheet.
 * - Written files carry a sha256 so agents and CI can check determinism.
 * - Tool annotations mark read-only tools so clients can auto-approve them.
 * - Generation tools are split into create/status/download: tasks take
 *   minutes and MCP clients time out long calls.
 * - Deterministic: same file + same arguments = same JSON and same pixels.
 */
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { basename, isAbsolute, join as joinPath, resolve as resolvePath } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { Document, Logger } from '@gltf-transform/core';
import {
  alignmentScore,
  analyze,
  animate,
  ANIMATE_PRESETS,
  PIVOT_NAME,
  inspectAnimation,
  applyPerceptualVerdict,
  auditDirectory,
  BUDGET_METHODOLOGY_URL,
  createNodeIO,
  detectKtx2Encoder,
  diag,
  diffScenes,
  extrudeImage,
  findUsdzEntry,
  fromGltf,
  fromUsd,
  getProfile,
  isUsageEnabled,
  MESHOPT_DECODER_HINT,
  optimize,
  perceptualDiff,
  buildLod,
  profileLabel,
  PROFILES,
  readUsdLayer,
  readUsdz,
  sharpTextureDecoder,
  snapshotScene,
  toStl,
  toUsdz,
  usdzSizeNote,
  usageFile,
  validateScene,
  type AnalysisResult,
  type Diagnostic,
  type OptimizeSummary,
  type SceneIR,
  type SceneSnapshot,
  previewMatte,
  parseHexColor,
} from '@glbforge/core';
import { FAL_MODELS, FalClient, MeshyClient, type TaskKind } from '@glbforge/meshy';
import { registerAgentTools, registerEnvelopeTool } from './agent-tools.js';
import { compact, section, visualFidelityOf, type ReportSection } from './compact.js';
import { note, plural, reply as envelopeReply, severityTail } from './envelope.js';
import { findingsToDiagnostics } from './findings.js';
import { prepareOut, writeOutAtomic } from './outputs.js';
import { renderComparison, renderPreview, type ImageBlock, type PreviewKind } from './preview.js';
import type { ToolName } from './schemas.js';

const VERSION: string = (() => {
  try {
    return createRequire(import.meta.url)('../package.json').version;
  } catch {
    return '0.0.0';
  }
})();

/** Load `.env` from the client's project dir (never overrides real env vars, never logs values). */
export function loadDotEnv(cwd = process.cwd()): void {
  try {
    for (const line of readFileSync(joinPath(cwd, '.env'), 'utf8').split('\n')) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !line.trimStart().startsWith('#') && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch { /* no .env — fine */ }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Tool annotations: lets clients auto-approve read-only tools. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITES_FILES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const NETWORK = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const PROFILE_ENUM = z.string().describe(`Budget profile: ${Object.keys(PROFILES).join(' | ')}; pin a version with name@N (e.g. mobile-hero@1)`);
const PREVIEW_ENUM = z.enum(['thumbnail', 'turntable', 'compare', 'none']);
const previewField = (what: string) => PREVIEW_ENUM.default('thumbnail')
  .describe(`Rendered PNG of ${what} returned with the result: thumbnail (one 3/4 view) | turntable (4 angles tiled 2x2) | none`);
const RENDER_FLAG = z.boolean().optional().describe('Checkpoint render: true = attach a thumbnail even if preview=none, false = no image (overrides preview)');
const DRY_RUN = z.boolean().default(false).describe('Compute everything in memory and return the diff it would apply; write nothing');

type IO = Awaited<ReturnType<typeof createNodeIO>>;

/** Envelope reply with the legacy payload under `data`. */
const reply = (data: Record<string, unknown>, summary: string, opts: { image?: ImageBlock | null; errors?: Diagnostic[] } = {}) =>
  envelopeReply(data, { summary, image: opts.image, errors: opts.errors });

const previewKind = (preview: string, render: boolean | undefined): PreviewKind | 'compare' =>
  render === false ? 'none' : render === true && preview === 'none' ? 'thumbnail' : (preview as PreviewKind | 'compare');

/**
 * The cut, before any geometry: an image of what survives plus the numbers
 * that decided it.
 *
 * An agent choosing a tolerance otherwise has to forge, render and squint at a
 * 3D thumbnail for every value — seconds each, and the thing it needs to judge
 * (which pixels were kept) is not what the thumbnail shows. This answers the
 * actual question, in milliseconds, and writes nothing.
 */
/** A pinned number, an explicit sweep, or nothing — the three ways to say it. */
const matteTuning = (value: number | 'auto' | undefined) =>
  value === 'auto' ? { tune: true } : typeof value === 'number' ? { tolerance: value } : undefined;

async function mattePreviewReply(path: string, bytes: Buffer, tolerance?: number | 'auto') {
  // Core decodes at exactly the resolution the forge traces at, so this is the
  // cut the forge would make rather than a different one at a different scale.
  // Unpinned, a preview TUNES: an agent asking "what does this look like cut
  // out" is really asking "what is the best cut here", and the sweep costs a
  // fraction of the forge it is deciding about.
  const { matte, png, tolerance: chosen, tuned } = await previewMatte(
    new Uint8Array(bytes),
    typeof tolerance === 'number' ? { tolerance } : { tune: true },
  );

  const usable = matte.confidence >= 0.4;
  const errors: Diagnostic[] = [diag(
    'SUBJECT_LIFTED', '/Asset',
    `${matte.version}: ${(matte.coverage * 100).toFixed(0)}% of the frame, ${matte.components} piece(s), `
    + `${matte.holes} hole(s), confidence ${(matte.confidence * 100).toFixed(0)}%`
    + (matte.notes.length ? ` — ${matte.notes.join('; ')}` : '')
    + (usable ? '' : '. Below the 40% floor: extrude_image would refuse this cut.'),
  )];
  return reply({
    path,
    preview_only: true,
    written: false,
    matte: {
      version: matte.version,
      confidence: matte.confidence,
      coverage: matte.coverage,
      components: matte.components,
      holes: matte.holes,
      dropped_components: matte.droppedComponents,
      background_uniformity: matte.backgroundUniformity,
      edge_contrast: matte.edgeContrast,
      tolerance: chosen,
      auto_tuned: !!tuned,
      ladder: tuned,
      usable,
      notes: matte.notes,
    },
    // What to actually do about a given failure, rather than a number to stare at.
    nextActions: usable
      ? [{ tool: 'extrude_image', args: { path, matte: 'auto', matte_tolerance: chosen }, note: 'forge this cut' }]
      : [
        // The ladder was already swept, so there is no better tolerance to
        // suggest: every rung scored below the floor. The honest next step is
        // a different route, not another guess at the same knob.
        { tool: 'generate_image_to_3d', args: { path }, note: 'no tolerance separated a subject — this is a scene, not an object on a plain ground: generate instead of forging' },
        { tool: 'extrude_image', args: { path, matte: 'auto', matte_preview: true, matte_tolerance: chosen }, note: 'or re-preview after cropping closer to the subject, which is what usually rescues a cut like this' },
      ],
  },
  `Matte preview of ${basename(path)}: ${(matte.coverage * 100).toFixed(0)}% kept, confidence ${(matte.confidence * 100).toFixed(0)}% at tolerance ${chosen}${tuned ? ' (best of 8 swept)' : ''}${usable ? '' : ' — below the floor, this cut would be refused'}`,
  { image: { type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' }, errors });
}

// A relative `path` resolves against this server process's own cwd, which a
// client may launch anywhere (MCP host configs rarely set `cwd`) — not the
// directory an agent has in mind. On failure, say what was actually tried so
// a wrong-cwd miss reads as one, not as a phantom missing file.
async function readInputFile(path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const hint = isAbsolute(path)
      ? ''
      : ` (resolved to ${resolvePath(path)}; server cwd is ${process.cwd()} — pass an absolute path if that's not where you expected)`;
    throw Object.assign(new Error(`Cannot read ${path}${hint}: ${detail}`), { code: 'FILE_NOT_FOUND' });
  }
}

async function readDoc(path: string): Promise<{ doc: Document; bytes: Buffer }> {
  const bytes = await readInputFile(path);
  const io = await createNodeIO();
  let doc: Document;
  try { doc = await io.readBinary(new Uint8Array(bytes)); } catch (err) { throw Object.assign(new Error(`${basename(path)} could not be parsed as GLB: ${err instanceof Error ? err.message : String(err)}`), { code: 'FILE_UNREADABLE' }); }
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  return { doc, bytes };
}

const quiet = (doc: Document) => { doc.setLogger(new Logger(Logger.Verbosity.ERROR)); return doc; };

function fidelityOf(summary: OptimizeSummary, after: AnalysisResult) {
  const visual = visualFidelityOf(after);
  return {
    geometricBound: summary.fidelityBound,
    ...(visual ? { ssimMin: visual.ssimMin, ssimMean: visual.ssimMean, worstView: visual.worstView, threshold: visual.threshold, passed: visual.passed }
      : { ssim: null, note: 'perceptual verification skipped' }),
  };
}

/** Geometry-only LOD chain from the already-optimized bytes. */
async function writeLods(
  io: IO, outBytes: Uint8Array, outPath: string, prof: ReturnType<typeof getProfile>,
  lods: number[] | undefined, compress: boolean, dryRun: boolean,
): Promise<Array<{ path: string; bytes: number; sha256: string; target: number; triangles: number; method: string }>> {
  const files = [];
  for (let i = 0; i < (lods?.length ?? 0); i++) {
    const lodDoc = quiet(await io.readBinary(outBytes));
    const lod = await buildLod(lodDoc, lods![i], { profile: prof, compress });
    const lodPath = outPath.replace(/\.glb$/i, `.lod${i + 1}.glb`);
    const lodBytes = await io.writeBinary(lodDoc);
    if (!dryRun) await writeOutAtomic(lodPath, lodBytes);
    if (lod.triangles > lods![i] * 1.15) note(diag('LOD_TARGET_MISSED', '/Asset', `LOD ${i + 1} reached ${lod.triangles.toLocaleString('en-US')} triangles against a target of ${lods![i].toLocaleString('en-US')} (${lod.method}).`, { data: { lod: i + 1, target: lods![i], triangles: lod.triangles } }));
    files.push({ path: lodPath, bytes: lodBytes.byteLength, sha256: sha256(lodBytes), target: lods![i], triangles: lod.triangles, method: lod.method });
  }
  return files;
}

/**
 * The image an agent should see after an optimization: the requested preview,
 * or — when SSIM failed or `compare` was asked for — reference | result |
 * change heatmap for the weakest camera.
 */
async function previewOrComparison(afterDoc: Document, preview: PreviewKind | 'compare', summary: OptimizeSummary) {
  const p = summary.perceptual;
  const wantCompare = preview === 'compare' || (p && !p.passed && preview !== 'none');
  if (wantCompare && p?.rendered) {
    const i = Math.max(0, p.rendered.reference.findIndex((v) => v.name === p.worstView));
    return (await renderComparison(p.rendered.reference[i], p.rendered.candidate[i])).image;
  }
  if (preview === 'compare') return (await renderPreview(afterDoc, 'thumbnail'))?.image;
  return (await renderPreview(afterDoc, preview))?.image;
}

// --- post-validation / diff helpers for mutating tools ------------------------

const stripDiag = <T extends { diagnostics: Diagnostic[] }>(x: T) => { const { diagnostics, ...rest } = x; return { rest, diagnostics }; };

async function glbScene(io: IO, bytes: Uint8Array, path: string): Promise<SceneIR> {
  const doc = quiet(await io.readBinary(bytes));
  return fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
}

/** validate(mode=quick) of a produced GLB, as an agent would call it, without a second round-trip. */
function postValidation(ir: SceneIR, extra: Parameters<typeof validateScene>[1] = {}) {
  const { rest, diagnostics } = stripDiag(validateScene(ir, extra));
  return { validation: { path: ir.sourcePath, mode: 'quick', ...rest }, diagnostics };
}

function usdzScene(bytes: Uint8Array, outPath: string) {
  const container = readUsdz(bytes);
  if (!container.layer) throw new Error('export produced a usdz without a layer');
  const layer = readUsdLayer(container.layer.data);
  const layerName = container.layer.name;
  const ir = fromUsd(layer, { format: 'usdz', sourcePath: outPath, fileBytes: bytes.byteLength, layerName, resolveAsset: (p) => findUsdzEntry(container, p, layerName)?.data ?? null, diagnostics: container.diagnostics });
  return { ir, container, layer };
}

const EMPTY_SNAPSHOT: SceneSnapshot = { prims: new Map(), scene: {}, rootPath: '/Asset' };

/** Turn optimize()'s step log into "we changed this without being asked" diagnostics. */
function optimizeDiagnostics(summary: OptimizeSummary, before: SceneIR, after: SceneIR): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const step of summary.steps) {
    let m: RegExpExecArray | null;
    if ((m = /^join (\d+)->(\d+) prims$/.exec(step))) out.push(diag('PRIMITIVES_JOINED', '/Asset', `Primitives sharing a material were joined: ${m[1]} → ${m[2]} draw calls; their prim paths changed (see diff).`, { data: { before: +m[1], after: +m[2] } }));
    else if (step === 'smooth-normals') out.push(diag('NORMALS_GENERATED', before.meshes.find((x) => x.normalsSource === 'missing')?.path ?? '/Asset', 'Smooth vertex normals were generated for primitives that had none.', { property: 'normals' }));
    else if (step === 'weld') out.push(diag('MESH_WELDED', '/Asset', 'Duplicate vertices were welded.'));
    else if ((m = /^simplify\(error=([\d.]+)\) -> ([\d,]+)/.exec(step))) out.push(diag('MESH_SIMPLIFIED', after.meshes.reduce((b, x) => (x.triangleCount > (b?.triangleCount ?? -1) ? x : b), after.meshes[0])?.path ?? '/Asset', `Simplified to ${m[2]} triangles (meshopt error tolerance ${m[1]}).`, { data: { error: +m[1] } }));
    else if (step.startsWith('textures ->')) out.push(diag('TEXTURES_REENCODED', after.textures[0]?.path ?? '/Asset', `Textures ${step.replace('textures -> ', '')}.`));
  }
  // prune folds a single-colour base-color texture into the material factor,
  // which is free and invisible — and takes the UV set that existed only to
  // sample it. Every other thing the pipeline does on its own is reported with
  // a code; this was not, so the only trace was a UV finding on the output that
  // read like a defect in the asset rather than a decision we made.
  const dropped = before.textures.filter((t) => !after.textures.some((a) => a.name === t.name));
  if (dropped.length) {
    const uvsLost = before.meshes.some((m) => m.uvs.length > 0)
      && after.meshes.every((m) => m.uvs.length === 0);
    out.push(diag('TEXTURES_FOLDED', dropped[0].path,
      `${dropped.length} texture(s) carried a single colour and were folded into the material factor: ${dropped.map((t) => t.name).join(', ')}.`
      + (uvsLost ? ' The UV set that fed them went too — nothing samples a texture now.' : ''),
      { data: { textures: dropped.map((t) => t.name), uv_sets_dropped: uvsLost } }));
  }
  if (before.nodes.filter((n) => !n.isJoint).length > after.nodes.filter((n) => !n.isJoint).length && summary.steps.some((s) => s.startsWith('join'))) {
    out.push(diag('HIERARCHY_FLATTENED', '/Asset', `Node hierarchy flattened: ${before.nodes.length} → ${after.nodes.length} nodes.`, { data: { before: before.nodes.length, after: after.nodes.length } }));
  }
  const p = summary.perceptual;
  if (p) {
    out.push(p.passed
      ? diag('FIDELITY_MEASURED', '/Asset', `Visual fidelity SSIM ${p.ssimMin} (min, ${p.worstView}) ≥ floor ${p.threshold}.`, { data: { ssimMin: p.ssimMin, ssimMean: p.ssimMean, threshold: p.threshold, worstView: p.worstView } })
      : diag('FIDELITY_BELOW_FLOOR', '/Asset', `Visual fidelity SSIM ${p.ssimMin} (min, ${p.worstView}) is below the floor ${p.threshold}.`, { data: { ssimMin: p.ssimMin, ssimMean: p.ssimMean, threshold: p.threshold, worstView: p.worstView } }));
  }
  return out;
}

/** The USDZ exporter's free-text warnings → codes. */
function usdzDiagnostics(warnings: string[], before: SceneIR, result: { textures: number }): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const w of warnings) {
    const prim = /^([A-Za-z0-9_]+):/.exec(w)?.[1];
    const path = prim ? before.nodes.find((n) => n.path.endsWith(`/${prim}`) || n.path.includes(`/${prim.replace(/_\d+$/, '')}_`))?.path ?? `/Asset/${prim}` : '/Asset';
    if (/morph targets/i.test(w)) out.push(diag('MORPH_TARGETS_DROPPED', path, w));
    else if (/more than 4 joint/i.test(w)) out.push(diag('INFLUENCES_TRUNCATED', path, w));
    else if (/Node animations without a skin/i.test(w)) out.push(diag('NODE_ANIMATION_DROPPED', path, w));
    else if (/not representable/i.test(w)) out.push(diag('MATERIAL_FEATURE_UNSUPPORTED', before.materials.find((m) => w.startsWith(m.name) || w.includes(m.name))?.path ?? path, w));
    else if (/TEXCOORD_/i.test(w)) out.push(diag('UV_FLIPPED', path, w, { severity: 'warning' }));
    else if (/not a triangle list/i.test(w)) out.push(diag('MESH_EMPTY', path, w));
    else out.push(diag('USD_SCHEMA_ERROR', path, w, { severity: 'warning' }));
  }
  const missingNormals = before.meshes.filter((m) => m.normalsSource === 'missing');
  if (missingNormals.length) out.push(diag('NORMALS_GENERATED', missingNormals[0].path, `Smooth normals were generated for ${plural(missingNormals.length, 'primitive')} that had none.`, { property: 'normals' }));
  if (before.meshes.some((m) => m.uvs.length)) out.push(diag('UV_FLIPPED', '/Asset', 'Texture V coordinates were flipped (glTF top-down → USD bottom-up st primvar).'));
  const bare = before.meshes.filter((m) => m.material === null && m.mode === 'triangles');
  if (bare.length) out.push(diag('DEFAULT_MATERIAL_BOUND', bare[0].path, `A neutral default material was bound to ${plural(bare.length, 'primitive')} that had none: ${bare.map((m) => m.path).join(', ')}.`, { property: 'material:binding' }));
  const transcoded = before.textures.filter((t) => t.mimeType && t.mimeType !== 'image/png' && t.mimeType !== 'image/jpeg');
  if (transcoded.length && result.textures) out.push(diag('TEXTURE_TRANSCODED', transcoded[0].path, `${plural(transcoded.length, 'texture')} transcoded from ${[...new Set(transcoded.map((t) => t.mimeType))].join(', ')} to PNG/JPEG.`));
  if (before.animations.length > 1) out.push(diag('CLIPS_DROPPED', before.animations[1].path, `Only the first clip ("${before.animations[0].name}") was exported; ${before.animations.length - 1} dropped.`, { data: { clips: before.animations.map((a) => a.name) } }));
  return out;
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'glbforge', version: VERSION });
  const tool = <Args extends z.ZodRawShape>(name: ToolName, config: { description: string; annotations: Record<string, boolean>; inputSchema: Args }, handler: (args: z.objectOutputType<Args, z.ZodTypeAny>) => Promise<ReturnType<typeof envelopeReply>>) =>
    registerEnvelopeTool(server, name, config, handler);

  registerAgentTools(server);

  tool('capabilities', {
    annotations: READ_ONLY,
    description:
      'What this GLBForge install can do right now: versions, which generation providers have keys ' +
      '(FAL_KEY → generate_image_to_3d; MESHY_API_KEY → meshy_*), whether a KTX2 encoder is installed ' +
      '(textureFormat=ktx2), profiles, and the working directory .env is read from. Call it before planning ' +
      'a generation or KTX2 route so you never hit a missing-key error mid-plan.',
    inputSchema: {},
  }, async () => {
    const ktx2 = await detectKtx2Encoder().catch(() => null);
    let coreVersion = 'unknown';
    try {
      // core's exports map hides package.json; resolve the entry and walk up.
      const entry = createRequire(import.meta.url).resolve('@glbforge/core');
      coreVersion = JSON.parse(readFileSync(joinPath(entry, '..', '..', 'package.json'), 'utf8')).version;
    } catch { /* optional */ }
    const fal = !!process.env.FAL_KEY, meshy = !!process.env.MESHY_API_KEY;
    const usageOn = await isUsageEnabled();
    return reply({
      versions: { mcp: VERSION, core: coreVersion, node: process.version },
      cwd: process.cwd(),
      usage: { enabled: usageOn, file: await usageFile(), note: usageOn ? 'local opt-in usage counter is on: every call is appended to the file above, nothing leaves the machine; `glbforge usage` reports invocations per asset' : 'off; opt in with GLBFORGE_USAGE=1 or `glbforge usage --enable` (local only, never networked)' },
      generation: {
        fal: { available: fal, models: ['hunyuan', 'trellis'], tool: 'generate_image_to_3d' },
        meshy: { available: meshy, tool: 'meshy_create_task' },
      },
      ktx2: { available: !!ktx2, encoder: ktx2 ?? null, note: ktx2 ? 'textureFormat=ktx2 works' : 'install basisu (brew install basis_universal) or toktx to enable textureFormat=ktx2' },
      deterministic: { forge: true, optimize: true, previews: true, generation: false },
      profiles: Object.values(PROFILES).map((p) => profileLabel(p)),
      performanceProfiles: ['ios_ar', 'visionos', 'web'],
      formats: { read: ['glb', 'gltf', 'usdz', 'usda', 'usdc'], write: ['glb', 'usdz', 'stl', 'png', 'gif'] },
      methodology: BUDGET_METHODOLOGY_URL,
      previews: 'every GLB-touching tool can return a PNG (preview / render); optimize/ship return a reference|result|change sheet when SSIM fails',
      envelope: 'every response is { ok, summary, duration_ms, errors[{code, severity, prim_path, property, message, suggested_fix}], data }; codes are documented in docs/error-codes.md',
    }, `GLBForge MCP ${VERSION} (core ${coreVersion}): fal ${fal ? 'ready' : 'no key'}, Meshy ${meshy ? 'ready' : 'no key'}, KTX2 ${ktx2 ? 'ready' : 'no encoder'}; reads glb/gltf/usdz/usda/usdc`);
  });

  tool('compare_glb', {
    annotations: READ_ONLY,
    description:
      'Measure how faithfully a candidate GLB matches a reference: visual SSIM over four fixed cameras ' +
      '(gated on the profile floor) plus geometric alignment (point-to-surface chamfer, F-scores, proportion IoU). ' +
      'Returns a reference | candidate | change-heatmap sheet for the weakest view. Use it to judge any ' +
      'optimization, a regenerated asset against the original, or two generators against each other.',
    inputSchema: {
      reference: z.string().describe('Absolute path to the reference .glb (e.g. the original)'),
      candidate: z.string().describe('Absolute path to the candidate .glb (e.g. the optimized file)'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      minSsim: z.number().min(0).max(1).optional().describe('Override the SSIM floor'),
      textures: z.boolean().default(true).describe('Include base-color textures in the renders'),
      geometry: z.boolean().default(false).describe('Also run the geometric alignment score (chamfer, F-scores, IoU). Costs seconds on 100k-tri meshes and up to a minute on multi-million-tri inputs; the visual score alone takes ~5s'),
      size: z.number().int().min(64).max(512).default(256),
    },
  }, async ({ reference, candidate, profile, minSsim, textures, geometry, size }) => {
    const ref = await readDoc(reference);
    const cand = await readDoc(candidate);
    const threshold = minSsim ?? getProfile(profile).minSsim;
    const visual = await perceptualDiff(ref.doc, cand.doc, {
      size, textureDecoder: textures ? sharpTextureDecoder() : undefined, keepViews: true,
    });
    const i = Math.max(0, visual.rendered!.reference.findIndex((v) => v.name === visual.worstView));
    const sheet = await renderComparison(visual.rendered!.reference[i], visual.rendered!.candidate[i]);
    const align = geometry ? alignmentScore(cand.doc, ref.doc, { samples: 8000 }) : null;
    const { rendered: _rendered, ...visualOut } = visual;
    const passed = visual.ssimMin >= threshold;
    const errors = [passed
      ? diag('FIDELITY_MEASURED', '/Asset', `SSIM min ${visual.ssimMin} at ${visual.worstView} ≥ floor ${threshold}.`, { data: { ssimMin: visual.ssimMin, threshold } })
      : diag('FIDELITY_BELOW_FLOOR', '/Asset', `SSIM min ${visual.ssimMin} at ${visual.worstView} is below the floor ${threshold}.`, { data: { ssimMin: visual.ssimMin, threshold } })];
    return reply({
      reference, candidate,
      visual: { ...visualOut, threshold, passed },
      ...(align ? { geometry: align } : {}),
      sheet: { views: sheet.views, cameras: sheet.cameras, note: 'reference | candidate | change (black=same, yellow→red=more change)' },
    }, `${basename(candidate)} vs ${basename(reference)}: SSIM min ${visual.ssimMin} (mean ${visual.ssimMean}) ${passed ? 'passes' : 'FAILS'} the ${threshold} floor, weakest view ${visual.worstView}${align ? `; chamfer ${align.chamfer}` : ''}`, { image: sheet.image, errors });
  });

  tool('list_profiles', {
    annotations: READ_ONLY,
    description:
      'List the web performance budget profiles: triangle/draw-call/texture/file-size/GPU-memory caps, ' +
      'the minimum visual-fidelity SSIM an optimization must keep, the profile version to pin in CI, ' +
      'and (with rationale=true) why each cap is what it is. (AR targets — ios_ar, visionos — live in analyze_performance.)',
    inputSchema: {
      rationale: z.boolean().default(false).describe('Include the per-cap methodology text'),
    },
  }, async ({ rationale }) => reply({
    methodology: BUDGET_METHODOLOGY_URL,
    profiles: Object.values(PROFILES).map((p) => ({
      name: p.name, version: p.version, pin: profileLabel(p), description: p.description,
      maxTriangles: p.maxTriangles, maxDrawCalls: p.maxDrawCalls, maxMaterials: p.maxMaterials,
      maxTextureSize: p.maxTextureSize, maxTextureBytes: p.maxTextureBytes,
      maxTextureVramBytes: p.maxTextureVramBytes, maxFileBytes: p.maxFileBytes, minSsim: p.minSsim,
      ...(rationale ? { rationale: p.rationale } : {}),
    })),
  }, `${Object.keys(PROFILES).length} budget profiles: ${Object.values(PROFILES).map(profileLabel).join(', ')}`));

  tool('analyze_glb', {
    annotations: READ_ONLY,
    description:
      'Analyze a GLB/glTF against a web performance budget. Returns a compact report card ' +
      '(score, pass/fail, key numbers, every error + top findings, nextActions) plus a rendered thumbnail; ' +
      'errors[] carries every finding with a code and prim_path. Call inspect_report for full findings/textures/topology, ' +
      'inspect_all for the format-agnostic view. Run before and after any optimization.',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb file'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      topology: z.boolean().default(true).describe('Run the (slower) weld/edge topology pass'),
      preview: previewField('the asset'),
      render: RENDER_FLAG,
    },
  }, async ({ path, profile, topology, preview, render }) => {
    const { doc, bytes } = await readDoc(path);
    const result = analyze(doc, { profile: getProfile(profile), topology, filePath: path, fileBytes: bytes.byteLength });
    const ir = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const card = compact(result);
    return reply({ ...card, sha256: sha256(bytes) },
      `${basename(path)}: score ${result.score}/100, ${card.verdict} for ${profileLabel(result.profile)} — ${result.geometry.triangles.toLocaleString('en-US')} triangles, ${(bytes.byteLength / 1048576).toFixed(2)} MB, ${card.findings.errors} errors / ${card.findings.warnings} warnings`,
      { image: image?.image, errors: findingsToDiagnostics(result, ir) });
  });

  tool('inspect_report', {
    annotations: READ_ONLY,
    description:
      'Drill into an analysis: full findings (with fix suggestions and rule data), per-texture stats, ' +
      'materials, welded-space topology, geometry per primitive, scene/generator facts, or the whole report. ' +
      'Re-analyzes deterministically, so it works on any file at any time.',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb file'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      section: z.enum(['findings', 'textures', 'materials', 'topology', 'geometry', 'scene', 'all']).default('findings'),
      ruleId: z.string().optional().describe('findings only: exact rule id or prefix, e.g. "tex" or "perf/file-size"'),
      severity: z.enum(['error', 'warn', 'info']).optional().describe('findings only'),
    },
  }, async ({ path, profile, section: which, ruleId, severity }) => {
    const { doc, bytes } = await readDoc(path);
    const needsTopology = which === 'topology' || which === 'all' || which === 'findings';
    const result = analyze(doc, { profile: getProfile(profile), topology: needsTopology, filePath: path, fileBytes: bytes.byteLength });
    const ir = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    return reply(section(result, which as ReportSection, { ruleId, severity }) as Record<string, unknown>,
      `${which} of ${basename(path)} (${profileLabel(result.profile)}): score ${result.score}/100, ${result.findings.length} findings`,
      { errors: which === 'findings' || which === 'all' ? findingsToDiagnostics(result, ir) : [] });
  });

  tool('render_preview', {
    annotations: WRITES_FILES,
    description:
      'Render a GLB with the deterministic software rasterizer (no GPU): one thumbnail or a 2x2 ' +
      'turntable of four angles. Use it to look at an asset before deciding, or to verify a result. ' +
      'Optionally saves the PNG. (For front / N-angle / custom cameras, animation frames, and USD inputs use `render`.)',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb'),
      view: z.enum(['thumbnail', 'turntable']).default('turntable'),
      size: z.number().int().min(64).max(1024).default(256).describe('Pixels per view'),
      out: z.string().optional().describe('Absolute path to also save the PNG'),
    },
  }, async ({ path, view, size, out }) => {
    await prepareOut(out);
    const { doc } = await readDoc(path);
    const preview = (await renderPreview(doc, view, size))!;
    if (out) await writeOutAtomic(out, preview.png);
    return reply({ path, views: preview.views, camera: preview.cameras[0].camera, cameras: preview.cameras, width: preview.width, height: preview.height, ...(out ? { out } : {}) },
      `Rendered ${view} of ${basename(path)} (${preview.width}x${preview.height})${out ? ` → ${out}` : ''}`, { image: preview.image });
  });

  tool('ship_asset', {
    annotations: WRITES_FILES,
    description:
      'One call from anything to web-ready. A .glb is optimized to the budget and gated. ' +
      'An image is routed: flat artwork forges instantly (free); photographic input returns ' +
      'a routing instruction to call generate_image_to_3d (then optimize_glb the result). ' +
      'Returns the compact report, a geometric fidelity bound, the measured visual-fidelity SSIM ' +
      '(fixed-camera renders before vs after), a sha256 of the output, diff + post_validation, and a thumbnail — or a ' +
      'reference | result | change sheet when SSIM fails. dry_run=true returns the diff without writing.',
    inputSchema: {
      input: z.string().describe('Absolute path: .glb or image (png/jpg/webp/svg)'),
      out: z.string().optional().describe('Output path (default: <input>.web.glb)'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      textureFormat: z.enum(['webp', 'ktx2']).default('webp'),
      verify: z.boolean().default(true).describe('Perceptual (SSIM) verification; a failing SSIM fails the report'),
      targetTriangles: z.number().int().positive().optional().describe('Override the profile triangle target'),
      lods: z.array(z.number().int().positive()).optional().describe('Extra geometry-only LOD files, e.g. [40000, 10000]'),
      preview: previewField('the shipped asset'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ input, out, profile, textureFormat, verify, targetTriangles, lods, preview, render, dry_run }) => {
    const prof = getProfile(profile);
    const io = await createNodeIO();
    const outPath = out ?? input.replace(/\.(glb|png|jpe?g|webp|svg)$/i, '') + '.web.glb';
    await prepareOut(outPath, dry_run);

    const finish = async (doc: Document, sourceBytes: number, beforeIr: SceneIR | null) => {
      quiet(doc);
      const before = beforeIr ? snapshotScene(beforeIr) : EMPTY_SNAPSHOT;
      const summary = await optimize(doc, { profile: prof, textureFormat, verify, targetTriangles, keepViews: true });
      const outBytes = await io.writeBinary(doc);
      if (!dry_run) await writeOutAtomic(outPath, outBytes);
      const afterDoc = quiet(await io.readBinary(outBytes));
      const after = analyze(afterDoc, { profile: prof, filePath: outPath, fileBytes: outBytes.byteLength });
      if (summary.perceptual) applyPerceptualVerdict(after, summary.perceptual, { lostAt: summary.fidelityLostAt, geometrySsimMin: summary.geometrySsimMin });
      const afterIr = fromGltf(afterDoc, { format: 'glb', sourcePath: outPath, fileBytes: outBytes.byteLength });
      const lodFiles = await writeLods(io, outBytes, outPath, prof, lods, true, dry_run);
      const image = await previewOrComparison(afterDoc, previewKind(preview, render), summary);
      const post = postValidation(afterIr);
      const errors = [...(beforeIr ? optimizeDiagnostics(summary, beforeIr, afterIr) : []), ...findingsToDiagnostics(after, afterIr), ...post.diagnostics];
      if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${outPath} was not written.`));
      const card = compact(after);
      return reply({
        outPath,
        sha256: sha256(outBytes),
        savedPct: sourceBytes ? Math.round((1 - outBytes.byteLength / sourceBytes) * 1000) / 10 : null,
        steps: summary.steps,
        fidelity: fidelityOf(summary, after),
        report: card,
        ...(lodFiles.length ? { lods: lodFiles } : {}),
        dry_run, written: !dry_run,
        diff: diffScenes(before, afterIr),
        post_validation: post.validation,
      }, `${dry_run ? 'Would ship' : 'Shipped'} ${basename(input)} → ${basename(outPath)}: ${summary.trianglesBefore.toLocaleString('en-US')} → ${summary.trianglesAfter.toLocaleString('en-US')} triangles, ${(outBytes.byteLength / 1048576).toFixed(2)} MB${summary.perceptual ? `, SSIM ${summary.perceptual.ssimMin} ${summary.perceptual.passed ? 'ok' : 'FAIL'}` : ''}, ${card.verdict} (${profileLabel(prof)})`, { image, errors });
    };

    if (/\.glb$/i.test(input)) {
      const { doc, bytes } = await readDoc(input);
      const beforeIr = fromGltf(doc, { format: 'glb', sourcePath: input, fileBytes: bytes.byteLength });
      return finish(doc, bytes.byteLength, beforeIr);
    }
    try {
      const raw = new Uint8Array(await readFile(input));
      // layers: 'auto' — flat-colour artwork layers, a gradient or a painting
      // stays one shell instead of stacked slabs with noisy contours.
      const { doc } = await extrudeImage(raw, { layers: 'auto', pillow: 0.02, maxReliefTriangles: 24_000 });
      return finish(doc, raw.byteLength, null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/photograph|noisy mask/i.test(message)) {
        return reply({
          routed: 'generation',
          reason: 'Input looks photographic — deterministic forging would produce mush.',
          nextActions: [
            { tool: 'generate_image_to_3d', args: { image: input, model: 'hunyuan' } },
            { tool: 'generation_status', note: 'poll until COMPLETED, download with out=...' },
            { tool: 'ship_asset', note: 'then ship the downloaded .glb' },
          ],
          dry_run, written: false, diff: { added_prims: [], removed_prims: [], changed_properties: [], summary: 'nothing written' }, post_validation: null,
        }, `${basename(input)} looks photographic: routed to generate_image_to_3d (nothing written)`, { errors: [diag('ROUTED_TO_GENERATION', '', message)] });
      }
      throw err;
    }
  });

  tool('audit_directory', {
    annotations: READ_ONLY,
    description:
      'Analyze every GLB in a directory against a budget profile in one call. ' +
      'Returns a per-file score table plus the failing list — then call ' +
      'optimize_glb on each failure (or ask before bulk-optimizing).',
    inputSchema: {
      dir: z.string().describe('Absolute directory path'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      recursive: z.boolean().default(false),
    },
  }, async ({ dir, profile, recursive }) => {
    const audit = await auditDirectory(dir, { profile: getProfile(profile), recursive });
    const errors = audit.results.filter((r) => r.error).map((r) => diag('FILE_UNREADABLE', '', `${r.path}: ${r.error}`));
    return reply({
      ...audit,
      nextActions: audit.failing.map((path) => ({ tool: 'optimize_glb', args: { path, profile } })),
    }, `Audited ${plural(audit.scanned, 'GLB')} in ${dir} against ${profile}: ${audit.failing.length} failing${audit.truncated ? `, ${audit.truncated} not analyzed (limit)` : ''}`, { errors });
  });

  tool('optimize_glb', {
    annotations: WRITES_FILES,
    description:
      'Optimize a GLB for web delivery: weld, simplify to the profile triangle budget (bone-aware for ' +
      'skinned/morphing meshes), fill smooth normals, resize/re-encode textures to WebP, meshopt-compress. ' +
      'Writes the optimized file and returns a before/after diff (prims added/removed, properties changed), the measured visual-fidelity SSIM, ' +
      'the compact report, post_validation of the output, a sha256, and a thumbnail — or a ' +
      'reference | result | change sheet when SSIM fails. Every change the pipeline makes on its own (joined prims, generated normals, ' +
      're-encoded textures) is listed in errors[] with a code. dry_run=true computes everything and writes nothing. Typically 90%+ smaller.',
    inputSchema: {
      path: z.string().describe('Absolute path to the input .glb'),
      out: z.string().optional().describe('Output path (default: <input>.web.glb)'),
      profile: PROFILE_ENUM.default('mobile-hero'),
      targetTriangles: z.number().int().positive().optional(),
      lods: z.array(z.number().int().positive()).optional()
        .describe('Extra LOD triangle targets, e.g. [40000, 10000]'),
      textures: z.boolean().default(true),
      compress: z.boolean().default(true),
      textureFormat: z.enum(['webp', 'ktx2']).default('webp')
        .describe('webp = smallest file; ktx2 = GPU-resident compression, ~8x less video memory (needs basisu/toktx installed)'),
      verify: z.boolean().default(true)
        .describe('Perceptual verification: SSIM of fixed-camera renders before vs after, gated on the profile floor; a failing SSIM fails the report'),
      preview: PREVIEW_ENUM.default('thumbnail')
        .describe('thumbnail | turntable | compare (reference | result | change heatmap of the weakest view) | none. A failing SSIM always returns the comparison sheet.'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ path, out, profile, targetTriangles, lods, textures, compress, textureFormat, verify, preview, render, dry_run }) => {
    const outPath = out ?? path.replace(/\.glb$/i, '') + '.web.glb';
    await prepareOut(outPath, dry_run);
    const prof = getProfile(profile);
    const { doc, bytes } = await readDoc(path);
    const io = await createNodeIO();

    const before = analyze(doc, { profile: prof, fileBytes: bytes.byteLength });
    const beforeIr = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    const beforeSnap = snapshotScene(beforeIr);
    const summary = await optimize(doc, { profile: prof, targetTriangles, textures, compress, textureFormat, verify, keepViews: true });
    const outBytes = await io.writeBinary(doc);
    if (!dry_run) await writeOutAtomic(outPath, outBytes);
    const afterDoc = quiet(await io.readBinary(outBytes));
    const after = analyze(afterDoc, { profile: prof, filePath: outPath, fileBytes: outBytes.byteLength });
    if (summary.perceptual) applyPerceptualVerdict(after, summary.perceptual, { lostAt: summary.fidelityLostAt, geometrySsimMin: summary.geometrySsimMin });
    const afterIr = fromGltf(afterDoc, { format: 'glb', sourcePath: outPath, fileBytes: outBytes.byteLength });
    const lodFiles = await writeLods(io, outBytes, outPath, prof, lods, compress, dry_run);
    const image = await previewOrComparison(afterDoc, previewKind(preview, render), summary);
    const post = postValidation(afterIr);
    const errors = [...optimizeDiagnostics(summary, beforeIr, afterIr), ...findingsToDiagnostics(after, afterIr), ...post.diagnostics];
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${outPath} was not written.`));
    const card = compact(after);
    return reply({
      outPath,
      sha256: sha256(outBytes),
      savedPct: Math.round((1 - outBytes.byteLength / bytes.byteLength) * 1000) / 10,
      steps: summary.steps,
      before: { triangles: before.geometry.triangles, bytes: bytes.byteLength, score: before.score },
      fidelity: fidelityOf(summary, after),
      after: card,
      lods: lodFiles,
      ...(compress ? { hint: MESHOPT_DECODER_HINT } : {}),
      dry_run, written: !dry_run,
      diff: diffScenes(beforeSnap, afterIr),
      post_validation: post.validation,
    }, `${dry_run ? 'Would optimize' : 'Optimized'} ${basename(path)} → ${basename(outPath)}: ${before.geometry.triangles.toLocaleString('en-US')} → ${after.geometry.triangles.toLocaleString('en-US')} triangles, ${(bytes.byteLength / 1048576).toFixed(2)} → ${(outBytes.byteLength / 1048576).toFixed(2)} MB${summary.perceptual ? `, SSIM ${summary.perceptual.ssimMin} ${summary.perceptual.passed ? 'ok' : 'FAIL'}` : ''}, ${card.verdict} (${profileLabel(prof)})`, { image, errors });
  });

  tool('extrude_image', {
    annotations: WRITES_FILES,
    description:
      'Deterministic 2D graphic -> extruded 3D GLB (no AI, no credits, instant). Traces the ' +
      'image silhouette and projects the source image back on as texture. USE THIS instead of ' +
      'generation for flat artwork: logos, wordmarks, icons, stickers. Use generation for ' +
      'photographic or dimensional subjects. Supports a signage-style bevel on the rims. ' +
      'Curve fidelity is bounded by source resolution: SVG input is rasterized at 300dpi ' +
      'before tracing, but a PNG/JPEG/WebP is traced at its own pixel size, so a round or ' +
      'curved silhouette under ~500px across measurably facets (a few percent of its radius) ' +
      '— export raster art at 512px+ if a logo has curves. ' +
      'Returns the mesh stats, diff (the prims created), post_validation, and a thumbnail of the forged piece. dry_run=true writes nothing.',
    inputSchema: {
      path: z.string().describe('Absolute path to a PNG/JPEG/WebP with transparent or white background'),
      out: z.string().describe('Absolute output path for the .glb'),
      mode: z.enum(['alpha', 'luma']).optional()
        .describe('Solid-pixel test: alpha (transparent bg) | luma (white bg). Auto-detected.'),
      matte: z.enum(['auto', 'off']).optional()
        .describe('Lift the subject off its background when the image carries no alpha of its own — a photo of an object on a plain ground becomes a sticker instead of being refused. Returns the mask\'s confidence and what drove it; refuses rather than forging a blob when the subject does not separate. Default off.'),
      matte_tolerance: z.union([z.number().min(4).max(120), z.literal('auto')]).optional()
        .describe('How far a pixel may sit from the background colour and still be cut away. A number pins it (default 34; lower keeps more of the object, higher takes more of the background). "auto" sweeps the ladder and keeps the best-scoring cut — prefer it over guessing. matte_preview tunes by default and returns the ladder it scored.'),
      matte_preview: z.boolean().default(false)
        .describe('LOOK BEFORE YOU FORGE: skip the geometry entirely and return the cut as an image — the subject at full opacity, the removed background ghosted — plus its coverage, pieces, holes and confidence. Costs a fraction of a forge, writes nothing, and is the way to choose matte_tolerance. Ignored unless matte=auto.'),
      threshold: z.number().int().min(0).max(255).optional(),
      width: z.number().positive().default(1).describe('World width in meters'),
      depth: z.number().positive().optional().describe('Extrusion depth in meters (default width*0.08)'),
      bevel: z.number().min(0).default(0).describe('Bevel radius in meters (signage look; try depth*0.25)'),
      bevelSegments: z.number().int().min(1).max(8).default(3),
      layers: z.number().int().min(2).max(6).optional()
        .describe('Layered color extrusion: quantize into N color layers at stepped depths (the "layered acrylic" look)'),
      pillow: z.number().min(0).optional()
        .describe('Puffy-sticker dome height in meters (e.g. 0.04); supersedes bevel'),
      emboss: z.number().optional()
        .describe('Luminance micro-relief in meters — bright artwork rises (try depth*0.15)'),
      preset: z.enum(['enamel', 'chrome', 'neon', 'acrylic', 'rubber']).optional()
        .describe('Material preset for the forged piece'),
      simplify: z.number().min(0).default(1.2).describe('Contour tolerance in trace pixels'),
      texture: z.boolean().default(true).describe('Project source image as baseColor'),
      color: z.string().optional().describe('Hex color when texture=false, e.g. "#ff2266"'),
      metallic: z.number().min(0).max(1).default(0),
      roughness: z.number().min(0).max(1).default(0.6),
      preview: previewField('the forged piece'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ path, out, mode, matte, matte_tolerance, matte_preview, threshold, width, depth, bevel, bevelSegments, layers, pillow, emboss, preset, simplify, texture, color, metallic, roughness, preview, render, dry_run }) => {
    const bytes = await readInputFile(path);

    // Preview: the cut as a picture plus its numbers, before any geometry
    // exists. Tuning a tolerance by forging, rendering and squinting at a
    // thumbnail costs seconds per attempt; this costs milliseconds.
    if (matte_preview && matte === 'auto') return mattePreviewReply(path, bytes, matte_tolerance);
    await prepareOut(out, dry_run);
    const rgba = color
      ? parseHexColor(color)
      : undefined;
    const { doc, stats } = await extrudeImage(new Uint8Array(bytes), {
      mode, matte, matteOptions: matteTuning(matte_tolerance),
      threshold, width, depth, bevel, bevelSegments, layers, pillow, emboss, preset, simplify,
      texture, color: rgba, metallic, roughness,
    });
    const io = await createNodeIO();
    const outBytes = await io.writeBinary(doc);
    if (!dry_run) await writeOutAtomic(out, outBytes);
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const afterIr = await glbScene(io, outBytes, out);
    const post = postValidation(afterIr);
    const errors = [...post.diagnostics];
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    const lifted = (stats as { matte?: { confidence: number; coverage: number; components: number; holes: number; notes: string[]; version: string } }).matte;
    if (lifted) {
      // The silhouette was inferred, not read off the image. An agent chaining
      // on this needs to know that, and how sure the inference was.
      errors.push(diag(
        'SUBJECT_LIFTED', '/Asset',
        `Silhouette inferred by ${lifted.version}: ${(lifted.coverage * 100).toFixed(0)}% of the frame, `
        + `${lifted.components} piece(s), ${lifted.holes} hole(s), confidence ${(lifted.confidence * 100).toFixed(0)}%.`
        + (lifted.notes.length ? ` ${lifted.notes.join('; ')}.` : ''),
      ));
    }
    // `stats.matte` carries the mask itself — one byte per traced pixel, which
    // is a quarter of a million numbers at the default trace size. In-process
    // that is the useful thing; over MCP it is JSON that buries the answer (and
    // an agent's context) under a silhouette it cannot read anyway. The numbers
    // that decide anything travel; the pixels stay home. `matte_preview`
    // returns the mask as a picture, which is the form a reader can use.
    const { matte: _mask, ...forged } = stats;
    return reply({
      out, bytes: outBytes.byteLength, sha256: sha256(outBytes), ...forged,
      ...(lifted ? { matte: {
        version: lifted.version, confidence: lifted.confidence, coverage: lifted.coverage,
        components: lifted.components, holes: lifted.holes, notes: lifted.notes,
      } } : {}),
      nextActions: [{ tool: 'analyze_glb', args: { path: out }, note: 'verify watertightness + budget' }],
      dry_run, written: !dry_run, diff: diffScenes(EMPTY_SNAPSHOT, afterIr), post_validation: post.validation,
    }, `${dry_run ? 'Would forge' : 'Forged'} ${basename(path)} → ${basename(out)}: ${(stats as { triangles?: number }).triangles?.toLocaleString('en-US') ?? '?'} triangles, ${(outBytes.byteLength / 1024).toFixed(0)} KB`, { image: image?.image, errors });
  });

  tool('export_stl', {
    annotations: WRITES_FILES,
    description:
      'Export a GLB as binary STL for 3D printing — scaled to millimeters, rotated z-up (both reported as AXIS_CONVERTED / SCALE_CONVERTED). ' +
      'Reports watertightness measured on the merged geometry actually written — every edge shared by exactly two triangles — so a seam between separately-meshed parts ' +
      '(e.g. a layered/pillowed forge extrusion) counts even though no single mesh is non-manifold on its own. ' +
      'Single-layer extrusions and simplified AI meshes are usually watertight; layered or pillowed ones sometimes are not — check the returned field. ' +
      'The check is edge-based, not a full solid-validity check: it cannot see a self-intersecting shell, and a beveled extrude can self-intersect at a deeply concave ' +
      'silhouette corner and still report watertight:true — confirm a beveled STL slices cleanly before printing. ' +
      'Returns a thumbnail of the exported geometry. dry_run=true writes nothing.',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb'),
      out: z.string().describe('Absolute output path for the .stl'),
      sizeMm: z.number().positive().default(80).describe('Largest printed dimension in millimeters'),
      preview: previewField('the exported geometry'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ path, out, sizeMm, preview, render, dry_run }) => {
    await prepareOut(out, dry_run);
    const { doc, bytes } = await readDoc(path);
    const beforeIr = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    // Watertightness is measured on the merged, printed geometry itself
    // (toStl's own topology), not per source mesh — a seam between
    // separately-meshed parts (e.g. glbforge's own layered/pillowed forge
    // output) can be non-manifold only once merged, which a per-mesh check
    // never sees.
    const { stl, triangles, sizeMm: dims, topology: topo } = toStl(doc, { targetSizeMm: sizeMm });
    if (!dry_run) await writeOutAtomic(out, stl);
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const watertight = topo.boundaryEdges === 0 && topo.nonManifoldEdges === 0;
    const errors: Diagnostic[] = [
      diag('AXIS_CONVERTED', '/Asset', 'Geometry rotated to Z-up for printing.'),
      diag('SCALE_CONVERTED', '/Asset', `Geometry scaled so the largest dimension is ${sizeMm} mm (STL units are millimetres).`, { data: { sizeMm: dims } }),
    ];
    const dropped = [...beforeIr.materials.map((m) => m.path), ...beforeIr.textures.map((t) => t.path), ...beforeIr.skins.map((s) => s.path), ...beforeIr.animations.map((a) => a.path)];
    if (beforeIr.skins.length || beforeIr.animations.length) errors.push(diag('NODE_ANIMATION_DROPPED', beforeIr.skins[0]?.path ?? beforeIr.animations[0]?.path ?? '/Asset', 'STL carries geometry only; the bind pose was baked.', { severity: 'info' }));
    if (!watertight) errors.push(diag('MESH_NON_MANIFOLD', '/Asset', `Not watertight: ${topo.boundaryEdges} boundary edge(s), ${topo.nonManifoldEdges} non-manifold edge(s).`, { severity: 'warning', data: { boundaryEdges: topo.boundaryEdges, nonManifoldEdges: topo.nonManifoldEdges } }));
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    return reply({
      out, bytes: stl.byteLength, sha256: sha256(stl), triangles, sizeMm: dims,
      watertight,
      boundaryEdges: topo.boundaryEdges,
      nonManifoldEdges: topo.nonManifoldEdges,
      dry_run, written: !dry_run,
      diff: { added_prims: [], removed_prims: dropped, changed_properties: [{ prim_path: '/Asset', property: 'units', before: 'metres, Y-up', after: 'millimetres, Z-up' }], summary: `${dropped.length} non-geometry prim(s) not carried; scale/axis converted` },
      post_validation: { path: out, mode: 'quick', format: 'stl', opens: stl.byteLength >= 84, triangles, watertight },
    }, `${dry_run ? 'Would export' : 'Exported'} ${basename(path)} → ${basename(out)}: ${triangles.toLocaleString('en-US')} triangles, ${dims.map((d) => d.toFixed(1)).join(' × ')} mm, ${watertight ? 'watertight' : 'NOT watertight'}`, { image: image?.image, errors });
  });

  tool('export_usdz', {
    annotations: WRITES_FILES,
    description:
      'Export a GLB as USDZ for iOS AR Quick Look: binary usdc layer, UsdPreviewSurface materials, PNG/JPEG textures ' +
      '(WebP is transcoded; KTX2 is rejected), store-only 64-byte-aligned zip. Skinned assets get a UsdSkel ' +
      'skeleton with the first clip sampled at 30 fps; morph targets become UsdSkel blend shapes. Use on the optimized .web.glb. ' +
      'Returns the packed files, diff, post_validation (validate of the written usdz: packaging + AR Quick Look compatibility), every export-time change as a coded entry in errors[], and a thumbnail. dry_run=true writes nothing.',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb'),
      out: z.string().describe('Absolute output path for the .usdz'),
      jpeg: z.boolean().default(false).describe('Encode opaque color textures as JPEG (smaller) instead of PNG'),
      format: z.enum(['usdc', 'usda']).default('usdc').describe('Layer encoding: binary crate (default, small) or ASCII usda (debugging)'),
      preview: previewField('the exported asset'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ path, out, jpeg, format, preview, render, dry_run }) => {
    await prepareOut(out, dry_run);
    const { doc, bytes } = await readDoc(path);
    const beforeIr = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    const beforeSnap = snapshotScene(beforeIr);
    const result = await toUsdz(doc, { colorFormat: jpeg ? 'jpeg' : 'png', format });
    if (!dry_run) await writeOutAtomic(out, result.usdz);
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const { ir: afterIr, container, layer } = usdzScene(result.usdz, out);
    const post = postValidation(afterIr, { container, layer });
    const errors = [...usdzDiagnostics(result.warnings, beforeIr, result), ...post.diagnostics];
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    const sizeNote = usdzSizeNote(result, 'jpeg=true');
    return reply({
      out, bytes: result.usdz.byteLength, sha256: sha256(result.usdz), format: result.format, files: result.files,
      meshes: result.meshes, triangles: result.triangles, materials: result.materials, textures: result.textures,
      skeletons: result.skeletons, frames: result.frames,
      texture_bytes: { source: result.textureBytes.source, packed: result.textureBytes.packed, jpeg_eligible: result.textureBytes.jpegEligible },
      warnings: result.warnings,
      hint: 'Serve it and reference from <model-viewer ios-src>; iOS Safari opens it in AR Quick Look.',
      dry_run, written: !dry_run,
      diff: diffScenes(beforeSnap, afterIr),
      post_validation: post.validation,
    }, `${dry_run ? 'Would export' : 'Exported'} ${basename(path)} → ${basename(out)} (${result.format}, ${(result.usdz.byteLength / 1048576).toFixed(2)} MB): ${plural(result.meshes, 'mesh')}, ${plural(result.materials, 'material')}, ${plural(result.textures, 'texture')}${result.skeletons ? `, ${plural(result.skeletons, 'skeleton')} + ${result.frames}-frame clip` : ''}; ${post.validation.arkit_compatible ? 'AR Quick Look compatible' : 'NOT AR Quick Look compatible'}, ${severityTail(errors)}${sizeNote ? `. ${sizeNote}` : ''}`, { image: image?.image, errors });
  });

  tool('animate', {
    annotations: WRITES_FILES,
    description:
      'Bake a looping procedural motion into a GLB as an ordinary animation clip — no rig needed: idle (slow rise and settle with a gentle turn), ' +
      'bob, spin (one turn per loop), sway, breathe, hop. The clip drives a pivot inserted at the base centre of the asset; the original nodes, ' +
      'skins and authored clips are untouched, and calling it again with the same clip name replaces the clip rather than stacking pivots. ' +
      'Amplitudes are fractions of the measured height, so the same input and settings give identical bytes. Use it on the optimized .web.glb ' +
      'when an asset has to move in a viewer, a desktop companion or AR Quick Look (export_usdz bakes the clip as xform time samples). ' +
      'Returns the measured motion (rise, yaw, tilt, scale change), the pivot, an inspect_animation of the written file, the diff and a thumbnail. dry_run=true writes nothing.',
    inputSchema: {
      path: z.string().describe('Absolute path to the .glb'),
      out: z.string().describe('Absolute output path for the animated .glb (may equal path)'),
      preset: z.enum(ANIMATE_PRESETS as unknown as [string, ...string[]]).default('idle').describe('idle | bob | spin | sway | breathe | hop'),
      duration: z.number().positive().optional().describe('Loop length in seconds (default per preset: idle 4, bob 3, spin 6, sway 3, breathe 4, hop 1.2)'),
      amplitude: z.number().min(0).default(1).describe('Scales every displacement and angle; 1 = a few % of the height / a few degrees'),
      fps: z.number().min(1).max(240).default(30).describe('Key rate'),
      name: z.string().optional().describe('Clip name (default: the preset); an existing clip of this name is replaced'),
      preview: previewField('the animated asset (rest pose)'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ path, out, preset, duration, amplitude, fps, name, preview, render, dry_run }) => {
    await prepareOut(out, dry_run);
    const { doc, bytes } = await readDoc(path);
    const beforeIr = fromGltf(doc, { format: 'glb', sourcePath: path, fileBytes: bytes.byteLength });
    const beforeSnap = snapshotScene(beforeIr);
    const result = animate(doc, { preset: preset as (typeof ANIMATE_PRESETS)[number], duration, amplitude, fps, name });
    const io = await createNodeIO();
    const outBytes = await io.writeBinary(doc);
    if (!dry_run) await writeOutAtomic(out, outBytes);
    const afterIr = fromGltf(doc, { format: 'glb', sourcePath: out, fileBytes: outBytes.byteLength });
    const animation = inspectAnimation(afterIr);
    const clip = animation.clips.find((c) => c.name === result.clip) ?? null;
    const errors: Diagnostic[] = animation.diagnostics.filter((d) => d.code !== 'ANIMATION_NO_MOTION' || !clip?.has_motion);
    if (result.channels) errors.push(diag('ANIMATION_BAKED', `/Asset/${PIVOT_NAME}`, `Clip "${result.clip}" (${result.preset}) drives ${PIVOT_NAME} at the base centre [${result.pivot.map((v) => v.toFixed(3)).join(', ')}]${result.reused_pivot ? ' (pivot reused)' : ''}.`));
    for (const w of result.warnings) errors.push(diag('ANIMATE_WARNING', '/Asset', w, { severity: 'warning' }));
    if (clip && !clip.has_motion) errors.push(diag('ANIMATION_NO_MOTION', `/Asset/${result.clip}`, `Clip "${result.clip}" was written but no channel changes value.`, { severity: 'error' }));
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const mm = (v: number) => `${(v * 1000).toFixed(0)} mm`;
    const parts = [
      result.motion.rise ? `rises ${mm(result.motion.rise)}` : '',
      result.motion.yaw_degrees ? `turns ${result.motion.yaw_degrees >= 360 ? '360°' : `±${result.motion.yaw_degrees.toFixed(1)}°`}` : '',
      result.motion.tilt_degrees ? `tilts ±${result.motion.tilt_degrees.toFixed(1)}°` : '',
      result.motion.scale_change ? `scales ±${(result.motion.scale_change * 100).toFixed(1)}%` : '',
    ].filter(Boolean);
    return reply({
      out, bytes: outBytes.byteLength, sha256: sha256(outBytes),
      clip: result.clip, preset: result.preset, duration_seconds: result.duration_seconds, fps: result.fps, keys: result.keys, channels: result.channels,
      pivot: result.pivot, height: result.height, motion: result.motion, reused_pivot: result.reused_pivot,
      animation: { has_motion: clip?.has_motion ?? false, clips: animation.clips.map((c) => ({ name: c.name, duration_seconds: c.duration_seconds, has_motion: c.has_motion })) },
      warnings: result.warnings,
      dry_run, written: !dry_run,
      diff: diffScenes(beforeSnap, afterIr),
      nextActions: dry_run ? [] : [
        { tool: 'render_animation_strip', args: { path: out, include_clip: true }, note: 'See the motion as a contact sheet (and GIF) before shipping it' },
        { tool: 'export_usdz', args: { path: out, out: out.replace(/\.glb$/i, '') + '.usdz' }, note: 'AR Quick Look plays the clip as xform time samples' },
      ],
    }, `${dry_run ? 'Would bake' : 'Baked'} "${result.clip}" (${result.preset}) into ${basename(out)}: ${parts.join(', ') || 'no motion'} over ${result.duration_seconds}s, ${result.keys} keys, ${plural(result.channels, 'channel')}; ${clip?.has_motion ? 'inspect_animation confirms motion' : 'NO motion detected'}, ${severityTail(errors)}`, { image: image?.image, errors });
  });

  const imageToDataUrl = async (image: string): Promise<string> => {
    if (/^https?:\/\//.test(image)) return image;
    const ext = image.toLowerCase().split('.').pop();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }[ext ?? ''];
    if (!mime) throw new Error(`Unsupported image extension ".${ext}" (png/jpg/webp)`);
    return `data:${mime};base64,${(await readFile(image)).toString('base64')}`;
  };

  tool('generate_image_to_3d', {
    annotations: NETWORK,
    description:
      'True volumetric 3D from a single image via open models on fal.ai GPU inference ' +
      '(needs FAL_KEY — check capabilities first): hunyuan (Hunyuan3D-2, highest quality), trellis (balanced, faster). ' +
      'Cheaper than Meshy for most subjects; use Meshy for the richest ' +
      'PBR texturing. Returns a request id — poll generation_status, then download.',
    inputSchema: {
      image: z.string().describe('Local path or http(s) URL of the source image'),
      model: z.enum(['hunyuan', 'trellis']).default('hunyuan'),
    },
  }, async ({ image, model }) => {
    const client = new FalClient();
    const requestId = await client.submit(FAL_MODELS[model], await imageToDataUrl(image));
    return reply({
      requestId, model, hint: 'Poll generation_status; typical time 1-3 minutes.',
      nextActions: [{ tool: 'generation_status', args: { requestId, model } }],
    }, `Submitted ${basename(image)} to ${model} (request ${requestId}); poll generation_status`);
  });

  tool('generation_status', {
    annotations: NETWORK,
    description:
      'Check an open-model generation (from generate_image_to_3d); when COMPLETED, pass download=true ' +
      'with an out path to save the GLB — the result then includes post_validation and a thumbnail of what was generated. dry_run=true skips writing.',
    inputSchema: {
      requestId: z.string(),
      model: z.enum(['hunyuan', 'trellis']),
      download: z.boolean().default(false),
      out: z.string().optional().describe('Absolute output path for the .glb when downloading'),
      preview: previewField('the downloaded model'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ requestId, model, download, out, preview, render, dry_run }) => {
    const client = new FalClient();
    const st = await client.status(FAL_MODELS[model], requestId);
    if (!download || st.status !== 'COMPLETED') {
      return reply({ status: st.status, queuePosition: st.queuePosition }, `${model} request ${requestId}: ${st.status}${st.queuePosition !== undefined ? ` (queue ${st.queuePosition})` : ''}`);
    }
    if (!out) throw new Error('pass "out" to download the finished model');
    await prepareOut(out, dry_run);
    const bytes = await client.downloadGlb(await client.resultGlbUrl(FAL_MODELS[model], requestId));
    if (!dry_run) await writeOutAtomic(out, bytes);
    const io = await createNodeIO();
    const doc = quiet(await io.readBinary(new Uint8Array(bytes)));
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const ir = fromGltf(doc, { format: 'glb', sourcePath: out, fileBytes: bytes.byteLength });
    const post = postValidation(ir);
    const errors = [...post.diagnostics];
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    return reply({
      status: 'COMPLETED', out, bytes: bytes.byteLength, sha256: sha256(bytes),
      nextActions: [{ tool: 'ship_asset', args: { input: out } }],
      dry_run, written: !dry_run, diff: diffScenes(EMPTY_SNAPSHOT, ir), post_validation: post.validation,
    }, `${dry_run ? 'Fetched (not written)' : 'Downloaded'} ${model} result → ${basename(out)}: ${(bytes.byteLength / 1048576).toFixed(2)} MB, ${ir.meshes.reduce((s, m) => s + m.triangleCount, 0).toLocaleString('en-US')} triangles`, { image: image?.image, errors });
  });

  tool('meshy_create_task', {
    annotations: NETWORK,
    description:
      'Start a Meshy generation task (needs MESHY_API_KEY — check capabilities first). kind "image-to-3d" takes a ' +
      'local image path or URL; kind "text-to-3d" takes a prompt and makes the textured model in one task ' +
      '(should_texture=false makes the bare mesh for less; texture it afterwards with kind "retexture" and ' +
      'input_task_id — a text-to-3d task cannot be refined). Returns a task id immediately; ' +
      'poll meshy_task_status (generation takes minutes).',
    inputSchema: {
      kind: z.enum(['image-to-3d', 'text-to-3d', 'remesh', 'retexture']),
      image: z.string().optional().describe('image-to-3d: local path or http(s) URL'),
      prompt: z.string().optional().describe('text-to-3d: what to generate; retexture: the style prompt'),
      refine_from: z.string().optional()
        .describe('No longer accepted (Meshy retires preview/refine on 2027-03-15): the call fails and spends nothing. A text-to-3d task is already textured unless should_texture was false; to texture an untextured mesh use kind "retexture" with input_task_id'),
      input_task_id: z.string().optional()
        .describe('remesh/retexture: the SUCCEEDED task to operate on'),
      topology: z.enum(['quad', 'triangle']).optional().describe('remesh: output topology'),
      should_texture: z.boolean().default(true).describe('image-to-3d / text-to-3d: false returns the untextured mesh (cheaper)'),
      enable_pbr: z.boolean().default(false),
      target_polycount: z.number().int().positive().optional(),
    },
  }, async ({ kind, image, prompt, refine_from, input_task_id, topology, should_texture, enable_pbr, target_polycount }) => {
    // Refused before a client exists, whatever else was passed: an agent that
    // still sends it must not have a new, paid task started in its place.
    if (refine_from) {
      throw new Error(
        'refine_from is no longer accepted, and nothing was sent or spent: Meshy retires the preview/refine ' +
        'request on 2027-03-15. A text-to-3d task is now textured in one call, so unless it was started with ' +
        `should_texture=false, "${refine_from}" is already textured: fetch it with meshy_download. Only if ` +
        `"${refine_from}" is an untextured mesh, texture it with kind "retexture", input_task_id ` +
        `"${refine_from}" and a prompt.`,
      );
    }
    const client = new MeshyClient();
    let taskId: string;
    if (kind === 'remesh') {
      if (!input_task_id) throw new Error('remesh requires "input_task_id"');
      taskId = await client.createRemesh({ input_task_id, topology, target_polycount });
    } else if (kind === 'retexture') {
      if (!input_task_id || !prompt) throw new Error('retexture requires "input_task_id" and "prompt" (the style)');
      taskId = await client.createRetexture({ input_task_id, texture_prompt: prompt, enable_pbr });
    } else if (kind === 'image-to-3d') {
      if (!image) throw new Error('image-to-3d requires "image"');
      taskId = await client.createImageTo3D({
        image_url: await imageToDataUrl(image), should_texture, enable_pbr, target_polycount,
      });
    } else {
      if (!prompt) throw new Error('text-to-3d requires "prompt"');
      taskId = await client.createTextTo3D({ prompt, should_texture, enable_pbr, target_polycount });
    }
    return reply({
      taskId, kind, hint: 'Poll meshy_task_status; typical time 2-10 minutes.',
      nextActions: [{ tool: 'meshy_task_status', args: { kind, taskId } }],
    }, `Created Meshy ${kind} task ${taskId}; poll meshy_task_status`);
  });

  tool('meshy_task_status', {
    annotations: NETWORK,
    description: 'Check a Meshy task: status, progress %, and (when finished) model URLs.',
    inputSchema: {
      kind: z.enum(['image-to-3d', 'text-to-3d', 'remesh', 'retexture']),
      taskId: z.string(),
    },
  }, async ({ kind, taskId }) => {
    const task = await new MeshyClient().getTask(kind as TaskKind, taskId);
    return reply({
      id: task.id, status: task.status, progress: task.progress,
      error: task.task_error?.message ?? null,
      formats: Object.keys(task.model_urls ?? {}),
      ...(task.status === 'SUCCEEDED' ? { nextActions: [{ tool: 'meshy_download', args: { kind, taskId } }] } : {}),
    }, `Meshy ${kind} task ${taskId}: ${task.status} (${task.progress}%)${task.task_error?.message ? ` — ${task.task_error.message}` : ''}`);
  });

  tool('meshy_download', {
    annotations: NETWORK,
    description: 'Download a finished Meshy task\'s GLB to a local path; returns post_validation and a thumbnail of the model. dry_run=true skips writing.',
    inputSchema: {
      kind: z.enum(['image-to-3d', 'text-to-3d', 'remesh', 'retexture']),
      taskId: z.string(),
      out: z.string().describe('Absolute output path for the .glb'),
      preview: previewField('the downloaded model'),
      render: RENDER_FLAG,
      dry_run: DRY_RUN,
    },
  }, async ({ kind, taskId, out, preview, render, dry_run }) => {
    const client = new MeshyClient();
    const task = await client.getTask(kind as TaskKind, taskId);
    if (task.status !== 'SUCCEEDED') {
      throw new Error(`Task is ${task.status} (${task.progress}%) — not downloadable yet.`);
    }
    await prepareOut(out, dry_run);
    const bytes = await client.downloadModel(task, 'glb');
    if (!dry_run) await writeOutAtomic(out, bytes);
    const io = await createNodeIO();
    const doc = quiet(await io.readBinary(new Uint8Array(bytes)));
    const image = await renderPreview(doc, previewKind(preview, render) as PreviewKind);
    const ir = fromGltf(doc, { format: 'glb', sourcePath: out, fileBytes: bytes.byteLength });
    const post = postValidation(ir);
    const errors = [...post.diagnostics];
    if (dry_run) errors.push(diag('DRY_RUN', '/Asset', `dry_run: ${out} was not written.`));
    return reply({
      out, bytes: bytes.byteLength, sha256: sha256(bytes),
      nextActions: [{ tool: 'ship_asset', args: { input: out } }],
      dry_run, written: !dry_run, diff: diffScenes(EMPTY_SNAPSHOT, ir), post_validation: post.validation,
    }, `${dry_run ? 'Fetched (not written)' : 'Downloaded'} Meshy ${kind} task ${taskId} → ${basename(out)}: ${(bytes.byteLength / 1048576).toFixed(2)} MB`, { image: image?.image, errors });
  });

  // --- Guided workflows (MCP prompts) ---------------------------------------
  server.registerPrompt(
    'web-ready-mobile-hero',
    {
      description: 'Take any 3D asset (or a source image) to a mobile-hero web asset with proof.',
      argsSchema: { input: z.string().describe('Path to a .glb, or an image to generate/forge from') },
    },
    ({ input }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Make ${input} web-ready for a mobile hero section using glbforge tools. Call capabilities first. ` +
            'If it is an image: flat artwork (logo/wordmark/icon) goes to extrude_image; ' +
            'photographic or dimensional subjects go to generate_image_to_3d (hunyuan) or meshy. ' +
            'Then analyze_glb with profile mobile-hero, optimize_glb until it passes, and ' +
            'report the before/after numbers (triangles, file size, GPU memory) and the measured ' +
            'visual-fidelity SSIM as the proof. Look at the returned thumbnail to confirm the ' +
            'result matches the source before declaring success.',
        },
      }],
    }),
  );

  server.registerPrompt(
    'logo-keychain',
    {
      description: 'Turn a logo image into a printable keychain STL.',
      argsSchema: { image: z.string().describe('Path to the logo (PNG/SVG/JPEG/WebP)') },
    },
    ({ image }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Forge ${image} into a printable keychain: extrude_image with layers 4, ` +
            'pillow ~0.03 and a fitting preset, check the thumbnail, verify watertightness via ' +
            'inspect_report section topology (boundary and non-manifold edges must be 0), then ' +
            'export_stl at 70mm. If not watertight, retry without layers before reporting failure.',
        },
      }],
    }),
  );

  server.registerPrompt(
    'audit-and-fix-folder',
    {
      description: 'Audit every GLB in a folder against a budget; optimize the failures.',
      argsSchema: {
        dir: z.string().describe('Directory containing GLBs'),
        profile: z.string().optional().describe('Budget profile (default mobile-hero)'),
      },
    },
    ({ dir, profile }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Run audit_directory on ${dir} with profile ${profile ?? 'mobile-hero'}. ` +
            'List the failures with their top finding, then optimize_glb each failing file ' +
            '(writing alongside the original) and re-audit to confirm everything passes. ' +
            'Summarize total bytes saved and the lowest visual-fidelity SSIM seen.',
        },
      }],
    }),
  );

  server.registerPrompt(
    'ar-ready-usdz',
    {
      description: 'Take a GLB to a validated, AR Quick Look-ready USDZ, fixing what the inspectors flag.',
      argsSchema: { input: z.string().describe('Path to a .glb') },
    },
    ({ input }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Run inspect_all on ${input} with profile ios_ar. Fix what the errors[] codes point at: over-budget → optimize_glb with targetTriangles at the limit; ` +
            'scale or pivot issues → say so; unresolved textures or unbound skeletons → report them. Then export_usdz and read its post_validation: ' +
            'it must be usdz_spec_compliant and arkit_compatible. Finish with render view=turntable of the usdz and, if it is animated, ' +
            'render_animation_strip, and confirm from the stills that the asset looks right and moves.',
        },
      }],
    }),
  );

  return server;
}
