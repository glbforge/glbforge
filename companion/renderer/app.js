/**
 * Renderer: a GLB in a transparent window that plays its clips, looks at the
 * cursor, leans into a drag, fidgets when ignored, takes a typed message
 * (double-click or `/`), and answers the main process's commands.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const canvas = document.getElementById('view');
const bubble = document.getElementById('bubble');
const chatBox = document.getElementById('chat');
const chatInput = document.getElementById('chat-input');
const statusEl = document.getElementById('status');

const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
camera.position.set(0, 0.15, 2.9);
camera.lookAt(0, 0, 0);
const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1.5, 3, 2.5); scene.add(key);
scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 0.5));

// look-at (cursor / lean) → gesture (procedural) → model (normalized)
const look = new THREE.Group(); look.position.y = -0.3; scene.add(look);   // model sits low; the top band is for the bubble
const BASE_Y = -0.5;                                                       // the model's base: gestures turn and squash about it, so they stay planted
const gesture = new THREE.Group(); gesture.position.y = BASE_Y; look.add(gesture);
let model = null, mixer = null, clips = [], current = null, currentClip = null, currentLoop = true, idleName = null;
let triangles = 0, meshes = 0;
const clock = new THREE.Clock();

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
// `glbforge optimize --ktx2` / `optimize_glb` with `textureFormat: 'ktx2'`
// (GLBForge's own "~8x less VRAM" texture path) requires a registered
// KTX2Loader, or GLTFLoader.parse throws synchronously before rendering
// anything. The transcoder WASM ships inside the `three` package itself;
// main.mjs's static server already proxies /node_modules/three/* to that
// install (see the MeshoptDecoder import above), so no extra files need to
// be copied in.
const ktx2Loader = new KTX2Loader()
  .setTranscoderPath('/node_modules/three/examples/jsm/libs/basis/')
  .detectSupport(renderer);
loader.setKTX2Loader(ktx2Loader);

function status(text, ms = 2500) { statusEl.textContent = text; statusEl.classList.add('show'); clearTimeout(status.t); status.t = setTimeout(() => statusEl.classList.remove('show'), ms); }
function pushState(patch) { window.companion.state(patch); }

async function load() {
  const res = await fetch('/model');
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
  const buffer = await res.arrayBuffer();
  const gltf = await new Promise((resolve, reject) => loader.parse(buffer, '', resolve, reject));
  if (model) { gesture.remove(model); mixer?.stopAllAction(); }
  model = gltf.scene;
  triangles = 0; meshes = 0;
  model.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; triangles += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3); } });
  // Normalize: height 1, base on the gesture pivot (y = -0.5 in the look group), footprint centred — framed on the rest pose so a clip's rise stays in view.
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3(); box.getSize(size);
  const s = 1 / Math.max(size.y, size.x * 0.8, size.z * 0.8, 1e-6);
  const center = new THREE.Vector3(); box.getCenter(center);
  model.scale.setScalar(s);
  model.position.set(-center.x * s, -box.min.y * s, -center.z * s);
  gesture.add(model);
  clips = gltf.animations;
  mixer = new THREE.AnimationMixer(model);
  mixer.addEventListener('finished', () => { if (idleName !== null) play({ clip: idleName, loop: true }); });
  idleName = clips.find((c) => /idle/i.test(c.name))?.name ?? clips[0]?.name ?? null;
  current = null; currentClip = null;
  pushState({ loaded: true, clips: clips.map((c) => ({ name: c.name, duration: Math.round(c.duration * 1e6) / 1e6 })), playing: null, error: null, triangles, meshes });
  if (idleName !== null) play({ clip: idleName, loop: true });
  emote({ gesture: 'wave' });
  return { clips: clips.map((c) => c.name), idle: idleName, triangles, meshes };
}

function play({ clip, loop = true, speed = 1 }) {
  if (!mixer) throw new Error('no model loaded');
  const c = typeof clip === 'number' ? clips[clip] : clips.find((x) => x.name === clip);
  if (!c) throw new Error(`no clip "${clip}" (have: ${clips.map((x) => x.name).join(', ') || 'none'})`);
  const action = mixer.clipAction(c);
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity).setEffectiveTimeScale(speed);
  action.clampWhenFinished = !loop;      // a one-shot holds its last frame, so the fade back to idle blends two poses and not one pose with the bind pose
  if (current && current !== action) { current.crossFadeTo(action, 0.25, false); action.play(); }
  else action.play();
  current = action; currentClip = c; currentLoop = loop;
  pushState({ playing: c.name });
  return { playing: c.name, loop, duration: Math.round(c.duration * 1e6) / 1e6, speed };
}

// --- procedural gestures on any GLB (no clip needed) ---
// A gesture is a pose over its 0..1 length: slide x, lift y, pitch rx (+ leans toward the viewer), yaw ry,
// roll rz, stretch sy (the width follows, so the volume stays) and size s; jz is a shiver laid on top.
// Each one is built the way a hand animator would: it gathers before it goes, stretches on the way up,
// squashes where it lands. The pose is then chased through a spring, so every stop overshoots a little and
// settles instead of ending dead.
const REST = { x: 0, y: 0, rx: 0, ry: 0, rz: 0, sy: 1, s: 1 };
const TAU = 2 * Math.PI;
const smooth = (t) => t * t * (3 - 2 * t);
/** A curve through [u, value] keys, eased between them. */
function keys(u, ks) {
  if (u <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) {
    if (u <= ks[i][0]) { const [a, va] = ks[i - 1], [b, vb] = ks[i]; return va + (vb - va) * smooth((u - a) / (b - a)); }
  }
  return ks[ks.length - 1][1];
}
/** Time in the air: a parabola of height h between u = a and u = b, 0 outside. */
const air = (u, a, b, h) => (u <= a || u >= b ? 0 : 4 * h * ((u - a) / (b - a)) * (1 - (u - a) / (b - a)));
const GESTURES = {
  // joy, a click: crouch, leave the ground long, land flat
  hop: { dur: 0.85, pose: (u) => ({ y: air(u, 0.22, 0.78, 0.26), sy: keys(u, [[0, 1], [0.2, 0.84], [0.32, 1.16], [0.5, 1.04], [0.74, 1.12], [0.82, 0.8], [0.92, 1.05], [1, 1]]) }) },
  // done: one big hop with a full turn in the air, then a small one with a wiggle
  cheer: { dur: 1.6, pose: (u) => ({
    y: air(u, 0.12, 0.52, 0.24) + air(u, 0.62, 0.9, 0.12),
    ry: TAU * smooth(Math.min(1, Math.max(0, (u - 0.12) / 0.4))),
    rz: u > 0.6 ? 0.12 * Math.sin(TAU * 2 * (u - 0.6) / 0.4) * (1 - u) / 0.4 : 0,
    sy: keys(u, [[0, 1], [0.1, 0.82], [0.2, 1.18], [0.32, 1.03], [0.5, 1.12], [0.56, 0.8], [0.62, 0.9], [0.68, 1.1], [0.88, 1.06], [0.93, 0.86], [1, 1]]),
  }) },
  // yes: twice, the second smaller
  nod: { dur: 0.9, pose: (u) => ({ rx: keys(u, [[0, 0], [0.18, 0.34], [0.4, -0.06], [0.6, 0.22], [0.82, -0.03], [1, 0]]), sy: keys(u, [[0, 1], [0.18, 0.96], [0.4, 1.02], [0.6, 0.97], [1, 1]]) }) },
  // something started: startled upright, then one nod
  perk: { dur: 1.0, pose: (u) => ({
    y: keys(u, [[0, 0], [0.14, 0.07], [0.3, 0], [1, 0]]),
    sy: keys(u, [[0, 1], [0.06, 0.93], [0.16, 1.16], [0.34, 0.98], [0.5, 1], [1, 1]]),
    rx: keys(u, [[0, 0], [0.16, -0.1], [0.5, 0], [0.66, 0.26], [0.86, -0.04], [1, 0]]),
    s: keys(u, [[0, 1], [0.16, 1.04], [0.4, 1], [1, 1]]),
  }) },
  // no
  shake: { dur: 0.8, pose: (u) => ({ ry: 0.42 * Math.sin(3 * TAU * u) * (1 - u) ** 0.8, sy: 1 - 0.03 * Math.sin(Math.PI * u) }) },
  // it broke: flinch back, shiver, sag forward and stay there a while before coming back up
  slump: { dur: 2.4, pose: (u) => {
    const shiver = u > 0.06 && u < 0.34 ? Math.sin(Math.PI * (u - 0.06) / 0.28) : 0;
    return {
      rx: keys(u, [[0, 0], [0.05, -0.2], [0.3, -0.06], [0.42, 0.36], [0.78, 0.34], [1, 0]]),
      sy: keys(u, [[0, 1], [0.05, 1.08], [0.3, 1], [0.42, 0.86], [0.78, 0.88], [1, 1]]),
      s: keys(u, [[0, 1], [0.42, 0.97], [0.78, 0.97], [1, 1]]),
      x: 0.012 * shiver * Math.sin(TAU * 11 * u * 2.4),
      jz: 0.05 * shiver * Math.sin(TAU * 9 * u * 2.4),
    };
  } },
  // hello, goodbye: rock from side to side, a small lift on each side
  wave: { dur: 1.3, pose: (u) => { const e = Math.sin(Math.PI * u), w = Math.sin(2 * TAU * u); return { rz: 0.17 * w * e, x: 0.03 * w * e, y: 0.03 * Math.abs(w) * e }; } },
  // it needs you: lean in, come closer, three quick hops tipping side to side
  beckon: { dur: 2.0, pose: (u) => {
    const y = air(u, 0.14, 0.32, 0.1) + air(u, 0.36, 0.54, 0.1) + air(u, 0.58, 0.76, 0.1);
    return {
      y, sy: 1 + 0.7 * y,
      rx: keys(u, [[0, 0], [0.12, 0.2], [0.8, 0.2], [1, 0]]),
      s: keys(u, [[0, 1], [0.12, 1.07], [0.8, 1.07], [1, 1]]),
      rz: u > 0.14 && u < 0.8 ? 0.1 * Math.sin(TAU * 1.5 * (u - 0.14) / 0.66) : 0,
    };
  } },
  // excited: wind up the other way, go round, run a little past
  spin: { dur: 1.1, pose: (u) => ({ ry: keys(u, [[0, 0], [0.16, -0.45], [0.8, TAU + 0.25], [1, TAU]]), sy: keys(u, [[0, 1], [0.16, 0.92], [0.5, 1.08], [0.85, 0.96], [1, 1]]), y: air(u, 0.2, 0.8, 0.06) }) },
  // goodbye: a bow, held
  bow: { dur: 1.5, pose: (u) => ({ rx: keys(u, [[0, 0], [0.25, 0.5], [0.6, 0.5], [0.85, -0.05], [1, 0]]), sy: keys(u, [[0, 1], [0.25, 0.94], [0.6, 0.94], [1, 1]]) }) },
};
let tween = null;
function emote({ gesture: name = 'hop', seconds }) {
  const g = GESTURES[name];
  if (!g) throw new Error(`unknown gesture "${name}" (${Object.keys(GESTURES).join(' | ')})`);
  lastInteraction = clock.elapsedTime;
  // A model that brings its own clip of this name plays that: a rigged character waves an arm, it does not rock as a block.
  const own = clips.find((c) => c.name.toLowerCase() === name && c.name !== idleName);
  if (own) { play({ clip: own.name, loop: false }); return { gesture: name, clip: own.name, seconds: Math.round(own.duration * 100) / 100 }; }
  const dur = seconds ?? g.dur;
  tween = { name, t0: clock.elapsedTime, dur };
  return { gesture: name, clip: null, seconds: dur };
}
let lean = 0;           // drag lean (radians), decays
const pose = { ...REST }, vel = { x: 0, y: 0, rx: 0, ry: 0, rz: 0, sy: 0, s: 0 };
const STIFF = 420, DAMP = 2 * 0.52 * Math.sqrt(STIFF);                     // a little under critical: one small overshoot
function applyGesture(now, dt) {
  let target = REST, jz = 0;
  if (tween) {
    const u = Math.min(1, (now - tween.t0) / tween.dur);
    target = { ...REST, ...GESTURES[tween.name].pose(u) };
    jz = target.jz ?? 0;
    if (u >= 1) {                                                            // a full turn ends where it began: do not unwind it
      tween = null; target = REST;
      pose.ry -= TAU * Math.round(pose.ry / TAU);
    }
  }
  const h = Math.min(dt, 0.05);
  for (const k in vel) { vel[k] += (STIFF * (target[k] - pose[k]) - DAMP * vel[k]) * h; pose[k] += vel[k] * h; }
  const sy = Math.max(0.5, pose.sy), w = pose.s / Math.sqrt(sy);
  gesture.position.set(pose.x, BASE_Y + Math.max(0, pose.y), 0);
  gesture.rotation.set(pose.rx, pose.ry, pose.rz + jz - lean);
  gesture.scale.set(w, pose.s * sy, w);
}

