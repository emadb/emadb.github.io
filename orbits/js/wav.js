// 24-bit stereo WAV, encoded a piece at a time: long drones are too big to
// hold as one array, and their slow fades deserve the extra bits.

const CHANNELS = 2;
const BYTES = 3;

export function wavHeader(frames, sampleRate) {
  const dataBytes = frames * CHANNELS * BYTES;
  const buffer = new ArrayBuffer(44);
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
  view.setUint16(22, CHANNELS, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * CHANNELS * BYTES, true);
  view.setUint16(32, CHANNELS * BYTES, true);
  view.setUint16(34, 8 * BYTES, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  return buffer;
}

export function encodeFrames(left, right) {
  const bytes = new Uint8Array(left.length * CHANNELS * BYTES);
  let at = 0;
  for (let i = 0; i < left.length; i++) {
    for (const v of [left[i], right[i]]) {
      const s = Math.round(Math.max(-1, Math.min(1, v)) * 0x7fffff);
      bytes[at++] = s & 0xff;
      bytes[at++] = (s >> 8) & 0xff;
      bytes[at++] = (s >> 16) & 0xff;
    }
  }
  return bytes.buffer;
}
