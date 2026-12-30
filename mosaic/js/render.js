// Assembling the mosaic: chosen fragments become tiles on the output
// timeline, and tiles become audio. Playback and export both use the buffer
// made here, so what you hear is what you get. Output is at the corpus's own
// sample rate, and every sample in it is read from the corpus.

const MAX_BOOST = 8; // +18 dB, so following level never digs up pure hiss
const MAX_SHIFT_OCTAVES = 2;
const EDGE_SECONDS = 0.002;
const CEILING = 0.891; // -1 dBFS

export function tilesFromTarget({ chosen, target, targetRate, corpus, corpusRate, settings }) {
  const toOut = corpusRate / targetRate;
  const tiles = [];
  for (let i = 0; i < chosen.length; i++) {
    const unit = chosen[i];
    if (unit < 0) continue;
    // Both levels relative to their own file's loudest moment, so a quiet
    // recording of either is not a disadvantage.
    const wanted = target.rms[i] / target.peakRms;
    const natural = corpus.rms[unit] / corpus.peakRms;
    const gain = Math.min(MAX_BOOST, wanted / natural) ** settings.followLevel;
    const interval = target.pitch[i] - corpus.pitch[unit];
    const octaves = Number.isNaN(interval) ? 0 : settings.followPitch * interval;
    tiles.push({
      unit,
      outStart: Math.round(target.starts[i] * toOut),
      outEnd: Math.round(target.ends[i] * toOut),
      sourceStart: corpus.starts[unit],
      gain,
      ratio: 2 ** Math.max(-MAX_SHIFT_OCTAVES, Math.min(MAX_SHIFT_OCTAVES, octaves)),
    });
  }
  return tiles;
}

export function pathSteps(totalFrames, size) {
  return Math.max(1, Math.round(totalFrames / size));
}

// Tiles are exactly one fragment long, so that consecutive fragments join
// without a seam; the last one absorbs whatever is left of the duration.
export function tilesFromPath({ chosen, corpus, totalFrames, size }) {
  return Array.from(chosen, (unit, i) => ({
    unit,
    outStart: i * size,
    outEnd: i + 1 < chosen.length ? (i + 1) * size : totalFrames,
    sourceStart: corpus.starts[unit],
    gain: 1,
    ratio: 1,
  })).filter((tile) => tile.unit >= 0);
}

// Catmull-Rom between samples; silence outside the recording.
function readAt(samples, pos) {
  const i = Math.floor(pos);
  const f = pos - i;
  const at = (n) => (n >= 0 && n < samples.length ? samples[n] : 0);
  if (f === 0) return at(i);
  const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}

export function renderTiles({ tiles, samples, sampleRate, totalFrames, crossfadeMs }) {
  const output = new Float32Array(totalFrames);
  const edge = Math.max(1, Math.round(EDGE_SECONDS * sampleRate));
  const wantedHalf = Math.round((crossfadeMs / 2000) * sampleRate);

  // Where each tile reads from. A tile that would run off the end of the
  // corpus (it is longer than its fragment, or pitched up) starts earlier,
  // and is cut short if the whole corpus is not enough to fill it.
  const placed = tiles.map((tile) => {
    const available = Math.max(1, Math.floor(samples.length / tile.ratio));
    const length = Math.min(tile.outEnd - tile.outStart, available);
    const latest = samples.length - length * tile.ratio;
    return { ...tile, length, from: Math.max(0, Math.min(tile.sourceStart, latest)) };
  });

  // The seam between tile i and i + 1. Tiles that are not adjacent (silence
  // between them) have none and simply end with a short fade.
  const seams = placed.slice(1).map((next, i) => {
    const tile = placed[i];
    if (tile.outStart + tile.length !== next.outStart) return null;
    // Both sides need real audio beyond the seam. At the very start or end of
    // the corpus there is none, and the tiles get short fades instead.
    const beyond = Math.floor((samples.length - 1 - tile.from) / tile.ratio) - tile.length + 1;
    const half = Math.min(
      wantedHalf, Math.floor(tile.length / 2), Math.floor(next.length / 2),
      beyond, Math.floor(next.from / next.ratio)
    );
    if (half < Math.max(1, Math.min(wantedHalf, edge))) return null;
    // If the next tile just carries on reading where this one is, the two
    // sides are the same signal and must be crossfaded linearly; unrelated
    // material needs equal power. A sample or two of slack absorbs rounding
    // between recordings at different rates.
    const continues = tile.ratio === next.ratio
      && Math.abs(tile.from + tile.length * tile.ratio - next.from) <= 2 * Math.max(1, tile.ratio);
    return { half, continues };
  });

  const fade = (position, continues) => {
    const p = Math.max(0, Math.min(1, position));
    return continues ? p : Math.sin((p * Math.PI) / 2);
  };

  placed.forEach((tile, i) => {
    const before = i > 0 ? seams[i - 1] : null;
    const after = i < seams.length ? seams[i] : null;
    const lead = before ? before.half : 0;
    const tail = after ? after.half : 0;
    const shortEdge = Math.min(edge, Math.floor(tile.length / 2));
    for (let n = -lead; n < tile.length + tail; n++) {
      const out = tile.outStart + n;
      if (out < 0 || out >= totalFrames) continue;
      let gain = tile.gain;
      if (before) {
        if (n < lead) gain *= fade((n + lead + 0.5) / (2 * lead), before.continues);
      } else if (n < shortEdge) {
        gain *= fade((n + 0.5) / shortEdge, false);
      }
      const left = tile.length + tail - n;
      if (after) {
        if (left <= 2 * tail) gain *= fade((left - 0.5) / (2 * tail), after.continues);
      } else if (left <= shortEdge) {
        gain *= fade((left - 0.5) / shortEdge, false);
      }
      output[out] += gain * readAt(samples, tile.from + n * tile.ratio);
    }
  });

  let peak = 0;
  for (let i = 0; i < totalFrames; i++) peak = Math.max(peak, Math.abs(output[i]));
  if (peak > 0) for (let i = 0; i < totalFrames; i++) output[i] *= CEILING / peak;
  return output;
}
