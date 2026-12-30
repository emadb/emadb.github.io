// Drawing the timeline: a waveform in which every tile wears the color of the
// corpus fragment that fills it. The whole piece is always in view.

const BAND_HEIGHT = 10; // CSS pixels, the solid strip of tiles at the bottom
const EMPTY = "#3a4355";

// `samples` is the waveform to show and `tiles` cover `totalFrames`; the two
// may be at different sample rates but always span the same time.
export function paintTimeline(canvas, { samples, tiles, totalFrames, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.fillStyle = "#0a0d13";
  g.fillRect(0, 0, width, height);
  if (!samples) return;

  const band = BAND_HEIGHT * dpr;
  const middle = (height - band) / 2;
  const reach = middle - 8 * dpr;
  let peak = 1e-6;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));

  let t = 0;
  for (let px = 0; px < width; px++) {
    const from = Math.floor((px * samples.length) / width);
    const to = Math.max(from + 1, Math.floor(((px + 1) * samples.length) / width));
    let lo = Infinity;
    let hi = -Infinity;
    for (let n = from; n < to; n++) {
      const v = samples[Math.min(n, samples.length - 1)];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    let color = EMPTY;
    if (tiles) {
      const frame = ((px + 0.5) / width) * totalFrames;
      while (t < tiles.length && tiles[t].outEnd <= frame) t++;
      if (t < tiles.length && tiles[t].outStart <= frame) {
        color = tiles[t].color;
        g.fillStyle = color;
        g.fillRect(px, height - band, 1, band);
      }
    }
    g.fillStyle = color;
    const top = middle - (hi / peak) * reach;
    g.fillRect(px, top, 1, Math.max(dpr, ((hi - lo) / peak) * reach));
  }

  // Joints between tiles, when there is room to see them.
  if (tiles && tiles.length && width / tiles.length > 4 * dpr) {
    g.fillStyle = "rgba(10, 13, 19, 0.8)";
    for (const tile of tiles) g.fillRect(Math.round((tile.outStart / totalFrames) * width), height - band, dpr, band);
  }
}

export function drawTimeline(canvas, layer, { playhead, hoverTile, totalFrames, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.drawImage(layer, 0, 0);
  if (hoverTile) {
    const x = (hoverTile.outStart / totalFrames) * width;
    const w = Math.max(2 * dpr, ((hoverTile.outEnd - hoverTile.outStart) / totalFrames) * width);
    g.fillStyle = "rgba(255, 255, 255, 0.16)";
    g.fillRect(x, 0, w, height);
  }
  if (playhead !== null) {
    g.fillStyle = "#ffffff";
    g.fillRect(Math.round(playhead * width) - dpr / 2, 0, 1.5 * dpr, height);
  }
}

// Index of the tile sounding at a frame, or -1 in silence.
export function tileAt(tiles, frame) {
  let lo = 0;
  let hi = tiles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frame < tiles[mid].outStart) hi = mid - 1;
    else if (frame >= tiles[mid].outEnd) lo = mid + 1;
    else return mid;
  }
  return -1;
}
