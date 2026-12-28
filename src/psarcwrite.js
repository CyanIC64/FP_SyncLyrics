/* A new .psarc with some files replaced or added; every other file is copied as it is, without unpacking it. */
import { ARC_IV, ARC_KEY, cfbDecrypt } from "./psarc.js";

export const squeeze = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
const enc = new TextEncoder(), BLOCK = 65536, ENTRY = 30;

/* the list of files is locked in steps of 16 bytes, each with the one before it: a step undone is the same step done */
function lock(plain) {
  const out = new Uint8Array(plain.length); let last = ARC_IV;
  for (let i = 0; i < plain.length; i += 16) { last = cfbDecrypt(ARC_KEY, last, plain.subarray(i, i + 16)); out.set(last, i); }
  return out;
}

const TURN = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21], SINE = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
export function md5(bytes) {
  const n = bytes.length, b = new Uint8Array(((n + 8) >> 6) * 64 + 64), dv = new DataView(b.buffer), h = Uint32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476);
  b.set(bytes); b[n] = 128; dv.setUint32(b.length - 8, n << 3, true); dv.setUint32(b.length - 4, n >>> 29, true);
  for (let at = 0; at < b.length; at += 64) {
    let [A, B, C, D] = h;
    for (let i = 0; i < 64; i++) {
      const r = i >> 4, f = r === 0 ? (B & C) | (~B & D) : r === 1 ? (D & B) | (~D & C) : r === 2 ? B ^ C ^ D : C ^ (B | ~D), g = [i, 5 * i + 1, 3 * i + 5, 7 * i][r] & 15;
      const x = (A + f + SINE[i] + dv.getUint32(at + 4 * g, true)) | 0, s = TURN[4 * r + (i & 3)];
      A = D; D = C; C = B; B = (B + ((x << s) | (x >>> (32 - s)))) | 0;
    }
    h[0] += A; h[1] += B; h[2] += C; h[3] += D;
  }
  return new Uint8Array(h.buffer);
}

/** updates: Map of path -> bytes */
export async function replaceInPsarc(arc, updates) {
  if (arc.compression !== "zlib" || arc.blockSize !== BLOCK) throw new Error("This .psarc is packed in a way that this page cannot write.");
  const names = await arc.names();
  if (names.length !== arc.tocEntries - 1) throw new Error("The list of files in this .psarc is damaged.");
  const raw = arc.bytes.subarray(32, arc.tocLength), list = arc.archiveFlags === 4 ? cfbDecrypt(ARC_KEY, ARC_IV, raw) : raw;
  const files = [], digest = (i) => list.subarray(i * ENTRY, i * ENTRY + 16);
  const copy = (i) => {
    const e = arc.entries[i], sizes = arc.blockSizes.slice(e.zIndex, e.zIndex + Math.ceil(e.length / BLOCK));
    const packed = sizes.reduce((n, s) => n + (s || BLOCK), 0);
    files.push({ digest: digest(i), length: e.length, sizes, data: [arc.bytes.subarray(e.offset, e.offset + packed)] });
  };
  const put = async (id, bytes) => {
    const f = { digest: id, length: bytes.length, sizes: [], data: [] };
    for (let at = 0; at < bytes.length; at += BLOCK) {
      const part = bytes.subarray(at, at + BLOCK), z = await squeeze(part), smaller = z.length < part.length;
      f.data.push(smaller ? z : part); f.sizes.push(smaller ? z.length : part.length === BLOCK ? 0 : part.length);     // 0: a full block as it is
    }
    files.push(f);
  };
  const added = [...updates.keys()].filter((n) => !names.includes(n));
  if (added.length) await put(digest(0), enc.encode([...names, ...added].join("\n"))); else copy(0);
  for (const [i, n] of names.entries()) if (updates.has(n)) await put(digest(i + 1), updates.get(n)); else copy(i + 1);
  for (const n of added) await put(md5(enc.encode(n)), updates.get(n));

  const blocks = files.reduce((n, f) => n + f.sizes.length, 0), toc = new Uint8Array(files.length * ENTRY + blocks * 2), t = new DataView(toc.buffer), start = 32 + toc.length;
  const total = files.reduce((n, f) => n + f.data.reduce((m, d) => m + d.length, 0), start), out = new Uint8Array(total), o = new DataView(out.buffer);
  const wide = (p, v) => { t.setUint8(p, Math.floor(v / 2 ** 32)); t.setUint32(p + 1, v >>> 0); };
  let at = start, block = 0;
  files.forEach((f, i) => {
    const p = i * ENTRY; toc.set(f.digest, p); t.setUint32(p + 16, block); wide(p + 20, f.length); wide(p + 25, at);
    for (const s of f.sizes) t.setUint16(files.length * ENTRY + 2 * block++, s);
    for (const d of f.data) { out.set(d, at); at += d.length; }
  });
  out.set(arc.bytes.subarray(0, 32)); o.setUint32(12, start); o.setUint32(20, files.length);
  out.set(arc.archiveFlags === 4 ? lock(toc) : toc, 32);
  return out;
}
