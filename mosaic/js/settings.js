// The one description of every adjustable value: the inspector builds its
// controls from it, and project files are checked against it.

const percent = (v) => `${Math.round(v * 100)}%`;
const ms = (v) => `${v} ms`;
const level = (v) => v.toFixed(2);

export const SLIDERS = {
  sizeMs: { label: "Fragment size", min: 40, max: 200, step: 5, value: 90, format: ms },
  loudness: { label: "Loudness", min: 0, max: 1, step: 0.05, value: 0.6, format: level, weight: true },
  brightness: { label: "Brightness", min: 0, max: 1, step: 0.05, value: 0.8, format: level, weight: true },
  noisiness: { label: "Noisiness", min: 0, max: 1, step: 0.05, value: 0.6, format: level, weight: true },
  pitch: { label: "Pitch", min: 0, max: 1, step: 0.05, value: 0.4, format: level, weight: true },
  timbre: { label: "Timbre", min: 0, max: 1, step: 0.05, value: 0.6, format: level, weight: true },
  continuity: { label: "Continuity", min: 0, max: 1, step: 0.05, value: 0.3, format: level },
  avoidRepeats: { label: "Avoid repeats", min: 0, max: 1, step: 0.05, value: 0.3, format: level },
  followLevel: { label: "Follow level", min: 0, max: 1, step: 0.05, value: 0.8, format: percent },
  followPitch: { label: "Follow pitch", min: 0, max: 1, step: 0.05, value: 0, format: percent },
  crossfadeMs: { label: "Crossfade", min: 2, max: 80, step: 1, value: 20, format: ms },
};

export const CHOICES = {
  driver: ["target", "path"],
  method: ["grid", "onset"],
  compare: ["relative", "absolute"],
};

export const PATH_SECONDS = { min: 0.2, max: 60 };

export function defaultSettings() {
  const settings = { weights: {}, driver: "target", method: "grid", compare: "relative", mirror: false, pathSeconds: 4 };
  for (const [id, spec] of Object.entries(SLIDERS)) setSlider(settings, id, spec.value);
  return settings;
}

export function getSlider(settings, id) {
  return SLIDERS[id].weight ? settings.weights[id] : settings[id];
}

export function setSlider(settings, id, value) {
  if (SLIDERS[id].weight) settings.weights[id] = value;
  else settings[id] = value;
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

// Project files are plain text people may edit by hand: anything missing or
// nonsensical falls back to its default, anything out of range is pulled in.
export function sanitizeSettings(raw) {
  const settings = defaultSettings();
  if (!raw || typeof raw !== "object") return settings;
  for (const [id, spec] of Object.entries(SLIDERS)) {
    const v = spec.weight ? raw.weights?.[id] : raw[id];
    if (isNumber(v)) setSlider(settings, id, clamp(v, spec.min, spec.max));
  }
  for (const [id, options] of Object.entries(CHOICES)) {
    if (options.includes(raw[id])) settings[id] = raw[id];
  }
  settings.mirror = raw.mirror === true;
  if (isNumber(raw.pathSeconds)) settings.pathSeconds = clamp(raw.pathSeconds, PATH_SECONDS.min, PATH_SECONDS.max);
  return settings;
}

// A path is at least two points with times rising from 0 to 1, or nothing.
export function sanitizePath(raw) {
  if (!Array.isArray(raw)) return null;
  const points = [];
  let t = 0;
  for (const p of raw) {
    if (!p || !isNumber(p.x) || !isNumber(p.y) || !isNumber(p.t)) continue;
    t = Math.max(t, clamp(p.t, 0, 1));
    points.push({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1), t });
  }
  return points.length >= 2 ? points : null;
}
