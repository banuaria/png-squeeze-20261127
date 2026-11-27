// png-squeeze: rewrites every /input/<id>/image.png as the smallest lossless PNG it can find, at /output/<id>/image.png.
// Node built-in modules only. Deterministic: every budget counts work, nothing reads the clock.
//
// Version 1: colour-type reduction (palette + tRNS, grey, grey + alpha, RGB, tRNS colour key), a few filter
// strategies per form, each weighed by zlib at level 9, the smallest written.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- PNG container

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(bytes, start, end) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = p > a ? p - a : a - p;
  const pb = p > b ? p - b : b - p;
  const pc = p > c ? p - c : c - p;
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Reads a PNG (8-bit, non-interlaced, any of the five colour types) into {width, height, rgba}. */
function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let width = 0;
  let height = 0;
  let ct = -1;
  let palette = null;
  let trns = null;
  const idat = [];
  while (at + 12 <= bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (type === 'IHDR') {
      width = view.getUint32(16);
      height = view.getUint32(20);
      ct = data[9];
      if (data[8] !== 8 || data[12] !== 0 || !(ct in CHANNELS)) throw new Error('unsupported PNG');
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const bpp = CHANNELS[ct];
  const stride = width * bpp;
  const raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat));
  if (raw.length !== height * (stride + 1)) throw new Error('bad IDAT length');
  const s = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    const p = o - stride;
    if (ft === 0) s.set(raw.subarray(src, src + stride), o);
    else if (ft === 1) for (let i = 0; i < stride; i++) s[o + i] = raw[src + i] + (i >= bpp ? s[o + i - bpp] : 0);
    else if (ft === 2) for (let i = 0; i < stride; i++) s[o + i] = raw[src + i] + (y > 0 ? s[p + i] : 0);
    else if (ft === 3) for (let i = 0; i < stride; i++) s[o + i] = raw[src + i] + (((i >= bpp ? s[o + i - bpp] : 0) + (y > 0 ? s[p + i] : 0)) >> 1);
    else if (ft === 4)
      for (let i = 0; i < stride; i++) s[o + i] = raw[src + i] + paeth(i >= bpp ? s[o + i - bpp] : 0, y > 0 ? s[p + i] : 0, y > 0 && i >= bpp ? s[p + i - bpp] : 0);
    else throw new Error('bad filter');
  }
  const n = width * height;
  if (ct === 6) return { width, height, rgba: s };
  const rgba = new Uint8Array(n * 4);
  if (ct === 2) {
    const key = trns === null ? -1 : (trns[1] << 16) | (trns[3] << 8) | trns[5];
    for (let i = 0, q = 0, d = 0; i < n; i++, q += 3, d += 4) {
      rgba[d] = s[q];
      rgba[d + 1] = s[q + 1];
      rgba[d + 2] = s[q + 2];
      rgba[d + 3] = ((s[q] << 16) | (s[q + 1] << 8) | s[q + 2]) === key ? 0 : 255;
    }
  } else if (ct === 0) {
    const key = trns === null ? -1 : trns[1];
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = s[i];
      rgba[d + 3] = s[i] === key ? 0 : 255;
    }
  } else if (ct === 4) {
    for (let i = 0, q = 0, d = 0; i < n; i++, q += 2, d += 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = s[q];
      rgba[d + 3] = s[q + 1];
    }
  } else {
    const entries = palette.length / 3;
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const e = s[i];
      if (e >= entries) throw new Error('bad palette index');
      rgba[d] = palette[e * 3];
      rgba[d + 1] = palette[e * 3 + 1];
      rgba[d + 2] = palette[e * 3 + 2];
      rgba[d + 3] = trns !== null && e < trns.length ? trns[e] : 255;
    }
  }
  return { width, height, rgba };
}

