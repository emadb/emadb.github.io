// The loop, recorded to tape and played back. In order:
//
//   transport   read the loop at a speed that wavers, at four times the rate
//   recording   highs pushed up, saturation, highs brought back down
//   playback    bass bump of the head, loss of highs, drop-outs
//   afterwards  loudness matched to the original, then hiss
//
// The tape has already been round once when we start listening, so filters
// carry over from the end of the loop into its beginning.

import { createMovement, lossStepsFor } from "./movement.js";

const OVER = 4;
const READ_TAPS = 16;
const READ_PHASES = 4096;
const DOWN_TAPS = 97; // at the oversampled rate; must be 1 plus a multiple of 2 * OVER
const CHUNK = 1024; // frames worked on at a time
const STEP = 32; // frames between readings of the movement
const WARM_UP = 0.4; // seconds

const EMPHASIS = [2500, 9000]; // Hz, where the boost of the highs starts and levels off
const BIAS = 0.1; // a slight lopsidedness, for even harmonics
const BUMP = { hz: 80, q: 0.7, maxDb: 9 };
const RUMBLE_HZ = 16; // nothing below this survives, least of all a constant level
const LOSS_HZ = 1200; // drop-outs take what is above this first
const HISS_FLOOR_HZ = 900;
const MAX_HISS = 0.09;
const CEILING = 0.98;

const mod = (i, n) => ((i % n) + n) % n;

function bessel(x) {
  let sum = 1;
  for (let k = 1, term = 1; k < 30; k++) sum += term *= (x / (2 * k)) ** 2;
  return sum;
}
const kaiser = (x, beta) => (Math.abs(x) >= 1 ? 0 : bessel(beta * Math.sqrt(1 - x * x)) / bessel(beta));
const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

// Row p holds the weights for reading p / READ_PHASES of the way past a
// sample; tap 7 is that sample.
const readTable = new Float32Array(READ_PHASES * READ_TAPS);
for (let p = 0; p < READ_PHASES; p++) {
  const row = new Float64Array(READ_TAPS);
  let sum = 0;
  for (let k = 0; k < READ_TAPS; k++) {
    const x = k - (READ_TAPS / 2 - 1) - p / READ_PHASES;
    sum += row[k] = sinc(x) * kaiser(x / (READ_TAPS / 2), 7);
  }
  for (let k = 0; k < READ_TAPS; k++) readTable[p * READ_TAPS + k] = row[k] / sum;
}

const downFilter = new Float32Array(DOWN_TAPS);
{
  const middle = (DOWN_TAPS - 1) / 2;
  let sum = 0;
  for (let i = 0; i < DOWN_TAPS; i++) sum += downFilter[i] = sinc(((i - middle) * 0.98) / OVER) * kaiser((i - middle) / (middle + 1), 6);
  for (let i = 0; i < DOWN_TAPS; i++) downFilter[i] /= sum;
}
const DOWN_DELAY = (DOWN_TAPS - 1) / 2 / OVER; // frames

/* ---------- filters ---------- */

// The sum of values times weights. Most of the work is here, and four sums
// side by side get it done in half the time of one.
function weighted(weights, w, values, v, count) {
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  const end = w + count - 3;
  for (; w < end; w += 4, v += 4) {
    a += weights[w] * values[v];
    b += weights[w + 1] * values[v + 1];
    c += weights[w + 2] * values[v + 2];
    d += weights[w + 3] * values[v + 3];
  }
  for (; w < end + 3; w++, v++) a += weights[w] * values[v];
  return a + b + (c + d);
}

