// Measuring fragments. Each one is reduced to five descriptors - loudness,
// brightness, noisiness, pitch, timbre - and from here on the matcher only
// ever sees these numbers, never the audio.

import { fft } from "./fft.js";
import { segment } from "./segment.js";

export const TIMBRE_SIZE = 12;

const WINDOW_SECONDS = 0.02;
const MIN_HZ = 60;
const MAX_HZ = 11025; // shared ceiling, so files at different rates compare
const MEL_BANDS = 26;
const FLATNESS_RANGE_DB = 50;

const PITCH_WINDOW_SECONDS = 0.046;
const PITCH_MIN_HZ = 70;
const PITCH_MAX_HZ = 1200; // of the coarse search; higher is found by refinement
const PITCH_TOP_HZ = 5000;
const PITCH_WORK_RATE = 11025; // the coarse search runs decimated to about this
const VOICED_CLARITY = 0.8;

const SILENT_RATIO = 0.001; // -60 dB below the file's loudest fragment
const SILENT_RMS = 1e-5; // -100 dBFS, silence whatever the rest is like

const YIELD_EVERY_MS = 24;

const melOf = (hz) => 2595 * Math.log10(1 + hz / 700);
const hzOf = (mel) => 700 * (10 ** (mel / 2595) - 1);

function buildSpectralPlan(sampleRate) {
  let size = 64;
  while (size < WINDOW_SECONDS * sampleRate) size *= 2;
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size);

  const binHz = sampleRate / size;
  const topHz = Math.min(MAX_HZ, sampleRate / 2);
  const loBin = Math.max(1, Math.ceil(MIN_HZ / binHz));
  const hiBin = Math.min(size / 2, Math.floor(topHz / binHz));

  const edges = [];
  const loMel = melOf(MIN_HZ);
  const hiMel = melOf(MAX_HZ);
  for (let b = 0; b < MEL_BANDS + 2; b++) {
    edges.push(hzOf(loMel + ((hiMel - loMel) * b) / (MEL_BANDS + 1)) / binHz);
  }
  const bands = [];
  for (let b = 0; b < MEL_BANDS; b++) {
    const [lo, mid, hi] = [edges[b], edges[b + 1], edges[b + 2]];
    const bins = [];
    const weights = [];
    for (let k = Math.max(loBin, Math.ceil(lo)); k <= Math.min(hiBin, Math.floor(hi)); k++) {
      const w = k <= mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid);
      if (w > 0) { bins.push(k); weights.push(w); }
    }
    // The lowest bands can be narrower than one bin; give them the nearest.
    if (!bins.length && mid <= hiBin) { bins.push(Math.max(loBin, Math.round(mid))); weights.push(1); }
    bands.push({ bins, weights });
  }

  const dct = [];
  for (let c = 1; c <= TIMBRE_SIZE; c++) {
    const row = new Float64Array(MEL_BANDS);
    for (let b = 0; b < MEL_BANDS; b++) {
      row[b] = Math.cos((Math.PI * c * (b + 0.5)) / MEL_BANDS) * Math.sqrt(2 / MEL_BANDS);
    }
    dct.push(row);
  }

  return {
    size, window, binHz, loBin, hiBin, bands, dct,
    re: new Float64Array(size),
    im: new Float64Array(size),
    power: new Float64Array(size / 2 + 1),
  };
}

