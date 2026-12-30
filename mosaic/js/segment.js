// Cutting a recording into fragments. The fragments always tile the whole
// file - no gaps, no overlaps - so fragment i + 1 is literally what comes
// after fragment i in the recording. Continuity in match.js relies on that.
//
// Both methods share one fragment size. "grid" cuts every `sizeMs`; "onset"
// restarts that same grid at every attack, so a fragment never straddles one
// yet still has a length comparable to every other fragment.

const FRAME_SECONDS = 0.01;
const HOP_SECONDS = 0.005;
const LOUDER_DB = 6; // enough for a late onset to displace a close earlier one
const RISE_DB = 9; // how far an attack must jump above the moments before it
const LOOKBACK_FRAMES = 6;
const FLOOR_DB = -50; // relative to the loudest frame; quieter rises are noise

function appendSpan(starts, from, to, size) {
  let pos = from;
  // A remainder shorter than half a fragment is absorbed by the last one.
  while (to - pos >= size * 1.5) {
    starts.push(pos);
    pos += size;
  }
  starts.push(pos);
}

export const fragmentFrames = (sizeMs, sampleRate) =>
  Math.max(16, Math.round((sizeMs / 1000) * sampleRate));

// Level of each frame in dB, and how far it stands above the frames just
// before it.
function measureRise(count, frame, energyAt) {
  const level = new Float32Array(count);
  let loudest = -Infinity;
  for (let i = 0; i < count; i++) {
    level[i] = 10 * Math.log10(energyAt(i) / frame + 1e-12);
    if (level[i] > loudest) loudest = level[i];
  }
  const floor = loudest + FLOOR_DB;
  const rise = new Float32Array(count);
  for (let i = 1; i < count; i++) {
    if (level[i] < floor) continue;
    let sum = 0;
    const from = Math.max(0, i - LOOKBACK_FRAMES);
    for (let k = from; k < i; k++) sum += Math.max(level[k], floor);
    rise[i] = level[i] - sum / (i - from);
  }
  return { level, rise };
}

export function detectOnsets(samples, sampleRate, minGapFrames) {
  const frame = Math.max(8, Math.round(FRAME_SECONDS * sampleRate));
  const hop = Math.max(4, Math.round(HOP_SECONDS * sampleRate));
  const count = Math.floor((samples.length - frame) / hop) + 1;
  if (count < 2) return [];

  // Two views of the same signal, because each is blind where the other
  // sees: the plain one catches a bass note under hiss, and the first
  // difference (a cheap high-pass) catches a tick on top of a loud drone.
  const plain = measureRise(count, frame, (i) => {
    let sum = 0;
    for (let n = i * hop; n < i * hop + frame; n++) sum += samples[n] * samples[n];
    return sum;
  });
  const treble = measureRise(count, frame, (i) => {
    let sum = 0;
    for (let n = Math.max(1, i * hop); n < i * hop + frame; n++) {
      const d = samples[n] - samples[n - 1];
      sum += d * d;
    }
    return sum;
  });
  const { level } = plain;
  const rise = plain.rise.map((v, i) => Math.max(v, treble.rise[i]));

  const onsets = [];
  let last = -Infinity;
  let lastLevel = -Infinity;
  for (let i = 1; i < count; i++) {
    if (rise[i] < RISE_DB || rise[i] < rise[i - 1]) continue;
    if (i + 1 < count && rise[i + 1] > rise[i]) continue;
    // The rise peaks once the attack fills the frame; step back to where it
    // first enters, so the cut lands just before it instead of inside it.
    let first = i;
    while (first > 1 && rise[first - 1] >= RISE_DB / 2) first--;
    const position = first * hop;
    if (position - last < minGapFrames) {
      // Too close to keep both: a ghost note gives way to the hit it precedes.
      if (level[i] < lastLevel + LOUDER_DB) continue;
      onsets.pop();
    }
    onsets.push(position);
    last = position;
    lastLevel = level[i];
  }
  return onsets;
}

export function segment(samples, sampleRate, { method, sizeMs }) {
  const total = samples.length;
  const size = fragmentFrames(sizeMs, sampleRate);
  const starts = [];

  const cuts = [0];
  if (method === "onset") {
    const minGap = size / 2;
    for (const onset of detectOnsets(samples, sampleRate, minGap)) {
      if (onset - cuts[cuts.length - 1] >= minGap && total - onset >= minGap) cuts.push(onset);
    }
  }
  cuts.push(total);
  for (let i = 0; i + 1 < cuts.length; i++) appendSpan(starts, cuts[i], cuts[i + 1], size);

  const ends = starts.map((_, i) => (i + 1 < starts.length ? starts[i + 1] : total));
  return { starts: Int32Array.from(starts), ends: Int32Array.from(ends) };
}