function biquad(b0, b1, b2, a0, a1, a2) {
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
function peaking(hz, q, db, sampleRate) {
  const w = (2 * Math.PI * hz) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (db / 40);
  return biquad(1 + alpha * A, -2 * Math.cos(w), 1 - alpha * A, 1 + alpha / A, -2 * Math.cos(w), 1 - alpha / A);
}
function lowpass(hz, q, sampleRate) {
  const w = (2 * Math.PI * Math.min(hz, 0.45 * sampleRate)) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  return biquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha);
}
function highShelf(hz, db, sampleRate) {
  const w = (2 * Math.PI * hz) / sampleRate;
  const A = 10 ** (db / 40);
  const c = Math.cos(w);
  const s = Math.sqrt(2 * A) * Math.sin(w);
  return biquad(A * (A + 1 + (A - 1) * c + s), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - s),
    A + 1 - (A - 1) * c + s, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - s);
}
function highpass(hz, q, sampleRate) {
  const w = (2 * Math.PI * hz) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  return biquad((1 + c) / 2, -1 - c, (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha);
}
// In silence filters decay towards numbers so small that computing with them
// is many times slower.
const settled = (v) => (Math.abs(v) < 1e-20 ? 0 : v);
const smoothing = (hz, sampleRate) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);

// Runs `samples` through a chain of biquads, round and round.
function filterLoop(samples, chain, sampleRate) {
  const n = samples.length;
  const out = Float32Array.from(samples);
  for (const { b0, b1, b2, a1, a2 } of chain) {
    let z1 = 0;
    let z2 = 0;
    const from = -Math.round(WARM_UP * sampleRate);
    const input = out.slice();
    for (let i = from; i < n; i++) {
      const x = input[i < 0 ? mod(i, n) : i];
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      if (i >= 0) out[i] = y;
      if (i % 256 === 0) {
        z1 = settled(z1);
        z2 = settled(z2);
      }
    }
  }
  return out;
}

// Mean power as the ear weighs it: less bass, more presence.
function loudness(channels, sampleRate) {
  const chain = [highShelf(1700, 4, sampleRate), highpass(38, 0.5, sampleRate)];
  let sum = 0;
  for (const samples of channels) for (const v of filterLoop(samples, chain, sampleRate)) sum += v * v;
  return sum / channels.length / channels[0].length;
}

/* ---------- the source ---------- */

// What the settings are measured against, so that Drive does the same to a
// quiet file as to a loud one: about the peaks of its loudest moment, were
// it a steady tone.
export function analyze(channels, sampleRate) {
  const n = channels[0].length;
  const width = Math.min(n, Math.round(0.05 * sampleRate));
  let loudest = 0;
  for (const samples of channels) {
    let sum = 0;
    for (let i = 0; i < width; i++) sum += samples[i] ** 2;
    for (let i = 0; i < n; i++) {
      loudest = Math.max(loudest, sum);
      sum += samples[(i + width) % n] ** 2 - samples[i] ** 2;
    }
  }
  return { reference: Math.SQRT2 * Math.sqrt(loudest / width), loudness: loudness(channels, sampleRate) };
}

/* ---------- the tape ---------- */

// Close to tanh, and exactly flat from 3 on.
function saturate(x) {
  if (x >= 3) return 1;
  if (x <= -3) return -1;
  const s = x * x;
  return (x * (27 + s)) / (27 + 9 * s);
}

// Its integral. The difference of two of these over the distance between them
// is the average of the curve on the way from one sample to the next, which
// keeps most of the harmonics too high for the sample rate from folding back.
function saturateIntegral(x) {
  const s = x * x;
  return s >= 9 ? Math.abs(x) - 3 + 0.5 + (4 / 3) * Math.log(12) : s / 18 + (4 / 3) * Math.log(3 + s);
}
const SATURATE_DELAY = 0.5 / OVER; // frames