// --- speech bubble (with a thinking state and streamed text) ---
let bubbleTimer = null, bubbleUntil = 0, thinking = false;
function showBubble(text, seconds) {
  clearTimeout(bubbleTimer);
  bubble.classList.remove('thinking');
  bubble.textContent = text;
  bubble.classList.toggle('long', text.length > 140);
  bubble.classList.add('show');
  bubbleUntil = seconds ? performance.now() + seconds * 1000 : Infinity;
  if (seconds) bubbleTimer = setTimeout(() => { bubble.classList.remove('show'); bubbleUntil = 0; pushState({ bubble: null }); }, seconds * 1000);
}
function say({ text, seconds = 4 }) {
  if (!text) { clearTimeout(bubbleTimer); bubble.classList.remove('show', 'thinking'); bubbleUntil = 0; pushState({ bubble: null }); return { shown: false }; }
  showBubble(text, seconds);
  pushState({ bubble: text });
  return { shown: true, seconds };
}
function setThinking(on, hint) {
  thinking = on;
  if (on) {
    clearTimeout(bubbleTimer);
    bubble.innerHTML = '<span>•</span><span>•</span><span>•</span>';
    bubble.classList.add('show', 'thinking'); bubble.classList.remove('long');
    bubbleUntil = Infinity;
    if (hint) status(hint, 4000);
  } else if (bubble.classList.contains('thinking')) {
    bubble.classList.remove('show', 'thinking'); bubbleUntil = 0;
  }
  return { thinking: on };
}
window.companion.onStream(({ text, done }) => { if (!done) showBubble(text, 0); });

