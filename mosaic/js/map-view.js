// Drawing the corpus map. Points are painted once into an offscreen layer;
// the hover ring, the path, and the playhead trail go on top every frame.

export const MAP_PADDING = 26; // CSS pixels
const TRAIL = 14;

export const toMapX = (x, width, pad) => pad + x * (width - 2 * pad);
export const toMapY = (y, height, pad) => height - pad - y * (height - 2 * pad);

// A fragment's color is its place on the map: hue runs with brightness from
// blue to orange, and noisier fragments are paler. Tiles reuse it, so a color
// on the timeline points at a region of the map.
export function fragmentColor(x, y) {
  const lightness = 0.7 + 0.12 * y;
  const chroma = 0.16 - 0.1 * y;
  const hue = 265 - 215 * x;
  return `oklch(${lightness.toFixed(3)} ${chroma.toFixed(3)} ${hue.toFixed(0)})`;
}

export function paintPoints(canvas, { corpus, map, colors, used, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  const pad = MAP_PADDING * dpr;
  g.clearRect(0, 0, width, height);
  if (!corpus) return;

  g.strokeStyle = "rgba(107, 118, 134, 0.14)";
  g.lineWidth = dpr;
  g.beginPath();
  for (let i = 0; i <= 4; i++) {
    const x = Math.round(toMapX(i / 4, width, pad)) + 0.5;
    const y = Math.round(toMapY(i / 4, height, pad)) + 0.5;
    g.moveTo(x, pad); g.lineTo(x, height - pad);
    g.moveTo(pad, y); g.lineTo(width - pad, y);
  }
  g.stroke();

  const crowd = corpus.count > 2500 ? 0.7 : 1;
  for (const wanted of [false, true]) { // used fragments on top of the rest
    for (let u = 0; u < corpus.count; u++) {
      if (corpus.silent[u] || (used ? used.has(u) : true) !== wanted) continue;
      const loud = Math.sqrt(corpus.rms[u] / corpus.peakRms);
      g.globalAlpha = wanted ? 0.95 : 0.3;
      g.fillStyle = colors[u];
      g.beginPath();
      g.arc(toMapX(map.x[u], width, pad), toMapY(map.y[u], height, pad), (1.6 + 3 * loud) * crowd * dpr, 0, 2 * Math.PI);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

function tracePath(g, points, X, Y) {
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
  g.stroke();
}

export function drawMap(canvas, layer, { path, tiles, tileIndex, hover, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  const pad = MAP_PADDING * dpr;
  const X = (x) => toMapX(x, width, pad);
  const Y = (y) => toMapY(y, height, pad);
  g.fillStyle = "#0a0d13";
  g.fillRect(0, 0, width, height);
  g.drawImage(layer, 0, 0);
  g.lineCap = g.lineJoin = "round";

  if (path && path.length) {
    g.strokeStyle = "rgba(94, 200, 168, 0.75)";
    g.lineWidth = 2 * dpr;
    tracePath(g, path, X, Y);
    g.fillStyle = "#5ec8a8";
    g.beginPath();
    g.arc(X(path[0].x), Y(path[0].y), 4 * dpr, 0, 2 * Math.PI);
    g.fill();
  }

  if (tiles && tileIndex >= 0) {
    for (let i = Math.max(1, tileIndex - TRAIL + 1); i <= tileIndex; i++) {
      g.strokeStyle = `rgba(230, 236, 245, ${(0.6 * (1 - (tileIndex - i) / TRAIL)).toFixed(3)})`;
      g.lineWidth = 1.2 * dpr;
      tracePath(g, [tiles[i - 1], tiles[i]], X, Y);
    }
    const now = tiles[tileIndex];
    g.fillStyle = "#ffffff";
    g.beginPath();
    g.arc(X(now.x), Y(now.y), 5 * dpr, 0, 2 * Math.PI);
    g.fill();
  }

  if (hover) {
    g.strokeStyle = "#ffffff";
    g.lineWidth = 1.5 * dpr;
    g.beginPath();
    g.arc(X(hover.x), Y(hover.y), 8 * dpr, 0, 2 * Math.PI);
    g.stroke();
  }
}