function pngOf(chunks) {
  let size = 8;
  for (const [, data] of chunks) size += 12 + data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let at = 8;
  for (const [type, data] of chunks) {
    view.setUint32(at, data.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
    out.set(data, at + 8);
    view.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}

function pngOfForm(width, height, form, idat) {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = form.colourType;
  const chunks = [['IHDR', ihdr]];
  if (form.plte !== null) chunks.push(['PLTE', form.plte]);
  if (form.trns !== null) chunks.push(['tRNS', form.trns]);
  chunks.push(['IDAT', idat]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}

// ---------------------------------------------------------------- forms (colour types)

/** What the image holds: opaque, grey, its colours when at most 256, and a single transparent colour key if any. */
function analyse(rgba) {
  const n = rgba.length >>> 2;
  let opaque = true;
  let grey = true;
  const counts = new Map();
  let many = false;
  for (let d = 0; d < n * 4; d += 4) {
    const r = rgba[d];
    const g = rgba[d + 1];
    const b = rgba[d + 2];
    const a = rgba[d + 3];
    if (a !== 255) opaque = false;
    if (r !== g || r !== b) grey = false;
    if (!many) {
      const c = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
      const k = counts.get(c);
      if (k === undefined) {
        if (counts.size === 256) many = true;
        else counts.set(c, 1);
      } else counts.set(c, k + 1);
    }
  }
  const colours = many ? null : [...counts.entries()].map(([word, count]) => ({ word, count, r: word >>> 24, g: (word >>> 16) & 255, b: (word >>> 8) & 255, a: word & 255 }));
  return { opaque, grey, colours };
}

/** The one fully transparent value the image may key by tRNS instead of an alpha channel, or -1. */
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return -1;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return -1;
  }
  if (key === -1) return -1;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return -1;
  }
  return key;
}

function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = CHANNELS[ct];
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    out[s] = rgba[d];
    if (ct === 4) out[s + 1] = rgba[d + 3];
    else if (ct === 2) {
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

/** A palette form with its entries in `order` (transparent entries first so tRNS stays short). */
function paletteForm(rgba, colours, order) {
  const lum = (c) => 299 * c.r + 587 * c.g + 114 * c.b;
  const entries = [...colours].sort((x, y) => {
    const ta = x.a === 255 ? 1 : 0;
    const tb = y.a === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.a !== y.a) return x.a - y.a;
    if (order === 'luminance') return lum(x) - lum(y) || x.word - y.word;
    return y.count - x.count || x.word - y.word;
  });
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.r;
    plte[i * 3 + 1] = c.g;
    plte[i * 3 + 2] = c.b;
    if (c.a !== 255) transparent = i + 1;
  });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.a);
  const n = rgba.length >>> 2;
  const indices = new Uint8Array(n);
  let last = -1;
  let lastIdx = 0;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    const c = ((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]) >>> 0;
    if (c !== last) {
      last = c;
      lastIdx = index.get(c);
    }
    indices[i] = lastIdx;
  }
  return { colourType: 3, bpp: 1, samples: indices, plte, trns, name: 'palette/' + order };
}

/** The forms worth trying for an image. */
function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) {
    forms.push(paletteForm(rgba, colours, 'count'));
    forms.push(paletteForm(rgba, colours, 'luminance'));
    if (!grey) return forms;
  }
  const key = opaque ? -1 : transparentKey(rgba, grey);
  let ct;
  let trns = null;
  if (grey) {
    ct = opaque || key !== -1 ? 0 : 4;
    if (key !== -1) trns = Uint8Array.of(0, key);
  } else {
    ct = opaque || key !== -1 ? 2 : 6;
    if (key !== -1) trns = Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff);
  }
  forms.push({ colourType: ct, bpp: CHANNELS[ct], samples: samplesOf(rgba, ct), plte: null, trns, name: 'ct' + ct });
  return forms;
}

// ---------------------------------------------------------------- filters

