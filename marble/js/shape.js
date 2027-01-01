// What is to be left of the block: its surface, which is the spectrum of the
// noise before carving, and the strips that stay when the rest is removed.

import { CHORDS, noteHz } from "./settings.js";

export const LOWEST = 20; // Hz
export const HIGHEST = 20000;

const WIDEST = 600; // cents at the root, across half the strip's level
const NARROWEST = 1.5;
const FLOOR_AT = 0.5; // the Carve at which all between the strips is gone

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const levelOf = (db) => 10 ** (db / 20);

// Resonances of the vowels, in Hz, from the lowest up.
const FORMANTS = [
  [300, 870, 2240, 3300], // U
  [480, 840, 2410, 3300], // O
  [730, 1090, 2440, 3400], // A
  [530, 1840, 2480, 3500], // E
  [270, 2290, 3010, 3700], // I
];
const FORMANT_LEVELS = [1, 0.7, 0.45, 0.3];
const FORMANT_WIDTH = 0.16; // octaves
const MOUTH_SHUT = 0.04; // level away from every resonance
const CHEST = 0.35; // and under the lowest of them, where the notes are

function mouthOf({ voice, vowel }) {
  if (voice === 0) return () => 1;
  const i = Math.min(3, Math.floor(vowel * 4));
  const t = vowel * 4 - i;
  const centers = FORMANTS[i].map((f, k) => Math.log2(f) + t * Math.log2(FORMANTS[i + 1][k] / f));
  return (f) => {
    const octave = Math.log2(Math.max(LOWEST, f));
    let sum = MOUTH_SHUT + CHEST / (1 + 2 ** (4 * (octave - centers[0])));
    for (let k = 0; k < centers.length; k++) {
      const d = (octave - centers[k]) / FORMANT_WIDTH;
      sum += FORMANT_LEVELS[k] / (1 + d * d);
    }
    return Math.min(1, sum) ** voice;
  };
}

export function shapeOf(settings) {
  const { carve, grain, dust, stretch, color } = settings;
  const root = noteHz(settings.root);
  const { ratios } = CHORDS[settings.chord];
  const fall = 2 * (1 - color); // of the level of harmonic n, as a power of n
  const pull = 1 + 0.2 * stretch; // distances from the root are raised to this
  const mouth = mouthOf(settings);

  // Level until the highest note of the chord, falling from there on.
  const shoulder = root * Math.max(...ratios) ** pull;
  const edges = (f) => smooth((f - LOWEST) / 10) * smooth((HIGHEST - f) / 2000);
  const block = (f) => edges(f) * Math.min(1, shoulder / f) ** fall;

  const removed = Math.min(1, carve / FLOOR_AT);
  const floor = levelOf(-removed * (dust > 0 ? 85 - 60 * dust : 130));
  // What is under the root goes first: it is no part of any note.
  const rest = (f) => floor * block(f) * Math.min(1, f / root) ** (3 * removed);

  const widthAtRoot = root * (2 ** ((WIDEST * (NARROWEST / WIDEST) ** carve) / 1200) - 1);
  // The notes go through the same stretching as their harmonics, so those
  // that coincide go on doing so.
  const power = new Map(); // by frequency
  for (const ratio of ratios) {
    for (let n = 1; ; n++) {
      const f = root * (ratio * n) ** pull;
      if (f > HIGHEST) break;
      const key = Math.round(f * 1e6);
      power.set(key, (power.get(key) ?? 0) + n ** (-2 * fall * pull) / ratio);
    }
  }
  const strips = [...power].sort(([a], [b]) => a - b).map(([key, p]) => {
    const f = key / 1e6;
    return {
      f,
      level: Math.min(block(f), Math.sqrt(p)),
      // The standard deviation of a bell curve of this width at half height.
      spread: (widthAtRoot * (f / root) ** grain) / 2.355,
    };
  });
  return { root, block, rest, mouth, strips };
}
