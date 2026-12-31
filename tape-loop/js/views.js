// The loop, before and after, and what the tape does to it along the way.

import { createMovement, lossStepsFor } from "./movement.js";

const BG = "#0a0d13";
const DIM = "#8490a3";
const ORIGINAL = "#4a5568";
const TAPED = "#f0975a";
const PITCH = "#7fd1e8";
const CENTS_SHOWN = 50; // least range of the pitch curve, either way

function envelopeOf(samples, width) {
  const low = new Float32Array(width);
  const high = new Float32Array(width);
  for (let px = 0; px < width; px++) {
    const from = Math.floor((px * samples.length) / width);
    const to = Math.max(from + 1, Math.floor(((px + 1) * samples.length) / width));
    let min = Infinity;
    let max = -Infinity;
    for (let i = from; i < to; i++) {
      if (samples[i] < min) min = samples[i];
      if (samples[i] > max) max = samples[i];
    }
    low[px] = min;
    high[px] = max;
  }
  return { low, high };
}

// One lane per channel. The one being listened to is drawn on top.
export function paintLoop(canvas, { original, taped, trim, hearing }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.fillStyle = BG;
  g.fillRect(0, 0, width, height);
  if (!taped) return;
  const layers = [
    { channels: original, level: trim, color: ORIGINAL, on: hearing === "original" },
    { channels: taped, level: 1, color: TAPED, on: hearing === "tape" },
  ].sort((a, b) => a.on - b.on);
  const lane = height / original.length;
  for (const { channels, level, color, on } of layers) {
    g.fillStyle = color;
    g.globalAlpha = on ? 0.9 : 0.55;
    channels.forEach((samples, c) => {
      const middle = (c + 0.5) * lane;
      const { low, high } = envelopeOf(samples, width);
      for (let px = 0; px < width; px++) {
        const top = middle - high[px] * level * lane * 0.47;
        const bottom = middle - low[px] * level * lane * 0.47;
        g.fillRect(px, top, 1, Math.max(1, bottom - top));
      }
    });
  }
  g.globalAlpha = 1;
}

// The pitch as a line, and hanging from the top, how much level is missing.
export function paintTape(canvas, { settings, seconds, stereo, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  g.fillStyle = BG;
  g.fillRect(0, 0, width, height);
  if (!seconds) return;
  const movement = createMovement(settings, seconds);

  const losses = (stereo ? [0, 1] : [null]).map((side) => envelopeOf(movement.lossTable(lossStepsFor(seconds), side), width).high);
  g.fillStyle = TAPED;
  g.globalAlpha = 0.45;
  for (const loss of losses) {
    for (let px = 0; px < width; px++) g.fillRect(px, 0, 1, Math.min(1, loss[px] / 30) * height);
  }
  g.globalAlpha = 1;

  const cents = Float32Array.from({ length: width + 1 }, (_, px) => 1200 * Math.log2(1 + movement.speedAt((px / width) * seconds)));
  const range = Math.max(CENTS_SHOWN, ...cents.map(Math.abs)) * 1.1;
  const middle = height / 2;
  g.fillStyle = "rgba(132, 144, 163, 0.25)";
  g.fillRect(0, middle, width, dpr);
  g.strokeStyle = PITCH;
  g.lineWidth = 1.5 * dpr;
  g.lineJoin = "round";
  g.beginPath();
  cents.forEach((v, px) => g.lineTo(px, middle - (v / range) * middle));
  g.stroke();

  g.font = `${10 * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
  g.textBaseline = "bottom";
  const legend = (text, x, color) => {
    const w = g.measureText(text).width;
    g.fillStyle = "rgba(10, 13, 19, 0.75)";
    g.fillRect(x - 4 * dpr, height - 18 * dpr, w + 8 * dpr, 15 * dpr);
    g.fillStyle = color;
    g.fillText(text, x, height - 5 * dpr);
    return x + w + 16 * dpr;
  };
  const widest = Math.max(...cents.map(Math.abs));
  const next = legend(widest < 0.5 ? "pitch steady" : `pitch ±${Math.round(widest)} cents`, 10 * dpr, PITCH);
  legend(settings.wear > 0 ? "level lost" : "no level lost", next, settings.wear > 0 ? TAPED : DIM);
}

export function drawWithMark(canvas, layer, at, dpr) {
  const g = canvas.getContext("2d");
  g.drawImage(layer, 0, 0);
  if (at === null) return;
  g.fillStyle = "#ffffff";
  g.fillRect(Math.round(at * (canvas.width - 1.5 * dpr)), 0, 1.5 * dpr, canvas.height);
}
