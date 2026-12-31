// How the machine misbehaves along the loop: its speed, which bends the
// pitch, and the state of the tape, which makes the level dip. Everything is
// periodic in the length of the loop, so its end always meets its start.

const WOW_HZ = [0.45, 0.8, 1.15, 1.7, 2.3];
const FLUTTER_HZ = [5.3, 6.7, 8.2, 9.6, 11.9, 13.7];
const UNEVEN_HZ = [0.6, 1.4, 2.7, 4.1, 6.3];
const MAX_WOW = 0.011; // rms speed deviation
const MAX_FLUTTER = 0.0045;
const MAX_UNEVEN_DB = 1.3; // rms
const DROPOUTS_PER_SECOND = 3.5; // with the tape at its worst

// How finely to read the level. The narrowest drop-outs last 40 ms.
export const lossStepsFor = (seconds) => Math.max(512, Math.round(seconds * 400));

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A handful of waves near the given rates, each with a whole number of cycles
// in the loop, that add up to an rms of 1. Short loops have room for fewer.
function createDrift(rates, seconds, random) {
  const waves = new Map();
  for (const hz of rates) {
    const cycles = Math.max(1, Math.round(hz * (0.85 + 0.3 * random()) * seconds));
    const phase = random() * 2 * Math.PI;
    if (!waves.has(cycles)) waves.set(cycles, phase);
  }
  const size = Math.sqrt(2 / waves.size);
  return [...waves].map(([cycles, phase]) => ({ size, phase, omega: (2 * Math.PI * cycles) / seconds }));
}

const valueOf = (drift, t) => drift.reduce((sum, w) => sum + w.size * Math.cos(w.omega * t + w.phase), 0);
const integralOf = (drift, t) => drift.reduce((sum, w) => sum + (w.size / w.omega) * Math.sin(w.omega * t + w.phase), 0);

export function createMovement({ wow, flutter, wear, tape }, seconds) {
  const random = mulberry32(tape * 7919);
  const drifts = [
    { drift: createDrift(WOW_HZ, seconds, random), amount: MAX_WOW * wow ** 2 },
    { drift: createDrift(FLUTTER_HZ, seconds, random), amount: MAX_FLUTTER * flutter ** 2 },
  ];
  const uneven = createDrift(UNEVEN_HZ, seconds, random);

  // Every damaged spot is there from the start. Wear brings them out one by
  // one, and makes those already heard deeper.
  const dropouts = [];
  for (let i = Math.max(2, Math.round(DROPOUTS_PER_SECOND * seconds)); i > 0; i--) {
    const spot = { at: random() * seconds, threshold: random(), half: 0.02 + 0.09 * random() ** 2, depth: 7 + 21 * random(), side: random() };
    const strength = Math.max(0, Math.min(1, (wear - spot.threshold) / 0.4));
    // Narrow spots sit on one side of the tape.
    const reach = [Math.min(1, 2 * (1 - spot.side)), Math.min(1, 2 * spot.side)];
    if (strength > 0) dropouts.push({ at: spot.at, half: Math.min(spot.half, seconds / 4), db: reach.map((r) => r * strength * spot.depth) });
  }

  return {
    // Speed deviation, as a fraction.
    speedAt: (t) => drifts.reduce((sum, { drift, amount }) => sum + amount * valueOf(drift, t), 0),
    // How far the tape is ahead of where it should be, in seconds.
    offsetAt: (t) => drifts.reduce((sum, { drift, amount }) => sum + (amount ? amount * integralOf(drift, t) : 0), 0),
    // Loss in dB at `steps` + 1 evenly spaced moments, for one side: 0 left,
    // 1 right, null for a mono tape, which has only the one.
    lossTable(steps, side) {
      const table = new Float32Array(steps + 1);
      if (!wear) return table;
      for (let i = 0; i <= steps; i++) table[i] = Math.max(0, wear * MAX_UNEVEN_DB * (1 + valueOf(uneven, (i / steps) * seconds)));
      for (const { at, half, db } of dropouts) {
        const from = Math.ceil(((at - half) / seconds) * steps);
        const to = Math.floor(((at + half) / seconds) * steps);
        for (let i = from; i <= to; i++) {
          const x = ((i / steps) * seconds - at) / half;
          const k = ((i % steps) + steps) % steps;
          table[k] += (side === null ? Math.max(...db) : db[side]) * (0.5 + 0.5 * Math.cos(Math.PI * x));
        }
      }
      table[steps] = table[0];
      return table;
    },
  };
}