// --- cursor gaze + fidgets when ignored ---
const gaze = { x: 0, y: 0 };
let lastInteraction = 0, nextFidget = 20;
setInterval(async () => {
  const c = await window.companion.cursor();
  if (!c) return;
  const inRange = c.x > -1.5 && c.x < 2.5 && c.y > -1.5 && c.y < 2.5;
  gaze.x = inRange ? THREE.MathUtils.clamp((c.x - 0.5) * 0.9, -0.45, 0.45) : 0;
  gaze.y = inRange ? THREE.MathUtils.clamp((c.y - 0.5) * 0.35, -0.18, 0.18) : 0;
}, 120);
const FIDGETS = ['nod', 'wave', 'perk', 'hop', 'shake'];
let fidgetIx = 0;
function maybeFidget(now) {
  if (thinking || tween || bubbleUntil > performance.now() || chatBox.classList.contains('show')) return;
  if (now - lastInteraction < nextFidget) return;
  emote({ gesture: FIDGETS[fidgetIx++ % FIDGETS.length] });
  nextFidget = 18 + (fidgetIx * 7) % 25;          // 18–42 s, deterministic cycle
}

// --- drag to move (lean into it), click to react, double-click / "/" to talk ---
const greetings = ['hi!', 'need anything? double-click to talk.', '*stretches*', 'still here.', 'nice cursor.'];
let greet = 0;
window.companion.onDrag(({ vx }) => { lean = THREE.MathUtils.clamp(lean + vx * 0.004, -0.35, 0.35); });
canvas.addEventListener('mousedown', (e) => { if (e.button !== 0) return; canvas.classList.add('dragging'); window.companion.dragStart(); });
window.addEventListener('mouseup', async () => {
  if (!canvas.classList.contains('dragging')) return;
  canvas.classList.remove('dragging');
  const { moved } = await window.companion.dragEnd();
  lastInteraction = clock.elapsedTime;
  if (!moved) { emote({ gesture: 'hop' }); if (!thinking) say({ text: greetings[greet++ % greetings.length], seconds: 2.5 }); window.companion.event({ kind: 'click' }); }
});
canvas.addEventListener('dblclick', () => openChat());
window.addEventListener('keydown', (e) => {
  if (e.key === '/' && !chatBox.classList.contains('show')) { e.preventDefault(); openChat(); }
  else if (e.key === 'Escape') closeChat();
});
function openChat() { chatBox.classList.add('show'); chatInput.focus(); pushState({ chat_open: true }); }
function closeChat() { chatBox.classList.remove('show'); chatInput.blur(); pushState({ chat_open: false }); }
chatInput.addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  lastInteraction = clock.elapsedTime;
  try {
    const r = await window.companion.chat(text);
    if (r?.queued) status('waiting for a brain (external mode)', 4000);
  } catch (err) { status(err.message, 6000); }
});

