// Carving. The block is white noise, made as a spectrum: a random number for
// every frequency that fits the loop a whole number of times. Carving is
// scaling those numbers, and the inverse transform turns what is left into
// sound, which therefore loops without a seam.

import { fft } from "./fft.js";
import { mulberry32 } from "./rng.js";
import { SAMPLE_RATE } from "./settings.js";
import { shapeOf, LOWEST, HIGHEST } from "./shape.js";

const LOUDNESS = -18; // LUFS
const CEILING = 0.89; // about -1 dB
const THINNEST = 0.6; // spread of a strip, in bins
const STILL_BELOW = 10; // Hz: wider strips flicker too fast to need holding
const STILL_ABOVE = 40;
const CURVE_STEP = 0.75; // Hz
const MONO_BELOW = 60; // Hz
const WIDE_ABOVE = 250;
export const COLUMNS = 1400; // of the picture, evenly spaced by ratio

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const inverse = (re, im) => fft(im, re);

/* ---------- the block ---------- */

let latest = null; // { block, length, re: [a, b], im: [a, b] }

// Two independent noises; the two channels are made by mixing them.
function noiseOf(block, length) {
  if (latest?.block === block && latest.length === length) return latest;
  const bins = Math.ceil((HIGHEST * 2 ** length) / SAMPLE_RATE);
  const random = mulberry32(block * 7919 + length);
  const make = () => {
    const re = new Float32Array(bins);
    const im = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      const r = Math.sqrt(-Math.log(1 - random())); // mean square 1
      const a = 2 * Math.PI * random();
      re[k] = r * Math.cos(a);
      im[k] = r * Math.sin(a);
    }
    return { re, im };
  };
  latest = { block, length, bins, a: make(), b: make() };
  return latest;
}

// Left and right as the noise they start from, before carving.
function twoSides({ bins, a, b }, width, binHz) {
  const sides = [0, 1].map(() => ({ re: new Float64Array(bins), im: new Float64Array(bins) }));
  const wide = curveOf((f) => clamp(Math.log(Math.max(1, f) / MONO_BELOW) / Math.log(WIDE_ABOVE / MONO_BELOW), 0, 1), bins, binHz);
  for (let k = 0; k < bins; k++) {
    const apart = width * wide[k];
    const shared = Math.sqrt(1 - apart / 2);
    const own = Math.sqrt(apart / 2);
    sides[0].re[k] = shared * a.re[k] + own * b.re[k];
    sides[0].im[k] = shared * a.im[k] + own * b.im[k];
    sides[1].re[k] = shared * a.re[k] - own * b.re[k];
    sides[1].im[k] = shared * a.im[k] - own * b.im[k];
  }
  return sides;
}

/* ---------- strips ---------- */

// A strip on its own is a wave whose level ebbs and flows. Holding it still
// is done in time: transform just the strip, even out its level, and back.
// Whatever the luck of the draw, it ends up with the energy it should have.
function addStrip(out, side, { from, to, gains, energy, still }) {
  const count = to - from;
  let size = 16;
  while (size < 4 * count) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let actual = 0;
  for (let i = 0; i < count; i++) {
    re[i] = side.re[from + i] * gains[i];
    im[i] = side.im[from + i] * gains[i];
    actual += re[i] ** 2 + im[i] ** 2;
  }
  if (actual === 0) return;
  if (still === 0) {
    const gain = Math.sqrt(energy / actual);
    for (let i = 0; i < count; i++) {
      out.re[from + i] += re[i] * gain;
      out.im[from + i] += im[i] * gain;
    }
    return;
  }
  inverse(re, im);
  let held = 0;
  for (let i = 0; i < size; i++) {
    const level = (re[i] ** 2 + im[i] ** 2) / actual + 1e-4;
    const gain = level ** (-still / 2);
    re[i] *= gain;
    im[i] *= gain;
    held += re[i] ** 2 + im[i] ** 2;
  }
  fft(re, im);
  const gain = Math.sqrt(energy / held / size);
  // Evening out spreads a strip a little, to either side.
  for (let i = -size / 2 + (count >> 1); i < size / 2 + (count >> 1); i++) {
    const k = from + i;
    if (k < 1 || k >= out.re.length) continue;
    const j = (i + size) % size;
    out.re[k] += re[j] * gain;
    out.im[k] += im[j] * gain;
  }
}

