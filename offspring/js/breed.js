// Patterns and how they mutate.
//
// A pattern is a list of events in time order, each one a hit of the loop
// played at some place:
//
//   at       where, in steps (sixteenths), with fractions for what is faster
//   late     how far behind that the hit is played, in steps: the groove
//   hit      which one, or -1 for silence
//   gain, semis, reverse
//   roll     for a stroke of a roll, where the roll begins; null otherwise
//   fresh    not in the parent
//
// Only one sounds at a time: an event lasts until the next one.

import { mulberry32 } from "./rng.js";
import { CHILDREN, MUTATIONS, STEPS_PER_BEAT } from "./settings.js";

const STEPS_PER_BAR = 4 * STEPS_PER_BEAT;
const SHORTEST_ROLL = 0.032; // seconds between its strokes
const INTERVALS = [-12, -7, -5, -3, 3, 5, 7];
const OCTAVE = 12;
const ATTEMPTS = 24;
const QUIET = 0.5; // ghosts are below this gain
const SWUNG_EIGHTH = [2.3, 2.87]; // where it can fall in a beat, in steps

const mod = (n, size) => ((n % size) + size) % size;
const stepOf = (event) => Math.floor(event.at + 1e-6);
const timeOf = (event) => event.at + event.late;
const inOrder = (events) => events.sort((a, b) => timeOf(a) - timeOf(b));
const isQuiet = (e) => e.hit >= 0 && e.roll === null && e.gain < QUIET;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

const plain = (at, hit, late) => ({ at, late, hit, gain: 1, semis: 0, reverse: false, roll: null, fresh: false });

// The loop as it is: every hit in its own place.
export function originalPattern(hits, size, steps) {
  const exact = hits.map(({ frame }) => (frame / size) * steps);
  const inBeat = (x) => x % STEPS_PER_BEAT;
  const close = (x) => exact.some((y) => y !== x && Math.abs(mod(x - y + steps / 2, steps) - steps / 2) < 0.85);
  // Swung eighths come long after the half of the beat, up to a triplet and a bit. They
  // are still the eighths, as long as nothing else is.
  const swung = exact.filter((x) => inBeat(x) > SWUNG_EIGHTH[0] && inBeat(x) < SWUNG_EIGHTH[1] && !close(x));
  const swings = !exact.some((x) => Math.abs(inBeat(x) - 2) <= 0.25)
    && new Set(swung.map((x) => Math.floor(x / STEPS_PER_BEAT))).size >= Math.min(2, steps / STEPS_PER_BEAT);
  return inOrder(exact.map((x, hit) => {
    let at = Math.round(x);
    if (swings && swung.includes(x)) at = Math.floor(x / STEPS_PER_BEAT) * STEPS_PER_BEAT + 2;
    // Halfway between two sixteenths is a place of its own, in a fast run.
    else if (Math.abs(x - Math.floor(x) - 0.5) < 0.1 && close(x)) at = Math.floor(x) + 0.5;
    return plain(at % steps, hit, x - at);
  }));
}

// How late a hit is on each step, where the loop has one; elsewhere, how late
// they are on the same part of other beats, if those agree: a single fill in
// triplets is not the swing of the loop.
function grooveOf(original, steps) {
  const own = new Map();
  const parts = Array.from({ length: STEPS_PER_BEAT }, () => []);
  for (const { at, late } of original) {
    if (!Number.isInteger(at)) continue;
    if (!own.has(at) || Math.abs(late) < Math.abs(own.get(at))) own.set(at, late);
    parts[at % STEPS_PER_BEAT].push({ beat: Math.floor(at / STEPS_PER_BEAT), late });
  }
  const agreed = (list) => {
    if (!list.length) return null;
    const middle = median(list.map(({ late }) => late));
    const near = list.filter(({ late }) => Math.abs(late - middle) < 0.15);
    const beats = new Set(near.map(({ beat }) => beat)).size;
    const enough = Math.abs(middle) <= 0.25 || beats >= Math.min(2, steps / STEPS_PER_BEAT);
    return enough && near.length > 0.6 * list.length ? middle : null;
  };
  const typical = parts.map(agreed);
  // The second and the last sixteenth of a beat swing together, and fall
  // halfway to the swung eighth if the loop has neither.
  const odd = typical[3] ?? typical[1] ?? (typical[2] ?? 0) / 2;
  typical[1] ??= odd;
  typical[3] ??= odd;
  const usual = (step) => typical[step % STEPS_PER_BEAT] ?? 0;
  return {
    usual,
    late: (step) => own.get(step) ?? usual(step),
    // In triplets there are three places in a beat, not four.
    open: (step) => !(typical[2] > 0.55) || step % STEPS_PER_BEAT !== 3 || own.has(step),
  };
}

