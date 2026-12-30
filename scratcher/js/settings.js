// The one description of every adjustable value; the inspector is built from
// it.

const percent = (v) => `${Math.round(v * 100)}%`;

export const SLIDERS = {
  speed: { label: "Speed", min: 0.5, max: 4, step: 0.1, value: 1.5, format: (v) => `${v.toFixed(1)}×` },
  snap: { label: "Snap", min: 0, max: 1, step: 0.05, value: 0.6, format: percent },
  reach: { label: "Reach", min: 0.04, max: 0.6, step: 0.01, value: 0.25, format: (v) => `${Math.round(v * 1000)} ms` },
  cuts: { label: "Cuts", min: 1, max: 6, step: 1, value: 2, format: String },
  space: { label: "Space", min: 0, max: 0.8, step: 0.05, value: 0.15, format: percent },
  variation: { label: "Variation", min: 0, max: 1, step: 0.05, value: 0.2, format: percent },
  beatLevel: { label: "Beat level", min: 0, max: 1, step: 0.05, value: 0.7, format: percent },
};

export const MIX_STEP = 0.1;

// Beats per slot.
export const DENSITIES = [
  { id: "4", label: "1/4", unit: 1 },
  { id: "8", label: "1/8", unit: 1 / 2 },
  { id: "8t", label: "1/8 triplets", unit: 1 / 3 },
  { id: "16", label: "1/16", unit: 1 / 4 },
  { id: "16t", label: "1/16 triplets", unit: 1 / 6 },
  { id: "32", label: "1/32", unit: 1 / 8 },
];

const mix = (baby, stab, chirp, transformer, flare, tear, scribble) =>
  ({ baby, stab, chirp, transformer, flare, tear, scribble });

export const STYLES = {
  classic: { label: "Old school", mix: mix(1, 0.8, 0.3, 0, 0, 0.3, 0.3) },
  sharp: { label: "Sharp and cut up", mix: mix(0.1, 0.5, 0.8, 0.6, 1, 0, 0) },
  smooth: { label: "Smooth", mix: mix(1, 0, 0.2, 0, 0, 1, 0) },
  nervous: { label: "Nervous", mix: mix(0.2, 0.5, 0.5, 0, 0.3, 0, 1) },
  everything: { label: "Everything", mix: mix(1, 1, 1, 1, 1, 1, 1) },
};

export function defaultSettings() {
  const settings = { density: "8", style: "classic", mix: { ...STYLES.classic.mix }, withBeat: false, seed: 1 };
  for (const [id, spec] of Object.entries(SLIDERS)) settings[id] = spec.value;
  return settings;
}
