import { cp, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createNodeIO } from '@glbforge/core';
import type { Node } from '@gltf-transform/core';

/**
 * Named mesh-bearing nodes in the default scene, in document order. The
 * emitted viewer renders the whole scene as one opaque `<primitive>` (see
 * below), but drei's `useGLTF` already parses these same names into `nodes`/
 * `materials` maps at runtime — an agent that wants to address one part
 * individually (highlight it, swap its material) needs to know they exist
 * without a separate `glbforge inspect` round trip first.
 */
async function meshNodeNames(glbPath: string): Promise<string[]> {
  const io = await createNodeIO();
  const doc = await io.read(glbPath);
  const scene = doc.getRoot().listScenes()[0];
  if (!scene) return [];
  const names: string[] = [];
  const visit = (node: Node) => {
    if (node.getMesh()) names.push(node.getName() || '(unnamed)');
    for (const child of node.listChildren()) visit(child);
  };
  for (const child of scene.listChildren()) visit(child);
  return names;
}

/**
 * Emits a minimal, self-contained Vite + React Three Fiber viewer for an
 * optimized GLB. Deliberately not a workspace package: the output is meant
 * to be copied into (or become) the user's own project.
 */
export async function scaffoldViewer(glbPath: string, outDir: string): Promise<void> {
  await mkdir(join(outDir, 'src'), { recursive: true });
  await mkdir(join(outDir, 'public'), { recursive: true });
  await cp(glbPath, join(outDir, 'public', 'model.glb'));

  const names = await meshNodeNames(glbPath);

  // Sibling LOD files (from `glbforge optimize --lods`) ride along automatically.
  const lodBase = glbPath.replace(/\.glb$/i, '');
  const lods: number[] = [];
  for (let i = 1; existsSync(`${lodBase}.lod${i}.glb`); i++) {
    await cp(`${lodBase}.lod${i}.glb`, join(outDir, 'public', `model.lod${i}.glb`));
    lods.push(i);
  }

  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      name: basename(outDir),
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite', build: 'tsc -b && vite build', preview: 'vite preview',
        // KTX2 transcoder wasm must be served locally for KTX2-encoded GLBs.
        postinstall: "node -e \"const fs=require('fs');const src='node_modules/three/examples/jsm/libs/basis';if(fs.existsSync(src))fs.cpSync(src,'public/basis',{recursive:true})\"",
      },
      dependencies: {
        react: '^18.3.0',
        'react-dom': '^18.3.0',
        three: '^0.169.0',
        'three-stdlib': '^2.35.6',
        '@react-three/fiber': '^8.17.0',
        '@react-three/drei': '^9.114.0',
      },
      devDependencies: {
        typescript: '^5.6.0',
        vite: '^5.4.0',
        '@vitejs/plugin-react': '^4.3.0',
        '@types/react': '^18.3.0',
        '@types/react-dom': '^18.3.0',
        '@types/three': '^0.169.0',
      },
    }, null, 2),

    'vite.config.ts': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ plugins: [react()] });
`,

    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler',
        jsx: 'react-jsx', strict: true, skipLibCheck: true, noEmit: true,
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
      },
      include: ['src'],
    }, null, 2),

    'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>GLBForge Viewer</title>
    <style>html, body, #root { margin: 0; height: 100%; background: #101014; }</style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,

    'src/main.tsx': `import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(<App />);
`,

    // Environment is built from Lightformers (procedural) so the viewer
    // works offline — drei's HDR presets fetch from a CDN at runtime.
    'src/App.tsx': `import { Suspense${lods.length ? ', useMemo' : ''} } from 'react';
import { Canvas } from '@react-three/fiber';
import { useThree } from '@react-three/fiber';
import {
  Bounds,
  Center,
  ${lods.length ? 'Detailed,\n  ' : ''}Environment,
  Lightformer,
  OrbitControls,
  Stats,
  useGLTF,
} from '@react-three/drei';
// three-stdlib, not three/examples/jsm: drei's useGLTF loads through
// three-stdlib's GLTFLoader, whose setKTX2Loader() takes its own KTX2Loader
// class. The two loaders are runtime-identical but nominally different
// types, so passing three's copy type-checks under \`vite build\` (no
// type-checking) but fails \`tsc -b\` (the build script actually runs).
import { KTX2Loader } from 'three-stdlib';

// Transcoder wasm is copied into public/basis by the postinstall script.
const ktx2Loader = new KTX2Loader().setTranscoderPath('/basis/');

${nodeNamesComment(names)}
${lods.length ? modelWithLods(lods) : `function Model() {
  const gl = useThree((state) => state.gl);
  // drei's useGLTF wires up the meshopt decoder automatically; the extension
  // callback adds KTX2 texture support (harmless for non-KTX2 assets).
  const { scene } = useGLTF('/model.glb', true, true, (loader) => {
    loader.setKTX2Loader(ktx2Loader.detectSupport(gl));
  });
  return <primitive object={scene} />;
}`}

