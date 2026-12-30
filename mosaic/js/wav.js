// Decoding through the browser, and a hand-rolled 16-bit PCM WAV encoder.
// Everything is mono internally; export writes the same signal to both
// channels so the file opens cleanly as stereo in any editor.

const FALLBACK_RATE = 44100;

// decodeAudioData resamples to its context's rate, so the context has to be
// built at the file's own rate to leave the samples untouched. Only WAV
// headers are read; anything else decodes at the fallback rate.
function peekWavSampleRate(arrayBuffer) {
  if (arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const ascii = (offset) => String.fromCharCode(...new Uint8Array(arrayBuffer, offset, 4));
  if (ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return null;
  let offset = 12;
  while (offset + 16 <= view.byteLength) {
    if (ascii(offset) === "fmt ") return view.getUint32(offset + 12, true);
    const size = view.getUint32(offset + 4, true);
    offset += 8 + size + (size % 2);
  }
  return null;
}

function createDecoder(sampleRate) {
  try {
    return new OfflineAudioContext(1, 1, sampleRate);
  } catch {
    return new OfflineAudioContext(1, 1, FALLBACK_RATE); // a rate the browser won't take
  }
}

// FNV-1a over the file's bytes: enough to tell two recordings apart.
function fingerprint(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export async function decodeAudioFile(file, maxSeconds) {
  const arrayBuffer = await file.arrayBuffer();
  const id = fingerprint(arrayBuffer); // before decoding, which empties the buffer
  const decoder = createDecoder(peekWavSampleRate(arrayBuffer) || FALLBACK_RATE);
  let audio;
  try {
    audio = await decoder.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error(`Could not decode "${file.name}" as audio.`);
  }
  if (audio.duration > maxSeconds) {
    throw new Error(`"${file.name}" is ${Math.ceil(audio.duration)} s long; the limit here is ${maxSeconds} s.`);
  }

  const samples = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < samples.length; i++) samples[i] += channel[i] / audio.numberOfChannels;
  }
  return { name: file.name, fingerprint: id, sampleRate: audio.sampleRate, frames: samples.length, samples };
}

export function encodeWav(samples, sampleRate) {
  const channels = 2;
  const frameBytes = channels * 2;
  const dataBytes = samples.length * frameBytes;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const pcm = Math.round(s < 0 ? s * 0x8000 : s * 0x7fff);
    view.setInt16(44 + i * frameBytes, pcm, true);
    view.setInt16(46 + i * frameBytes, pcm, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
