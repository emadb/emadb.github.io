// Takes the place of orbits/js/player.js in the plugin. The sound is made by
// the engine in src/; this passes edits on to it, and brings back where the
// planets are, what the host automates and the projects it restores.

import { parseProject, toProject, noteName } from "./patch.js";

export const SAMPLE_RATE = 48000; // only used to export, which the host does

const { backend, initialisationData } = window.__JUCE__;
const KNOBS = ["sun", "friction", "depth", "brightness", "drive", "space", "volume"]; // those the host can automate
const STEP = 0.05; // seconds; a larger error in our idea of the time is a jump
const $ = (id) => document.getElementById(id);

// In a project file a piece either loops or fades out. Here, in place of the
// second, it never ends.
function fromFile(project) {
  if (project.patch.ending === "fade") project.patch.ending = "endless";
  return project;
}
const toFile = (patch) => toProject(
  $("project-name").value.trim() || "untitled",
  patch.ending === "endless" ? { ...patch, ending: "fade" } : patch,
);

// The menu of the browser offers to go back and to reload.
window.addEventListener("contextmenu", (e) => { if (!e.target.matches("input:not([type=range], [type=checkbox])")) e.preventDefault(); });

const knobsOf = (patch) => Object.fromEntries(KNOBS.map((id) => [id, patch[id]]));

export function createPlayer() {
  const opening = fromFile(parseProject(initialisationData.orbits[0]));
  $("project-name").value = opening.name;

  let page = null; // what connect() was given
  let latest = opening.patch;
  let restore = -1; // which of the projects set by the host this is; the first answer will tell
  let known = knobsOf(latest); // as last heard from the host, or told to it
  let sent = 0; // messages
  let status = { time: 0, moving: false, following: false, droning: false, note: -1 };
  let anchor = { time: 0, at: 0 }; // the time in the host, and when it was that

  const send = (message) => backend.emitEvent("orbits", { ...message, number: ++sent });
  const time = () => anchor.time + (status.moving ? (performance.now() - anchor.at) / 1000 : 0);

  function update(patch) {
    latest = patch;
    const touched = KNOBS.filter((id) => patch[id] !== known[id]).join(" ");
    known = knobsOf(patch);
    send({ type: "edit", restore, touched, project: toFile(patch) });
  }

  $("project-name").addEventListener("input", () => update(latest));

  // To the host a drag is one gesture, also when the hand rests.
  let holding = false;
  function hold(on) {
    if (on === holding) return;
    holding = on;
    send({ type: "hold", on });
  }
  window.addEventListener("pointerdown", (e) => hold(e.target.matches("input[type=range]")), true);
  for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, () => hold(false));

  function drone(on) {
    status.droning = on;
    send({ type: "drone", on });
  }

  backend.addEventListener("status", (next) => {
    // Not yet an answer to what was last sent.
    if (next.received < sent) return;
    if (next.restore !== restore) {
      send({ type: "ask" });
      return;
    }
    const was = status;
    const expected = time();
    status = next;
    const off = next.time - expected;
    // Messages do not arrive evenly. Drift towards the right time, unless it
    // is somewhere else altogether.
    const settled = was.moving && next.moving && Math.abs(off) < STEP;
    anchor = { time: settled ? expected + 0.1 * off : next.time, at: performance.now() };
    $("source").textContent = next.note >= 0 ? `Root from MIDI: ${noteName(next.note)}` : "";
    if (!page) return;
    const changed = Object.entries(next.knobs).filter(([id, value]) => Math.abs(known[id] - value) > 1e-4);
    Object.assign(known, Object.fromEntries(changed));
    if (changed.length || next.note !== was.note) page.automated(Object.fromEntries(changed));
    if (next.droning !== was.droning || next.moving !== was.moving || (!settled && off !== 0)) page.moved();
  });
  backend.addEventListener("project", (answer) => {
    const project = fromFile(parseProject(answer.text));
    restore = answer.restore;
    latest = project.patch;
    known = knobsOf(latest);
    page?.opened(project);
  });
  backend.addEventListener("saved", (filename) => {
    page?.say(filename ? `Saved ${filename}` : "The project could not be saved.", !filename);
  });

  return {
    play: async () => drone(true),
    stop: () => drone(false),
    update,
    time,
    playing: () => status.moving,
    wanted: () => status.droning,
    host: {
      project: opening,
      adopt: fromFile,
      note: () => (status.note >= 0 ? status.note : null), // that takes the place of the root
      connect(callbacks) { page = callbacks; },
      seek(to) {
        if (status.following) {
          page.say("While the song plays, the planets follow it.");
          return;
        }
        anchor = { time: to, at: performance.now() };
        send({ type: "seek", time: to });
      },
      save: (filename) => send({ type: "save", filename, text: toFile(latest) }),
    },
  };
}
