import type { DiffReport, InspectReport, PerceptualVerdict, RuleFinding } from '@glbforge/core';
import pc from 'picocolors';
import { latestProfileVersion } from '@glbforge/core';
import type { AnalysisResult } from '@glbforge/core';

const fmt = (n: number) => n.toLocaleString('en-US');
const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + 'MB';

const BADGE = {
  error: pc.bgRed(pc.white(' ERROR ')),
  warn: pc.bgYellow(pc.black(' WARN  ')),
  info: pc.bgBlue(pc.white(' INFO  ')),
} as const;

export function printReport(r: AnalysisResult): void {
  const g = r.geometry;
  const line = pc.dim('─'.repeat(64));

  console.log();
  console.log(pc.bold(`  ${r.file.path ?? '(document)'}`));
  if (r.asset.generator) console.log(pc.dim(`  generator: ${r.asset.generator}`));
  console.log(line);

  const scoreColor = r.score >= 80 ? pc.green : r.score >= 50 ? pc.yellow : pc.red;
  const latestProfile = latestProfileVersion(r.profile.name);
  const pinnedNote = latestProfile !== undefined && latestProfile !== r.profile.version
    ? pc.yellow(` (v${latestProfile} available)`)
    : '';
  console.log(
    `  ${pc.bold('Score')} ${scoreColor(pc.bold(String(r.score)))}${pc.dim('/100')}` +
    `   ${pc.bold('Profile')} ${r.profile.name}@${r.profile.version}${pinnedNote}` +
    `   ${r.passed ? pc.green('✓ within budget') : pc.red('✗ over budget')}`,
  );
  // A skipped rule cannot fire, so it lifts the score. Say so next to the
  // number rather than letting a cheap run pass for a full one.
  if (r.skipped.length) {
    console.log(pc.yellow(`  partial: ${r.skipped.length} rule(s) not evaluated (${r.skipped[0].reason}) — score is not comparable to a full run`));
  }
  console.log(line);

  console.log(pc.bold('  Geometry'));
  console.log(`    triangles      ${fmt(g.triangles)}  ${budget(g.triangles, r.profile.maxTriangles)}`);
  console.log(`    vertices       ${fmt(g.vertices)}`);
  console.log(`    draw calls     ~${g.drawCallEstimate}  ${budget(g.drawCallEstimate, r.profile.maxDrawCalls)}`);
  console.log(`    meshes/prims   ${g.meshCount}/${g.primitiveCount}`);
  if (g.bounds) {
    console.log(`    bounds (m)     ${g.bounds.size.map((v) => v.toPrecision(3)).join(' x ')}`);
  }
  if (g.topology) {
    const t = g.topology;
    console.log(
      `    topology       ${fmt(t.boundaryEdges)} boundary, ${fmt(t.nonManifoldEdges)} non-manifold, ` +
      `${fmt(t.degenerateTriangles)} degenerate, ${fmt(t.redundantVertices)} redundant (${fmt(t.duplicateVertexPositions)} pos-dup incl. UV seams)`,
    );
  }

  console.log(pc.bold('  Materials & textures'));
  console.log(`    materials      ${r.materials.length}  ${budget(r.materials.length, r.profile.maxMaterials)}`);
  console.log(`    textures       ${r.textures.length} (${mb(r.textureBytesTotal)})  ${budget(r.textureBytesTotal, r.profile.maxTextureBytes, mb)}`);
  if (r.textureVramTotal > 0) {
    console.log(`    est. GPU mem   ${mb(r.textureVramTotal)}  ${budget(r.textureVramTotal, r.profile.maxTextureVramBytes, mb)}`);
  }
  for (const t of r.textures) {
    console.log(pc.dim(`      ${t.name} ${t.width}x${t.height} ${t.mimeType} ${mb(t.bytes)}`));
  }
  console.log(`    file size      ${r.file.bytes ? mb(r.file.bytes) : 'n/a'}  ${r.file.bytes ? budget(r.file.bytes, r.profile.maxFileBytes, mb) : ''}`);
  console.log(line);

  if (r.findings.length === 0) {
    console.log(pc.green('  No findings — ship it.'));
  } else {
    console.log(pc.bold(`  Findings (${r.findings.length})`));
    for (const f of r.findings) {
      console.log(`  ${BADGE[f.severity]} ${pc.bold(f.ruleId)}`);
      console.log(`     ${f.message}`);
      if (f.suggestion) console.log(pc.dim(`     → ${f.suggestion}`));
    }
  }
  if (r.skipped.length) {
    console.log(pc.dim(`  Skipped: ${r.skipped.map((s) => `${s.rule} (${s.reason})`).join('; ')}`));
  }
  console.log();
}

