// App state and event wiring. The patch is the whole piece; the player, the
// two canvases and the export all read it and nothing else.

import {
  HARMONIES, MATTERS, MAX_PLANETS, RINGS, DURATION,
  ratioOf, rootHz, ringRadius, pacesOf, sunPaceOf, placeAt, phasingAt,
} from "./system.js";
import {
  SLIDERS, PLANET_SLIDERS, ROOTS, noteName, formatSeconds, clamp,
  defaultPatch, inventPlanets, newPlanet, parseProject, toProject,
} from "./patch.js";
import { createPlayer, SAMPLE_RATE } from "./player.js";
import { geometry, planetRadius, drawSystem, paintTimeline, drawTimeline } from "./views.js";

const LOG_STEPS = 1000;
const UNDO_LIMIT = 100;
const GESTURE_MS = 700; // the same control again within this time undoes as one
const DRAG_THRESHOLD = 3; // CSS pixels

const $ = (id) => document.getElementById(id);
const player = createPlayer();
// Set when this page is the window of the plugin (see orbits-vst), which has a
// player of its own: there the time belongs to the host, and never ends.
const { host } = player;

const state = {
  patch: host ? host.project.patch : defaultPatch(),
  selected: 0,
  time: 0, // where playback is, or will start from
  drag: null, // { planet, pointerId, x, y, grabX, grabY, moved } in system units
  exporting: null, // { worker }
  past: [], // { saved, automated }: earlier patches, as JSON, and what the host has changed since
  gesture: null, // { key, at } of the latest edit
};

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("status-error", isError);
}

/* ---------- changing the patch ---------- */

const wrap = (turns) => turns - Math.floor(turns);

// Where in the piece we are. A playing loop runs on past its length.
function now() {
  if (host) return player.time();
  if (!player.playing()) return state.time;
  const { ending, duration } = state.patch;
  return ending === "loop" ? player.time() % duration : Math.min(player.time(), duration);
}

const paceOf = (planet) => pacesOf(state.patch)[state.patch.planets.indexOf(planet)];

// Put a planet at an angle at this moment, whatever that makes its angle at
// the start of the piece.
function putAt(planet, turns) {
  planet.angle = wrap(turns - paceOf(planet) * now());
}

// Every edit goes through here. Changing how fast things turn must not throw
// the planets across the sky: they carry on from where they are. `gesture`
// names a continuous action, whose steps are undone together.
function change(edit, gesture = null) {
  const time = now();
  const { patch } = state;
  const saved = JSON.stringify(patch);
  const { ending, duration } = patch;
  const oldPaces = pacesOf(patch);
  const before = new Map(patch.planets.map((p, i) => [p, { angle: p.angle, pace: oldPaces[i] }]));
  const sunPace = sunPaceOf(patch);
  edit(patch);
  const paces = pacesOf(patch);
  patch.planets.forEach((p, i) => {
    const was = before.get(p);
    // An edit that placed the planet itself has already seen to this.
    if (was && was.pace !== paces[i] && was.angle === p.angle) p.angle = wrap(was.angle + (was.pace - paces[i]) * time);
  });
  if (sunPace !== sunPaceOf(patch)) patch.sunAngle = wrap(patch.sunAngle + (sunPace - sunPaceOf(patch)) * time);
  if (JSON.stringify(patch) === saved) return;
  remember(saved, gesture);
  setStatus("");
  settle(time, ending !== patch.ending || duration !== patch.duration);
}

// Bring everything in line with the patch. If the piece has a new shape, the
// player's idea of the time may mean another place in it: start again there.
function settle(time, reshaped) {
  const { patch } = state;
  state.selected = clamp(state.selected, 0, Math.max(0, patch.planets.length - 1));
  if (reshaped && !host) {
    const place = time < patch.duration ? time : 0;
    if (player.wanted() && player.time() !== place) {
      // The old voice is left as it was, to fade out in peace.
      seek(place);
      refreshInspector();
      scheduleRepaint();
      return;
    }
    state.time = place;
  }
  player.update(patch);
  refreshInspector();
  scheduleRepaint();
}