/* ---------- telling patterns apart ---------- */

const contentOf = (e, hits) => (e.hit < 0 ? "-" : `${hits[e.hit].sound} ${e.gain.toFixed(2)} ${e.semis} ${e.reverse}`);
const signature = (events, hits) => events.map((e) => `${e.at.toFixed(3)} ${contentOf(e, hits)}`).join("|");

const SLOTS_PER_STEP = 4;

// How much of the time something else sounds, weighted by how loud it is.
function distance(a, b, hits, steps) {
  const slots = (events) => {
    const line = [...events].sort((x, y) => x.at - y.at);
    let i = -1;
    return Array.from({ length: steps * SLOTS_PER_STEP }, (_, s) => {
      const now = s / SLOTS_PER_STEP;
      while (i + 1 < line.length && line[i + 1].at <= now + 1e-6) i++;
      const e = line[i] ?? line.at(-1); // still sounding from the end
      return { key: `${contentOf(e, hits)} ${e.at}`, gain: e.hit < 0 ? 0 : e.gain, since: mod(now - e.at, steps) };
    });
  };
  const other = slots(b);
  return slots(a).reduce((sum, x, i) => {
    const y = other[i];
    return x.key === y.key ? sum : sum + x.gain / (1 + x.since) + y.gain / (1 + y.since);
  }, 0);
}

/* ---------- breeding ---------- */

// Eight children, from the one closest to its parent to the wildest.
export function breed(parent, { hits, size, steps, stepSeconds, settings }) {
  const original = originalPattern(hits, size, steps);
  const context = { hits, steps, stepSeconds, settings, original, groove: grooveOf(original, steps) };
  const known = new Set([signature(parent, hits)]);
  const children = Array.from({ length: CHILDREN }, (_, i) => {
    const wildness = 0.5 + i / (CHILDREN - 1);
    const count = Math.max(1, Math.round((1 + (1 - settings.loyalty) ** 1.5 * steps * 0.75) * wildness));
    let child;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const random = mulberry32(((settings.brood * CHILDREN + i) * ATTEMPTS + attempt) * 2654435);
      child = mutate(parent, count + (attempt >> 2), { ...context, random });
      if (!known.has(signature(child, hits))) break;
    }
    known.add(signature(child, hits));
    return child;
  });
  const far = new Map(children.map((child) => [child, distance(parent, child, hits, steps)]));
  return children.sort((a, b) => far.get(a) - far.get(b));
}