/** Render "of budget N" marker: green check under, red over. */
function budget(value: number, max: number, format: (n: number) => string = fmt): string {
  return value <= max
    ? pc.green(`✓ ≤ ${format(max)}`)
    : pc.red(`✗ > ${format(max)}`);
}

export function printDiff(
  before: AnalysisResult,
  after: AnalysisResult,
  steps: string[],
  perceptual: PerceptualVerdict | null = null,
  fidelityBound = 0,
  boundBy: 'budget' | 'fidelity' | 'locked' | null = null,
  fidelityLostAt: 'geometry' | 'textures' | null = null,
  geometrySsimMin: number | null = null,
): void {
  const line = pc.dim('─'.repeat(64));
  console.log();
  console.log(pc.bold('  Optimization result') + pc.dim(`  (${steps.join(' → ')})`));
  console.log(line);
  row('triangles', fmt(before.geometry.triangles), fmt(after.geometry.triangles));
  row('vertices', fmt(before.geometry.vertices), fmt(after.geometry.vertices));
  row('draw calls', '~' + before.geometry.drawCallEstimate, '~' + after.geometry.drawCallEstimate);
  row('texture bytes', mb(before.textureBytesTotal), mb(after.textureBytesTotal));
  row('file size', mb(before.file.bytes), mb(after.file.bytes));
  row('score', `${before.score}/100`, `${after.score}/100`);
  console.log(line);
  const pct = (n: number) => (n * 100).toFixed(1) + '%';
  if (perceptual) {
    const verdict = perceptual.passed
      ? pc.green(`✓ SSIM ${pct(perceptual.ssimMean)}`)
      : pc.red(`✗ SSIM ${pct(perceptual.ssimMean)}`);
    console.log(
      `  visual fidelity ${verdict}` +
      pc.dim(`  weakest view ${pct(perceptual.ssimMin)} @ ${perceptual.worstView} · floor ${pct(perceptual.threshold)}` +
        (perceptual.textured ? '' : ' · untextured') +
        (fidelityBound ? ` · geometric deviation ≤ ${pct(fidelityBound)}` : '')),
    );
  } else if (fidelityBound) {
    console.log(pc.dim(`  geometric deviation ≤ ${pct(fidelityBound)} of extent (perceptual check skipped)`));
  }
  if (fidelityLostAt === 'textures' && geometrySsimMin !== null) {
    console.log(pc.yellow(
      `  the texture re-encode spent it, not the simplification: geometry alone measured ${pct(geometrySsimMin)}, above the floor.`,
    ) + pc.dim('\n    Raise texture quality (--texture-format ktx2, or a roomier profile) — simplifying less will not help.'));
  }
  if (boundBy === 'locked') {
    console.log(pc.yellow(
      `  ✗ missed the triangle target: ${fmt(after.geometry.triangles)} delivered, well above what was asked for.`,
    ) + pc.dim('\n    Joint-boundary vertices in a bone-aware simplify are locked so a collapse can\'t shear the rig — no error tolerance crosses that floor. See the last "stopped short of target" step above.'));
  }
  const savings = 1 - after.file.bytes / Math.max(1, before.file.bytes);
  // The fidelity floor is not a budget row: an asset can sit inside every cap
  // and still be rejected for being visibly lossy. Say which one failed.
  const errors = after.findings.filter((x) => x.severity === 'error');
  const budget = `${after.profile.name}@${after.profile.version}`;
  const fidelityOnly = errors.length > 0 && errors.every((x) => x.ruleId.startsWith('fidelity/'));
  const verdict = after.passed
    ? pc.green(`✓ within ${budget} budget`)
    : fidelityOnly
      ? pc.red(`✗ within ${budget} budget, but visibly lossy`)
      : pc.red('✗ still over budget');
  console.log(`  ${verdict}` + pc.dim(`   (${(savings * 100).toFixed(1)}% smaller)`));
  if (!after.passed) {
    for (const f of after.findings.filter((x) => x.severity === 'error')) {
      console.log(pc.red(`    ${f.ruleId}: `) + f.message);
      // Without this, a triangle-budget error on a fidelity-bound run reads
      // as "simplify to 150,000" — advice to re-run the command that just
      // stopped on purpose.
      if (boundBy === 'fidelity' && f.ruleId === 'perf/triangle-budget') {
        console.log(pc.dim(`      stopped here deliberately: reaching ${fmt(after.profile.maxTriangles)} would have dropped below the ${(after.profile.minSsim * 100).toFixed(0)}% SSIM floor. Raise the floor, pick a roomier profile, or accept the visible loss with --target.`));
      }
    }
  }
  console.log();
}