function remember(saved, key) {
  const at = performance.now();
  const { gesture } = state;
  const goesOn = key !== null && gesture?.key === key && (key === state.drag || at - gesture.at < GESTURE_MS);
  if (!goesOn) {
    state.past.push({ saved, automated: {} });
    if (state.past.length > UNDO_LIMIT) state.past.shift();
  }
  state.gesture = { key, at };
}

function undo() {
  if (!state.past.length) return;
  const time = now();
  const { ending, duration } = state.patch;
  const { saved, automated } = state.past.pop();
  state.patch = Object.assign(JSON.parse(saved), automated);
  state.drag = null;
  state.gesture = null;
  setStatus("");
  settle(time, ending !== state.patch.ending || duration !== state.patch.duration);
}

const selectedPlanet = () => state.patch.planets[state.selected];

function select(index) {
  state.selected = index;
  refreshInspector();
  scheduleRepaint();
}

function addPlanet(ring, turns) {
  if (state.patch.planets.length >= MAX_PLANETS) {
    setStatus(`The system holds ${MAX_PLANETS} planets at most.`, true);
    return;
  }
  change((patch) => {
    const planet = newPlanet(ring, 0);
    patch.planets.push(planet);
    putAt(planet, turns);
    state.selected = patch.planets.length - 1;
  });
}

function removePlanet() {
  if (!selectedPlanet()) return;
  change((patch) => patch.planets.splice(state.selected, 1));
}

/* ---------- transport ---------- */

async function play() {
  setStatus("");
  const started = player.play(() => state.patch, state.time);
  refreshTransport();
  try {
    await started;
  } catch {
    setStatus("This browser could not start the audio engine.", true);
  }
  refreshTransport();
  requestDraw();
}

function pause() {
  state.time = now();
  player.stop();
  refreshTransport();
  requestDraw();
}

function seek(time) {
  state.time = time;
  if (host) host.seek(time);
  else if (player.wanted()) play();
  requestDraw();
}

function refreshTransport() {
  const label = player.wanted() ? "Pause" : "Play";
  // Writing it again would swallow a click that is halfway through.
  if ($("btn-play").textContent !== label) $("btn-play").textContent = label;
  $("btn-export").textContent = state.exporting ? `Cancel (${Math.round(100 * state.exporting.progress)}%)` : "Export WAV";
}

/* ---------- drawing ---------- */

const timelineLayer = document.createElement("canvas");
const dpr = () => window.devicePixelRatio || 1;
let paintedDensity = 0;
let paintedFrom = 0; // the time at the left end of the timeline
let repaintNeeded = false;
let drawPending = false;

function fitCanvas(...canvases) {
  const box = canvases[0].getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width * dpr()));
  const height = Math.max(1, Math.round(box.height * dpr()));
  for (const c of canvases) {
    if (c.width !== width) c.width = width;
    if (c.height !== height) c.height = height;
  }
}

function scheduleRepaint() {
  repaintNeeded = true;
  requestDraw();
}

function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

function draw() {
  drawPending = false;
  const { patch } = state;
  if (player.playing() && patch.ending === "fade" && player.time() >= patch.duration) {
    pause();
    state.time = 0;
  }
  if (state.drag?.moved) followPointer();
  paintFrame();
  if (player.playing()) requestDraw();
}