// A curve of the frequency, for every bin. It is smooth, so it is worked out
// less often, and straight in between.
function curveOf(at, bins, binHz) {
  const step = Math.max(1, Math.round(CURVE_STEP / binHz));
  const curve = new Float64Array(bins);
  let next = at(0);
  for (let from = 0; from < bins; from += step) {
    const value = next;
    next = at((from + step) * binHz);
    for (let i = 0; i < step && from + i < bins; i++) curve[from + i] = value + ((next - value) * i) / step;
  }
  return curve;
}

// Every frequency belongs to the strip that is the loudest there, or to none.
function carveSides(sides, settings, binHz) {
  const { strips, rest, mouth } = shapeOf(settings);
  const bins = sides[0].re.length;
  const out = [0, 1].map(() => ({ re: new Float64Array(bins), im: new Float64Array(bins) }));
  const taken = new Uint8Array(bins);
  const mouthCurve = curveOf(mouth, bins, binHz);
  const restCurve = curveOf(rest, bins, binHz);

  const kept = [];
  for (const { f, level, spread } of strips) {
    const strip = { center: f / binHz, level, spread: Math.max(THINNEST, spread / binHz) };
    const before = kept.at(-1);
    // Two in the same place are one, with the energy of both.
    if (before && strip.center - before.center < before.spread / 2) before.level = Math.hypot(before.level, level);
    else kept.push(strip);
  }
  // Where the bell curves of two neighbors cross.
  const border = (a, b) => {
    const at = (x) => a.level * Math.exp(-(((x - a.center) / a.spread) ** 2) / 2) - b.level * Math.exp(-(((x - b.center) / b.spread) ** 2) / 2);
    let low = a.center;
    let high = b.center;
    if (at(low) <= 0) return low;
    if (at(high) >= 0) return high;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (at(middle) > 0) low = middle;
      else high = middle;
    }
    return low;
  };
  const borders = kept.slice(1).map((strip, i) => border(kept[i], strip));

  kept.forEach((strip, i) => {
    const { center, level, spread } = strip;
    const floor = rest(center * binHz);
    if (level <= floor || level < 1e-7) return;
    const reach = spread * Math.sqrt(2 * Math.log(level / Math.max(floor, 1e-7)));
    const middle = Math.round(center);
    const from = Math.max(1, Math.min(middle, Math.ceil(Math.max(center - reach, borders[i - 1] ?? 0))));
    const to = Math.min(bins, Math.max(middle + 1, Math.ceil(Math.min(center + reach, borders[i] ?? Infinity))));
    if (to <= from) return;
    const gains = new Float64Array(to - from);
    let energy = 0;
    for (let k = from; k < to; k++) {
      const gain = level * Math.exp(-(((k - center) / spread) ** 2) / 2) * mouthCurve[k];
      gains[k - from] = gain;
      energy += gain ** 2;
      taken[k] = 1;
    }
    const wide = 2.355 * spread * binHz;
    const still = settings.stillness * clamp((STILL_ABOVE - wide) / (STILL_ABOVE - STILL_BELOW), 0, 1);
    for (const s of [0, 1]) addStrip(out[s], sides[s], { from, to, gains, energy, still });
  });

  for (let k = Math.ceil(LOWEST / binHz); k < bins; k++) {
    if (taken[k]) continue;
    const gain = restCurve[k] * mouthCurve[k];
    if (gain < 1e-7) continue;
    for (const s of [0, 1]) {
      out[s].re[k] += sides[s].re[k] * gain;
      out[s].im[k] += sides[s].im[k] * gain;
    }
  }
  return out;
}

/* ---------- to sound ---------- */

// Both channels in one transform: the left is its real part, the right its
// imaginary one.
function toSound([left, right], size) {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let k = 1; k < left.re.length; k++) {
    re[k] = left.re[k] - right.im[k];
    im[k] = left.im[k] + right.re[k];
    re[size - k] = left.re[k] + right.im[k];
    im[size - k] = right.re[k] - left.im[k];
  }
  inverse(re, im);
  return [re, im];
}

function powerOf(channels) {
  let sum = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
  return sum / channels.length / channels[0].length;
}

