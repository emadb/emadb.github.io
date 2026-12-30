// In-place iterative radix-2 FFT. Tables are built once per size and shared,
// since an analysis run performs tens of thousands of same-sized transforms.

const tables = new Map();

function getTables(size) {
  let t = tables.get(size);
  if (t) return t;
  const bits = Math.log2(size);
  if (!Number.isInteger(bits)) throw new Error(`FFT size must be a power of two, got ${size}`);
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = Math.sin((2 * Math.PI * i) / size);
  }
  const reversed = new Uint32Array(size);
  for (let i = 1; i < size; i++) {
    reversed[i] = (reversed[i >> 1] >> 1) | (i & 1 ? size >> 1 : 0);
  }
  t = { cos, sin, reversed };
  tables.set(size, t);
  return t;
}

export function fft(re, im) {
  const size = re.length;
  const { cos, sin, reversed } = getTables(size);
  for (let i = 0; i < size; i++) {
    const j = reversed[i];
    if (j > i) {
      const r = re[i]; re[i] = re[j]; re[j] = r;
      const m = im[i]; im[i] = im[j]; im[j] = m;
    }
  }
  for (let half = 1; half < size; half *= 2) {
    const step = size / (2 * half);
    for (let start = 0; start < size; start += 2 * half) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step];
        const s = sin[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * c + im[b] * s;
        const ti = im[b] * c - re[b] * s;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}
