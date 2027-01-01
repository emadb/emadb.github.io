// The block seen from the side: frequency from left to right, level upwards.
// The shadow is the block before carving, the bright part what is left of it.

import { shapeOf, LOWEST, HIGHEST } from "./shape.js";
import { CHORDS, noteHz } from "./settings.js";

const BG = "#0a0d13";
const SHADOW = "#1c212c";
const EDGE = "#3a4354";
const STONE = ["#f4eee2", "#9d9484"];
const DIM = "#8490a3";
const TOP = 9; // decibels at the top of the picture, above the uncut block
const BOTTOM = -75;
const MARKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

const octaves = Math.log2(HIGHEST / LOWEST);

export function paintBlock(canvas, { settings, levels, dpr }) {
  const g = canvas.getContext("2d");
  const { width, height } = canvas;
  const ground = height - 20 * dpr;
  const xOf = (f) => (Math.log2(f / LOWEST) / octaves) * width;
  const yOf = (db) => ((TOP - db) / (TOP - BOTTOM)) * ground;
  g.fillStyle = BG;
  g.fillRect(0, 0, width, height);

  const { block } = shapeOf(settings);
  g.beginPath();
  g.moveTo(0, ground);
  for (let x = 0; x <= width; x += 2) {
    const level = 20 * Math.log10(block(LOWEST * 2 ** ((x / width) * octaves)) + 1e-9);
    g.lineTo(x, Math.min(ground, yOf(level)));
  }
  g.lineTo(width, ground);
  g.fillStyle = SHADOW;
  g.fill();
  g.strokeStyle = EDGE;
  g.lineWidth = dpr;
  g.stroke();

  if (levels) {
    const stone = g.createLinearGradient(0, yOf(0), 0, ground);
    stone.addColorStop(0, STONE[0]);
    stone.addColorStop(1, STONE[1]);
    g.fillStyle = stone;
    for (let x = 0; x < width; x++) {
      const from = Math.floor((x / width) * levels.length);
      const to = Math.max(from + 1, Math.floor(((x + 1) / width) * levels.length));
      let level = -Infinity;
      for (let c = from; c < to; c++) level = Math.max(level, levels[c]);
      const y = Math.max(0, yOf(level));
      if (y < ground) g.fillRect(x, y, 1, ground - y);
    }
  }

  g.font = `${10 * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
  g.textBaseline = "bottom";
  g.fillStyle = DIM;
  for (const f of MARKS) {
    const text = f < 1000 ? `${f}` : `${f / 1000}k`;
    const room = width - g.measureText(text).width - 2 * dpr;
    g.fillText(text, Math.max(2 * dpr, Math.min(room, xOf(f) - g.measureText(text).width / 2)), height - 4 * dpr);
  }
  // Where the notes of the chord are.
  const root = noteHz(settings.root);
  g.fillStyle = STONE[0];
  for (const ratio of CHORDS[settings.chord].ratios) {
    const x = xOf(root * ratio ** (1 + 0.2 * settings.stretch));
    g.beginPath();
    g.moveTo(x, ground + 1 * dpr);
    g.lineTo(x - 3 * dpr, ground + 6 * dpr);
    g.lineTo(x + 3 * dpr, ground + 6 * dpr);
    g.fill();
  }
}
