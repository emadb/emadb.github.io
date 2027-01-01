// Cutting the loop into its hits: where each one starts, how long it lasts,
// and what kind of drum it sounds like. The loop is a ring all along: what
// comes before its first sample is its last one.

export const KINDS = ["kick", "snare", "hat"];

// Lows, middles and highs are watched apart, so that a cymbal still ringing
// does not hide a kick, nor a long kick a hat. Seconds looked at at a time:
// for the lows, more than a period.
const SPLITS = [140, 3000]; // Hz
const FRAME_SECONDS = [0.02, 0.01, 0.01];
const HOP_SECONDS = 0.0025;
const LOOKBACK_SECONDS = 0.04;
const RISE_DB = [17, 5]; // at no and at full sensitivity
const JUMP_DB = 3; // and above the loudest moment looked back at
const BAND_FLOOR_DB = -42; // below the loudest moment of the band
const FLOOR_DB = -52; // below the loudest of all
const MIN_GAP_SECONDS = 0.07;
const MAX_RISE_SECONDS = 0.03;
const ONSET_LEVEL = 0.2; // of the peak an attack leads to
const LEAD_SECONDS = 0.0007; // kept before the onset
const BODY_SECONDS = 0.06; // how much of a sound decides its kind
const BEFORE_SECONDS = 0.025; // and what it is compared with
const CLEARLY_LOUDER = 1.6; // in energy

const mod = (n, size) => ((n % size) + size) % size;

export function mixToMono(channels) {
  if (channels.length === 1) return channels[0];
  return channels[0].map((v, i) => (v + channels[1][i]) / 2);
}

// Second-order low-pass or high-pass, run twice for a steeper slope.
function pass(type, samples, sampleRate, cutoff) {
  const w = (2 * Math.PI * cutoff) / sampleRate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const sign = type === "low" ? 1 : -1;
  const b = (1 - sign * Math.cos(w)) / 2 / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  const size = samples.length;
  const runUp = Math.min(size, Math.round(0.1 * sampleRate));
  let out = samples;
  for (let time = 0; time < 2; time++) {
    const input = out;
    out = new Float32Array(size);
    let s1 = 0;
    let s2 = 0;
    for (let i = -runUp; i < size; i++) {
      const at = i < 0 ? i + size : i;
      const y = b * input[at] + s1;
      s1 = 2 * sign * b * input[at] - a1 * y + s2;
      s2 = b * input[at] - a2 * y;
      if (i >= 0) out[at] = y;
    }
  }
  return out;
}

// What does not depend on the sensitivity: for each band the energy up to
// every sample, and how far every moment rises above what came before.
// Energies of both sides are added, so sound out of phase counts too.
export function analyze(channels, sampleRate) {
  const size = channels[0].length;
  const sums = FRAME_SECONDS.map(() => new Float64Array(size + 1));
  const squares = FRAME_SECONDS.map(() => new Float64Array(size));
  for (const samples of channels) {
    const split = (type, signal, cutoff) => pass(type, signal, sampleRate, cutoff);
    const bands = [
      split("low", samples, SPLITS[0]),
      split("high", split("low", samples, SPLITS[1]), SPLITS[0]),
      split("high", samples, SPLITS[1]),
    ];
    bands.forEach((band, b) => band.forEach((v, i) => { squares[b][i] += v * v; }));
  }
  squares.forEach((band, b) => band.forEach((v, i) => { sums[b][i + 1] = sums[b][i] + v; }));
  // Mean energy of a band from a sample on.
  const energy = (b, from, count) => {
    const start = mod(from, size);
    const length = Math.min(size, count);
    const end = start + length;
    const sum = end <= size ? sums[b][end] - sums[b][start] : sums[b][size] - sums[b][start] + sums[b][end - size];
    return Math.max(0, sum) / length;
  };

  const hop = Math.max(2, Math.round(HOP_SECONDS * sampleRate));
  const count = Math.ceil(size / hop);
  const levels = FRAME_SECONDS.map((seconds, b) => {
    const frame = Math.round(seconds * sampleRate);
    return Float32Array.from({ length: count }, (_, i) => 10 * Math.log10(energy(b, i * hop, frame) + 1e-12));
  });
  const loudest = levels.map((level) => level.reduce((a, v) => Math.max(a, v), -Infinity));
  const ceiling = Math.max(...loudest);
  const back = Math.round(LOOKBACK_SECONDS / HOP_SECONDS);
  const rises = levels.map((level, b) => {
    const floor = Math.max(loudest[b] + BAND_FLOOR_DB, ceiling + FLOOR_DB, -90);
    const near = Math.ceil(FRAME_SECONDS[b] / HOP_SECONDS); // earlier frames overlap this one
    return level.map((v, i) => {
      if (v < floor) return 0;
      let sum = 0;
      let most = floor;
      for (let k = near; k < near + back; k++) {
        const before = Math.max(floor, level[mod(i - k, count)]);
        sum += before;
        most = Math.max(most, before);
      }
      return v - most < JUMP_DB ? 0 : v - sum / back;
    });
  });
  return { size, sampleRate, hop, count, squares, energy, rises };
}