function paintFrame() {
  const { patch, selected } = state;
  const time = now();
  const lap = patch.ending === "fade" ? 0 : Math.floor(time / patch.duration);
  const within = time - lap * patch.duration;
  const from = patch.ending === "endless" ? lap * patch.duration : 0;
  if (dpr() !== paintedDensity || from !== paintedFrom) repaintNeeded = true;
  if (repaintNeeded) {
    repaintNeeded = false;
    paintedDensity = dpr();
    paintedFrom = from;
    fitCanvas($("system"));
    fitCanvas($("timeline"), timelineLayer);
    paintTimeline(timelineLayer, { patch, selected, from, dpr: dpr() });
  }
  drawSystem($("system"), { patch, time, selected, dpr: dpr() });
  drawTimeline($("timeline"), timelineLayer, within / patch.duration, dpr());
  $("time-readout").textContent = patch.ending === "endless" ? clock(time) : `${clock(within)} / ${clock(patch.duration)}`;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/* ---------- the system, by hand ---------- */

const systemCanvas = $("system");

function pointerPosition(e) {
  const box = systemCanvas.getBoundingClientRect();
  const { cx, cy, unit } = geometry(box.width, box.height, 1);
  return { x: (e.clientX - box.left - cx) / unit, y: (cy - (e.clientY - box.top)) / unit, unit };
}

const turnsOf = ({ x, y }) => wrap(Math.atan2(x, -y) / (2 * Math.PI));

function ringNear({ x, y }) {
  const r = Math.hypot(x, y);
  const position = ((r - ringRadius(0)) / (ringRadius(1) - ringRadius(0)));
  return clamp(Math.round(position), 0, RINGS - 1);
}

function planetUnder({ x, y, unit }) {
  const { patch } = state;
  const time = now();
  let best = -1;
  let bestDistance = Infinity;
  const paces = pacesOf(patch);
  patch.planets.forEach((planet, i) => {
    const place = placeAt(planet, paces[i], time);
    const d = Math.hypot(place.x - x, place.y - y) * unit;
    if (d < planetRadius(planet.size) + 8 && d <= bestDistance) { best = i; bestDistance = d; }
  });
  return best;
}

// A held planet stays under the pointer even as the system turns.
function followPointer() {
  const { planet } = state.drag;
  const turns = turnsOf(state.drag);
  const ring = ringNear(state.drag);
  change(() => {
    planet.ring = ring;
    putAt(planet, turns);
  }, state.drag);
}

systemCanvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || state.drag) return;
  const position = pointerPosition(e);
  const index = planetUnder(position);
  if (index < 0) return;
  select(index);
  systemCanvas.setPointerCapture(e.pointerId);
  const planet = state.patch.planets[index];
  const { x, y } = placeAt(planet, paceOf(planet), now());
  state.drag = {
    planet, pointerId: e.pointerId, x, y, grabX: x - position.x, grabY: y - position.y,
    clientX: e.clientX, clientY: e.clientY, moved: false,
  };
});
systemCanvas.addEventListener("pointermove", (e) => {
  const { drag } = state;
  const position = pointerPosition(e);
  if (drag?.pointerId === e.pointerId) {
    if (Math.hypot(e.clientX - drag.clientX, e.clientY - drag.clientY) >= DRAG_THRESHOLD) drag.moved = true;
    drag.x = position.x + drag.grabX;
    drag.y = position.y + drag.grabY;
    requestDraw();
  } else if (!drag) {
    systemCanvas.style.cursor = planetUnder(position) < 0 ? "default" : "grab";
  }
});
for (const type of ["pointerup", "pointercancel"]) {
  systemCanvas.addEventListener(type, (e) => {
    if (state.drag?.pointerId === e.pointerId) state.drag = null;
  });
}
// A finger on a planet moves the planet; anywhere else it scrolls the page.
systemCanvas.addEventListener("touchstart", (e) => {
  if (planetUnder(pointerPosition(e.changedTouches[0])) >= 0) e.preventDefault();
}, { passive: false });
systemCanvas.addEventListener("dblclick", (e) => {
  const position = pointerPosition(e);
  if (planetUnder(position) < 0) addPlanet(ringNear(position), turnsOf(position));
});

window.addEventListener("keydown", (e) => {
  if (e.target !== systemCanvas && e.target !== document.body) return;
  const planet = selectedPlanet();
  const rings = { ArrowUp: 1, ArrowDown: -1 }[e.key];
  const turns = { ArrowLeft: -1 / 48, ArrowRight: 1 / 48 }[e.key];
  if (!planet || !(rings || turns)) return;
  e.preventDefault();
  change(() => {
    if (rings) planet.ring = clamp(planet.ring + rings, 0, RINGS - 1);
    else planet.angle = wrap(planet.angle + turns);
  }, `arrows ${state.selected}`);
});