// --- commands from main ---
window.companion.onCommand(async ({ id, cmd, payload }) => {
  try {
    let result;
    switch (cmd) {
      case 'load': result = await load(); status(`loaded ${payload.name}`); break;
      case 'play': result = play(payload); break;
      case 'emote': result = emote(payload); break;
      case 'say': result = say(payload); break;
      case 'thinking': result = setThinking(!!payload.on, payload.hint); break;
      case 'state': result = {
        playing: currentClip?.name ?? null, clip_time: current ? Math.round(current.time * 100) / 100 : null, loop: currentClip ? currentLoop : null,
        gesture: tween ? tween.name : null, bubble: bubble.classList.contains('show') && !thinking ? bubble.textContent : null,
        bubble_remaining: bubbleUntil === Infinity ? null : Math.max(0, Math.round((bubbleUntil - performance.now()) / 100) / 10) || null,
        thinking, chat_open: chatBox.classList.contains('show'), gaze: { x: Math.round(gaze.x * 100) / 100, y: Math.round(gaze.y * 100) / 100 },
      }; break;
      default: throw new Error(`unknown command ${cmd}`);
    }
    window.companion.reply(id, true, result);
  } catch (e) {
    window.companion.reply(id, false, null, e.message);
  }
});

// --- frame loop ---
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w * renderer.getPixelRatio() || canvas.height !== h * renderer.getPixelRatio()) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
}
// 30 fps is plenty for a desktop pet and halves the GPU/CPU it takes from the machine it lives on.
const FRAME_MS = 1000 / Number(new URLSearchParams(location.search).get('fps') || 30);
let lastFrame = 0;
function frame(now = 0) {
  requestAnimationFrame(frame);
  if (now - lastFrame < FRAME_MS - 1) return;
  lastFrame = now;
  resize();
  const dt = clock.getDelta();
  mixer?.update(dt);
  look.rotation.y += (gaze.x - look.rotation.y) * 0.08;
  look.rotation.x += ((thinking ? 0.06 * Math.sin(clock.elapsedTime * 2.2) : gaze.y) - look.rotation.x) * 0.08;
  lean *= 0.9;
  applyGesture(clock.elapsedTime, dt);
  maybeFidget(clock.elapsedTime);
  renderer.render(scene, camera);
}
frame();

load().then((r) => status(`${r.clips.length} clip(s)${r.idle ? `, playing ${r.idle}` : ''} · ${r.triangles.toLocaleString()} tris · double-click to talk`, 5000)).catch((e) => { pushState({ loaded: false, error: e.message }); status(e.message, 8000); });