// One side of the tape. The function it returns takes in the next stretch of
// the loop, given where to read it, and adds what comes back to `out`.
function createTrack(samples, { sampleRate, gain, settings, loss, lossSteps, out }) {
  const n = samples.length;
  // The boost of the highs and the cut that undoes it are the same
  // first-order shelf, one way and back.
  const over = sampleRate * OVER;
  const zero = Math.tan((Math.PI * EMPHASIS[0]) / over);
  const pole = Math.tan((Math.PI * EMPHASIS[1]) / over);
  const lift = pole / zero;
  const e0 = (lift * (1 + zero)) / (1 + pole);
  const e1 = (lift * (zero - 1)) / (1 + pole);
  const p1 = (pole - 1) / (1 + pole);
  const rested = saturate(BIAS); // what silence comes out as
  const back = 1 / (gain * (1 - BIAS * BIAS));

  const bump = peaking(BUMP.hz, BUMP.q, BUMP.maxDb * settings.body, sampleRate);
  const rumble = highpass(RUMBLE_HZ, Math.SQRT1_2, sampleRate);
  const dull = lowpass(settings.highs, Math.SQRT1_2, sampleRate);
  const low = smoothing(LOSS_HZ, sampleRate);

  const carried = DOWN_TAPS - OVER;
  const recorded = new Float32Array(carried + CHUNK * OVER);
  const rest = new Float64Array(12); // what the filters remember between stretches
  rest[3] = BIAS;

  return function run(whole, row, frames, start) {
    let [x1, u1, y1, w1, b1, b2, d1, d2, r1, r2, lows, before] = rest;
    let integral = saturateIntegral(w1);

    for (let i = 0; i < frames * OVER; i++) {
      const first = row[i] * READ_TAPS;
      let from = whole[i] - (READ_TAPS / 2 - 1);
      let x = 0;
      if (from >= 0 && from + READ_TAPS <= n) {
        x = weighted(readTable, first, samples, from, READ_TAPS);
      } else {
        from = mod(from, n);
        for (let k = 0; k < READ_TAPS; k++) x += readTable[first + k] * samples[(from + k) % n];
      }
      x *= gain;
      const u = e0 * x + e1 * x1 - p1 * u1;
      x1 = x;
      u1 = u;
      const w = u + BIAS;
      const nextIntegral = saturateIntegral(w);
      const step = w - w1;
      const m = (Math.abs(step) > 1e-4 ? (nextIntegral - integral) / step : saturate((w + w1) / 2)) - rested;
      integral = nextIntegral;
      w1 = w;
      const y = (m + p1 * before - e1 * y1) / e0;
      before = m;
      y1 = y;
      recorded[carried + i] = y;
    }

    for (let f = 0; f < frames; f++) {
      const x = back * weighted(downFilter, 0, recorded, f * OVER, DOWN_TAPS);
      let y = rumble.b0 * x + r1;
      r1 = rumble.b1 * x - rumble.a1 * y + r2;
      r2 = rumble.b2 * x - rumble.a2 * y;

      const z = bump.b0 * y + b1;
      b1 = bump.b1 * y - bump.a1 * z + b2;
      b2 = bump.b2 * y - bump.a2 * z;
      y = dull.b0 * z + d1;
      d1 = dull.b1 * z - dull.a1 * y + d2;
      d2 = dull.b2 * z - dull.a2 * y;

      lows += low * (y - lows);
      const at = start + f;
      const inside = at < 0 ? mod(at, n) : at;
      const lossAt = (inside / n) * lossSteps;
      const lossStep = Math.floor(lossAt);
      const kept = loss[lossStep] + (loss[lossStep + 1] - loss[lossStep]) * (lossAt - lossStep);
      y = kept * (lows + kept * (y - lows)); // the highs go first
      if (at >= 0) out[at] = y;
    }
    recorded.copyWithin(0, frames * OVER, frames * OVER + carried);
    rest.set([x1, u1, y1, w1, b1, b2, d1, d2, r1, r2, lows, before].map(settled));
  };
}

