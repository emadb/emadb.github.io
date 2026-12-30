// Writing the phrase: which gesture goes on which part of which beat.
//
// A short motif is written first and then repeated to fill the loop, with
// `variation` as the chance that a gesture is swapped out in the repeats.
// That is what makes it sound like someone playing rather than like dice.

import { mulberry32 } from "./rng.js";
import { GESTURES } from "./gestures.js";

const MERGE_CHANCE = 0.3; // of two slots becoming one longer gesture
const CRAMPED = 0.1; // weight left to a gesture in a slot too short for it

// One bar when there are at least two of them to tell apart, else half a
// bar, else whatever there is.
function motifBeats(beats) {
  if (beats >= 8) return 4;
  if (beats >= 4) return 2;
  return beats;
}

function pickGesture(mix, seconds, draw) {
  const ids = Object.keys(GESTURES);
  const weights = ids.map((id) => mix[id] * (seconds < GESTURES[id].room ? CRAMPED : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return "baby";
  let left = draw * total;
  for (let i = 0; i < ids.length; i++) {
    left -= weights[i];
    if (left < 0 && weights[i] > 0) return ids[i];
  }
  return ids[weights.findLastIndex((w) => w > 0)];
}

// Slots as { start, length } in beats, with everything random about them
// drawn up front. Settings only compare against those draws, so moving a
// slider bends the phrase instead of replacing it.
export function writePhrase({ beats, beatSeconds, seed, unit, mix, space, variation }) {
  const rng = mulberry32(seed);
  const draw = () => ({ pick: rng(), rest: rng(), roll: rng(), reach: rng() });

  const length = motifBeats(beats);
  const cells = Math.max(1, Math.round(length / unit));
  const motif = [];
  for (let c = 0; c < cells;) {
    const merged = rng() < MERGE_CHANCE && c % 2 === 0 && c + 1 < cells;
    motif.push({ start: c * unit, length: (merged ? 2 : 1) * unit, ...draw() });
    c += merged ? 2 : 1;
  }

  const phrase = [];
  for (let at = 0; at < beats; at += length) {
    for (const slot of motif) {
      const fresh = draw();
      const swapped = rng() < variation && at > 0;
      const start = at + slot.start;
      if (start > beats - 1e-6) continue;
      const own = swapped ? { ...slot, ...fresh } : slot;
      const size = Math.min(slot.length, beats - start);
      // The first gesture always plays: a phrase needs a downbeat.
      // Longer slots rest less often, or a little space becomes a big hole.
      if (phrase.length && own.rest < (space * unit) / slot.length) continue;
      phrase.push({
        start, length: size,
        gesture: pickGesture(mix, size * beatSeconds, own.pick),
        roll: own.roll,
        reach: 0.7 + 0.3 * own.reach, // no two pushes go equally far
      });
    }
  }
  return phrase;
}
