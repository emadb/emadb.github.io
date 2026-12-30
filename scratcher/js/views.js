// Drawing. Each canvas has a static layer, painted when something changes,
// and a moving mark drawn over it every frame while playing.

import { GESTURES } from "./gestures.js";

const BG = "#0a0d13";
const INK = "#c8d0dc";
const DIM = "#8490a3";
const ACCENT = "#5aa9f5";
const SHUT = "#4a5467";

const NAMES_HEIGHT = 24; // CSS pixels
const FADER_HEIGHT = 26;
const PADDING = 14;

function clear(g) {
  g.fillStyle = BG;
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
}

function drawBeats(g, { beats, top, bottom, dpr }) {
  for (let b = 0; b < beats; b++) {
    g.fillStyle = b % 4 === 0 ? "rgba(132, 144, 163, 0.4)" : "rgba(132, 144, 163, 0.16)";
    g.fillRect(Math.round((b / beats) * g.canvas.width), top, dpr, bottom - top);
  }
}

function drawWave(g, samples, { middle, half, scale, color }) {
  const { width } = g.canvas;
  g.fillStyle = color;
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
    g.fillRect(px, middle - hi * scale * half, 1, Math.max(1, (hi - lo) * scale * half));
  }
}

function peakOf(samples) {
  let peak = 1e-6;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  return peak;
}

// The loop, with its attacks, the cue point, and the stretch of sound within
// the hand's reach.
export function paintLoop(canvas, { loop, cue, reach, beats, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  clear(g);
  if (!loop) return;
  const X = (frame) => (frame / loop.frames) * width;
  drawBeats(g, { beats, top: 0, bottom: height, dpr });

  // Reach can run past the end of the loop, back in at its start.
  g.fillStyle = "rgba(90, 169, 245, 0.2)";
  const span = X(reach * loop.sampleRate);
  g.fillRect(X(cue), 0, span, height);
  g.fillRect(X(cue) - width, 0, span, height);

  const half = height / 2 - 12 * dpr;
  drawWave(g, loop.mono, { middle: height / 2, half, scale: 1 / loop.peak, color: "#7f8db3" });

  g.fillStyle = DIM;
  for (const { frame } of loop.attacks) {
    const x = X(frame);
    g.beginPath();
    g.moveTo(x, height - 8 * dpr);
    g.lineTo(x - 4 * dpr, height);
    g.lineTo(x + 4 * dpr, height);
    g.fill();
  }

  g.fillStyle = ACCENT;
  g.fillRect(X(cue) - dpr, 0, 2 * dpr, height);
  g.beginPath();
  g.moveTo(X(cue), 0);
  g.lineTo(X(cue) + 11 * dpr, 6 * dpr);
  g.lineTo(X(cue), 12 * dpr);
  g.fill();
}

// The two hands: gesture names, the needle's distance from the cue point, and
// the fader below it.
export function paintScore(canvas, { take, beats, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  clear(g);
  if (!take) return;
  const names = NAMES_HEIGHT * dpr;
  const fader = FADER_HEIGHT * dpr;
  const top = names + PADDING * dpr;
  const bottom = height - fader - PADDING * dpr;
  const frames = take.fader.length;
  drawBeats(g, { beats, top: names, bottom: height, dpr });

  g.font = `500 ${11 * dpr}px "IBM Plex Sans", system-ui, sans-serif`;
  g.textBaseline = "middle";
  for (const note of take.phrase) {
    const x = (note.start / beats) * width;
    const w = (note.length / beats) * width - 2 * dpr;
    g.fillStyle = "#1e2737";
    g.fillRect(x + dpr, 4 * dpr, w, names - 8 * dpr);
    const { label } = GESTURES[note.gesture];
    const shown = [label, label.slice(0, 2)].find((text) => g.measureText(text).width < w - 6 * dpr);
    if (!shown) continue;
    g.fillStyle = INK;
    g.fillText(shown, x + 5 * dpr, names / 2);
  }

  drawWave(g, take.scratch[0], {
    middle: (names + height - fader) / 2, half: (height - fader - names) / 2 - 4 * dpr,
    scale: 1 / Math.max(0.05, peakOf(take.scratch[0])), color: "#151c29",
  });

  let farthest = 1;
  for (let i = 0; i < frames; i++) farthest = Math.max(farthest, take.needle[i]);
  const Y = (offset) => bottom - (offset / farthest) * (bottom - top);

  // Several points per pixel, so that fast scribbles keep their peaks.
  g.lineWidth = 2 * dpr;
  g.lineJoin = "round";
  const points = Math.min(frames, width * 4);
  for (const heard of [false, true]) {
    g.strokeStyle = heard ? ACCENT : SHUT;
    g.beginPath();
    let drawing = false;
    for (let p = 0; p < points; p++) {
      const i = Math.floor((p * frames) / points);
      if (take.fader[i] > 0 !== heard) { drawing = false; continue; }
      const x = (i / frames) * width;
      const y = Y(take.needle[i]);
      if (drawing) g.lineTo(x, y);
      else g.moveTo(x, y);
      drawing = true;
    }
    g.stroke();
  }

  g.fillStyle = "#151b27";
  g.fillRect(0, height - fader, width, fader);
  g.fillStyle = ACCENT;
  for (let px = 0; px < width; px++) {
    const open = take.fader[Math.floor(((px + 0.5) * frames) / width)];
    if (open > 0) g.fillRect(px, height - 4 * dpr - open * (fader - 8 * dpr), 1, open * (fader - 8 * dpr));
  }
}

// `at` is a fraction of the width, or null for no mark.
export function drawWithMark(canvas, layer, at, dpr) {
  const g = canvas.getContext("2d");
  g.drawImage(layer, 0, 0);
  if (at === null) return;
  g.fillStyle = "#ffffff";
  g.fillRect(Math.round(at * canvas.width) - dpr / 2, 0, 1.5 * dpr, canvas.height);
}