function filterRow(type, s, o, stride, bpp, out, at) {
  const p = o - stride;
  const top = o === 0;
  if (type === 0) {
    for (let i = 0; i < stride; i++) out[at + i] = s[o + i];
  } else if (type === 1) {
    for (let i = 0; i < bpp; i++) out[at + i] = s[o + i];
    for (let i = bpp; i < stride; i++) out[at + i] = s[o + i] - s[o + i - bpp];
  } else if (type === 2) {
    if (top) for (let i = 0; i < stride; i++) out[at + i] = s[o + i];
    else for (let i = 0; i < stride; i++) out[at + i] = s[o + i] - s[p + i];
  } else if (type === 3) {
    for (let i = 0; i < stride; i++) out[at + i] = s[o + i] - (((i >= bpp ? s[o + i - bpp] : 0) + (top ? 0 : s[p + i])) >> 1);
  } else {
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? s[o + i - bpp] : 0;
      const b = top ? 0 : s[p + i];
      const c = !top && i >= bpp ? s[p + i - bpp] : 0;
      out[at + i] = s[o + i] - paeth(a, b, c);
    }
  }
}

/** Filtered data: `choice` is a fixed type 0..4 or a heuristic ('minsum', 'entropy'). */
function filtered(form, width, height, choice) {
  const { samples, bpp } = form;
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = new Uint8Array(stride);
  const hist = new Int32Array(256);
  for (let y = 0; y < height; y++) {
    const o = y * stride;
    const at = y * (stride + 1);
    let type = choice;
    if (typeof choice !== 'number') {
      let best = Infinity;
      type = 0;
      for (let t = 0; t < 5; t++) {
        filterRow(t, samples, o, stride, bpp, trial, 0);
        let cost = 0;
        if (choice === 'minsum') {
          for (let i = 0; i < stride; i++) {
            const v = trial[i];
            cost += v < 128 ? v : 256 - v;
          }
        } else {
          hist.fill(0);
          for (let i = 0; i < stride; i++) hist[trial[i]]++;
          for (let v = 0; v < 256; v++) if (hist[v] > 0) cost -= hist[v] * Math.log2(hist[v] / stride);
        }
        if (cost < best) {
          best = cost;
          type = t;
        }
      }
    }
    raw[at] = type;
    filterRow(type, samples, o, stride, bpp, raw, at + 1);
  }
  return raw;
}

// ---------------------------------------------------------------- one image

const ZLIB9 = { level: 9, memLevel: 9 };

function squeeze(bytes) {
  const { width, height, rgba } = decodePng(bytes);
  let best = null;
  for (const form of formsOf(rgba)) {
    const extra = (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
    const choices = form.colourType === 3 ? [0, 'minsum', 'entropy'] : [0, 1, 2, 3, 4, 'minsum', 'entropy'];
    for (const choice of choices) {
      const raw = filtered(form, width, height, choice);
      const z = deflateSync(raw, ZLIB9);
      const size = z.length + extra;
      if (best === null || size < best.size) best = { form, choice, z: new Uint8Array(z.buffer, z.byteOffset, z.length), size };
    }
  }
  const png = pngOfForm(width, height, best.form, best.z);
  // The answer must decode to the very same pixels: check it before it is written.
  const back = decodePng(png);
  if (back.width !== width || back.height !== height || back.rgba.length !== rgba.length) throw new Error('self-check: size');
  for (let i = 0; i < rgba.length; i++) if (back.rgba[i] !== rgba[i]) throw new Error('self-check: pixel');
  return png;
}

for (const id of readdirSync(I).sort()) {
  const src = join(I, id, 'image.png');
  mkdirSync(join(O, id), { recursive: true });
  const dst = join(O, id, 'image.png');
  try {
    const input = new Uint8Array(readFileSync(src));
    const png = squeeze(input);
    writeFileSync(dst, png.length < input.length ? png : input);
  } catch (err) {
    // Never leave an instance unanswered: the stored PNG is a valid (pointless) answer.
    console.error(id + ': ' + String(err && err.message));
    copyFileSync(src, dst);
  }
}