// Frames are longer than an attack is precise. Find the sample at which the
// band leaves what was there before.
function onsetIn(b, { size, sampleRate, squares }, from, to) {
  const level = (i) => Math.sqrt(squares[b][mod(i, size)]);
  let peak = 0;
  for (let i = from; i < to; i++) peak = Math.max(peak, level(i));
  let before = 0;
  for (let i = from - Math.round(BEFORE_SECONDS * sampleRate); i < from; i++) before = Math.max(before, level(i));
  const threshold = Math.min(0.9 * peak, before + ONSET_LEVEL * Math.max(0, peak - before));
  let i = from;
  while (i < to && level(i) < threshold) i++;
  return i;
}

// Samples at which something starts, in order.
export function findAttacks(analysis, sensitivity) {
  const { size, sampleRate, hop, count, rises } = analysis;
  const needed = RISE_DB[0] + sensitivity * (RISE_DB[1] - RISE_DB[0]);
  const most = (i) => Math.max(...rises.map((rise) => rise[mod(i, count)]));
  const rise = Float32Array.from({ length: count }, (_, i) => most(i));
  const reach = Math.round(MAX_RISE_SECONDS / HOP_SECONDS);
  const lead = Math.round(LEAD_SECONDS * sampleRate);
  const found = [];
  for (let i = 0; i < count; i++) {
    if (rise[i] < needed || rise[i] < rise[mod(i - 1, count)] || rise[mod(i + 1, count)] > rise[i]) continue;
    let first = i;
    while (i - first < reach && rise[mod(first - 1, count)] >= needed / 2) first--;
    // The higher the band, the more exactly it tells the time.
    const shows = (b) => {
      for (let k = first; k <= i; k++) if (rises[b][mod(k, count)] >= Math.min(needed, 0.7 * rise[i])) return true;
      return false;
    };
    const b = [2, 1, 0].find(shows);
    const onset = mod(onsetIn(b, analysis, first * hop, i * hop + Math.round(FRAME_SECONDS[b] * sampleRate)), size);
    // A hit right at the start belongs there, not a moment before the end.
    found.push({ frame: Math.max(0, onset - lead), rise: rise[i] });
  }
  found.sort((a, b) => a.frame - b.frame);
  const attacks = [];
  for (const { frame } of found) {
    if (!attacks.length || frame - attacks.at(-1) >= MIN_GAP_SECONDS * sampleRate) attacks.push(frame);
  }
  // The same rule across the seam.
  if (attacks.length > 1 && size - attacks.at(-1) + attacks[0] < MIN_GAP_SECONDS * sampleRate) {
    if (attacks[0] === 0) attacks.pop();
    else attacks.shift();
  }
  return attacks;
}

// A kick adds low frequencies, a hat hardly anything but high ones, a snare
// the middle. What was sounding already does not count.
function kindOf({ sampleRate, energy }, frame, length) {
  const body = Math.min(length, Math.round(BODY_SECONDS * sampleRate));
  const earlier = Math.round(BEFORE_SECONDS * sampleRate);
  const [l, m, h] = [0, 1, 2].map((b) => {
    const before = energy(b, frame - earlier, earlier);
    const now = energy(b, frame, body);
    return now > CLEARLY_LOUDER * before ? now - before : 0;
  });
  const total = l + m + h;
  if (total === 0) return "snare";
  return l > 0.45 * total ? "kick" : l + m < 0.35 * total ? "hat" : "snare";
}

export function cutHits(analysis, frames) {
  return frames.map((frame, i) => {
    const length = (i + 1 < frames.length ? frames[i + 1] : frames[0] + analysis.size) - frame;
    return { frame, length, kind: kindOf(analysis, frame, length) };
  });
}

/* ---------- hits that are the same sound ---------- */

const COMPARED_SECONDS = 0.03;
const SAME = 0.97; // correlation
const LAG = 6; // samples the cuts may be apart

// Machines repeat themselves exactly. Hits that sound the same get the same
// number, so that swapping them does not pass for something new.
export function numberSounds(hits, channels, sampleRate) {
  const size = channels[0].length;
  const count = Math.round(COMPARED_SECONDS * sampleRate);
  const firsts = []; // of each sound
  const energyOf = (hit) => {
    let sum = 0;
    for (const c of channels) for (let i = 0; i < count; i++) sum += c[mod(hit.frame + i, size)] ** 2;
    return sum;
  };
  const alike = (a, b) => {
    for (let lag = -LAG; lag <= LAG; lag++) {
      let sum = 0;
      for (const c of channels) for (let i = 0; i < count; i++) sum += c[mod(a.frame + i + lag, size)] * c[mod(b.frame + i, size)];
      if (sum > SAME * Math.sqrt(a.energy * b.energy)) return true;
    }
    return false;
  };
  for (const hit of hits) {
    const me = { frame: hit.frame, kind: hit.kind, energy: energyOf(hit) };
    let sound = firsts.findIndex((other) => other.kind === me.kind && Math.abs(Math.log2((other.energy + 1e-9) / (me.energy + 1e-9))) < 0.3 && alike(other, me));
    if (sound < 0) sound = firsts.push(me) - 1;
    hit.sound = sound;
  }
}

// The number of beats that puts the tempo closest to a middling 100 BPM.
export function guessBeats(seconds) {
  const distance = (beats) => Math.abs(Math.log2((beats * 60) / seconds / 100));
  return [1, 2, 4, 8, 16, 32, 64].reduce((a, b) => (distance(b) < distance(a) ? b : a));
}
