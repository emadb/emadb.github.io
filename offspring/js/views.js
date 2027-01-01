// The loop with its hits, and the small pictures of patterns. Both put time
// from left to right and give each kind of drum a row: hats, snares, kicks.

const BG = "#0a0d13";
const WAVE = "#4a5568";
const GRID = "rgba(132, 144, 163, 0.16)";
const BAR = "rgba(132, 144, 163, 0.4)";
const DIM = "#8490a3";
const COLORS = { kick: "#f2796b", snare: "#f5c761", hat: "#7fd1e8" };
const ROWS = ["hat", "snare", "kick"];
const LANES_SHARE = 0.36; // of the loop's picture, at the bottom
export const GUTTER = 44; // to the right of the loop, for the names of the rows

export function kindAt(y, height) {
  const top = height * (1 - LANES_SHARE);
  return y < top ? null : ROWS[Math.min(2, Math.floor(((y - top) / (height - top)) * 3))];
}

function paintGrid(g, { beats, width, top, height, dpr }) {
  for (let beat = 0; beat < beats; beat++) {
    g.fillStyle = beat % 4 === 0 ? BAR : GRID;
    g.fillRect(Math.round((beat / beats) * width), top, dpr, height);
  }
}

export function paintLoop(canvas, { loop, hits, beats, dpr }) {
  const g = canvas.getContext("2d");
  const { height } = canvas;
  const width = canvas.width - GUTTER * dpr;
  g.fillStyle = BG;
  g.fillRect(0, 0, canvas.width, height);
  if (!loop) return;
  const top = height * (1 - LANES_SHARE);
  paintGrid(g, { beats, width, top: 0, height, dpr });

  const { mono } = loop;
  g.fillStyle = WAVE;
  for (let px = 0; px < width; px++) {
    const from = Math.floor((px * mono.length) / width);
    const to = Math.max(from + 1, Math.floor(((px + 1) * mono.length) / width));
    let low = Infinity;
    let high = -Infinity;
    for (let i = from; i < to; i++) {
      low = Math.min(low, mono[i]);
      high = Math.max(high, mono[i]);
    }
    const y = (v) => top / 2 - (v / loop.peak) * top * 0.45;
    g.fillRect(px, y(high), 1, Math.max(1, y(low) - y(high)));
  }

  const row = (height - top) / 3;
  for (const { frame, length, kind } of hits) {
    const x = (frame / mono.length) * width;
    const w = Math.max(2 * dpr, Math.min(length / mono.length, 1 / beats / 4) * width - dpr);
    g.fillStyle = COLORS[kind];
    g.globalAlpha = 0.7;
    g.fillRect(x, 0, dpr, top);
    g.globalAlpha = 1;
    const y = top + ROWS.indexOf(kind) * row + dpr;
    g.fillRect(x, y, Math.min(w, width - x), row - 2 * dpr);
    // One that begins just before the end goes on at the start.
    if (x + w > width) g.fillRect(0, y, x + w - width, row - 2 * dpr);
  }
  g.font = `${10 * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
  g.textBaseline = "middle";
  g.textAlign = "right";
  ROWS.forEach((kind, i) => {
    g.fillStyle = COLORS[kind];
    g.fillText(`${kind}s`, canvas.width - 6 * dpr, top + (i + 0.5) * row);
  });
  g.textAlign = "left";
}

// What the child does differently is bright, what it inherited is dim, and an
// outline is left of a hit that went away.
// Backwards hits are wedges that grow, silence is a grey frame, and pitch moves
// a hit up or down in its row.
export function paintPattern(canvas, { events, parent, hits, steps, beats, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.clearRect(0, 0, width, height);
  const top = 20 * dpr;
  const bottom = height - 6 * dpr;
  const left = 6 * dpr;
  const across = width - 2 * left;
  const row = (bottom - top) / 3;
  g.save();
  g.translate(left, 0);
  paintGrid(g, { beats, width: across, top, height: bottom - top, dpr });
  const timeOf = (e) => (e.at + e.late + steps) % steps;
  const taken = new Set(events.filter((e) => e.hit >= 0).map((e) => e.at));
  g.lineWidth = dpr;
  for (const e of parent ?? []) {
    if (e.hit < 0 || taken.has(e.at) || e.roll !== null) continue;
    const { kind } = hits[e.hit];
    g.strokeStyle = COLORS[kind];
    g.globalAlpha = 0.6;
    g.strokeRect((timeOf(e) / steps) * across + dpr / 2, top + (ROWS.indexOf(kind) + 0.3) * row, Math.max(1, across / steps - 2 * dpr), row * 0.7 - 1.5 * dpr);
  }
  events.forEach((e, i) => {
    const from = (timeOf(e) / steps) * across;
    const next = events.length > 1 ? (timeOf(events[(i + 1) % events.length]) - timeOf(e) + steps) % steps : steps;
    const w = Math.max(1.5 * dpr, Math.min((Math.min(1, next) / steps) * across - dpr, across - from));
    g.globalAlpha = parent && !e.fresh ? 0.38 : 1;
    if (e.hit < 0) {
      g.strokeStyle = DIM;
      g.strokeRect(from + dpr / 2, top + dpr, w - dpr, bottom - top - 2 * dpr);
      return;
    }
    const { kind } = hits[e.hit];
    const h = Math.max(2 * dpr, (row - 2 * dpr) * (0.35 + 0.65 * e.gain));
    const y = top + (ROWS.indexOf(kind) + 1) * row - dpr - h - Math.sign(e.semis) * row * 0.3;
    g.fillStyle = COLORS[kind];
    if (e.reverse) {
      g.beginPath();
      g.moveTo(from, y + h);
      g.lineTo(from + w, y);
      g.lineTo(from + w, y + h);
      g.fill();
    } else {
      g.fillRect(from, y, w, h);
    }
  });
  g.globalAlpha = 1;
  g.restore();
}

// A line over a picture that stays as it is underneath.
export function drawWithMark(canvas, layer, at, dpr, left = 0, right = left) {
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(layer, 0, 0);
  if (at === null) return;
  g.fillStyle = "#ffffff";
  g.fillRect(Math.round(left * dpr + at * (canvas.width - (left + right + 1.5) * dpr)), 0, 1.5 * dpr, canvas.height);
}

