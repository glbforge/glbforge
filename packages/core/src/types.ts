/** Severity of a finding produced by a rule. */
export type Severity = 'error' | 'warn' | 'info';

export interface Finding {
  ruleId: string;
  severity: Severity;
  message: string;
  /** Actionable next step, phrased for the asset author. */
  suggestion?: string;
  data?: Record<string, unknown>;
}

/** Why each cap is what it is (one paragraph per cap). */
export type ProfileRationale = Record<
  'maxTriangles' | 'maxDrawCalls' | 'maxTextureSize' | 'maxTextureBytes' |
  'maxTextureVramBytes' | 'maxFileBytes' | 'maxMaterials' | 'minSsim',
  string
>;

/**
 * A named, versioned performance budget an asset is checked against.
 * Budgets are contracts: a cap never changes in place — a change is a new
 * version (`name@N`), so CI pinned to a version keeps meaning the same thing.
 */
export interface Profile {
  name: string;
  /** Bumped whenever any cap changes; pin with "name@N". */
  version: number;
  description: string;
  maxTriangles: number;
  maxDrawCalls: number;
  /** Max texture dimension (px) on either axis. */
  maxTextureSize: number;
  /** Max total compressed image payload (bytes). */
  maxTextureBytes: number;
  /** Max estimated GPU memory for textures once uploaded (bytes). */
  maxTextureVramBytes: number;
  maxFileBytes: number;
  maxMaterials: number;
  /** Minimum SSIM (0..1) between fixed-camera renders before and after
   *  optimization. Below this, the optimization is visibly lossy and fails. */
  minSsim: number;
  /** Methodology summary per cap; the full text lives at glbforge.dev/budgets. */
  rationale: ProfileRationale;
  /**
   * What the target thinks of rule-pack findings: pinned packs and per-rule
   * severities (see packs/). Additive: caps and exit codes are unaffected by
   * this field, which is why v1 profiles could gain it without a version bump.
   */
  rules?: RuleOverrides;
}

/** Re-declared here to keep types.ts dependency-free; identical to packs/types.ts (diagnostic severities: error | warning | info). */
export interface RuleOverrides {
  packs?: string[];
  severity?: Record<string, 'error' | 'warning' | 'info'>;
  params?: Record<string, Record<string, number | string | boolean>>;
}

export interface TopologyStats {
  /** Edges belonging to exactly one triangle (holes / open surfaces). */
  boundaryEdges: number;
  /** Edges shared by 3+ triangles. */
  nonManifoldEdges: number;
  /** Triangles with repeated or position-coincident corners. */
  degenerateTriangles: number;
  /** Vertices duplicating another vertex's position (includes legitimate UV-seam splits). */
  duplicateVertexPositions: number;
  /** Vertices identical across ALL attributes — truly unwelded, pure waste. */
  redundantVertices: number;
  uniquePositions: number;
}

export interface PrimitiveStats {
  meshName: string;
  triangles: number;
  vertices: number;
  indexed: boolean;
  attributes: string[];
  /**
   * Which entry of `AnalysisResult.materials` this primitive is bound to;
   * null when it has no material. This is the link, not the name: glTF does
   * not require a material name, AI exporters routinely omit it, and two
   * materials may share one.
   */
  materialIndex: number | null;
  /**
   * For display: the bound material's name exactly as `materials` lists it
   * ("(unnamed)" when the file gives it none), or null when the primitive has
   * no material. Never test this to decide whether a material is bound.
   */
  materialName: string | null;
}

export interface GeometryStats {
  meshCount: number;
  primitiveCount: number;
  /**
   * One draw call per primitive PER NODE that references it. A mesh placed
   * by five nodes is five draw calls, not one.
   */
  drawCallEstimate: number;
  /**
   * What the scene actually draws, counting a mesh once per node that
   * places it. This is the number budgets are measured against: an instanced
   * chess set with 15 meshes across 49 nodes draws 1,499,072 triangles, not
   * the 573,952 its mesh list holds.
   */
  triangles: number;
  vertices: number;
  /** Triangles in the mesh list, counted once each — the authoring view, and
   *  what file size and topology track. Equal to `triangles` when nothing is
   *  instanced. */
  uniqueTriangles: number;
  uniqueVertices: number;
  /** Nodes that place a mesh some other node also places. 0 = no instancing. */
  instancedNodes: number;
  primitives: PrimitiveStats[];
  primsMissingNormals: number;
  primsMissingUVs: number;
  primsUnindexed: number;
  bounds: { min: number[]; max: number[]; size: number[] } | null;
  topology: TopologyStats | null;
}

export interface TextureStats {
  name: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  bytes: number;
  /** Whether the encoded image carries an alpha channel (null = unknown format). */
  hasAlpha: boolean | null;
  /** Estimated GPU memory once decoded/uploaded, incl. mips. */
  vramBytes: number;
  /** Material slots referencing this texture, e.g. "Hair/baseColor". */
  slots: string[];
}

export interface MaterialStats {
  name: string;
  alphaMode: string;
  doubleSided: boolean;
  textureSlots: string[];
}

export interface AnalysisResult {
  file: { path: string | null; bytes: number };
  asset: { generator: string | null; extensionsUsed: string[] };
  scene: { scenes: number; nodes: number; skins: number; animations: number };
  geometry: GeometryStats;
  materials: MaterialStats[];
  /** Groups of materials with identical render state (merge candidates). */
  duplicateMaterialGroups: string[][];
  textures: TextureStats[];
  textureBytesTotal: number;
  /** Estimated total GPU memory for all textures (decoded RGBA or KTX2-compressed). */
  textureVramTotal: number;
  /** Structural fingerprint of the producing generator. */
  generator: { guess: string; confidence: string; notes: string[] };
  profile: Profile;
  findings: Finding[];
  /**
   * Rules that were not evaluated in this run, so a partial analysis can
   * never be mistaken for a full one. A skipped rule cannot produce a
   * finding, so it silently inflates `score` — every renderer of the report
   * card must say when this is non-empty.
   */
  skipped: Array<{ rule: string; reason: string }>;
  /** 0-100. Errors -15, warnings -5. Only comparable across runs that skipped the same rules. */
  score: number;
  /** True when no error-severity findings. */
  passed: boolean;
}