// Everything but hiss and levels, one array per channel.
function throughTape({ channels, sampleRate, reference }, settings) {
  const n = channels[0].length;
  const seconds = n / sampleRate;
  const movement = createMovement(settings, seconds);

  // The movement at every step. The last step may be a short one.
  const steps = Math.ceil(n / STEP);
  const offsets = Float64Array.from({ length: steps + 1 }, (_, s) => movement.offsetAt(Math.min(s * STEP, n) / sampleRate) * sampleRate);
  const lossSteps = lossStepsFor(seconds);
  const gain = (0.1 * 60 ** settings.drive) / reference;
  const outputs = channels.map(() => new Float32Array(n));
  const tracks = channels.map((samples, c) => createTrack(samples, {
    sampleRate, gain, settings, lossSteps, out: outputs[c],
    loss: movement.lossTable(lossSteps, channels.length === 1 ? null : c).map((db) => 10 ** (-db / 20)),
  }));

  const whole = new Int32Array(CHUNK * OVER);
  const row = new Int32Array(CHUNK * OVER);
  for (let start = -Math.round(WARM_UP * sampleRate); start < n; ) {
    const frames = Math.min(CHUNK, (start < 0 ? 0 : n) - start);
    for (let i = 0; i < frames * OVER; i++) {
      // The filters are late; everything goes in early to make up for it.
      let t = start + DOWN_DELAY + SATURATE_DELAY + (i - OVER + 1) / OVER;
      if (t < 0 || t >= n) t = mod(t, n);
      const s = Math.floor(t / STEP);
      const span = Math.min(STEP, n - s * STEP);
      const place = t + offsets[s] + ((offsets[s + 1] - offsets[s]) * (t - s * STEP)) / span;
      const phase = Math.round(place * READ_PHASES);
      whole[i] = Math.floor(phase / READ_PHASES);
      row[i] = phase - whole[i] * READ_PHASES;
    }
    for (const run of tracks) run(whole, row, frames, start);
    start += frames;
  }
  return outputs;
}

// White noise by position, so that it goes round with the loop.
function noiseAt(n, seed) {
  let h = Math.imul(n ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return (h ^ (h >>> 15)) / 2147483648;
}

function hissOf({ channels, sampleRate, reference }, { hiss, highs, tape }, c) {
  const n = channels[0].length;
  const level = MAX_HISS * reference * hiss ** 2;
  const noise = Float32Array.from({ length: n }, (_, i) => level * noiseAt(i, 2 * tape + c));
  const soft = lowpass(Math.min(20000, highs * 1.4), 0.6, sampleRate);
  const floor = smoothing(HISS_FLOOR_HZ, sampleRate);
  const out = filterLoop(noise, [soft], sampleRate);
  let low = 0;
  for (let i = -Math.round(0.05 * sampleRate); i < n; i++) {
    const x = out[mod(i, n)];
    low += floor * (x - low);
    if (i >= 0) noise[i] = x - 0.8 * low;
  }
  return noise;
}

// `source` is { channels, sampleRate, ...analyze(channels, sampleRate) }.
// `trim` is how much everything was turned down to fit; turn the original
// down by the same to compare them.
export function renderTape(source, settings) {
  const { channels, sampleRate } = source;
  const { mix } = settings;
  const taped = throughTape(source, settings);
  const matched = (sound) => Math.sqrt(source.loudness / Math.max(1e-20, loudness(sound, sampleRate)));
  const wetLevel = matched(taped);
  taped.forEach((samples, c) => {
    for (let i = 0; i < samples.length; i++) samples[i] = (1 - mix) * channels[c][i] + mix * wetLevel * samples[i];
  });
  // Out of step with each other, the two add up to less.
  const level = mix > 0 && mix < 1 ? matched(taped) : 1;
  let peak = 0;
  taped.forEach((samples, c) => {
    const hiss = settings.hiss > 0 && mix > 0 ? hissOf(source, settings, c) : null;
    for (let i = 0; i < samples.length; i++) {
      samples[i] = level * samples[i] + (hiss ? mix * hiss[i] : 0);
      peak = Math.max(peak, Math.abs(samples[i]));
    }
  });
  const trim = Math.min(1, CEILING / peak);
  if (trim < 1) for (const samples of taped) for (let i = 0; i < samples.length; i++) samples[i] *= trim;
  return { channels: taped, trim };
}