// Average power spectrum over the windows that fit in the fragment.
function measureSpectrum(samples, start, end, plan) {
  const { size, window, re, im, power } = plan;
  power.fill(0);
  const hop = size / 2;
  const spare = Math.max(0, end - start - size);
  const windows = Math.floor(spare / hop) + 1;
  // Centered: a fragment shorter than one window borrows from both sides.
  const first = Math.round((start + end - size - (windows - 1) * hop) / 2);
  for (let w = 0; w < windows; w++) {
    const from = first + w * hop;
    for (let i = 0; i < size; i++) {
      const n = from + i;
      re[i] = n >= 0 && n < samples.length ? samples[n] * window[i] : 0;
    }
    im.fill(0);
    fft(re, im);
    for (let k = 0; k < power.length; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  for (let k = 0; k < power.length; k++) power[k] /= windows;
}

function centroidLog2(plan) {
  let weighted = 0;
  let sum = 0;
  for (let k = plan.loBin; k <= plan.hiBin; k++) {
    const m = Math.sqrt(plan.power[k]);
    weighted += m * k * plan.binHz;
    sum += m;
  }
  return Math.log2(sum > 0 ? Math.max(MIN_HZ, weighted / sum) : MIN_HZ);
}

// 0 for a pure tone, 1 for white noise.
function flatness(plan) {
  let logSum = 0;
  let sum = 0;
  const n = plan.hiBin - plan.loBin + 1;
  for (let k = plan.loBin; k <= plan.hiBin; k++) {
    const p = plan.power[k] + 1e-14;
    logSum += Math.log(p);
    sum += p;
  }
  const db = (10 / Math.LN10) * (logSum / n - Math.log(sum / n));
  return Math.max(0, Math.min(1, 1 + db / FLATNESS_RANGE_DB));
}

function writeTimbre(plan, out, offset) {
  const logs = new Float64Array(MEL_BANDS);
  let loudest = -Infinity;
  for (let b = 0; b < MEL_BANDS; b++) {
    let sum = 0;
    let weight = 0;
    const { bins, weights } = plan.bands[b];
    for (let i = 0; i < bins.length; i++) {
      sum += plan.power[bins[i]] * weights[i];
      weight += weights[i];
    }
    logs[b] = Math.log(weight > 0 ? sum / weight + 1e-14 : 1e-14);
    if (logs[b] > loudest) loudest = logs[b];
  }
  // 70 dB of spectral range is plenty; below that it is dither, not timbre.
  const floor = loudest - 16;
  for (let c = 0; c < TIMBRE_SIZE; c++) {
    let sum = 0;
    for (let b = 0; b < MEL_BANDS; b++) sum += Math.max(floor, logs[b]) * plan.dct[c][b];
    out[offset + c] = sum;
  }
}

// Normalized square difference (McLeod & Wyvill): 1 at a perfect period.
function nsdf(x, from, length, lag) {
  let cross = 0;
  let energy = 0;
  for (let i = from; i < from + length - lag; i++) {
    const a = x[i];
    const b = x[i + lag];
    cross += a * b;
    energy += a * a + b * b;
  }
  return energy > 0 ? (2 * cross) / energy : 0;
}

function buildPitchPlan(samples, sampleRate) {
  const factor = Math.max(1, Math.floor(sampleRate / PITCH_WORK_RATE));
  const rate = sampleRate / factor;
  const slow = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < slow.length; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k];
    slow[i] = sum / factor;
  }
  return {
    factor, slow, samples, sampleRate,
    length: Math.min(slow.length, Math.round(PITCH_WINDOW_SECONDS * rate)),
    minLag: Math.max(2, Math.floor(rate / PITCH_MAX_HZ)),
    maxLag: Math.ceil(rate / PITCH_MIN_HZ),
    curve: new Float64Array(Math.ceil(rate / PITCH_MIN_HZ) + 2),
  };
}

