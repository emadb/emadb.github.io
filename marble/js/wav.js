// A hand-rolled 24-bit PCM WAV encoder.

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
