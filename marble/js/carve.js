// Carving. The block is white noise, made as a spectrum: a random number for
// every frequency that fits the loop a whole number of times. Carving is
// scaling those numbers, and the inverse transform turns what is left into
// sound, which therefore loops without a seam. Holding strips still and
// saturating take the loop as a circle too.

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
const MONO_BELOW = 120; // Hz
const WIDE_ABOVE = 400;
const FURTHEST = Math.PI / 3; // turn of a held strip away from the middle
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

// How much of Width there is at a frequency.
const opening = (f) => clamp(Math.log(Math.max(1, f) / MONO_BELOW) / Math.log(WIDE_ABOVE / MONO_BELOW), 0, 1);

// Left and right as the noise they start from, before carving.
function twoSides({ bins, a, b }, width, binHz) {
  const sides = [0, 1].map(() => ({ re: new Float64Array(bins), im: new Float64Array(bins) }));
  const wide = curveOf(opening, bins, binHz);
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
//
// Two sides held still each on its own would still ebb when heard together.
// So the more a strip is held, the more both are the same noise, kept apart
// by a fixed turn of its phase, one way on the left and the other on the right.
function addStrip(out, side, shared, { from, to, gains, energy, still, turn }) {
  const count = to - from;
  let size = 16;
  while (size < 4 * count) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  let actual = 0;
  for (let i = 0; i < count; i++) {
    const k = from + i;
    re[i] = ((1 - still) * side.re[k] + still * (shared.re[k] * cos - shared.im[k] * sin)) * gains[i];
    im[i] = ((1 - still) * side.im[k] + still * (shared.im[k] * cos + shared.re[k] * sin)) * gains[i];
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
function carveSides(sides, shared, settings, binHz) {
  const { strips, block, rest, mouth } = shapeOf(settings);
  const bins = sides[0].re.length;
  const out = [0, 1].map(() => ({ re: new Float64Array(bins), im: new Float64Array(bins) }));
  const taken = new Uint8Array(bins);
  const mouthCurve = curveOf(mouth, bins, binHz);
  const restCurve = curveOf(rest, bins, binHz);

  const kept = [];
  for (const { f, level, spread } of strips) {
    const strip = { center: f / binHz, level, spread: Math.max(THINNEST, spread / binHz) };
    const before = kept.at(-1);
    // Two in the same place are one, with the energy of both, if the block has it.
    if (before && strip.center - before.center < before.spread / 2) before.level = Math.min(block(f), Math.hypot(before.level, level));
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
    // Spread evenly: every strip turns by a golden section more than the last.
    const turn = (2 * ((i * 0.618034) % 1) - 1) * FURTHEST * settings.width * opening(center * binHz);
    for (const s of [0, 1]) addStrip(out[s], sides[s], shared, { from, to, gains, energy, still, turn: s === 0 ? turn : -turn });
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

// Soft clipping, through the integral of its curve so that the highs it makes
// do not fold back (antiderivative antialiasing). That amounts to averaging
// each two samples, which costs highs; heatUp() gives them back.
function saturate(channels, heat) {
  const drive = (0.25 * 20 ** heat) / Math.sqrt(powerOf(channels));
  const integral = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };
  for (const c of channels) {
    let x0 = c.at(-1) * drive;
    let i0 = integral(x0);
    for (let i = 0; i < c.length; i++) {
      const x = c[i] * drive;
      const i1 = integral(x);
      c[i] = Math.abs(x - x0) > 1e-4 ? (i1 - i0) / (x - x0) : Math.tanh((x + x0) / 2);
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

// Saturates the carved spectrum and returns { channels, levels }: the sound,
// of `size` samples, and its picture. It is done at twice the sample rate, for
// the same reason as above, and tidied up on the way back: highs are restored,
// what is too low or too high to hear goes, and the bass is put back in the
// middle.
function heatUp(carved, heat, size, binHz) {
  const bins = carved[0].re.length;
  const double = 2 * size;
  const [x, y] = toSound(carved, double);
  const before = powerOf([x, y]);
  saturate([x, y], heat);
  fft(x, y);
  const left = new Float64Array(size);
  const right = new Float64Array(size);
  let sum = 0;
  for (let k = Math.ceil(LOWEST / binHz); k < bins; k++) {
    // Left and right share the transform as in toSound().
    const gain = 1 / Math.cos((Math.PI * k) / double);
    const a = x[k] * gain;
    const b = y[k] * gain;
    const c = x[double - k] * gain;
    const d = y[double - k] * gain;
    const j = size - k;
    if (k * binHz < MONO_BELOW) {
      // Their mean, on both sides.
      const re = (a + b + c + d) / 4;
      const im = (b + c - a - d) / 4;
      left[k] = right[j] = re - im;
      right[k] = left[j] = re + im;
    } else {
      left[k] = a;
      right[k] = b;
      left[j] = c;
      right[j] = d;
    }
    sum += left[k] ** 2 + right[k] ** 2 + left[j] ** 2 + right[j] ** 2;
  }
  // The picture is to have the power there was before.
  const unit = before / sum / 2;
  const levels = pictureOf((k) => (left[k] ** 2 + right[k] ** 2 + left[size - k] ** 2 + right[size - k] ** 2) * unit, bins, binHz);
  inverse(left, right);
  return { channels: [left, right], levels };
}

// { channels, levels }: the loop, and how much there is of each frequency, in
// decibels relative to the uncut block.
export function render(settings) {
  const size = 2 ** settings.length;
  const binHz = SAMPLE_RATE / size;
  const noise = noiseOf(settings.block, settings.length);
  const carved = carveSides(twoSides(noise, settings.width, binHz), noise.a, settings, binHz);
  const [l, r] = carved;
  const { channels, levels } = settings.heat > 0 ? heatUp(carved, settings.heat, size, binHz) : {
    channels: toSound(carved, size),
    levels: pictureOf((k) => (l.re[k] ** 2 + l.im[k] ** 2 + r.re[k] ** 2 + r.im[k] ** 2) / 2, noise.bins, binHz),
  };

  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gain = Math.min(10 ** ((LOUDNESS - loudnessOf(channels)) / 20), CEILING / peak);
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= gain;
  return { channels: channels.map((c) => new Float32Array(c)), levels };
}
