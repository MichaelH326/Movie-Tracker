// A small QR code encoder: text in, SVG path out. Byte mode, error correction level M, versions 1 to 10 (up to 213 bytes),
// which is plenty for a link.

const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];  // error correction codewords per block, by version
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

const mul = (x, y) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) z = (z << 1) ^ ((z >>> 7) * 0x11d) ^ (((y >>> i) & 1) * x);
  return z & 0xff;
};
function generator(degree) {
  const g = Array(degree).fill(0);
  g[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) g[j] = mul(g[j], root) ^ (g[j + 1] || 0);
    root = mul(root, 2);
  }
  return g;
}
function remainder(data, gen) {
  const out = gen.map(() => 0);
  for (const b of data) {
    const f = b ^ out.shift();
    out.push(0);
    gen.forEach((g, i) => { out[i] ^= mul(g, f); });
  }
  return out;
}

/** Codewords a version holds, data and error correction together. */
function capacity(v) {
  let bits = (16 * v + 128) * v + 64;
  if (v >= 2) { const n = Math.floor(v / 7) + 2; bits -= (25 * n - 10) * n - 55; if (v >= 7) bits -= 36; }
  return bits >> 3;
}

/** The code as rows of booleans, true for dark. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  const room = (n) => capacity(n) - ECC[n] * BLOCKS[n];
  while (v <= 10 && bytes.length * 8 + 4 + (v < 10 ? 8 : 16) > room(v) * 8) v++;
  if (v > 10) throw new Error('Too long for a QR code');

  // Data: mode, length, bytes, terminator, padding
  let bits = '0100' + bytes.length.toString(2).padStart(v < 10 ? 8 : 16, '0') + bytes.map((b) => b.toString(2).padStart(8, '0')).join('');
  bits += '0'.repeat(Math.min(4, room(v) * 8 - bits.length));
  bits += '0'.repeat((8 - (bits.length % 8)) % 8);
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < room(v); pad ^= 0xec ^ 0x11) data.push(pad);

  // Error correction per block, then everything interleaved
  const short = Math.floor(capacity(v) / BLOCKS[v]) - ECC[v], longer = capacity(v) % BLOCKS[v];
  const gen = generator(ECC[v]);
  const blocks = [];
  for (let i = 0, at = 0; i < BLOCKS[v]; i++) {
    const d = data.slice(at, (at += short + (i >= BLOCKS[v] - longer ? 1 : 0)));
    blocks.push({ d, e: remainder(d, gen) });
  }
  const words = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.d.length) words.push(b.d[i]);
  for (let i = 0; i < ECC[v]; i++) for (const b of blocks) words.push(b.e[i]);

  // Fixed patterns
  const size = v * 4 + 17;
  const m = Array.from({ length: size }, () => Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = Boolean(dark); fixed[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  }
  if (v > 1) {
    const n = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    const pos = [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - (n - 2 - i) * step)];
    pos.forEach((cx, i) => pos.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }));
  }
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const info = (v << 12) | r;
    for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3), on = (info >>> i) & 1; set(a, b, on); set(b, a, on); }
  }
  const format = (mask) => {
    let r = mask; // level M is 00
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const f = ((mask << 10) | r) ^ 0x5412, on = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, on(i));
    set(8, 7, on(6)); set(8, 8, on(7)); set(7, 8, on(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, on(i));
    set(8, size - 8, 1);
  };
  format(0);

  // Data, in the zigzag from the bottom right
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - k : k;
      if (!fixed[y][x] && i < words.length * 8) { m[y][x] = Boolean((words[i >> 3] >>> (7 - (i & 7))) & 1); i++; }
    }
  }

  // The mask that leaves the fewest confusing patterns
  const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
  const flip = (mask) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) m[y][x] = !m[y][x]; };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask); format(mask);
    const p = penalty(m);
    if (p < least) { least = p; best = mask; }
    flip(mask);
  }
  flip(best); format(best);
  return m;
}

function penalty(m) {
  const size = m.length;
  let p = 0, dark = 0;
  const lines = [...m, ...m.map((_, x) => m.map((row) => row[x]))].map((l) => l.map((d) => (d ? '1' : '0')).join(''));
  for (const l of lines) {
    for (const run of l.match(/0{5,}|1{5,}/g) || []) p += run.length - 2;
    for (let i = 0; i + 11 <= size; i++) { const s = l.slice(i, i + 11); if (s === '10111010000' || s === '00001011101') p += 40; }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (m[y][x]) dark++;
    if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

/** An <svg>: dark on white in either theme, since cameras expect that. */
export function qrSvg(text, label) {
  const m = qrMatrix(text), size = m.length + 8; // the white border is part of the standard
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${size} ${size}`, class: 'qr', role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' })) svg.setAttribute(k, v);
  const bg = document.createElementNS(ns, 'rect');
  for (const [k, v] of Object.entries({ width: size, height: size, fill: '#fff' })) bg.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join(''));
  svg.append(bg, path);
  return svg;
}