function mutate(parent, count, { hits, steps, stepSeconds, settings, original, groove, random }) {
  let events = parent.map((e) => ({ ...e, fresh: false }));
  const { loyalty, locks } = settings;
  const enough = Math.max(1, Math.ceil(hits.length / 4)); // hits to leave
  const shortest = SHORTEST_ROLL / stepSeconds;

  const pick = (list) => list[Math.floor(random() * list.length)];
  const kindOf = (e) => (e.hit < 0 ? null : hits[e.hit].kind);
  const locked = (e) => locks.includes(kindOf(e));
  const sounding = () => events.filter((e) => e.hit >= 0);
  const wrap = (step) => mod(step, steps);
  const stepsIn = (list) => new Set(list.map(stepOf)).size;

  // The hits that hold a rhythm together are the last to go.
  const anchorage = (e) => {
    if (e.at % STEPS_PER_BEAT !== 0 || e.gain < 0.6) return 0;
    if (kindOf(e) === "kick" && e.at % STEPS_PER_BAR === 0) return 1;
    return kindOf(e) === "snare" ? 0.9 : 0.4;
  };
  const yields = (e) => !locked(e) && random() >= anchorage(e) * Math.min(1, loyalty * 1.3);

  // Empty a step, if what is there lets itself be moved.
  const clear = (step) => {
    const there = events.filter((e) => stepOf(e) === step);
    if (!there.every(yields)) return false;
    events = events.filter((e) => !there.includes(e));
    return true;
  };
  const same = (a, b) => contentOf(a, hits) === contentOf(b, hits);
  const put = (step, event) => {
    if (locked(event) || !groove.open(step)) return false;
    const there = events.filter((e) => stepOf(e) === step);
    if (there.length === 1 && there[0].at === step && same(there[0], event)) return false;
    if (!clear(step)) return false;
    events.push({ ...event, at: step, late: groove.late(step), roll: null, fresh: true });
    return true;
  };
  // Time from each event until the next, in steps, or until the end of the loop.
  const rooms = () => {
    inOrder(events);
    return new Map(events.map((e, i) => {
      const next = events[(i + 1) % events.length];
      return [e, Math.min(steps - Math.max(e.at, timeOf(e)), next === e ? steps : wrap(timeOf(next) - timeOf(e)))];
    }));
  };

  // A rhythm would drown in some mutations after enough generations. There is
  // a limit, past which one of them has to go before another comes, and
  // copies come plain.
  const crowd = {
    move: { limit: Infinity, all: () => [] },
    ghost: { limit: steps / 4, all: () => events.filter(isQuiet) },
    roll: { limit: steps / 4, all: () => events.filter((e) => e.roll !== null) },
    gap: { limit: steps / 6, all: () => events.filter((e) => e.hit < 0) },
    reverse: { limit: steps / 8, all: () => events.filter((e) => e.reverse) },
    pitch: { limit: steps / 4, all: () => events.filter((e) => e.semis !== 0) },
  };
  const isFull = (id) => stepsIn(crowd[id].all()) >= crowd[id].limit;
  const calm = (id) => {
    const e = pick(crowd[id].all().filter((o) => !locked(o)));
    if (!e) return false;
    if (id === "ghost" || id === "gap") {
      events = events.filter((o) => o !== e);
      // What the loop has there may come back.
      const was = original.find((o) => o.at === e.at);
      if (was && !locked(was)) events.push({ ...was, fresh: true });
    } else if (id === "roll") {
      const strokes = events.filter((o) => o.roll === e.roll);
      const gain = Math.max(...strokes.map((o) => o.gain));
      const [first] = inOrder(strokes);
      events = events.filter((o) => o.roll !== e.roll || o === first);
      Object.assign(first, { at: stepOf(first), gain, roll: null, fresh: true });
    } else {
      for (const o of e.roll === null ? [e] : events.filter((o) => o.roll === e.roll)) {
        Object.assign(o, id === "reverse" ? { reverse: false } : { semis: 0 }, { fresh: true });
      }
    }
    return true;
  };
  const copyOf = (e) => ({
    ...e,
    gain: isQuiet(e) && isFull("ghost") ? 1 : e.gain,
    reverse: e.reverse && !isFull("reverse"),
    semis: isFull("pitch") ? 0 : e.semis,
  });

  const mutations = {
    move() {
      const what = random();
      const e = pick(sounding().filter((o) => !locked(o) && o.roll === null));
      if (what < 0.35) { // copy one, from here or from the loop as it was
        const source = random() < 0.5 ? e : pick(original.filter((o) => !locked(o)));
        return source !== undefined && put(Math.floor(random() * steps), copyOf(source));
      }
      if (what < 0.6) { // shift one
        if (!e || !yields(e)) return false;
        const target = wrap(stepOf(e) + pick([-3, -2, -1, 1, 2, 3]));
        if (target === stepOf(e) || !put(target, e)) return false;
        events = events.filter((o) => o !== e);
        return true;
      }
      // Copy a run, as a sampler player would.
      const length = Math.min(steps / 2, pick([2, 4, 4]));
      const places = Math.floor(steps / 2);
      const from = 2 * Math.floor(random() * places);
      const to = 2 * Math.floor(random() * places);
      const fromLoop = random() < 0.5;
      if (from === to && !fromLoop) return false;
      const run = (fromLoop ? original : events).filter((o) => wrap(stepOf(o) - from) < length).map((o) => ({ ...o }));
      if (!run.some((o) => o.hit >= 0 && !locked(o))) return false;
      let changed = false;
      for (let i = 0; i < length; i++) {
        const source = wrap(from + i);
        const target = wrap(to + i);
        const here = events.filter((o) => stepOf(o) === target);
        // What is off the swing on purpose, as in a fill, stays off by as much.
        const lateOf = (o) => (Math.abs(o.late - groove.usual(source)) < 0.15 ? groove.late(target)
          : o.late + groove.usual(target) - groove.usual(source));
        const coming = run.filter((o) => stepOf(o) === source && !locked(o)).map((o) => ({
          ...copyOf(o), fresh: true,
          at: target + o.at - source,
          late: lateOf(o),
          roll: o.roll === null ? null : target + o.roll - source,
        }));
        const alike = here.length === coming.length && here.every((o, k) => Math.abs(o.at - coming[k].at) < 1e-6 && same(o, coming[k]));
        if (alike || (coming.length && !groove.open(target)) || !clear(target)) continue;
        changed = true;
        events.push(...coming);
      }
      return changed;
    },

    ghost() {
      const kinds = random() < 0.65 ? ["snare", "hat", "kick"] : random() < 0.7 ? ["hat", "snare", "kick"] : ["kick", "snare", "hat"];
      const hit = kinds.map((kind) => pick(hits.map((_, i) => i).filter((i) => hits[i].kind === kind && !locks.includes(kind))))
        .find((i) => i !== undefined);
      if (hit === undefined) return false;
      const taken = new Set(events.map(stepOf));
      const any = Array.from({ length: steps }, (_, s) => s).filter((s) => s % STEPS_PER_BEAT !== 0 && groove.open(s));
      const empty = any.filter((s) => !taken.has(s));
      const odd = empty.filter((s) => s % 2 === 1);
      const step = pick(odd.length ? odd : empty.length ? empty : any);
      return step !== undefined && put(step, { ...plain(step, hit, 0), gain: 0.2 + 0.25 * random() });
    },

    roll() {
      const room = rooms();
      const e = pick(sounding().filter((o) => o.roll === null && !o.reverse && Number.isInteger(o.at) && room.get(o) > 0.6 && yields(o)));
      if (!e) return false;
      // Over two sixteenths or one, or what there is before the next hit.
      const whole = room.get(e) > 1.6 ? 2 : 1;
      const span = Math.min(whole, room.get(e));
      const strokes = pick((whole === 2 ? [3, 4, 6, 8] : [2, 3, 4]).filter((n) => span / n >= shortest));
      if (!strokes) return false;
      const rising = random() < 0.5;
      const slide = random() < 0.5 * settings.pitch && !isFull("pitch") ? pick([-1, 1]) : 0;
      events = events.filter((o) => o !== e);
      for (let k = 0; k < strokes; k++) {
        const t = k / (strokes - 1);
        events.push({
          ...e, at: e.at + (k * span) / strokes, gain: e.gain * (rising ? 0.45 + 0.55 * t : 1 - 0.5 * t),
          semis: Math.max(-OCTAVE, Math.min(OCTAVE, e.semis + slide * k)), roll: e.at, fresh: true,
        });
      }
      return true;
    },

    gap() {
      if (sounding().length <= enough) { // time for something to come back
        const taken = new Set(events.map(stepOf));
        const missing = pick(original.filter((o) => !locked(o) && !taken.has(stepOf(o))));
        if (missing) events.push({ ...missing, fresh: true });
        return missing !== undefined;
      }
      const e = pick(sounding().filter(yields));
      if (!e) return false;
      events = events.filter((o) => o !== e);
      // Either the hit before rings on, or there is nothing.
      if (random() < 0.5 && e.roll === null) events.push({ ...e, hit: -1, gain: 1, semis: 0, reverse: false, fresh: true });
      return true;
    },

    reverse() {
      const e = pick(sounding().filter((o) => !o.reverse && o.roll === null && yields(o)));
      if (!e) return false;
      inOrder(events);
      const next = events[(events.indexOf(e) + 1) % events.length];
      // Often it is the next hit that is heard coming.
      const borrowed = random() < 0.5 && next.hit >= 0 && !locked(next) ? next.hit : e.hit;
      Object.assign(e, { hit: borrowed, reverse: true, fresh: true });
      return true;
    },

    pitch() {
      const e = pick(sounding().filter((o) => o.roll === null && yields(o)));
      if (!e) return false;
      const semis = pick(INTERVALS.filter((s) => s !== e.semis));
      Object.assign(e, { semis, fresh: true });
      return true;
    },
  };

  // Strokes that would sound with the hit after them, or later, give way.
  const settle = () => {
    inOrder(events);
    const keeps = (e) => (locked(e) ? 4 : 0) + (Number.isInteger(e.at) ? 2 : 0) + (e.fresh ? 0 : 1);
    for (let i = 0; i < events.length && events.length > 1; i++) {
      const e = events[i];
      const next = events[(i + 1) % events.length];
      const swapped = e.at > next.at && i + 1 < events.length;
      if (!swapped && wrap(timeOf(next) - timeOf(e)) >= shortest * 0.75) continue;
      events.splice(events.indexOf(keeps(e) < keeps(next) ? e : next), 1);
      i = Math.max(-1, i - 2);
    }
  };

  if (!hits.length) return events;
  const weights = Object.keys(MUTATIONS).map((id) => [id, settings[id]]);
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let done = 0;
  for (let tries = 0; total > 0 && done < count && tries < count * 8; tries++) {
    let at = random() * total;
    const [id] = weights.find(([, w]) => (at -= w) < 0) ?? weights.find(([, w]) => w > 0);
    // Near the limit there is less and less need for more.
    const fullness = stepsIn(crowd[id].all()) / crowd[id].limit;
    if (weights.filter(([, w]) => w > 0).length > 1 && random() < Math.min(0.8, fullness)) continue;
    if (fullness >= 1 && !calm(id)) continue;
    if (mutations[id]()) done++;
  }
  settle();
  return events;
}
