// The controls and the four machines.

const percent = (v) => `${Math.round(v * 100)}%`;

export const SLIDERS = {
  drive: { label: "Drive", min: 0, max: 1, step: 0.01, format: percent, title: "How hot the tape is recorded: denser, with softer peaks" },
  body: { label: "Body", min: 0, max: 1, step: 0.01, format: percent, title: "The bass bump of the playback head" },
  highs: { label: "Highs", min: 2000, max: 20000, log: true, format: (v) => `up to ${(v / 1000).toFixed(1)} kHz`, title: "Slower and older tape loses more" },
  wow: { label: "Wow", min: 0, max: 1, step: 0.01, format: percent, title: "Slow drifting of the pitch" },
  flutter: { label: "Flutter", min: 0, max: 1, step: 0.01, format: percent, title: "Fast trembling of the pitch" },
  hiss: { label: "Hiss", min: 0, max: 1, step: 0.01, format: percent, title: "Noise of the tape itself" },
  wear: { label: "Wear", min: 0, max: 1, step: 0.01, format: percent, title: "Drop-outs and uneven level" },
  mix: { label: "Mix", min: 0, max: 1, step: 0.01, format: percent, title: "From the original alone to the tape alone" },
};

export const MACHINES = {
  reels: { label: "Studio reels", drive: 0.4, body: 0.3, highs: 17000, wow: 0.1, flutter: 0.12, hiss: 0.12, wear: 0 },
  cassette: { label: "Good cassette", drive: 0.52, body: 0.4, highs: 10500, wow: 0.28, flutter: 0.28, hiss: 0.3, wear: 0.12 },
  batteries: { label: "Flat batteries", drive: 0.6, body: 0.3, highs: 6200, wow: 0.68, flutter: 0.55, hiss: 0.4, wear: 0.3 },
  cellar: { label: "Cellar find", drive: 0.7, body: 0.5, highs: 3800, wow: 0.55, flutter: 0.5, hiss: 0.65, wear: 0.85 },
};

export function settingsOf(machine) {
  const { label, ...values } = MACHINES[machine];
  return values;
}

export const MAX_TAPE = 9999;
export const defaultSettings = () => ({ ...settingsOf("cassette"), mix: 1, tape: 1 });
