// Playing the curves: read the loop wherever the needle is, at whatever speed
// it moves. Playback and export share the result, so what you hear is what
// you get.

const ZEROS = 8; // half-width of the interpolation kernel, in zero crossings
const STEPS = 256; // kernel table resolution, per zero crossing
const FULL_LEVEL_SPEED = 0.5;
const CEILING = 0.891; // -1 dBFS

const kernel = new Float32Array(ZEROS * STEPS + 2);
for (let i = 0; i <= ZEROS * STEPS; i++) {
  const x = i / STEPS;
  const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
  kernel[i] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / ZEROS));
}

// Band-limited read at a fractional position. Above normal speed the kernel
// widens to match, or everything over the new limit would fold back down as
// a metallic whine. The loop has no edges: reads wrap around.
function readAt(samples, position, speed) {
  const stretch = Math.max(1, speed);
  const reach = ZEROS * stretch;
  const total = samples.length;
  const scale = STEPS / stretch;
  let index = (Math.ceil(position - reach) % total + total) % total;
  let sum = 0;
  for (let n = Math.ceil(position - reach); n <= position + reach; n++) {
    const at = Math.abs(position - n) * scale;
    const i = at | 0;
    sum += samples[index] * (kernel[i] + (kernel[i + 1] - kernel[i]) * (at - i));
    if (++index === total) index = 0;
  }
  return sum / stretch;
}

export function renderScratch({ channels, cue, needle, fader }) {
  return channels.map((samples) => {
    const out = new Float32Array(fader.length);
    for (let i = 0; i < out.length; i++) {
      if (fader[i] === 0) continue;
      const speed = Math.abs(needle[i + 1] - needle[i]);
      if (speed < 1e-6) continue;
      // A cartridge senses movement, not position: as the record slows to a
      // stop, the sound does not freeze, it fades.
      const level = Math.min(1, speed / FULL_LEVEL_SPEED);
      out[i] = fader[i] * level * readAt(samples, cue + needle[i], speed);
    }
    return out;
  });
}

// The scratch alone, or over the original loop. Only ever turned down, so
// the scratch sits at the level of the recording it came from.
export function mixDown({ scratch, channels, beatLevel }) {
  const mixed = scratch.map((samples, c) => samples.map((v, i) => v + beatLevel * channels[c][i]));
  let peak = 0;
  for (const samples of mixed) for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak <= CEILING) return mixed;
  return mixed.map((samples) => samples.map((v) => (v * CEILING) / peak));
}