function row(label: string, a: string, b: string): void {
  console.log(`    ${label.padEnd(14)} ${pc.dim(a.padStart(12))}  →  ${pc.bold(b.padStart(12))}`);
}

const INSPECT_BADGE = {
  error: pc.bgRed(pc.white(' ERROR ')),
  warning: pc.bgYellow(pc.black(' WARN  ')),
  info: pc.bgBlue(pc.white(' INFO  ')),
} as const;

/** `glbforge inspect`: the summary an agent reads first, the facts, then every finding with cause and fix. */
export function printInspect(r: InspectReport, path: string, durationMs: number): void {
  const line = pc.dim('─'.repeat(64));
  const m3 = (v: number[]) => v.map((x) => x.toFixed(3)).join(' × ');
  console.log();
  console.log(pc.bold(`  ${path}`) + pc.dim(`   ${r.profile} · ${r.packs.join(', ')} · ${durationMs} ms`));
  console.log(line);
  console.log(`  ${r.summary}`);
  console.log(line);

  console.log(pc.bold('  Topology') + pc.dim('  (welded space: UV seams are not holes)'));
  if (r.topology.shells === null) console.log(pc.dim('    not checked (--no-topology)'));
  else {
    console.log(`    shells         ${fmt(r.topology.shells)}   watertight ${r.topology.watertight ? pc.green('yes') : pc.yellow('no')}`);
    for (const m of r.topology.meshes) {
      const bits = [`${fmt(m.triangles)} tris`];
      if (m.shells !== null) bits.push(`${fmt(m.shells)} shell${m.shells === 1 ? '' : 's'}`);
      if (m.boundary_loops) bits.push(`${fmt(m.boundary_loops)} open loop${m.boundary_loops === 1 ? '' : 's'}`);
      if (m.non_manifold_edges) bits.push(`${fmt(m.non_manifold_edges)} non-manifold`);
      if (m.degenerate_triangles) bits.push(`${fmt(m.degenerate_triangles)} degenerate`);
      console.log(pc.dim(`      ${m.name.padEnd(20)} ${bits.join(', ')}${m.watertight ? '  ✓' : ''}`));
    }
  }

  console.log(pc.bold('  Scale & orientation'));
  console.log(`    bounds (m)     ${r.scale.bounding_box ? m3(r.scale.bounding_box.size) : 'no geometry'}   largest ${r.scale.largest_dimension_m?.toFixed(3) ?? '-'} m`);
  const front = r.orientation.front_source === 'declared' ? `${r.orientation.front} ${pc.dim('(declared, not measured)')}` : pc.dim('unknown — declare it with --expect');
  const b = r.scale.plausibility_basis;
  const plaus = r.scale.plausibility === 'unknown' ? pc.dim('unknown — needs a category (--expect)') : `${r.scale.plausibility === 'plausible' ? pc.green('plausible') : pc.yellow('implausible')} ${pc.dim(`for a ${b!.category}: ${b!.typical_m.map((v) => v.toFixed(2)).join('–')} m ${b!.measure}${b!.confidence < 1 ? `, ${Math.round(b!.confidence * 100)}% prior` : ''}`)}`;
  console.log(`    up axis        ${r.orientation.up_axis} (${r.orientation.up_axis_source})   front ${front}`);
  console.log(`    plausibility   ${plaus}`);
  if (r.expectation) {
    const e = r.expectation;
    console.log(`    expectation    ${e.raw ?? JSON.stringify(e.expectation)}${e.unparsed.length ? pc.yellow(`   could not parse: ${e.unparsed.map((u) => `"${u}"`).join(', ')}`) : ''}`);
  }

  console.log(pc.bold('  Origin'));
  if (r.origin.position_in_bounds) {
    console.log(`    at             ${r.origin.at}   in bounds ${r.origin.position_in_bounds.map((v) => v.toFixed(2)).join(', ')}   height above base ${r.origin.height_above_base_m!.toFixed(3)} m`);
    if (r.origin.at !== 'base-center') console.log(pc.dim(`    → base centre  translate geometry by ${r.origin.offset_to_base_center_m!.map((v) => +v.toFixed(4)).join(', ')} m`));
  }

  const h = r.hierarchy;
  console.log(pc.bold('  Hierarchy'));
  console.log(`    nodes          ${fmt(h.nodes)} (${fmt(h.mesh_nodes)} with meshes, depth ${h.depth})   roots: ${h.root_names.join(', ') || '-'}`);
  for (const t of h.unapplied_transforms) {
    const parts: string[] = [];
    if (t.translation.some((v) => v !== 0)) parts.push(`t ${t.translation.join(', ')}`);
    if (t.rotation_deg) parts.push(`r ${t.rotation_deg}°`);
    if (t.scale.some((v) => v !== 1)) parts.push(`s ${t.scale.join(', ')}`);
    console.log(pc.dim(`      ${t.name.padEnd(20)} ${parts.join('  ')}${t.dequantization ? '   (quantization encoding, not an edit)' : '   unapplied'}`));
  }
  if (h.mirrored.length) console.log(pc.dim(`      mirrored: ${h.mirrored.join(', ')}`));

  if (r.animation.has_animation) {
    const a = r.animation;
    console.log(pc.bold('  Animation'));
    console.log(`    clips          ${fmt(a.clip_count)} (${fmt(a.moving_clip_count)} moving)   duration ${a.duration_seconds.toFixed(1)} s${pc.dim('  — see inspect_animation (MCP) for skeletons, blend shapes, causes')}`);
  }

  console.log(line);

  printFindings(r.findings);
  if (r.skipped.length) console.log(pc.dim(`  Skipped: ${r.skipped.map((s) => `${s.rule} (${s.reason})`).join('; ')}`));
  console.log();
}

