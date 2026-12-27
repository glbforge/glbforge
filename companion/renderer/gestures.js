/**
 * The companion's procedural gestures, on any GLB (no clip needed).
 *
 * Its own module because two pages perform them: the desktop window
 * (`app.js`) and the live character on glbforge.dev. `site/companion/gestures.js`
 * is a copy written by `pnpm docs:sync` — edit this file, never that one.
 * No imports: it is served as is, to a browser.
 */
// A gesture is a pose over its 0..1 length: slide x, lift y, pitch rx (+ leans toward the viewer), yaw ry,
// roll rz, stretch sy (the width follows, so the volume stays) and size s; jz is a shiver laid on top.
// Each one is built the way a hand animator would: it gathers before it goes, stretches on the way up,
// squashes where it lands. The pose is then chased through a spring, so every stop overshoots a little and
// settles instead of ending dead.
export const REST = { x: 0, y: 0, rx: 0, ry: 0, rz: 0, sy: 1, s: 1 };
export const TAU = 2 * Math.PI;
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
export const GESTURES = {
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
// The spring every pose is chased through.
export const STIFF = 420, DAMP = 2 * 0.52 * Math.sqrt(STIFF);                     // a little under critical: one small overshoot