function measurePitch(start, end, plan) {
  const { factor, slow, samples, sampleRate, length, minLag, curve } = plan;
  const maxLag = Math.min(plan.maxLag, Math.floor(length * 0.7));
  if (maxLag <= minLag + 1) return { pitch: NaN, clarity: 0 };
  const center = (start + end) / 2 / factor;
  const from = Math.max(0, Math.min(slow.length - length, Math.round(center - length / 2)));

  for (let lag = 1; lag <= maxLag + 1; lag++) curve[lag] = nsdf(slow, from, length, lag);

  // Skip the lobe around lag 0, then take the first peak that comes close to
  // the best one: the tallest is often a multiple of the true period.
  let lag = 1;
  while (lag <= maxLag && curve[lag] > 0) lag++;
  const peaks = [];
  let best = 0;
  for (lag = Math.max(lag, minLag); lag <= maxLag; lag++) {
    if (curve[lag] > 0 && curve[lag] >= curve[lag - 1] && curve[lag] > curve[lag + 1]) {
      peaks.push(lag);
      if (curve[lag] > best) best = curve[lag];
    }
  }
  if (!peaks.length) return { pitch: NaN, clarity: 0 };
  const coarse = peaks.find((p) => curve[p] >= best * 0.9);

  // Refine at the full rate around the coarse lag.
  const fineFrom = from * factor;
  const fineLength = Math.min(length * factor, samples.length - fineFrom);
  const at = (l) => nsdf(samples, fineFrom, fineLength, l);
  let fineLag = 0;
  let clarity = -Infinity;
  for (let l = Math.max(2, (coarse - 1) * factor); l <= (coarse + 1) * factor; l++) {
    const v = at(l);
    if (v > clarity) { clarity = v; fineLag = l; }
  }
  // Above the coarse search's range only a multiple of the period was
  // visible. Look for the period itself at whole fractions of that lag; the
  // dip halfway to it tells a real peak from the lobe around lag 0.
  for (let k = Math.floor((fineLag * PITCH_TOP_HZ) / sampleRate); k >= 2; k--) {
    const near = Math.round(fineLag / k);
    let lagHere = 0;
    let best = -Infinity;
    for (let l = Math.max(2, near - 1); l <= near + 1; l++) {
      const v = at(l);
      if (v > best) { best = v; lagHere = l; }
    }
    if (best >= 0.9 * clarity && at(Math.round(lagHere / 2)) < 0.5 * best) {
      fineLag = lagHere;
      clarity = best;
      break;
    }
  }

  const a = at(fineLag - 1);
  const c = at(fineLag + 1);
  const bend = a - 2 * clarity + c;
  const shift = bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : 0;

  clarity = Math.max(0, Math.min(1, clarity));
  const hz = sampleRate / (fineLag + shift);
  return { pitch: clarity >= VOICED_CLARITY ? Math.log2(hz) : NaN, clarity };
}

const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

// Cut and describe a whole recording. Yields to the event loop as it goes so
// the page stays alive; resolves to null if `isCancelled` turns true.
export async function analyze(recording, sampleRate, cut, { onProgress, isCancelled } = {}) {
  // Measured without its DC offset, which would pass for sound in the pauses.
  let offset = 0;
  for (let i = 0; i < recording.length; i++) offset += recording[i];
  offset /= recording.length;
  const samples = recording.map((v) => v - offset);

  const { starts, ends } = segment(samples, sampleRate, cut);
  const count = starts.length;
  const result = {
    count, starts, ends,
    rms: new Float32Array(count),
    peakRms: 0,
    silent: new Uint8Array(count),
    loudness: new Float32Array(count), // dB
    brightness: new Float32Array(count), // log2 Hz
    noisiness: new Float32Array(count), // 0..1
    pitch: new Float32Array(count), // log2 Hz, NaN when unpitched
    timbre: new Float32Array(count * TIMBRE_SIZE),
  };

  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let n = starts[i]; n < ends[i]; n++) sum += samples[n] * samples[n];
    result.rms[i] = Math.sqrt(sum / (ends[i] - starts[i]));
    if (result.rms[i] > result.peakRms) result.peakRms = result.rms[i];
  }

  const spectral = buildSpectralPlan(sampleRate);
  const pitched = buildPitchPlan(samples, sampleRate);
  const threshold = Math.max(SILENT_RMS, result.peakRms * SILENT_RATIO);
  let lastBreath = performance.now();
  for (let i = 0; i < count; i++) {
    result.loudness[i] = 20 * Math.log10(result.rms[i] + 1e-6);
    if (result.rms[i] < threshold) {
      result.silent[i] = 1;
      result.pitch[i] = NaN;
    } else {
      measureSpectrum(samples, starts[i], ends[i], spectral);
      result.brightness[i] = centroidLog2(spectral);
      writeTimbre(spectral, result.timbre, i * TIMBRE_SIZE);
      const { pitch, clarity } = measurePitch(starts[i], ends[i], pitched);
      result.pitch[i] = pitch;
      // Flatness alone calls a bright buzz noisy; clarity alone calls a chord
      // noisy. Averaging the two is wrong less often than either.
      result.noisiness[i] = 0.5 * flatness(spectral) + 0.5 * (1 - clarity);
    }
    if (performance.now() - lastBreath > YIELD_EVERY_MS) {
      if (onProgress) onProgress((i + 1) / count);
      await breathe();
      if (isCancelled && isCancelled()) return null;
      lastBreath = performance.now();
    }
  }
  return result;
}
