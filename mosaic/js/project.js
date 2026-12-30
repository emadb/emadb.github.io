// Project files hold settings, the drawn path, and which recordings they
// were made with - never the audio. The mosaic itself is not stored either:
// it is fully determined by those three and is recomputed on load.

import { sanitizeSettings, sanitizePath } from "./settings.js";

export const PROJECT_VERSION = "mosaic/v1";

const describe = (source) =>
  source ? { name: source.name, sampleRate: source.sampleRate, frames: source.frames } : null;

export function toProject({ name, corpus, target, settings, path }) {
  return {
    version: PROJECT_VERSION,
    name,
    corpus: describe(corpus),
    target: describe(target),
    settings,
    path,
  };
}

function parseSource(raw) {
  if (!raw || typeof raw.name !== "string") return null;
  return { name: raw.name, sampleRate: raw.sampleRate, frames: raw.frames };
}

export function parseProject(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Project file is not valid JSON.");
  }
  if (!json || json.version !== PROJECT_VERSION) {
    throw new Error(`Not a ${PROJECT_VERSION} project file.`);
  }
  return {
    name: typeof json.name === "string" ? json.name.slice(0, 60) : "untitled",
    corpus: parseSource(json.corpus),
    target: parseSource(json.target),
    settings: sanitizeSettings(json.settings),
    path: sanitizePath(json.path),
  };
}

export function sameSource(source, expected) {
  return source.sampleRate === expected.sampleRate && source.frames === expected.frames;
}
