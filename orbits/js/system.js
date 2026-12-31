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

// How long a planet takes to go around. In a loop every orbit has to come
// out even, so the year is adjusted to divide the duration.
export function yearOf({ slowness, ending, duration }, year) {
  const wanted = year * slowness;
  return ending === "loop" ? duration / Math.max(1, Math.round(duration / wanted)) : wanted;
}

// A planet's angle in turns. 0 is nearest to the listener, who sits below
// the system looking up at it.
export function turnsAt(patch, planet, time) {
  return planet.angle + (planet.spin * time) / yearOf(patch, planet.year);
}

// x runs left to right, y away from the listener; near is 1 at the closest
// point and 0 at the farthest.
export function placeAt(patch, planet, time) {
  const turns = turnsAt(patch, planet, time);
  const a = 2 * Math.PI * turns;
  const radius = ringRadius(planet.ring);
  return { turns, x: radius * Math.sin(a), y: -radius * Math.cos(a), near: (1 + Math.cos(a)) / 2 };
}

export function levelOf(patch, planet, near) {
  return planet.size ** 1.5 * (1 - patch.depth * (1 - near ** 1.5));
}

// How strongly two planets disturb each other, 0..1.
export function closeness(a, b) {
  const d2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  return Math.exp(-d2 / (PULL_RANGE * PULL_RANGE));
}

// Neighbors push each other out of tune, the outer one up and the inner one
// down. That is where the beating comes from. Writes cents into `out`.
export function pullAt(patch, places, out) {
  const { planets, friction } = patch;
  out.fill(0);
  for (let i = 0; i < planets.length; i++) {
    for (let j = i + 1; j < planets.length; j++) {
      const push = friction * MAX_PULL_CENTS * closeness(places[i], places[j]);
      const outward = planets[j].ring >= planets[i].ring ? 1 : -1;
      out[i] -= outward * push;
      out[j] += outward * push;
    }
  }
  return out;
}