function printFindings(findings: RuleFinding[]): void {
  if (findings.length === 0) {
    console.log(pc.green('  No findings.'));
    return;
  }
  console.log(pc.bold(`  Findings (${findings.length})`));
  for (const f of findings) {
    const badge = INSPECT_BADGE[f.severity];
    const changed = f.severity !== f.default_severity ? pc.dim(` (pack default ${f.default_severity})`) : '';
    console.log(`  ${badge} ${pc.bold(f.rule)} ${pc.dim(`${f.certainty}${f.confidence !== undefined ? ` ${(f.confidence * 100).toFixed(0)}%` : ''} · ${f.prim_path}`)}${changed}`);
    console.log(`     ${f.message}`);
    if (f.likely_cause) console.log(pc.dim(`     cause (${(f.likely_cause.confidence * 100).toFixed(0)}%): ${f.likely_cause.text}`));
    console.log(pc.dim(`     → ${f.fix}`));
  }
}

/** `glbforge diff`: the change note first, then the deltas, per-part rows, the visual scores, and every finding. */
export function printDiffReport(r: DiffReport, before: string, after: string, durationMs: number): void {
  const line = pc.dim('─'.repeat(64));
  const d = (x: { before: number; after: number; delta: number; pct: number | null } | null, unit = '') => x === null ? pc.dim('n/a')
    : x.delta === 0 ? pc.dim(`${fmt(x.before)}${unit} (unchanged)`)
      : `${fmt(x.before)}${unit} → ${pc.bold(fmt(x.after) + unit)} ${pc.dim(`(${x.delta > 0 ? '+' : ''}${fmt(x.delta)}${x.pct !== null ? `, ${x.pct > 0 ? '+' : ''}${Math.round(x.pct * 100)}%` : ''})`)}`;
  const yn = (v: boolean | null) => (v === null ? 'n/a' : v ? 'yes' : 'no');
  console.log();
  console.log(pc.bold(`  ${before} → ${after}`) + pc.dim(`   ${r.profile} · diff@1 · ${durationMs} ms`));
  console.log(line);
  console.log(`  ${r.summary}`);
  console.log(line);
  console.log(pc.bold('  Scene'));
  console.log(`    triangles      ${d(r.scene.triangles)}`);
  console.log(`    vertices       ${d(r.scene.vertices)}`);
  console.log(`    meshes         ${d(r.scene.meshes)}   nodes ${d(r.scene.nodes)}   materials ${d(r.scene.materials)}`);
  console.log(`    file bytes     ${d(r.scene.file_bytes)}`);
  console.log(pc.bold('  Topology') + pc.dim('  (welded space)'));
  console.log(`    shells         ${d(r.topology.shells)}   watertight ${yn(r.topology.watertight.before)} → ${r.topology.watertight.after === r.topology.watertight.before ? yn(r.topology.watertight.after) : (r.topology.watertight.after ? pc.green('yes') : pc.yellow('no'))}`);
  console.log(`    open loops     ${d(r.topology.boundary_loops)}   non-manifold ${d(r.topology.non_manifold_edges)}   degenerate ${d(r.topology.degenerate_triangles)}`);
  console.log(pc.bold('  Bounds & origin'));
  if (r.bounds.size_before_m && r.bounds.size_after_m) {
    console.log(`    size (m)       ${r.bounds.size_before_m.map((v) => v.toFixed(3)).join(' × ')} → ${r.bounds.size_after_m.map((v) => v.toFixed(3)).join(' × ')}   ${pc.dim(`(${r.bounds.size_pct!.map((p) => `${p > 0 ? '+' : ''}${Math.round(p * 100)}%`).join(', ')})`)}`);
    console.log(`    origin         ${r.origin.before?.at} → ${r.origin.after?.at}   geometry shifted ${r.origin.shift_m!.toFixed(3)} m${r.origin.moved ? pc.yellow('   moved') : ''}`);
  }
  const changedMeshes = r.meshes.filter((m) => m.status !== 'unchanged');
  if (changedMeshes.length) {
    console.log(pc.bold(`  Parts (${changedMeshes.length} of ${r.meshes.length} changed)`));
    for (const m of changedMeshes.slice(0, 20)) {
      const bits: string[] = [];
      if (m.triangles && m.triangles.delta) bits.push(`tris ${fmt(m.triangles.before)} → ${fmt(m.triangles.after)}`);
      if (m.shells && m.shells.delta) bits.push(`shells ${m.shells.before} → ${m.shells.after}`);
      if (m.watertight.before !== m.watertight.after) bits.push(`watertight ${yn(m.watertight.before)} → ${yn(m.watertight.after)}`);
      if (m.size_m.pct?.some((p) => Math.abs(p) >= 0.02)) bits.push(`size ${m.size_m.pct.map((p) => `${p > 0 ? '+' : ''}${Math.round(p * 100)}%`).join('/')}`);
      console.log(pc.dim(`      ${m.name.padEnd(20)} ${m.status.padEnd(9)} ${bits.join(', ')}`));
    }
    if (changedMeshes.length > 20) console.log(pc.dim(`      … ${changedMeshes.length - 20} more`));
  }
  if (r.visual) {
    console.log(pc.bold('  Visual') + pc.dim(`  (${r.visual.size}px, cameras fixed to the before framing)`));
    console.log(`    ${r.visual.views.map((v) => `${v.name} ${v.ssim >= 0.995 ? pc.dim(v.ssim.toFixed(3)) : pc.yellow(v.ssim.toFixed(3))}`).join('   ')}   ${pc.dim(`min ${r.visual.ssim_min} @ ${r.visual.worst_view}`)}`);
  }
  console.log(line);
  printFindings(r.findings);
  console.log();
}
