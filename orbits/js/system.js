// The solar system: what a patch contains, and where everything is at any
// moment. Position, loudness and pull are all plain functions of time - no
// history, no randomness - so the page can draw the future, playback can
// start anywhere, and a file can be rendered to match.

export const MAX_PLANETS = 8;
export const RINGS = 8;
export const DURATION = { min: 10, max: 900 };
export const CONTROL_RATE = 50; // how often per second the system is sampled

// Intervals above the root, one per ring from the inside out.
export const HARMONIES = {
  open: { label: "Open fifths", ratios: [[1, 1], [3, 2], [2, 1], [3, 1], [4, 1], [6, 1], [8, 1], [9, 1]] },
  overtones: { label: "Overtones", ratios: [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 1], [9, 1]] },
  major: { label: "Major", ratios: [[1, 1], [5, 4], [3, 2], [2, 1], [5, 2], [3, 1], [4, 1], [5, 1]] },
  minor: { label: "Minor", ratios: [[1, 1], [6, 5], [3, 2], [2, 1], [12, 5], [3, 1], [4, 1], [24, 5]] },
  suspended: { label: "Suspended", ratios: [[1, 1], [9, 8], [3, 2], [2, 1], [9, 4], [8, 3], [3, 1], [4, 1]] },
  shadow: { label: "Shadow", ratios: [[1, 1], [16, 15], [4, 3], [8, 5], [2, 1], [32, 15], [8, 3], [16, 5]] },
};

export const MATTERS = {
  sine: { label: "Pure tone", color: "#7fd1e8" },
  harmonics: { label: "Harmonics", color: "#f2c46a" },
  breath: { label: "Breath", color: "#b8a1ea" },
};

const PULL_RANGE = 0.17; // of the system's radius
const MAX_PULL_CENTS = 25;

export function ratioOf({ harmony, tuning }, ring) {
  const [a, b] = HARMONIES[harmony].ratios[ring];
  if (tuning === "pure") return a / b;
  return 2 ** (Math.round(12 * Math.log2(a / b)) / 12);
}

export const rootHz = (note) => 440 * 2 ** ((note - 69) / 12);

// Distance of a ring from the center, in units of the outermost one.
export const ringRadius = (ring) => 0.24 + (0.76 * ring) / (RINGS - 1);

const SUN_YEAR = 47; // the pace at which its overtones come and go

// How fast every planet goes around, in turns per second, negative when
// backwards. In a loop every orbit has to come out even, so years are
// adjusted to go into the duration a whole number of times - and not the
// same number for planets that would then never move past each other.
export function pacesOf({ planets, slowness, ending, duration }) {
  if (ending !== "loop") return planets.map((p) => p.spin / (p.year * slowness));
  const counts = [];
  planets.forEach((planet, i) => {
    const wanted = duration / (planet.year * slowness);
    const taken = (n, sameRing) => counts.some((c, j) =>
      c === n && planets[j].spin === planet.spin && (!sameRing || planets[j].ring === planet.ring));
    const nearest = Math.max(1, Math.round(wanted));
    const candidates = Array.from({ length: 2 * MAX_PLANETS }, (_, k) => nearest - MAX_PLANETS + k)
      .filter((n) => n >= 1).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted));
    // On a shared orbit it matters most; elsewhere, only if it is a small change.
    counts.push(candidates.find((n) => !taken(n, false) && Math.abs(n - wanted) <= 1)
      ?? candidates.find((n) => !taken(n, true)));
  });
  return planets.map((p, i) => (p.spin * counts[i]) / duration);
}

export function sunPaceOf({ slowness, ending, duration }) {
  const year = SUN_YEAR * slowness;
  return ending === "loop" ? Math.max(1, Math.round(duration / year)) / duration : 1 / year;
}

// Where a planet is. Turns count from the point nearest to the listener, who
// sits below the system looking up at it. x runs left to right, y away from
// the listener; near is 1 at the closest point and 0 at the farthest.
export function placeAt(planet, pace, time) {
  const turns = planet.angle + pace * time;
  const a = 2 * Math.PI * turns;
  const radius = ringRadius(planet.ring);
  return { turns, x: radius * Math.sin(a), y: -radius * Math.cos(a), near: (1 + Math.cos(a)) / 2 };
}