export default function App() {
  return (
    <Canvas camera={{ position: [0, 0.8, 2.2], fov: 45 }} shadows dpr={[1, 2]}>
      <Suspense fallback={null}>
        {/* Bounds auto-frames whatever size the asset is. */}
        <Bounds fit clip observe margin={1.2}>
          <Center>
            <Model />
          </Center>
        </Bounds>
        <Environment resolution={256}>
          {/* Simple studio: key, fill, rim, plus a bounce card below. */}
          <Lightformer position={[3, 2, 3]} scale={5} intensity={7} color="#ffffff" />
          <Lightformer position={[-3, 1, 2]} scale={4} intensity={3.5} color="#dfe8ff" />
          <Lightformer position={[0, 3, -4]} scale={4} intensity={4} color="#fff2d8" />
          <Lightformer position={[0, -2, 2]} rotation-x={Math.PI / 2} scale={4} intensity={1.5} color="#ffffff" />
        </Environment>
      </Suspense>
      <OrbitControls makeDefault enableDamping target={[0, 0, 0]} />
      <Stats />
    </Canvas>
  );
}

// NOTE: no useGLTF.preload here — preload would cache a loader without the
// KTX2 extension callback (detectSupport needs the live renderer anyway).
`,
  };

  for (const [rel, content] of Object.entries(files)) {
    await writeFile(join(outDir, rel), content);
  }
}

/** How many node names the emitted comment lists before it says "and N more". */
const MAX_LISTED_NAMES = 24;

// U+2028 and U+2029, built from their code points so this source file never
// contains either character raw.
const UNICODE_LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');

/**
 * A node name as it may appear in emitted source: a double-quoted string
 * literal in which nothing can end the line.
 *
 * A GLB's node names are data from whoever authored the file, and they are
 * written into `//` comments in the generated `App.tsx`. A `//` comment ends
 * at any ECMAScript line terminator, so a raw name carrying one would end the
 * comment and leave the rest of the name on its own line, as code the
 * scaffolded project then builds and runs. `JSON.stringify` escapes LF, CR
 * and every other control character, but leaves U+2028 and U+2029 as they
 * are — and both of those are line terminators too.
 */
function quoteName(name: string): string {
  return JSON.stringify(name).replace(UNICODE_LINE_SEPARATORS, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}

/**
 * A `useGLTF(...)` call already returns `nodes`/`materials` maps keyed by
 * name (drei/three-stdlib populate them from the GLB whether or not the
 * emitted component destructures them) — this only surfaces the names so an
 * agent reading the generated file can reach for one part without opening
 * the GLB again first. Names go through `quoteName`, and only the first
 * `MAX_LISTED_NAMES` are listed: an asset can carry thousands of mesh nodes.
 */
function nodeNamesComment(names: string[]): string {
  if (names.length === 0) return '';
  const first = quoteName(names[0]);
  if (names.length === 1) {
    return `// This asset's one mesh node is named ${first}.`;
  }
  const listed = names.slice(0, MAX_LISTED_NAMES).map(quoteName).join(', ');
  const more = names.length > MAX_LISTED_NAMES ? `, and ${names.length - MAX_LISTED_NAMES} more` : '';
  return `// This asset has ${names.length} named mesh nodes: ${listed}${more}.
// useGLTF's return also carries \`nodes\`/\`materials\` maps keyed by these
// names — to hook up interaction on one part instead of the whole scene,
// destructure them alongside \`scene\` and render that node directly:
//   const { scene, nodes, materials } = useGLTF(...);
//   <primitive object={nodes[${first}]} material={materials[${first}]} onPointerOver={...} />`;
}

/** Model component source for scaffold output when LOD siblings exist. */
function modelWithLods(lods: number[]): string {
  const urls = ["'/model.glb'", ...lods.map((i) => `'/model.lod${i}.glb'`)];
  // Distance thresholds: primary up close, then one step per LOD.
  const distances = [0, ...lods.map((i) => i * 4)];
  return `function Model() {
  const gl = useThree((state) => state.gl);
  const extend = (loader: any) => loader.setKTX2Loader(ktx2Loader.detectSupport(gl));
  // Primary + LOD chain. LOD files are geometry-only (glbforge optimize --lods
  // strips materials), so the primary's materials are shared into them below.
  const gltfs = useGLTF([${urls.join(', ')}], true, true, extend);
  const [full, ...lods] = gltfs;

  useMemo(() => {
    const materials: Record<string, unknown> = {};
    let firstMaterial: unknown = null;
    full.scene.traverse((o: any) => {
      if (o.isMesh) {
        materials[o.name] = o.material;
        firstMaterial ??= o.material;
      }
    });
    for (const lod of lods) {
      lod.scene.traverse((o: any) => {
        if (o.isMesh) o.material = materials[o.name] ?? firstMaterial;
      });
    }
  }, [gltfs]);

  return (
    <Detailed distances={[${distances.join(', ')}]}>
      <primitive object={full.scene} />
${lods.map((_, k) => `      <primitive object={lods[${k}].scene} />`).join('\n')}
    </Detailed>
  );
}`;
}
