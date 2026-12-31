// Drawing the system from above, and the timeline of what it will do.

import { HARMONIES, MATTERS, RINGS, ringRadius, pacesOf, placeAt, levelOf, closeness, canBeat, envelopeAt } from "./system.js";

const BG = "#0a0d13";
const DIM = "#8490a3";
const ACCENT = "#ef8fb8";
const MARGIN = 40; // CSS pixels
const TRAIL_TURNS = 0.12;
const TRAIL_STEPS = 24;

export function geometry(width, height, dpr) {
  return { cx: width / 2, cy: height / 2, unit: Math.max(10, Math.min(width, height) / 2 - MARGIN * dpr) };
}

export const planetRadius = (size) => 7 + 11 * size; // CSS pixels

export function drawSystem(canvas, { patch, time, selected, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  const { cx, cy, unit } = geometry(width, height, dpr);
  const at = (p) => [cx + p.x * unit, cy - p.y * unit];
  g.fillStyle = BG;
  g.fillRect(0, 0, width, height);
  g.textAlign = "center";
  g.textBaseline = "middle";

  g.lineWidth = dpr;
  g.font = `${11 * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
  for (let ring = 0; ring < RINGS; ring++) {
    const r = ringRadius(ring) * unit;
    g.strokeStyle = "rgba(132, 144, 163, 0.22)";
    g.beginPath();
    g.arc(cx, cy, r, 0, 2 * Math.PI);
    g.stroke();
    const label = HARMONIES[patch.harmony].ratios[ring].join("/");
    const w = g.measureText(label).width + 8 * dpr;
    g.fillStyle = BG;
    g.fillRect(cx - w / 2, cy - r - 7 * dpr, w, 14 * dpr);
    g.fillStyle = DIM;
    g.fillText(label, cx, cy - r);
  }

  // The listener.
  g.fillStyle = DIM;
  g.font = `${11 * dpr}px "IBM Plex Sans", system-ui, sans-serif`;
  g.fillText("▲ you are here", cx, cy + unit + 26 * dpr);

  const glow = g.createRadialGradient(cx, cy, 0, cx, cy, 0.22 * unit);
  glow.addColorStop(0, `rgba(255, 214, 140, ${0.25 + 0.75 * patch.sun})`);
  glow.addColorStop(0.25, `rgba(255, 190, 110, ${0.5 * patch.sun})`);
  glow.addColorStop(1, "rgba(255, 190, 110, 0)");
  g.fillStyle = glow;
  g.fillRect(cx - unit, cy - unit, 2 * unit, 2 * unit);

  const paces = pacesOf(patch);
  const places = patch.planets.map((p, i) => placeAt(p, paces[i], time));
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) {
      const strength = patch.friction * closeness(places[i], places[j]);
      if (strength < 0.01 || !canBeat(patch, patch.planets[i], patch.planets[j])) continue;
      g.strokeStyle = ACCENT;
      g.globalAlpha = Math.min(1, 0.15 + 1.6 * strength);
      g.lineWidth = (1 + 5 * strength) * dpr;
      g.beginPath();
      g.moveTo(...at(places[i]));
      g.lineTo(...at(places[j]));
      g.stroke();
    }
  }

  patch.planets.forEach((planet, i) => {
    const { color } = MATTERS[planet.matter];
    const place = places[i];
    const level = levelOf(patch, planet, place.near);
    const [x, y] = at(place);
    const r = planetRadius(planet.size) * dpr;

    // Where it has just been.
    g.strokeStyle = color;
    g.lineWidth = 2 * dpr;
    const orbit = ringRadius(planet.ring) * unit;
    for (let s = 0; s < TRAIL_STEPS; s++) {
      const angle = (turns) => Math.PI / 2 - 2 * Math.PI * (place.turns - planet.spin * turns);
      const from = angle((TRAIL_TURNS * s) / TRAIL_STEPS);
      const to = angle((TRAIL_TURNS * (s + 1)) / TRAIL_STEPS);
      g.globalAlpha = 0.5 * (1 - s / TRAIL_STEPS);
      g.beginPath();
      g.arc(cx, cy, orbit, Math.min(from, to), Math.max(from, to));
      g.stroke();
    }

    g.globalAlpha = 0.35 * Math.min(1, level * 1.5);
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r * (1.4 + 1.2 * level), 0, 2 * Math.PI);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = BG;
    g.beginPath();
    g.arc(x, y, r, 0, 2 * Math.PI);
    g.fill();
    g.globalAlpha = 0.35 + 0.65 * Math.min(1, level * 1.6);
    g.fillStyle = color;
    g.fill();
    g.globalAlpha = 1;
    if (i === selected) {
      g.strokeStyle = "#ffffff";
      g.lineWidth = 2 * dpr;
      g.beginPath();
      g.arc(x, y, r + 4 * dpr, 0, 2 * Math.PI);
      g.stroke();
    }
    g.fillStyle = "#0a0d13";
    g.font = `600 ${11 * dpr}px "IBM Plex Sans", system-ui, sans-serif`;
    g.fillText(String(i + 1), x, y);
  });
}

// One lane per planet, as thick as the planet is loud, with a mark wherever
// two of them are close enough to beat. `from` is the time at the left end.
export function paintTimeline(canvas, { patch, selected, from = 0, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.fillStyle = BG;
  g.fillRect(0, 0, width, height);

  const step = [5, 10, 15, 30, 60, 120, 300].find((s) => (s / patch.duration) * width > 60 * dpr) ?? 300;
  g.font = `${10 * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
  g.textBaseline = "bottom";
  for (let t = 0; t < patch.duration; t += step) {
    const x = Math.round((t / patch.duration) * width);
    g.fillStyle = "rgba(132, 144, 163, 0.18)";
    g.fillRect(x, 0, dpr, height);
    g.fillStyle = DIM;
    g.fillText(`${Math.floor((from + t) / 60)}:${String((from + t) % 60).padStart(2, "0")}`, x + 4 * dpr, height - 2 * dpr);
  }

  const { planets } = patch;
  if (!planets.length) return;
  const bottom = height - 16 * dpr;
  const lane = (bottom - 4 * dpr) / planets.length;
  if (planets[selected]) {
    g.fillStyle = "rgba(255, 255, 255, 0.05)";
    g.fillRect(0, 4 * dpr + selected * lane, width, lane);
  }
  const paces = pacesOf(patch);
  const beats = planets.map((a) => planets.map((b) => a !== b && canBeat(patch, a, b)));
  for (let px = 0; px < width; px++) {
    const t = from + ((px + 0.5) / width) * patch.duration;
    const places = planets.map((p, i) => placeAt(p, paces[i], t));
    const fade = envelopeAt(patch, t);
    planets.forEach((planet, i) => {
      const middle = 4 * dpr + (i + 0.5) * lane;
      const thick = Math.max(dpr * 0.5, levelOf(patch, planet, places[i].near) * fade * lane * 0.85);
      g.fillStyle = MATTERS[planet.matter].color;
      g.fillRect(px, middle - thick / 2, 1, thick);
      let strongest = 0;
      for (let j = 0; j < places.length; j++) if (beats[i][j]) strongest = Math.max(strongest, closeness(places[i], places[j]));
      if (strongest * patch.friction > 0.02) {
        g.globalAlpha = Math.min(1, 0.2 + 2 * strongest * patch.friction);
        g.fillStyle = ACCENT;
        g.fillRect(px, 4 * dpr + (i + 1) * lane - 3 * dpr, 1, 2 * dpr);
        g.globalAlpha = 1;
      }
    });
  }
}

export function drawTimeline(canvas, layer, at, dpr) {
  const g = canvas.getContext("2d");
  g.drawImage(layer, 0, 0);
  g.fillStyle = "#ffffff";
  g.fillRect(Math.round(at * (canvas.width - 1.5 * dpr)), 0, 1.5 * dpr, canvas.height);
}
