// The adjustable values, the system the page opens with, invented systems,
// and reading saved ones.

import { HARMONIES, MATTERS, MAX_PLANETS, RINGS, DURATION } from "./system.js";

const percent = (v) => `${Math.round(v * 100)}%`;
export const formatSeconds = (v) =>
  v < 60 ? `${v < 10 ? v.toFixed(1) : Math.round(v)} s` : `${Math.floor(Math.round(v) / 60)}:${String(Math.round(v) % 60).padStart(2, "0")}`;

// `log` sliders move by ratio.
export const SLIDERS = {
  sun: { label: "Sun", min: 0, max: 1, step: 0.01, value: 0.55, format: percent },
  slowness: { label: "Slowness", min: 0.25, max: 8, value: 1, log: true, format: (v) => `×${v.toFixed(2)}` },
  friction: { label: "Friction", min: 0, max: 1, step: 0.01, value: 0.35, format: percent },
  depth: { label: "Depth", min: 0, max: 1, step: 0.01, value: 0.8, format: percent },
  brightness: { label: "Brightness", min: 0, max: 1, step: 0.01, value: 0.45, format: percent },
  drive: { label: "Drive", min: 0, max: 1, step: 0.01, value: 0.15, format: percent },
  space: { label: "Space", min: 0, max: 1, step: 0.01, value: 0.45, format: percent },
  volume: { label: "Volume", min: 0, max: 1, step: 0.01, value: 0.8, format: percent },
  fade: { label: "Fade in and out", min: 0.5, max: 60, value: 8, log: true, format: formatSeconds },
};

export const PLANET_SLIDERS = {
  size: { label: "Size", min: 0.05, max: 1, step: 0.01, value: 0.6, format: percent },
  year: { label: "Year", min: 4, max: 600, value: 60, log: true, format: formatSeconds },
};

export const ROOTS = { min: 24, max: 57 }; // MIDI notes, C1 to A3
const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const noteName = (note) => `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

export const PROJECT_VERSION = "orbits/v1";

// `angle` and `phase` are where a planet and its sound wave are at the start.
const planet = (ring, angle, year, size, matter, spin = 1) => ({ ring, angle, phase: 0, year, size, matter, spin });

export function defaultPatch() {
  const patch = {
    root: 38, harmony: "open", tuning: "pure", ending: "loop", duration: 120, sunAngle: 0, sunPhase: 0,
    planets: [
      planet(0, 0.55, 53, 0.7, "sine"),
      planet(1, 0.1, 37, 0.7, "harmonics"),
      planet(2, 0.8, 71, 0.6, "harmonics", -1),
      planet(3, 0.35, 43, 0.5, "breath"),
      planet(4, 0.6, 89, 0.4, "sine", -1),
    ],
  };
  for (const [id, spec] of Object.entries(SLIDERS)) patch[id] = spec.value;
  return patch;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// A new cast of planets; the sound of the whole is left as it was set.
export function inventPlanets() {
  const rings = Array.from({ length: RINGS }, (_, i) => i).sort(() => Math.random() - 0.5);
  const count = 4 + Math.floor(Math.random() * 3);
  // Usually one shared orbit, for the beating.
  const shared = Math.random() < 0.7 ? rings[0] : -1;
  if (shared >= 0) rings.splice(1, 0, shared);
  return rings.slice(0, count).sort((a, b) => a - b).map((ring) => planet(
    ring, Math.random(), Math.round(18 * 8 ** Math.random()),
    0.35 + 0.5 * Math.random() * (1 - ring / 16),
    pick(ring === shared ? ["sine", "harmonics"] : ["sine", "harmonics", "harmonics", "breath"]), Math.random() < 0.65 ? 1 : -1,
  ));
}

export const newPlanet = (ring, angle) => planet(ring, angle, 60, 0.6, "harmonics");

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const turnOr0 = (v) => (isNumber(v) ? v - Math.floor(v) : 0);
const numberOr = (v, { min, max, value }) => (isNumber(v) ? clamp(v, min, max) : value);

// Project files are plain text people may edit: anything missing or
// nonsensical falls back to its default.
export function parseProject(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Project file is not valid JSON.");
  }
  if (json?.version !== PROJECT_VERSION || typeof json.patch !== "object" || !json.patch) {
    throw new Error(`Not an ${PROJECT_VERSION} project file.`);
  }
  const raw = json.patch;
  const patch = defaultPatch();
  for (const [id, spec] of Object.entries(SLIDERS)) patch[id] = numberOr(raw[id], spec);
  patch.root = Math.round(numberOr(raw.root, { ...ROOTS, value: patch.root }));
  patch.duration = Math.round(numberOr(raw.duration, { ...DURATION, value: patch.duration }));
  patch.sunAngle = turnOr0(raw.sunAngle);
  patch.sunPhase = turnOr0(raw.sunPhase);
  if (Object.keys(HARMONIES).includes(raw.harmony)) patch.harmony = raw.harmony;
  if (["pure", "equal"].includes(raw.tuning)) patch.tuning = raw.tuning;
  if (["loop", "fade"].includes(raw.ending)) patch.ending = raw.ending;
  if (Array.isArray(raw.planets)) {
    patch.planets = raw.planets.filter((p) => p && typeof p === "object").slice(0, MAX_PLANETS).map((p) => ({
      ring: Math.round(numberOr(p.ring, { min: 0, max: RINGS - 1, value: 0 })),
      angle: turnOr0(p.angle),
      phase: turnOr0(p.phase),
      year: numberOr(p.year, PLANET_SLIDERS.year),
      size: numberOr(p.size, PLANET_SLIDERS.size),
      matter: Object.keys(MATTERS).includes(p.matter) ? p.matter : "harmonics",
      spin: p.spin === -1 ? -1 : 1,
    }));
  }
  return { name: typeof json.name === "string" ? json.name.slice(0, 60) : "untitled", patch };
}

export const toProject = (name, patch) => JSON.stringify({ version: PROJECT_VERSION, name, patch }, null, 2);