let seeking = null; // pointer id
function seekTo(e) {
  const box = $("timeline").getBoundingClientRect();
  const at = clamp((e.clientX - box.left) / box.width, 0, 0.9999);
  seek(paintedFrom + at * state.patch.duration);
}
$("timeline").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  seekTo(e);
  if (player.wanted()) return; // sound follows clicks, not drags
  seeking = e.pointerId;
  $("timeline").setPointerCapture(e.pointerId);
});
$("timeline").addEventListener("pointermove", (e) => { if (e.pointerId === seeking) seekTo(e); });
for (const type of ["pointerup", "pointercancel"]) $("timeline").addEventListener(type, () => { seeking = null; });

/* ---------- inspector ---------- */

const toSlider = (spec, v) => (spec.log ? (LOG_STEPS * Math.log(v / spec.min)) / Math.log(spec.max / spec.min) : v);
const fromSlider = (spec, v) => (spec.log ? spec.min * (spec.max / spec.min) ** (v / LOG_STEPS) : v);

function buildSliders(attribute, specs, target) {
  for (const slot of document.querySelectorAll(`[${attribute}]`)) {
    for (const id of slot.getAttribute(attribute).split(" ")) {
      const spec = specs[id];
      const row = document.createElement("label");
      row.className = "slider-row";
      row.innerHTML = `<span class="slider-head"><span class="field-name"></span><span class="slider-value mono"></span></span>`;
      row.querySelector(".field-name").textContent = spec.label;
      const input = document.createElement("input");
      Object.assign(input, spec.log
        ? { type: "range", min: 0, max: LOG_STEPS, step: 1 }
        : { type: "range", min: spec.min, max: spec.max, step: spec.step });
      input.id = `slider-${id}`;
      input.addEventListener("input", () => {
        const value = fromSlider(spec, Number(input.value));
        change(() => { target()[id] = value; }, `${id} ${state.selected}`);
      });
      row.append(input);
      slot.append(row);
    }
  }
}

function showSliders(specs, values) {
  for (const [id, spec] of Object.entries(specs)) {
    const input = $(`slider-${id}`);
    // A log slider rounds; leave it alone if it already says this value.
    if (Math.abs(Number(input.value) - toSlider(spec, values[id])) > (spec.log ? 0.51 : 0)) input.value = toSlider(spec, values[id]);
    input.parentElement.querySelector(".slider-value").textContent = spec.format(values[id]);
  }
}

let typingDuration = false;

function refreshInspector() {
  const { patch, selected } = state;
  showSliders(SLIDERS, patch);
  $("root").value = patch.root;
  $("harmony").value = patch.harmony;
  $("tuning").value = patch.tuning;
  $("ending").value = patch.ending;
  if (!typingDuration) showDuration();
  $("btn-undo").disabled = !state.past.length;
  $("fade-row").hidden = patch.ending !== "fade" && !host;

  const chips = $("chips");
  while (chips.children.length > patch.planets.length) chips.lastChild.remove();
  while (chips.children.length < patch.planets.length) {
    const index = chips.children.length;
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.textContent = index + 1;
    chip.setAttribute("aria-label", `Planet ${index + 1}`);
    chip.addEventListener("click", () => select(index));
    chips.append(chip);
  }
  [...chips.children].forEach((chip, i) => {
    chip.style.setProperty("--matter", MATTERS[patch.planets[i].matter].color);
    chip.setAttribute("aria-pressed", String(i === selected));
  });
  $("btn-add").disabled = patch.planets.length >= MAX_PLANETS;

  const planet = selectedPlanet();
  $("planet-fields").hidden = !planet;
  if (!planet) return;
  showSliders(PLANET_SLIDERS, planet);
  $("matter").value = planet.matter;
  $("retrograde").checked = planet.spin < 0;
  const hz = rootHz(host?.note() ?? patch.root) * ratioOf(patch, planet.ring);
  $("planet-readout").textContent = `${HARMONIES[patch.harmony].ratios[planet.ring].join("/")} · ${hz.toFixed(1)} Hz`;
  const year = 1 / Math.abs(paceOf(planet));
  $("year-readout").textContent = patch.ending === "loop"
    ? `${Math.round(patch.duration / year)} × ${formatSeconds(year)} in the loop`
    : `goes around in ${formatSeconds(year)}`;
}

