// The controls, the chords, the textures to start from, and the settings as
// the text at the end of the page's address.

const percent = (v) => `${Math.round(v * 100)}%`;
const signed = (v) => (Math.round(v * 100) === 0 ? "harmonic" : `${v > 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`);

const VOWELS = ["U", "O", "A", "E", "I"];
const vowelName = (v) => {
  const i = Math.min(3, Math.floor(v * 4));
  const between = v * 4 - i;
  return between < 0.25 ? VOWELS[i] : between > 0.75 ? VOWELS[i + 1] : `${VOWELS[i]}–${VOWELS[i + 1]}`;
};

export const SLIDERS = {
  stretch: { label: "Stretch", min: -1, max: 1, step: 0.01, format: signed, title: "Pulls the harmonics apart, or together: from a note to a bell or a gong" },
  carve: { label: "Carve", min: 0, max: 1, step: 0.01, format: percent, title: "From the raw block of noise to a clear note" },
  grain: { label: "Grain", min: 0, max: 1, step: 0.01, format: percent, title: "How coarse the highs stay: low is glassy, high is breathy" },
  dust: { label: "Dust", min: 0, max: 1, step: 0.01, format: percent, title: "Noise left between the harmonics" },
  stillness: { label: "Stillness", min: 0, max: 1, step: 0.01, format: percent, title: "How steady each harmonic is held, instead of ebbing like the noise it was" },
  color: { label: "Color", min: 0, max: 1, step: 0.01, format: percent, title: "From dark to bright" },
  voice: { label: "Voice", min: 0, max: 1, step: 0.01, format: percent, title: "Resonances of a mouth" },
  vowel: { label: "Vowel", min: 0, max: 1, step: 0.01, format: vowelName, title: "The vowel the mouth is shaped for; needs some Voice" },
  heat: { label: "Heat", min: 0, max: 1, step: 0.01, format: percent, title: "Saturation: makes the harmonics mix, and adds new ones" },
  width: { label: "Width", min: 0, max: 1, step: 0.01, format: percent, title: "How different left and right are; the bass stays in the middle" },
};

// Notes of a chord as ratios to the root. They are pure, so that harmonics
// of different notes fall on each other and fuse.
export const CHORDS = {
  single: { label: "One note", ratios: [1] },
  octaves: { label: "Octaves", ratios: [1, 2, 4] },
  fifths: { label: "Open fifths", ratios: [1, 3 / 2, 2, 3] },
  major: { label: "Major", ratios: [1, 3 / 2, 2, 5 / 2, 3] },
  minor: { label: "Minor", ratios: [1, 3 / 2, 2, 12 / 5, 3] },
  suspended: { label: "Suspended", ratios: [1, 3 / 2, 2, 9 / 4, 3] },
  major7: { label: "Major seventh", ratios: [1, 3 / 2, 5 / 2, 3, 15 / 4] },
  minor9: { label: "Minor ninth", ratios: [1, 3 / 2, 9 / 5, 12 / 5, 9 / 2] },
  cluster: { label: "Cluster", ratios: [1, 9 / 8, 5 / 4, 45 / 32, 3 / 2] },
};

export const ROOTS = { min: 24, max: 72 }; // MIDI notes, C1 to C5
const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const noteName = (note) => `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
export const noteHz = (note) => 440 * 2 ** ((note - 69) / 12);

export const SAMPLE_RATE = 48000;
// Powers of two, which the Fourier transform needs.
export const LENGTHS = [18, 19, 20, 21];
export const secondsOf = (length) => 2 ** length / SAMPLE_RATE;

export const MAX_BLOCK = 9999;

export const FIGURES = {
  choir: { label: "Choir", root: 45, chord: "minor", stretch: 0, carve: 0.62, grain: 0.6, dust: 0.1, stillness: 0.5, color: 0.5, voice: 0.7, vowel: 0.5, heat: 0.15, width: 0.9 },
  glass: { label: "Glass", root: 57, chord: "major7", stretch: 0, carve: 0.9, grain: 0.3, dust: 0, stillness: 0.7, color: 0.6, voice: 0, vowel: 0.5, heat: 0, width: 1 },
  strings: { label: "Dark strings", root: 38, chord: "fifths", stretch: 0, carve: 0.72, grain: 0.5, dust: 0.05, stillness: 0.6, color: 0.42, voice: 0, vowel: 0.5, heat: 0.45, width: 0.8 },
  bronze: { label: "Bronze", root: 41, chord: "single", stretch: 0.45, carve: 0.85, grain: 0.35, dust: 0.05, stillness: 0.6, color: 0.62, voice: 0, vowel: 0.5, heat: 0.2, width: 0.9 },
  wind: { label: "Wind", root: 50, chord: "fifths", stretch: 0, carve: 0.32, grain: 0.8, dust: 0.3, stillness: 0, color: 0.35, voice: 0.45, vowel: 0.2, heat: 0, width: 1 },
  furnace: { label: "Furnace", root: 29, chord: "suspended", stretch: 0, carve: 0.68, grain: 0.7, dust: 0.25, stillness: 0.4, color: 0.55, voice: 0, vowel: 0.5, heat: 0.9, width: 0.7 },
};

export function figure(id) {
  const { label, ...values } = FIGURES[id];
  return values;
}

export const defaultSettings = () => ({ ...figure("choir"), length: 20, block: 1 });

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export const toHash = (settings) => `#${new URLSearchParams(Object.entries(settings))}`;

// Anything missing or nonsensical in the address falls back to its default.
export function fromHash(hash) {
  const settings = defaultSettings();
  const given = new URLSearchParams(hash.slice(1));
  const number = (id, min, max) => {
    const value = parseFloat(given.get(id));
    if (Number.isFinite(value)) settings[id] = clamp(value, min, max);
  };
  for (const [id, { min, max }] of Object.entries(SLIDERS)) number(id, min, max);
  number("root", ROOTS.min, ROOTS.max);
  number("length", LENGTHS[0], LENGTHS.at(-1));
  number("block", 1, MAX_BLOCK);
  for (const id of ["root", "length", "block"]) settings[id] = Math.round(settings[id]);
  if (Object.keys(CHORDS).includes(given.get("chord"))) settings.chord = given.get("chord");
  return settings;
}