// Soft clipping. Only what it adds is taken through the integral of the curve
// (antiderivative antialiasing), so the sound itself does not lose highs.
function saturate(channels, heat) {
  const drive = (0.25 * 20 ** heat) / Math.sqrt(powerOf(channels));
  const added = (x) => Math.tanh(x) - x;
  const integral = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2 - (x * x) / 2; };
  for (const c of channels) {
    let x0 = c.at(-1) * drive;
    let i0 = integral(x0);
    for (let i = 0; i < c.length; i++) {
      const x = c[i] * drive;
      const i1 = integral(x);
      c[i] = x + (Math.abs(x - x0) > 1e-4 ? (i1 - i0) / (x - x0) : added((x + x0) / 2));
      x0 = x;
      i0 = i1;
    }
  }
}

// Loudness as in ITU-R BS.1770, without its gate. The coefficients are those
// for 48 kHz.
const SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const HIGH_PASS = [1, -2, 1, -1.99004745483398, 0.99007225036621];
function loudnessOf(channels) {
  const [a0, a1, a2, a3, a4] = SHELF;
  const [b0, b1, b2, b3, b4] = HIGH_PASS;
  const warmUp = SAMPLE_RATE / 4;
  let sum = 0;
  for (const c of channels) {
    let s1 = 0, s2 = 0, t1 = 0, t2 = 0;
    for (let i = -warmUp; i < c.length; i++) {
      const x = c[i < 0 ? i + c.length : i];
      const y = a0 * x + s1;
      s1 = a1 * x - a3 * y + s2;
      s2 = a2 * x - a4 * y;
      const z = b0 * y + t1;
      t1 = b1 * y - b3 * z + t2;
      t2 = b2 * y - b4 * z;
      if (i >= 0) sum += z * z;
    }
  }
  return -0.691 + 10 * Math.log10(sum / channels[0].length + 1e-20);
}

/* ---------- the picture ---------- */

// Mean power around each column, as the level of both channels.
function pictureOf(powerAt, bins, binHz) {
  const levels = new Float32Array(COLUMNS);
  const edge = (c) => (LOWEST * (HIGHEST / LOWEST) ** (c / COLUMNS)) / binHz;
  for (let c = 0; c < COLUMNS; c++) {
    const from = Math.min(bins - 1, Math.round(edge(c)));
    const to = Math.min(bins, Math.max(from + 1, Math.round(edge(c + 1))));
    let sum = 0;
    for (let k = from; k < to; k++) sum += powerAt(k);
    levels[c] = 10 * Math.log10(sum / (to - from) + 1e-20);
  }
  return levels;
}

// The picture of a sound, which meanwhile loses what saturation has put below
// the audible. `scale` brings its power to that of the picture.
function finish([left, right], scale, bins, binHz) {
  const size = left.length;
  fft(left, right);
  for (let k = 0; k < LOWEST / binHz; k++) left[k] = right[k] = left[(size - k) % size] = right[(size - k) % size] = 0;
  const unit = scale / size ** 2 / 4;
  const levels = pictureOf((k) => (left[k] ** 2 + right[k] ** 2 + left[size - k] ** 2 + right[size - k] ** 2) * unit, bins, binHz);
  inverse(left, right);
  return levels;
}

// { channels, levels }: the loop, and how much there is of each frequency, in
// decibels relative to the uncut block.
export function render(settings) {
  const size = 2 ** settings.length;
  const binHz = SAMPLE_RATE / size;
  const noise = noiseOf(settings.block, settings.length);
  const carved = carveSides(twoSides(noise, settings.width, binHz), settings, binHz);
  const channels = toSound(carved, size);

  const [l, r] = carved;
  let levels;
  if (settings.heat > 0) {
    const before = powerOf(channels);
    saturate(channels, settings.heat);
    levels = finish(channels, before / powerOf(channels), noise.bins, binHz);
  } else {
    levels = pictureOf((k) => (l.re[k] ** 2 + l.im[k] ** 2 + r.re[k] ** 2 + r.im[k] ** 2) / 2, noise.bins, binHz);
  }

  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gain = Math.min(10 ** ((LOUDNESS - loudnessOf(channels)) / 20), CEILING / peak);
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= gain;
  return { channels: channels.map((c) => new Float32Array(c)), levels };
}
