// Finding what is worth scratching: the attacks in the loop, and which of
// them stands out most.

const FRAME_SECONDS = 0.01;
const HOP_SECONDS = 0.0025;
const LOOKBACK_FRAMES = 12;
const OVERLAP_FRAMES = 5; // nearer frames share samples with this one
const LONG_LOOKBACK = 16;
const RISE_DB = 9;
const JUMP_DB = 3; // and above the loudest of them
const FLOOR_DB = -45; // relative to the loudest frame
const MIN_GAP_SECONDS = 0.07;
const BODY_SECONDS = 0.12; // how much of a sound decides its strength

export function mixToMono(channels) {
  if (channels.length === 1) return channels[0];
  return channels[0].map((v, i) => (v + channels[1][i]) / 2);
}

// Returns [{ frame, strength }] in time order. Strength is the energy of the
// first difference, which favors snares and voices over kicks and basses -
// the sounds that keep their character when moved by hand.
export function findAttacks(samples, sampleRate) {
  const frame = Math.max(8, Math.round(FRAME_SECONDS * sampleRate));
  const hop = Math.max(2, Math.round(HOP_SECONDS * sampleRate));
  const count = Math.floor((samples.length - frame) / hop) + 1;
  if (count < 2) return [];

  const measure = (energy) => {
    const level = new Float32Array(count);
    let loudest = -Infinity;
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let n = i * hop; n < i * hop + frame; n++) sum += energy(n);
      level[i] = 10 * Math.log10(sum / frame + 1e-12);
      loudest = Math.max(loudest, level[i]);
    }
    return { level, floor: loudest + FLOOR_DB, silent: loudest < -100 };
  };
  const slope = (n) => (samples[n] - samples[n ? n - 1 : samples.length - 1]) ** 2;
  // The plain level catches a bass under hiss, the slope a tick over a drone.
  const views = [measure((n) => samples[n] ** 2), measure(slope)];
  if (views[0].silent) return [];

  // What precedes the first frame is the end of the loop.
  const rise = new Float32Array(count);
  for (const { level, floor } of views) {
    for (let i = 0; i < count; i++) {
      if (level[i] < floor) continue;
      const back = (k) => Math.max(floor, level[(i - k + LONG_LOOKBACK * count) % count]);
      // The period of a low note is longer than a frame, so its level bobs up
      // and down with every cycle. A real attack also tops those peaks.
      let before = floor;
      for (let k = OVERLAP_FRAMES; k <= LONG_LOOKBACK; k++) before = Math.max(before, back(k));
      if (level[i] - before < JUMP_DB) continue;
      let sum = 0;
      for (let k = 1; k <= LOOKBACK_FRAMES; k++) sum += back(k);
      rise[i] = Math.max(rise[i], level[i] - sum / LOOKBACK_FRAMES);
    }
  }

  const attacks = [];
  for (let i = 0; i < count; i++) {
    if (rise[i] < RISE_DB) continue;
    if ((i > 0 && rise[i] < rise[i - 1]) || (i + 1 < count && rise[i + 1] > rise[i])) continue;
    let first = i;
    while (first > 0 && rise[first - 1] >= RISE_DB / 2) first--;
    const position = first * hop;
    const last = attacks[attacks.length - 1];
    if (last && position - last.frame < MIN_GAP_SECONDS * sampleRate) continue;
    let strength = 0;
    const end = Math.min(samples.length, position + Math.round(BODY_SECONDS * sampleRate));
    for (let n = position; n < end; n++) strength += slope(n);
    attacks.push({ frame: position, strength });
  }
  return attacks;
}

export function strongest(attacks) {
  return attacks.reduce((best, a) => (!best || a.strength > best.strength ? a : best), null)?.frame ?? 0;
}

// The number of beats that puts the tempo closest to a middling 100 BPM.
export function guessBeats(seconds) {
  const distance = (beats) => Math.abs(Math.log2((beats * 60) / seconds / 100));
  return [1, 2, 4, 8, 16, 32, 64].reduce((a, b) => (distance(b) < distance(a) ? b : a));
}
