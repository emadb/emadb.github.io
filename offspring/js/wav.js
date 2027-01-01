// Decoding through the browser, and a hand-rolled 24-bit PCM WAV encoder.
// Mono stays mono and stereo stays stereo, in and out.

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

export async function decodeAudioFile(file, maxSeconds) {
  const arrayBuffer = await file.arrayBuffer();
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

  if (!audio.length) throw new Error(`"${file.name}" contains no audio.`);

  const channels = [];
  for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) {
    channels.push(Float32Array.from(audio.getChannelData(c)));
  }
  return { name: file.name, sampleRate: audio.sampleRate, frames: audio.length, channels };
}

export function encodeWav(channels, sampleRate) {
  const frames = channels[0].length;
  const frameBytes = channels.length * 3;
  const dataBytes = frames * frameBytes;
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
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, 24, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);

  channels.forEach((samples, c) => {
    for (let i = 0; i < frames; i++) {
      const v = Math.round(Math.max(-1, Math.min(1, samples[i])) * 0x7fffff);
      const at = 44 + i * frameBytes + c * 3;
      view.setInt16(at, v & 0xffff, true);
      view.setInt8(at + 2, v >> 16);
    }
  });
  return new Blob([buffer], { type: "audio/wav" });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
