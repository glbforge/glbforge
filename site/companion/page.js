/**
 * The companion, live on the landing page.
 *
 * One character, one WebGL canvas. It stands in whichever `.stage` is on
 * screen and, on wide windows, waits in the corner between them. The gestures
 * are the desktop companion's own (gestures.js is a generated copy), and the
 * session lines are what companion/hook.mjs sends for the same event.
 *
 * There is no model call anywhere on this page: the answers are scripted from
 * facts, and the page says so. A dropped GLB is read in the browser and never
 * uploaded.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DAMP, GESTURES, REST, STIFF, TAU } from './gestures.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;
const wide = matchMedia('(min-width: 1000px)');

const actor = $('#actor');
const canvas = $('#actor canvas');
const bubble = $('#bubble');
const dock = $('#dock');

// ---------------------------------------------------------------- scene

const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const key = new THREE.DirectionalLight(0xffffff, 1.9);
key.position.set(1.5, 3, 2.5);
scene.add(key, new THREE.HemisphereLight(0xffffff, 0x8f8fb8, 0.9));

// The model is normalized to height 1 with its base at y = 0. The view leaves
// room above the head for a hop, raised arms and the bubble.
const VIEW = 1.46, FLOOR = 0.09;
const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
const midY = VIEW / 2 - FLOOR;
camera.position.set(0, midY + 0.12, VIEW / 2 / Math.tan(THREE.MathUtils.degToRad(13)));
camera.lookAt(0, midY, 0);

const look = new THREE.Group();
const gesture = new THREE.Group();
look.add(gesture);
scene.add(look);

const shadow = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  r.addColorStop(0, 'rgba(24,18,60,.5)');
  r.addColorStop(0.5, 'rgba(24,18,60,.2)');
  r.addColorStop(1, 'rgba(24,18,60,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  scene.add(m);
  return m;
})();
shadow.visible = false;

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
let ktx2 = null;
/** Only a dropped file can need it, so the transcoder is not part of the first load. */
async function withKtx2() {
  if (ktx2) return;
  const { KTX2Loader } = await import('three/addons/loaders/KTX2Loader.js');
  ktx2 = new KTX2Loader().setTranscoderPath('/studio/basis/').detectSupport(renderer);
  loader.setKTX2Loader(ktx2);
}

let model = null, mixer = null, clips = [], idle = null, current = null;
const facts = { name: '', triangles: 0, bytes: 0, clips: 0 };

function dispose(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    for (const m of [].concat(o.material)) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
}

async function show(buffer, name) {
  if (new TextDecoder().decode(buffer.slice(0, 4)) !== 'glTF') throw new Error('it is not a binary glTF file');
  const bytes = buffer.byteLength;                       // before parse: a decoder may detach it
  const gltf = await loader.parseAsync(buffer, '');
  const next = gltf.scene;
  let triangles = 0;
  next.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;                             // skinned bounds are the bind pose's
    const g = o.geometry;
    triangles += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  if (!triangles) throw new Error('no triangles in that file');
  const box = new THREE.Box3().setFromObject(next);
  const size = box.getSize(new THREE.Vector3());
  const at = box.getCenter(new THREE.Vector3());
  const s = 1 / Math.max(size.y, size.x * 0.95, size.z * 0.95, 1e-6);
  next.scale.multiplyScalar(s);
  next.position.set(next.position.x * s - at.x * s, next.position.y * s - box.min.y * s, next.position.z * s - at.z * s);

  if (model) { mixer.stopAllAction(); gesture.remove(model); dispose(model); }
  model = next;
  gesture.add(model);
  shadow.visible = true;
  shadow.scale.set(Math.max(0.5, size.x * s * 1.25), Math.max(0.34, size.z * s * 1.5), 1);
  actor.style.setProperty('--head', `${Math.round(((FLOOR + size.y * s) / VIEW) * 100) + 2}%`);   // the bubble sits just above it
  clips = gltf.animations;
  mixer = new THREE.AnimationMixer(model);
  mixer.addEventListener('finished', () => { if (idle) play(idle, true); });
  idle = clips.find((c) => /idle/i.test(c.name)) ?? clips[0] ?? null;
  current = null;
  if (idle) play(idle, true);
  Object.assign(facts, { name, triangles, bytes, clips: clips.length });
  for (const el of $$('[data-fact]')) el.textContent = factText(el.dataset.fact);
}

