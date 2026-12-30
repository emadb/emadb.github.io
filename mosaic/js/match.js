// Choosing which corpus fragment stands in for each moment of the output.
//
// Selection walks forward in time and takes the cheapest candidate at every
// step. The cost is how badly the candidate resembles what is asked for, plus
// a charge for jumping around the corpus (continuity), plus a charge for
// fragments heard recently (avoid repeats). Nothing here is random: the same
// inputs and settings always give the same mosaic.

import { TIMBRE_SIZE } from "./describe.js";

const SCALARS = ["loudness", "brightness", "noisiness", "pitch"];
// Smallest spread treated as meaningful. Without a floor, a target that never
// changes pitch would have its measurement jitter blown up into a melody.
const MIN_SPREAD = { loudness: 3, brightness: 0.15, noisiness: 0.04, pitch: 1 / 12 };
const MIN_TIMBRE_SPREAD = 0.3;
const VOICING_MISMATCH = 2; // squared cost of pitched against unpitched

// Charges are in the same unit as resemblance, where 1 is about one standard
// deviation: at full strength they outweigh all but gross mismatches.
const CONTINUITY_CHARGE = 2.5;
const NEARBY_FRAGMENTS = 40;
const REPEAT_CHARGE = 3;
const REPEAT_MEMORY = 12; // steps for a used fragment to cool to 1/e

const MAP_SCALE = 8; // map width in resemblance units, for drawn paths

export function measureSpread(a) {
  const spread = { mean: {}, dev: {}, timbreMean: new Float64Array(TIMBRE_SIZE), timbreDev: new Float64Array(TIMBRE_SIZE) };
  const collect = (get, floor) => {
    let n = 0, sum = 0, squares = 0;
    for (let i = 0; i < a.count; i++) {
      if (a.silent[i]) continue;
      const v = get(i);
      if (Number.isNaN(v)) continue;
      n++; sum += v; squares += v * v;
    }
    if (!n) return [0, floor];
    const mean = sum / n;
    return [mean, Math.max(floor, Math.sqrt(Math.max(0, squares / n - mean * mean)))];
  };
  for (const key of SCALARS) {
    [spread.mean[key], spread.dev[key]] = collect((i) => a[key][i], MIN_SPREAD[key]);
  }
  for (let c = 0; c < TIMBRE_SIZE; c++) {
    [spread.timbreMean[c], spread.timbreDev[c]] = collect((i) => a.timbre[i * TIMBRE_SIZE + c], MIN_TIMBRE_SPREAD);
  }
  return spread;
}

function standardize(a, spread, flip) {
  const sign = flip ? -1 : 1;
  const out = { count: a.count };
  for (const key of SCALARS) {
    // Loudness is never flipped: the target's dynamics are its gesture, and
    // answering every silence with a crash would lose it.
    const s = key === "loudness" ? 1 : sign;
    out[key] = a[key].map((v) => (s * (v - spread.mean[key])) / spread.dev[key]);
  }
  out.timbre = a.timbre.map((v, i) => {
    const c = i % TIMBRE_SIZE;
    return (sign * (v - spread.timbreMean[c])) / spread.timbreDev[c];
  });
  return out;
}

function select(steps, corpus, { continuity, avoidRepeats }, isSilent, fillCost) {
  const candidates = [];
  for (let u = 0; u < corpus.count; u++) if (!corpus.silent[u]) candidates.push(u);
  const chosen = new Int32Array(steps).fill(-1);
  if (!candidates.length) return chosen;

  const cost = new Float32Array(corpus.count);
  const heat = new Float32Array(corpus.count);
  const cooling = Math.exp(-1 / REPEAT_MEMORY);
  // Squared, because the audible action is all near the bottom of the range.
  const jumpCharge = continuity * continuity * CONTINUITY_CHARGE;
  const repeatCharge = avoidRepeats * avoidRepeats * REPEAT_CHARGE;
  let previous = -1;
  for (let t = 0; t < steps; t++) {
    for (let k = 0; k < candidates.length; k++) heat[candidates[k]] *= cooling;
    if (isSilent(t)) { previous = -1; continue; }
    fillCost(t, candidates, cost);
    let best = -1;
    let bestCost = Infinity;
    for (let k = 0; k < candidates.length; k++) {
      const u = candidates[k];
      let c = cost[u] + repeatCharge * heat[u];
      if (previous >= 0 && u !== previous + 1) {
        const jump = Math.abs(u - (previous + 1));
        // Skipping a little ahead is a small jump; staying put or stepping
        // back is a full one, or phrases would end in a stutter.
        c += jumpCharge * (u <= previous ? 1 : 0.5 + 0.5 * Math.min(1, jump / NEARBY_FRAGMENTS));
      }
      if (c < bestCost) { bestCost = c; best = u; }
    }
    chosen[t] = best;
    heat[best] += 1;
    previous = best;
  }
  return chosen;
}