const options = (entries) => entries.map(([value, label]) => new Option(label, value));
$("harmony").append(...options(Object.entries(HARMONIES).map(([id, h]) => [id, h.label])));
$("matter").append(...options(Object.entries(MATTERS).map(([id, m]) => [id, m.label])));
for (let note = ROOTS.min; note <= ROOTS.max; note++) $("root").append(new Option(noteName(note), note));

$("root").addEventListener("change", (e) => change((patch) => { patch.root = Number(e.target.value); }));
for (const id of ["harmony", "tuning", "ending"]) {
  $(id).addEventListener("change", (e) => change((patch) => { patch[id] = e.target.value; }));
}
$("matter").addEventListener("change", (e) => change(() => { selectedPlanet().matter = e.target.value; }));
$("retrograde").addEventListener("change", (e) => change(() => { selectedPlanet().spin = e.target.checked ? -1 : 1; }));

function showDuration() {
  $("minutes").value = Math.floor(state.patch.duration / 60);
  $("seconds").value = state.patch.duration % 60;
}

// The two fields are one value. It is taken, and tidied up, once both are done
// with, so that minutes can be changed before seconds.
function takeDuration() {
  const read = (id) => Math.max(0, Math.round(Number($(id).value) || 0));
  const duration = clamp(60 * read("minutes") + read("seconds"), DURATION.min, DURATION.max);
  if (duration !== state.patch.duration) change((patch) => { patch.duration = duration; });
  showDuration();
}
$("duration").addEventListener("focusin", () => { typingDuration = true; });
$("duration").addEventListener("focusout", (e) => {
  if ($("duration").contains(e.relatedTarget)) return;
  typingDuration = false;
  takeDuration();
});
$("duration").addEventListener("keydown", (e) => { if (e.key === "Enter") takeDuration(); });

$("btn-add").addEventListener("click", () => {
  // The innermost empty orbit, or any if there is none.
  const taken = new Set(state.patch.planets.map((p) => p.ring));
  const free = Array.from({ length: RINGS }, (_, r) => r).find((r) => !taken.has(r));
  addPlanet(free ?? 0, Math.random());
});
$("btn-remove").addEventListener("click", removePlanet);
$("btn-undo").addEventListener("click", undo);
$("btn-invent").addEventListener("click", () => {
  state.selected = 0;
  change((patch) => { patch.planets = inventPlanets(); });
});

/* ---------- files ---------- */