const mb = (n) => (n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${(n / 1e6).toFixed(1)} MB`);
const factText = (k) => (k === 'triangles' ? facts.triangles.toLocaleString('en-US') : k === 'bytes' ? mb(facts.bytes) : String(facts[k]));

function play(clip, loop) {
  const action = mixer.clipAction(clip);
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.clampWhenFinished = !loop;
  if (current && current !== action) current.crossFadeTo(action, 0.25, false);
  action.play();
  current = action;
}

let tween = null;
/** Same rule as the desktop window: a clip named for the gesture wins over the procedural move. */
function emote(name) {
  if (!model) return;
  lastMove = clock;
  const own = clips.find((c) => c.name.toLowerCase() === name && c !== idle);
  if (own) play(own, false);
  else tween = { name, t0: clock };
}

const pose = { ...REST }, vel = Object.fromEntries(Object.keys(REST).map((k) => [k, 0]));
function applyGesture(dt) {
  let target = REST, shiver = 0;
  if (tween) {
    const u = Math.min(1, (clock - tween.t0) / GESTURES[tween.name].dur);
    target = { ...REST, ...GESTURES[tween.name].pose(u) };
    shiver = target.jz ?? 0;
    if (u >= 1) { tween = null; target = REST; pose.ry -= TAU * Math.round(pose.ry / TAU); }
  }
  // Two half steps: this spring is stiff, and a page drops more frames than a desktop window.
  for (let i = 0; i < 2; i++) for (const k in vel) {
    vel[k] += (STIFF * (target[k] - pose[k]) - DAMP * vel[k]) * (dt / 2);
    pose[k] += vel[k] * (dt / 2);
  }
  const sy = Math.max(0.5, pose.sy), w = pose.s / Math.sqrt(sy);
  gesture.position.set(pose.x, Math.max(0, pose.y), 0);
  gesture.rotation.set(pose.rx, pose.ry, pose.rz + shiver);
  gesture.scale.set(w, pose.s * sy, w);
  shadow.material.opacity = 1 - Math.min(0.6, Math.max(0, pose.y) * 2.4);
}

// ---------------------------------------------------------------- speech

let bubbleTimer = 0;
function say(text, seconds = 4) {
  clearTimeout(bubbleTimer);
  bubble.textContent = text;
  bubble.classList.add('show');
  bubbleTimer = setTimeout(() => bubble.classList.remove('show'), seconds * 1000);
}
const hush = () => { clearTimeout(bubbleTimer); bubble.classList.remove('show'); };

// ---------------------------------------------------------------- where it stands

const stages = $$('.stage');
const seen = new Map(stages.map((s) => [s, 0]));
let home = null, dockClosed = false;
function place() {
  const [best, ratio] = [...seen].sort((a, b) => b[1] - a[1])[0];
  // Leave a stage only once it is nearly gone, so a small scroll does not send the character back and forth.
  let to = ratio > 0.45 || (best === home && ratio > 0.2) ? best : dock;
  if (to === dock && (!wide.matches || dockClosed)) to = home && home !== dock ? home : stages[0];
  if (to === home) return;
  const first = home === null;
  home = to;
  hush();
  dock.classList.toggle('show', to === dock);
  $('.actor-slot', to).append(actor);
  if (!first && !calm) actor.animate([{ transform: 'translateY(18%) scale(.7)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.3,1.5,.5,1)' });
  resize();
}
const stageWatch = new IntersectionObserver((entries) => {
  for (const e of entries) seen.set(e.target, e.intersectionRatio);
  place();
}, { threshold: [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1] });
wide.addEventListener('change', place);
$('#dock-close').addEventListener('click', () => { dockClosed = true; place(); });

// One remark per section, once, and only from the corner.
const remarks = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting || home !== dock || !model) continue;
    remarks.unobserve(e.target);
    emote(e.target.dataset.do);
    say(e.target.dataset.say.replace('{triangles}', factText('triangles')).replace('{bytes}', factText('bytes')), 5);
  }
}, { rootMargin: '-40% 0px -45% 0px' });

// ---------------------------------------------------------------- the frame loop

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

const gaze = { x: 0, y: 0 };
if (!touch) addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  gaze.x = THREE.MathUtils.clamp(((e.clientX - r.left) / r.width - 0.5) * 0.4, -0.5, 0.5);
  gaze.y = THREE.MathUtils.clamp(((e.clientY - r.top) / r.height - 0.4) * 0.12, -0.1, 0.14);
}, { passive: true });

let onScreen = true;
new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe(actor);

let clock = 0, last = 0, lastMove = 0, nextFidget = 16, fidget = 0;
const FIDGETS = ['nod', 'wave', 'perk', 'hop'];
function frame(now) {
  requestAnimationFrame(frame);
  if (now - last < 1000 / 40) return;
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (!onScreen || !model) return;
  clock += dt;
  // Reduced motion: it holds still until asked to do something.
  if (!calm || tween || current?.loop === THREE.LoopOnce) mixer.update(dt);
  if (!calm) {
    look.rotation.y += (gaze.x - look.rotation.y) * 0.08;
    look.rotation.x += (gaze.y - look.rotation.x) * 0.08;
    if (clock - lastMove > nextFidget && !tween && !bubble.classList.contains('show')) {
      emote(FIDGETS[fidget++ % FIDGETS.length]);
      nextFidget = 14 + (fidget * 7) % 12;
    }
  }
  applyGesture(dt);
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- click it, ask it

const greetings = ['hi!', 'on your desktop you can drag me around.', '*stretches*', 'still here.', 'nice cursor.'];
let greet = 0;
$('#poke').addEventListener('click', () => { stopReplay(); emote('hop'); say(greetings[greet++ % greetings.length], 2.6); });

const ANSWERS = {
  size: () => ['nod', `${factText('triangles')} triangles in ${factText('bytes')}. I counted just now.`],
  who: () => ['perk', 'Here, a script. On your desktop, a Claude agent on your own login.'],
  files: () => ['shake', 'No. I get a body and a read-only look at my own mesh. No shell, no filesystem.'],
};
for (const b of $$('[data-ask]')) b.addEventListener('click', () => {
  const [g, text] = ANSWERS[b.dataset.ask]();
  emote(g);
  say(text, 6);
});

// ---------------------------------------------------------------- the session replay

const REACTIONS = { done: 'cheer', attention: 'beckon', error: 'slump', info: 'perk', bye: 'bow' };
const sessionStage = $('#session-stage');
const steps = $$('[data-kind]');
let replay = 0;
function react(step) {
  for (const s of steps) s.setAttribute('aria-pressed', String(s === step));
  sessionStage.dataset.mood = step.dataset.kind;
  emote(REACTIONS[step.dataset.kind]);
  say(step.dataset.line, 4.6);
}
function stopReplay() { clearTimeout(replay); replay = 0; }
function startReplay(i = 0) {
  if (i >= steps.length || home !== sessionStage) { replay = 0; return; }
  react(steps[i]);
  replay = setTimeout(() => startReplay(i + 1), 3600);
}
for (const s of steps) s.addEventListener('click', () => { stopReplay(); react(s); });
$('#replay').addEventListener('click', () => { stopReplay(); startReplay(); });

const replayWatch = new IntersectionObserver(([e]) => {
  if (!e.isIntersecting || !model) return;
  replayWatch.disconnect();
  if (!calm) setTimeout(() => { if (!replay) startReplay(); }, 500);
}, { threshold: 0.7 });

// ---------------------------------------------------------------- any GLB

const status = $('#swap-status');
let loading = 0;
async function swap(getBuffer, name, hello) {
  const mine = ++loading;
  status.textContent = `Loading ${name}…`;
  try {
    const buffer = await getBuffer();
    if (mine !== loading) return;
    await show(buffer, name);
    status.textContent = `${name}: ${factText('triangles')} triangles, ${factText('bytes')}, ${facts.clips ? `${facts.clips} clip${facts.clips > 1 ? 's' : ''}` : 'no clips'}.`;
    emote('cheer');
    say(hello, 5);
  } catch (e) {
    if (mine === loading) status.textContent = `Could not open ${name}: ${e.message}.`;
  }
}
const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.arrayBuffer();
};
const chips = $$('[data-model]');
const press = (chip) => { for (const c of chips) c.setAttribute('aria-pressed', String(c === chip)); };
for (const c of chips) c.addEventListener('click', () => {
  press(c);
  swap(() => get(c.dataset.model), c.textContent.trim(), c.dataset.hello);
});

const file = $('#file');
if (!touch) file.accept = '.glb,model/gltf-binary';       // on phones the filter greys out every .glb
async function open(f) {
  if (!f) return;
  press(null);
  await swap(async () => { await withKtx2(); return f.arrayBuffer(); }, f.name, 'hi! so this is what I look like now.');
}
file.addEventListener('change', () => { open(file.files[0]); file.value = ''; });
const zone = $('#any-stage');
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); zone.classList.add('over'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) zone.classList.remove('over'); });
addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  zone.classList.remove('over');
  zone.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  open(e.dataTransfer.files[0]);
});

// ---------------------------------------------------------------- go

try {
  await show(await get('/models/bear.glb'), 'Bear hoodie');
  document.documentElement.classList.add('alive');
  for (const s of stages) stageWatch.observe(s);
  replayWatch.observe(sessionStage);
  for (const s of $$('[data-say]')) remarks.observe(s);
  requestAnimationFrame(frame);
  emote('wave');
  if (!calm) setTimeout(() => { if (home === stages[0]) say('hi! click me.', 4); }, 500);
} catch (e) {
  console.error('companion:', e);                       // the poster stays up
}