// One corpus fragment per target fragment; -1 where the target is silent.
export function matchTarget(target, corpus, settings) {
  const corpusSpread = measureSpread(corpus);
  // "relative" measures each sound against its own habits, so the target's
  // brightest moment meets the corpus's brightest fragment. "absolute"
  // compares the raw values.
  const targetSpread = settings.compare === "absolute" ? corpusSpread : measureSpread(target);
  const T = standardize(target, targetSpread, settings.mirror);
  const C = standardize(corpus, corpusSpread, false);

  const w = settings.weights;
  const total = w.loudness + w.brightness + w.noisiness + w.pitch + w.timbre;
  const norm = total > 0 ? 1 / total : 0;
  const wt = w.timbre / TIMBRE_SIZE;

  return select(target.count, corpus, settings, (t) => target.silent[t] === 1, (t, candidates, cost) => {
    const voiced = !Number.isNaN(T.pitch[t]);
    for (let k = 0; k < candidates.length; k++) {
      const u = candidates[k];
      const dl = T.loudness[t] - C.loudness[u];
      const db = T.brightness[t] - C.brightness[u];
      const dn = T.noisiness[t] - C.noisiness[u];
      let sum = w.loudness * dl * dl + w.brightness * db * db + w.noisiness * dn * dn;
      if (w.pitch > 0) {
        const alsoVoiced = !Number.isNaN(C.pitch[u]);
        if (voiced && alsoVoiced) {
          // Levels off below the mismatch cost: a pitched fragment, however
          // far off, still answers a note better than noise does.
          const d2 = (T.pitch[t] - C.pitch[u]) ** 2;
          sum += w.pitch * (d2 / (1 + d2 / VOICING_MISMATCH));
        }
        // Mirrored, it is agreeing that costs.
        if ((voiced !== alsoVoiced) !== settings.mirror) sum += w.pitch * VOICING_MISMATCH;
      }
      if (wt > 0) {
        let d2 = 0;
        const a = t * TIMBRE_SIZE;
        const b = u * TIMBRE_SIZE;
        for (let c = 0; c < TIMBRE_SIZE; c++) {
          const d = T.timbre[a + c] - C.timbre[b + c];
          d2 += d * d;
        }
        sum += wt * d2;
      }
      cost[u] = Math.sqrt(sum * norm);
    }
  });
}

// Where a drawn path is at each step. Point times run 0..1.
export function samplePath(points, steps) {
  const out = [];
  let i = 0;
  for (let s = 0; s < steps; s++) {
    const t = (s + 0.5) / steps;
    while (i + 2 < points.length && points[i + 1].t < t) i++;
    const a = points[i];
    const b = points[Math.min(i + 1, points.length - 1)];
    const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return out;
}

// One corpus fragment per step of a path drawn over the map.
export function matchPath(points, steps, corpus, map, settings) {
  const route = samplePath(points, steps);
  return select(steps, corpus, settings, () => false, (t, candidates, cost) => {
    const { x, y } = route[t];
    for (let k = 0; k < candidates.length; k++) {
      const u = candidates[k];
      cost[u] = MAP_SCALE * Math.hypot(map.x[u] - x, map.y[u] - y);
    }
  });
}

// Lay the corpus out in the unit square: dark to bright on x, pitched to
// noisy on y. Position is half value, half rank: value keeps clusters
// recognizable, rank keeps one outlier from squashing the rest into a corner.
export function layOutMap(corpus) {
  const place = (values) => {
    const out = new Float32Array(corpus.count);
    const order = [];
    for (let u = 0; u < corpus.count; u++) if (!corpus.silent[u]) order.push(u);
    order.sort((a, b) => values[a] - values[b] || a - b);
    const n = order.length;
    if (!n) return out;
    const lo = values[order[Math.floor((n - 1) * 0.02)]];
    const hi = values[order[Math.ceil((n - 1) * 0.98)]];
    order.forEach((u, rank) => {
      const byRank = n > 1 ? rank / (n - 1) : 0.5;
      const byValue = hi > lo ? Math.max(0, Math.min(1, (values[u] - lo) / (hi - lo))) : 0.5;
      out[u] = 0.5 * byRank + 0.5 * byValue;
    });
    return out;
  };
  return { x: place(corpus.brightness), y: place(corpus.noisiness) };
}