export function levelOf(patch, planet, near) {
  return planet.size ** 1.5 * (1 - patch.depth * (1 - near ** 1.5));
}

// The fade at the ends of a piece that has them.
export function envelopeAt({ ending, duration, fade }, time) {
  if (ending !== "fade") return 1; // a loop, or in the plugin a piece without an end
  const length = Math.min(fade, duration / 2);
  const x = Math.max(0, Math.min(1, time / length, (duration - time) / length));
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

// How strongly two planets disturb each other, 0..1.
export function closeness(a, b) {
  const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  return Math.exp(-d2 / (PULL_RANGE * PULL_RANGE));
}

// Neighbors push each other out of tune, the outer one up and the inner one
// down. That is where the beating comes from. Writes cents into `out`.
export function pullAt({ planets, friction }, places, out) {
  const most = friction * MAX_PULL_CENTS;
  out.fill(0);
  for (let i = 0; i < planets.length; i++) {
    for (let j = i + 1; j < planets.length; j++) {
      const push = most * closeness(places[i], places[j]);
      const outward = planets[j].ring >= planets[i].ring ? 1 : -1;
      out[i] -= outward * push;
      out[j] += outward * push;
    }
  }
  for (let i = 0; i < planets.length; i++) out[i] = Math.max(-most, Math.min(most, out[i]));
  return out;
}

// Whether two planets have tones close enough to beat with each other.
export function canBeat(patch, a, b) {
  const reach = { sine: 1, harmonics: 6, breath: 0 };
  const ratioA = ratioOf(patch, a.ring);
  const ratioB = ratioOf(patch, b.ring);
  for (let k = 1; k <= reach[a.matter]; k++) {
    for (let m = 1; m <= reach[b.matter]; m++) {
      if (Math.abs(Math.log2((k * ratioA) / (m * ratioB))) < 0.015) return true;
    }
  }
  return false;
}

// How far each voice has got into its cycles at a moment, the sun last, and
// in a loop the tiny correction - at most half a cycle over the whole
// duration - that makes every voice complete its last one. Pitches bend, so
// this has to add up everything that came before; it is what makes a moment
// sound the same whether it is reached by playing or by jumping there.
export function phasingAt(patch, time) {
  const { planets, duration, ending } = patch;
  const paces = pacesOf(patch);
  const root = rootHz(patch.root);
  const loop = ending === "loop";
  const until = Math.round((loop ? time - duration * Math.floor(time / duration) : time) * CONTROL_RATE);
  const steps = loop ? duration * CONTROL_RATE : until;
  const sums = new Float64Array(MAX_PLANETS);
  const reached = new Float64Array(MAX_PLANETS);
  const first = new Float64Array(MAX_PLANETS);
  const pull = new Float64Array(MAX_PLANETS);
  for (let s = 0; s <= steps; s++) {
    pullAt(patch, planets.map((p, i) => placeAt(p, paces[i], s / CONTROL_RATE)), pull);
    for (let i = 0; i < planets.length; i++) {
      const bend = 2 ** (pull[i] / 1200);
      if (s === 0) first[i] = bend;
      // Pitch glides in straight lines from one step to the next.
      if (s === until) reached[i] = sums[i] + (bend - first[i]) / 2;
      if (s < steps) sums[i] += bend;
    }
  }
  const correction = (cycles) => (loop ? Math.max(1, Math.round(cycles)) / cycles : 1);
  const tuning = new Float64Array(MAX_PLANETS + 1).fill(1);
  const phases = new Float64Array(MAX_PLANETS + 1);
  const set = (index, start, hz, total, sofar) => {
    tuning[index] = correction(hz * total);
    const cycles = start + hz * tuning[index] * sofar;
    phases[index] = cycles - Math.floor(cycles);
  };
  planets.forEach((p, i) => set(i, p.phase, root * ratioOf(patch, p.ring), sums[i] / CONTROL_RATE, reached[i] / CONTROL_RATE));
  set(MAX_PLANETS, patch.sunPhase, root, duration, until / CONTROL_RATE);
  return { tuning, phases };
}
