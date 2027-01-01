// From patterns back to sound. Every event reads its hit from the loop until
// the next event comes. Neighbors are joined by a short crossfade whose two
// sides add up to one, so hits left in their original order read on through
// the joint, and the original pattern gives back the original loop.

const FADE_SECONDS = 0.0025;
const TAIL_SECONDS = 0.08; // of a hit, reused when it has to last longer
const TAIL_GUARD_SECONDS = 0.004;
const TAIL_DECAY_SECONDS = 0.1;
const TAPS = 12; // on either side, when changing pitch
const KERNEL_STEPS = 256; // between two taps

const mod = (n, size) => ((n % size) + size) % size;

// A windowed sinc, tabulated from its center outwards.
const KERNEL = Float32Array.from({ length: TAPS * KERNEL_STEPS + 2 }, (_, i) => {
  const d = i / KERNEL_STEPS;
  if (i === 0) return 1;
  return d >= TAPS ? 0 : (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / TAPS));
});

// A stretch of the loop at another speed.
function resample(samples, from, count, rate) {
  const size = samples.length;
  const cutoff = Math.min(1, 1 / rate); // or what goes too high would fold back
  const reach = Math.ceil(TAPS / cutoff);
  const out = new Float32Array(count);
  for (let n = 0; n < count; n++) {
    const position = from + n * rate;
    const base = Math.floor(position);
    const between = position - base;
    let at = mod(base + 1 - reach, size);
    let sum = 0;
    for (let i = 1 - reach; i <= reach; i++) {
      const x = Math.abs(between - i) * cutoff * KERNEL_STEPS;
      const k = Math.floor(x);
      if (k <= TAPS * KERNEL_STEPS) sum += samples[at] * (KERNEL[k] + (x - k) * (KERNEL[k + 1] - KERNEL[k]));
      if (++at === size) at = 0;
    }
    out[n] = sum * cutoff;
  }
  return out;
}

// Plays patterns one after the other, and around: the end runs into the start.
export function render(patterns, { channels, sampleRate, hits, steps }) {
  const size = channels[0].length;
  const total = size * patterns.length;
  const fade = Math.max(1, Math.round(FADE_SECONDS * sampleRate));
  const tail = Math.round(TAIL_SECONDS * sampleRate);
  const guard = Math.round(TAIL_GUARD_SECONDS * sampleRate);
  const decay = TAIL_DECAY_SECONDS * sampleRate;

  // A hit as it sounds at some pitch: { channels, from, length }.
  const voices = new Map();
  const voiceOf = ({ hit, semis }) => {
    const { frame, length } = hits[hit];
    if (semis === 0) return { channels, from: frame, length };
    const key = `${hit} ${semis}`;
    if (!voices.has(key)) {
      const rate = 2 ** (semis / 12);
      const lasts = Math.max(1, Math.floor(length / rate));
      // What comes just before goes along, for the fade into the hit.
      const count = fade + lasts;
      voices.set(key, { channels: channels.map((c) => resample(c, frame - fade * rate, count, rate)), from: fade, length: lasts });
    }
    return voices.get(key);
  };

  const queue = patterns.flatMap((events, p) => events.map((event) => ({
    event, start: mod(p * size + Math.round(((event.at + event.late) * size) / steps), total),
  }))).sort((a, b) => a.start - b.start);
  const out = channels.map(() => new Float32Array(total));

  queue.forEach(({ event, start }, i) => {
    if (event.hit < 0) return;
    const voice = voiceOf(event);
    const lasts = (i + 1 < queue.length ? queue[i + 1].start : queue[0].start + total) - start;
    // Past its end a hit goes on by running back and forth over its tail,
    // fading. One that is as long as it was needs no help to last.
    const end = voice.length - guard;
    const ringing = event.reverse || lasts > voice.length;
    const span = Math.max(1, Math.min(tail, end >> 1));
    for (let n = -fade; n < lasts; n++) {
      let level = event.gain * Math.min(1, (n + fade + 1) / (fade + 1)) * Math.min(1, (lasts - n) / (fade + 1));
      let place = event.reverse ? lasts - 1 - n : n;
      if (ringing && place >= end) {
        const past = place - end;
        const turn = past % (2 * span);
        level *= Math.exp(-past / decay);
        if (level < 1e-5) continue;
        place = turn < span ? end - turn : end - 2 * span + turn;
      }
      const to = mod(start + n, total);
      for (let c = 0; c < out.length; c++) {
        const source = voice.channels[c];
        out[c][to] += source[mod(voice.from + place, source.length)] * level;
      }
    }
  });
  return out;
}
