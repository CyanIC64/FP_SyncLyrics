/* A new zip with some files replaced or added; every other file is copied as it is, without unpacking it. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const deflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());

export async function replaceInZip(src, updates) {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength), files = [];
  let end = src.length - 22; while (end >= 0 && dv.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the pack is not a zip file");
  let p = dv.getUint32(end + 16, true);
  for (let n = dv.getUint16(end + 10, true); n > 0; n--) {
    const u16 = (o) => dv.getUint16(p + o, true), u32 = (o) => dv.getUint32(p + o, true);
    const nl = u16(28), raw = src.subarray(p + 46, p + 46 + nl), at = u32(42), packed = u32(20);
    if (!Object.hasOwn(updates, new TextDecoder().decode(raw))) {
      const from = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true);
      files.push({ name: raw, flags: u16(8) & ~8, method: u16(10), time: u32(12), crc: u32(16), packed, size: u32(24), attr: u32(38), data: src.subarray(from, from + packed) });
    }
    p += 46 + nl + u16(30) + u16(32);
  }
  const d = new Date(), time = (((d.getFullYear() - 1980) << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
  for (const [name, data] of Object.entries(updates)) {
    const z = await deflate(data);
    files.push({ name: new TextEncoder().encode(name), flags: 0x800, method: 8, time, crc: crc32(data), packed: z.length, size: data.length, attr: 0, data: z });
  }
  const total = files.reduce((n, f) => n + 76 + 2 * f.name.length + f.data.length, 22), out = new Uint8Array(total), o = new DataView(out.buffer);
  let at = 0;
  const common = (f, q) => { o.setUint16(q, 20, true); o.setUint16(q + 2, f.flags, true); o.setUint16(q + 4, f.method, true); o.setUint32(q + 6, f.time, true); o.setUint32(q + 10, f.crc, true); o.setUint32(q + 14, f.packed, true); o.setUint32(q + 18, f.size, true); o.setUint16(q + 22, f.name.length, true); };
  for (const f of files) { f.at = at; o.setUint32(at, 0x04034b50, true); common(f, at + 4); out.set(f.name, at + 30); out.set(f.data, at + 30 + f.name.length); at += 30 + f.name.length + f.data.length; }
  const dir = at;
  for (const f of files) { o.setUint32(at, 0x02014b50, true); o.setUint16(at + 4, 20, true); common(f, at + 6); o.setUint32(at + 38, f.attr, true); o.setUint32(at + 42, f.at, true); out.set(f.name, at + 46); at += 46 + f.name.length; }
  o.setUint32(at, 0x06054b50, true); o.setUint16(at + 8, files.length, true); o.setUint16(at + 10, files.length, true); o.setUint32(at + 12, at - dir, true); o.setUint32(at + 16, dir, true);
  return out;
}
