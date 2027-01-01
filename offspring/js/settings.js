// The controls.

const percent = (v) => `${Math.round(v * 100)}%`;

const share = (label, value, title) => ({ label, min: 0, max: 1, step: 0.01, value, format: percent, title });

export const SLIDERS = {
  sensitivity: share("Sensitivity", 0.5, "How little a hit may stand out from what sounds before it and still be cut"),
  loyalty: share("Loyalty", 0.7, "How much the children take after their parent"),
};

// How often each kind of mutation is chosen, next to the others.
export const MUTATIONS = {
  move: share("Moves", 0.7, "Hits, and runs of hits, copied or shifted to another place"),
  ghost: share("Ghosts", 0.5, "Quiet extra hits"),
  roll: share("Rolls", 0.35, "A hit repeated fast"),
  gap: share("Gaps", 0.3, "Hits taken away, or silence"),
  reverse: share("Reverses", 0.2, "Hits played backwards into the next one"),
  pitch: share("Pitch", 0.15, "Hits tuned up or down"),
};

export const CHILDREN = 8;
export const MAX_BROOD = 9999;
export const STEPS_PER_BEAT = 4;
export const MAX_BEATS = 64;

export const defaultSettings = () => ({
  ...Object.fromEntries(Object.entries({ ...SLIDERS, ...MUTATIONS }).map(([id, { value }]) => [id, value])),
  locks: [], // kinds of drum that stay as they are
  brood: 1, // the number of this set of children
});