const fileStem = () => $("project-name").value.trim().replace(/[\\/:*?"<>|]+/g, "-") || "untitled";

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function endExport() {
  state.exporting?.worker.terminate();
  state.exporting = null;
  refreshTransport();
}

function exportWav() {
  if (state.exporting) {
    endExport();
    setStatus("Export cancelled.");
    return;
  }
  const worker = new Worker(new URL("./export-worker.js", import.meta.url), { type: "module" });
  const pieces = [];
  const filename = `${fileStem()}.wav`;
  state.exporting = { worker, progress: 0 };
  setStatus("");
  worker.onmessage = ({ data }) => {
    if (data.piece) pieces.push(data.piece);
    if (data.progress) {
      state.exporting.progress = data.progress;
      refreshTransport();
    }
    if (!data.done) return;
    endExport();
    download(new Blob(pieces, { type: "audio/wav" }), filename);
    const peak = data.peak > 0 ? `${(20 * Math.log10(data.peak)).toFixed(1)} dBFS` : "silence";
    setStatus(`Exported ${filename} · peak ${peak}`);
  };
  worker.onerror = () => {
    endExport();
    setStatus("The export failed.", true);
  };
  worker.postMessage({ patch: state.patch, sampleRate: SAMPLE_RATE });
  refreshTransport();
}

async function loadProject(file) {
  let project;
  try {
    project = parseProject(await file.text());
  } catch (err) {
    setStatus(err.message, true);
    return;
  }
  if (host) host.adopt(project);
  else player.stop();
  openProject(project);
  if (host) player.update(state.patch);
}

function openProject({ name, patch }) {
  $("project-name").value = name;
  Object.assign(state, { patch, selected: 0, time: 0, drag: null, past: [], gesture: null });
  setStatus("");
  refreshInspector();
  refreshTransport();
  scheduleRepaint();
}

$("btn-play").addEventListener("click", () => (player.wanted() ? pause() : play()));
$("btn-rewind").addEventListener("click", () => seek(0));
$("btn-here").addEventListener("click", () => {
  const time = now();
  change((patch) => {
    const paces = pacesOf(patch);
    const { phases } = phasingAt(patch, time);
    patch.planets.forEach((p, i) => {
      p.angle = wrap(p.angle + paces[i] * time);
      p.phase = phases[i];
    });
    patch.sunAngle = wrap(patch.sunAngle + sunPaceOf(patch) * time);
    patch.sunPhase = phases[MAX_PLANETS];
  });
  seek(0);
  setStatus("The piece now starts from this moment.");
});
$("btn-export").addEventListener("click", exportWav);
$("btn-save").addEventListener("click", () => {
  if (host) {
    host.save(`${fileStem()}.json`);
    return;
  }
  const text = toProject($("project-name").value.trim() || "untitled", state.patch);
  download(new Blob([text], { type: "application/json" }), `${fileStem()}.json`);
});
$("btn-load").addEventListener("click", () => $("file-project").click());
$("file-project").addEventListener("change", (e) => {
  const [file] = e.target.files;
  e.target.value = ""; // so the same file can be picked again
  if (file) loadProject(file);
});

/* ---------- keys ---------- */

// Space belongs to the transport, unless a control that uses it has keyboard
// focus. Controls operated with the pointer give focus up right away, or the
// next Space would press them again.
const USES_SPACE = "input:not([type=range], [type=number]), select, button";
let lastInput = "key";
window.addEventListener("pointerdown", () => { lastInput = "pointer"; });
window.addEventListener("click", () => {
  if (lastInput === "pointer" && document.activeElement?.matches("button, input[type=checkbox]")) document.activeElement.blur();
});
window.addEventListener("change", (e) => {
  if (lastInput === "pointer" && e.target.matches("select")) e.target.blur();
});
window.addEventListener("keydown", (e) => {
  lastInput = "key";
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !e.target.closest?.("input:not([type=range], [type=checkbox])")) {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.key === "Delete" || e.key === "Backspace") && !e.target.closest?.("input:not([type=range]), select")) {
    e.preventDefault();
    removePlanet();
    return;
  }
  if (host || e.code !== "Space" || e.repeat || e.target.closest?.(USES_SPACE)) return;
  e.preventDefault();
  if (e.target.matches?.("input[type=number]")) e.target.blur(); // takes in what was typed
  if (player.wanted()) pause();
  else play();
});

window.addEventListener("pointermove", () => { if (dpr() !== paintedDensity) requestDraw(); });
// Resizing a canvas empties it, so fill it again before the browser paints.
const resized = new ResizeObserver(() => { repaintNeeded = true; paintFrame(); });
resized.observe($("system"));
resized.observe($("timeline"));

buildSliders("data-sliders", SLIDERS, () => state.patch);
buildSliders("data-planet-sliders", PLANET_SLIDERS, selectedPlanet);
refreshInspector();
refreshTransport();
scheduleRepaint();

host?.connect({
  opened: openProject,
  automated(values) {
    Object.assign(state.patch, values);
    for (const step of state.past) Object.assign(step.automated, values);
    refreshInspector();
    scheduleRepaint();
  },
  moved() {
    refreshTransport();
    requestDraw();
  },
  say: setStatus,
});
