// The vocabulary: what each scratch does with the two hands.
//
// The record hand is a list of strokes ({ t, dur, from, to }): seconds into
// the gesture against seconds of sound away from the cue point. The fader
// hand is a list of [open, close] times. Every gesture starts and ends with
// the record at the cue point and standing still, so any gesture can follow
// any other, and the phrase always loops.

// `room` is the shortest slot, in seconds, in which the gesture has time to
// be recognizable; phrase.js avoids it in slots shorter than that.
export const GESTURES = {
  baby: { label: "Baby", room: 0, plan: planBaby },
  stab: { label: "Stab", room: 0, plan: planStab },
  chirp: { label: "Chirp", room: 0.1, plan: planChirp },
  transformer: { label: "Transformer", room: 0.3, plan: planTransformer },
  flare: { label: "Flare", room: 0.2, plan: planFlare },
  tear: { label: "Tear", room: 0.2, plan: planTear },
  scribble: { label: "Scribble", room: 0.12, plan: planScribble },
};

const SCRIBBLE_REACH = 0.05; // seconds of sound: a scribble barely moves
const SCRIBBLE_MIN_STROKE = 0.03; // as fast as a tensed forearm goes
const DRAG_MIN_SPEED = 0.5; // any slower and the sound starts to fade
const FLARE_CUT = 0.035; // a closed fader click

// Snap is how quickly the hand reaches full speed: the share of a stroke
// spent speeding up, and again slowing down.
export const rampOf = (snap) => 0.5 - 0.46 * snap;

// Progress (0..1) along a stroke whose speed rises, holds, and falls, with
// raised-cosine ramps each taking `ramp` of its duration.
export function strokeProgress(x, ramp) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const rise = (u) => u / 2 - (ramp / (2 * Math.PI)) * Math.sin((Math.PI * u) / ramp);
  const area = 1 - ramp;
  if (x < ramp) return rise(x) / area;
  if (x > 1 - ramp) return 1 - rise(1 - x) / area;
  return (x - ramp / 2) / area;
}

// How long a stroke takes at top speed `speed`, given at most `longest`
// seconds. Out of time, the hand turns around early and covers less.
function fitStroke({ reach, speed, ramp }, longest) {
  const dur = Math.min(reach / (speed * (1 - ramp)), longest);
  return { dur, reach: Math.min(reach, dur * speed * (1 - ramp)) };
}

function thereAndBack({ dur, reach }) {
  return [
    { t: 0, dur, from: 0, to: reach },
    { t: dur, dur, from: reach, to: 0 },
  ];
}

function repeat(strokes, times, every) {
  return Array.from({ length: times }, (_, i) => strokes.map((s) => ({ ...s, t: s.t + i * every }))).flat();
}

// Back and forth, fader open throughout.
function planBaby(slot, hand) {
  const stroke = fitStroke(hand, slot / 2);
  return { strokes: thereAndBack(stroke), open: [[0, 2 * stroke.dur]] };
}

// Only the push is heard; the record comes back behind a closed fader.
function planStab(slot, hand) {
  const { dur, reach } = fitStroke(hand, slot * 0.7);
  const back = Math.min(dur, slot - dur);
  return {
    strokes: [{ t: 0, dur, from: 0, to: reach }, { t: dur, dur: back, from: reach, to: 0 }],
    open: [[0, dur]],
  };
}

// The fader hides the change of direction, leaving two chirps.
function planChirp(slot, hand) {
  const stroke = fitStroke(hand, slot / 2);
  const { dur } = stroke;
  return { strokes: thereAndBack(stroke), open: [[0, 0.75 * dur], [1.25 * dur, 2 * dur]] };
}

// A slow drag filling the whole slot, chopped into pulses by the fader. With
// little sound to cover, the record goes back and forth more than once.
function planTransformer(slot, hand) {
  const slowest = hand.reach / (DRAG_MIN_SPEED * (1 - hand.ramp));
  const drags = Math.max(1, Math.ceil(slot / 2 / slowest - 1e-9));
  const dur = slot / 2 / drags;
  const reach = Math.min(hand.reach, dur * hand.speed * (1 - hand.ramp));
  const pulses = 2 * (hand.cuts + 1);
  const step = slot / pulses;
  const open = [];
  for (let i = 0; i < pulses; i++) open.push([(i + 0.2) * step, (i + 0.8) * step]);
  return { strokes: repeat(thereAndBack({ dur, reach }), drags, 2 * dur), open };
}

// Fader open at both ends of each stroke, with quick clicks shut inside it.
function planFlare(slot, hand) {
  const stroke = fitStroke(hand, slot / 2);
  const { dur } = stroke;
  const gap = Math.min(FLARE_CUT, (0.5 * dur) / (hand.cuts + 1));
  const open = [];
  for (const start of [0, dur]) {
    let from = start;
    for (let c = 1; c <= hand.cuts; c++) {
      const click = start + (c * dur) / (hand.cuts + 1);
      open.push([from, click - gap / 2]);
      from = click + gap / 2;
    }
    open.push([from, start + dur]);
  }
  return { strokes: thereAndBack(stroke), open };
}

// The push hesitates once or twice on the way; the pull is a single stroke.
function planTear(slot, hand, roll) {
  const pieces = roll < 0.6 ? 2 : 3;
  const pause = 0.35 / pieces; // of the stroke's own duration
  const spread = 2 + (pieces - 1) * pause;
  const { dur, reach } = fitStroke(hand, slot / spread);
  const strokes = [];
  for (let i = 0; i < pieces; i++) {
    strokes.push({
      t: i * dur * (1 / pieces + pause), dur: dur / pieces,
      from: (i * reach) / pieces, to: ((i + 1) * reach) / pieces,
    });
  }
  strokes.push({ t: dur * (spread - 1), dur, from: reach, to: 0 });
  return { strokes, open: [[0, dur * spread]] };
}

// A fast tremble on the spot that fills the slot.
function planScribble(slot, hand) {
  // At high speed even the quickest stroke covers more than that.
  const pace = hand.speed * (1 - hand.ramp);
  const reach = Math.min(hand.reach, Math.max(SCRIBBLE_REACH, SCRIBBLE_MIN_STROKE * pace));
  const cycles = Math.max(1, Math.round(slot / (2 * Math.max(SCRIBBLE_MIN_STROKE, reach / pace))));
  const dur = slot / (2 * cycles);
  const stroke = { dur, reach: fitStroke({ ...hand, reach }, dur).reach };
  return { strokes: repeat(thereAndBack(stroke), cycles, 2 * dur), open: [[0, slot]] };
}
