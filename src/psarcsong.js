/* A song in a .psarc (CDLC): its sound, beats and lyrics as the page wants them, and a new .psarc with other lyrics.
   Only the lyrics change, and what registers them when the song had none; every other file is copied as it is. */
import { Psarc } from "./psarc.js";
import { drawLetters } from "./lettering.js";
import { replaceInPsarc, squeeze } from "./psarcwrite.js";
import "./vendor/ww2ogg.bundle.js";
import LETTERS from "./letters.bin";

const LEAD = 0.1;                       // a syllable is shown this long before its time in the file, so it is written this much later than it is sung
const RECORD = 60, WORD = 48, SYMBOL = 44, OWN_SHEET = "assets\\ui\\lyrics\\lyrics.dds";
const NO_PICTURE = new Set("\uffffİĺẐ‒‟‵‾₤ⒸⓇ");      // listed among the usual letters, but not drawn
const dec = new TextDecoder("utf-8", { ignoreBOM: true }), enc = new TextEncoder(), r3 = (x) => Math.round(x * 1000) / 1000;
function text(b) {
  const z = b.indexOf(0), s = z < 0 ? b : b.subarray(0, z), utf8 = new TextDecoder("utf-8", { fatal: true });
  for (let cut = 0; cut < (s.length > WORD - 2 ? 4 : 1); cut++) try { return utf8.decode(s.subarray(0, s.length - cut)); } catch (e) { /* a full field may end inside a letter */ }
  return new TextDecoder("latin1").decode(s);
}
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const ints = (...v) => new Uint8Array(Int32Array.from(v).buffer);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/* ── one part of the song (.sng): locked and packed ────────────────────── */
const KEYS = { generic: "CB648DF3D12A16BF71701414E69619EC171CCA5D2A142E3E59DE7ADDA18A3A30", macos: "9821330E34B91F70D0A48CBD625993126970CEA09192C0E6CDA676CC9838289D" };
async function turn(way, bytes, iv, folder) {
  if (!globalThis.crypto?.subtle) throw new Error("A .psarc can only be opened when this page is served over https.");
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(KEYS[folder].match(/../g), (x) => parseInt(x, 16)), "AES-CTR", false, [way]);
  return new Uint8Array(await crypto.subtle[way]({ name: "AES-CTR", counter: iv, length: 128 }, key, bytes));
}
const unlock = async (data, folder) => { const b = await turn("decrypt", data.slice(24), data.slice(8, 24), folder); return { b, size: new DataView(b.buffer).getUint32(0, true) }; };
/* Unpacks zlib data and says where it ends. The browser's own unpacker refuses data with anything behind it, and some
   programs leave thousands of zeros there. */
const REACH = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
function unpack(b, size) {
  const bad = () => { throw new Error("A part of this .psarc is damaged."); }, out = new Uint8Array(size); let at = 2, hold = 0, have = 0, n = 0, last = 0;
  if ((b[0] & 15) !== 8 || ((b[0] << 8) | b[1]) % 31) bad();
  const bits = (k) => { while (have < k) { if (at >= b.length) bad(); hold |= b[at++] << have; have += 8; } const v = hold & ((1 << k) - 1); hold >>>= k; have -= k; return v; };
  const book = (sizes) => { const count = new Uint16Array(16), next = new Uint16Array(16), list = new Uint16Array(sizes.length); for (const s of sizes) count[s]++; count[0] = 0; for (let i = 1; i < 16; i++) next[i] = next[i - 1] + count[i - 1]; sizes.forEach((s, i) => { if (s) list[next[s]++] = i; }); return { count, list }; };
  const read = ({ count, list }) => { let code = 0, first = 0, from = 0; for (let l = 1; l < 16; l++) { code |= bits(1); if (code - first < count[l]) return list[from + code - first]; from += count[l]; first = (first + count[l]) << 1; code <<= 1; } return bad(); };
  while (!last) {
    last = bits(1); const kind = bits(2);
    if (kind === 0) { hold = have = 0; const len = b[at] | (b[at + 1] << 8); at += 4; if (at + len > b.length || n + len > size) bad(); out.set(b.subarray(at, at + len), n); at += len; n += len; continue; }
    let codes, far;
    if (kind === 1) { codes = book(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))); far = book(Array(30).fill(5)); }
    else if (kind === 2) {
      const a = bits(5) + 257, d = bits(5) + 1, c = bits(4) + 4, order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15], first = Array(19).fill(0), all = [];
      for (let i = 0; i < c; i++) first[order[i]] = bits(3);
      for (const h = book(first); all.length < a + d;) { const s = read(h); if (s < 16) all.push(s); else { const [v, k] = s === 16 ? [all.at(-1), 3 + bits(2)] : [0, s === 17 ? 3 + bits(3) : 11 + bits(7)]; for (let i = 0; i < k; i++) all.push(v); } }
      codes = book(all.slice(0, a)); far = book(all.slice(a, a + d));
    } else bad();
    for (let s; (s = read(codes)) !== 256;) {
      if (s < 256) { if (n >= size) bad(); out[n++] = s; continue; }
      const i = s - 257, len = REACH[i] + (i < 8 || i === 28 ? 0 : bits((i >> 2) - 1)), f = read(far), back = f < 4 ? f + 1 : ((2 + (f & 1)) << ((f >> 1) - 1)) + 1 + bits((f >> 1) - 1);
      if (!len || back > n || n + len > size) bad();
      for (let k = 0; k < len; k++, n++) out[n] = out[n - back];
    }
  }
  let x = 1, y = 0; for (const v of out) { x = (x + v) % 65521; y = (y + x) % 65521; }
  if (n !== size || new DataView(b.buffer, b.byteOffset).getUint32(at) !== ((y << 16) | x) >>> 0) bad();
  return { out, end: at + 4 };
}
async function openPart(data, folder) { const { b, size } = await unlock(data, folder); return unpack(b.subarray(4), size).out; }
async function sealPart(body, folder) {
  const iv = new Uint8Array(16), locked = await turn("encrypt", join(ints(body.length), await squeeze(body)), iv, folder);
  return join(ints(0x4a, 3), iv, locked, new Uint8Array(56));
}
/* Official DLC is signed: 56 bytes right behind the packed data of every part. Programs that make custom songs write zeros
   there, or nothing. One signed part is enough to refuse the file, also when another program has packed it again. */
async function signed(data, folder) {
  if (data.length < 96 || data.subarray(-56).every((x) => !x)) return false;
  const { b, size } = await unlock(data, folder);
  try { return unpack(b.subarray(4), size).end === b.length - 60; } catch (e) { return false; }
}

/* ── the lyrics part ───────────────────────────────────────────────────── */
function readVocals(body) {
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength), n = body.length > 20 && body.subarray(0, 16).every((x) => !x) ? v.getUint32(16, true) : -1;
  if (n < 0 || body.length < 20 + n * RECORD) throw new Error("The lyrics in this .psarc cannot be read.");
  const words = []; let p = 20, letters = null;
  for (let i = 0; i < n; i++, p += RECORD) words.push({ time: r3(v.getFloat32(p, true)), length: r3(v.getFloat32(p + 8, true)), word: text(body.subarray(p + 12, p + RECORD)) });
  if (n) {
    const from = p; p += 4 + 32 * v.getInt32(p, true);
    const sheet = v.getInt32(p, true) ? text(body.subarray(p + 4, p + 132)) : ""; p += 4 + 144 * v.getInt32(p, true);
    const has = new Set(), count = v.getInt32(p, true); p += 4;
    for (let i = 0; i < count; i++, p += SYMBOL) has.add(text(body.subarray(p, p + 12)));
    letters = { raw: body.slice(from, p), sheet, has: sheet === OWN_SHEET ? new Set([...has].filter((c) => !NO_PICTURE.has(c))) : has };
  }
  return { words, letters, rest: body.slice(p) };
}
const field = (s, size) => { const out = new Uint8Array(size); out.set(enc.encode(s).subarray(0, size)); return out; };
/* the usual letters */
const usual = () => {
  const head = (id) => ints(id, 0, 0, 0, 0, 0, 0, 2), has = new Set();
  for (let p = 4; p < LETTERS.length; p += SYMBOL) has.add(text(LETTERS.subarray(p, p + 12)));
  return { raw: join(ints(2), head(0), head(1), ints(1), field(OWN_SHEET, 128), ints(27, 0, 1024, 512), LETTERS), sheet: OWN_SHEET, has: new Set([...has].filter((c) => !NO_PICTURE.has(c))) };
};
const ownLetters = (d, sheet) => join(ints(1, 0, 0, 0, 0, 0, 0, 0, 2, 1), field(sheet, 128), ints(sheet.length, 0, d.width, d.height, d.symbols.length),
  ...d.symbols.map(([c, outer, inner]) => join(field(c, 12), new Uint8Array(Float32Array.from([...outer, ...inner]).buffer))));
/* nothing but lyrics: nine empty lists, and the song's numbers left at zero (no capo: -1) */
const NOTHING = (() => { const b = new Uint8Array(36 + 41 + 32 + 6 + 4 + 12); b[36 + 40] = 255; return b; })();
function fit(word) {                                                      // cut between letters, and the mark at its end stays
  if (enc.encode(word).length < WORD) return word;
  const mark = /[-+]$/.test(word) ? word.slice(-1) : ""; let out = "";
  for (const c of word.slice(0, word.length - mark.length)) { if (enc.encode(out + c + mark).length >= WORD) break; out += c; }
  return out + mark;
}
function writeVocals(words, letters, rest) {
  const list = new Uint8Array(words.length * RECORD), v = new DataView(list.buffer);
  words.forEach((w, i) => { const p = i * RECORD; v.setFloat32(p, w.time, true); v.setInt32(p + 4, 254, true); v.setFloat32(p + 8, w.length, true); list.set(enc.encode(w.word), p + 12); });
  return join(new Uint8Array(16), ints(words.length), list, letters, rest);
}
/* without what only looks like missing letters: an accent apart from its letter, odd spaces, invisible marks */
function tidy(word, has) {
  if ([...word].every((c) => has.has(c))) return word;
  return [...word.normalize("NFC")].map((c) => (/\p{Zs}/u.test(c) ? " " : /[\p{Cc}\p{Cf}\u0300-\u036f]/u.test(c) ? "" : c)).join("");
}

/* ── the files that name a song's parts ────────────────────────────────── */
const change = (s, find, by, what) => { let n = 0; const out = s.replace(find, (...m) => { n++; return by(...m); }); if (n !== 1) throw new Error(`The ${what} of this .psarc has an unusual layout, so lyrics cannot be added to it.`); return out; };
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const entity = (part) => new RegExp(`[ \\t]*<entity\\b[^>]*>(?:(?!</entity>)[^])*?json-db:${quote(part)}"[^]*?</entity>[ \\t]*\\r?\\n?`, "i");
const setSheet = (xml, value) => change(xml, /(<property name="LyricArt">\s*<set value=")[^"]*(")/i, (_, a, b) => a + value + b, "list of parts");
const newId = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); };
const dashed = (id) => id.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");

/* the manifest of a lyrics part, and what the header file repeats of it */
function manifests(like, base, id) {
  const pick = (...names) => Object.fromEntries(names.filter((n) => like[n] !== undefined).map((n) => [n, like[n]]));
  const key = like.DLCKey ?? like.SongKey, rdv = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1, urn = `urn:database:json-db:${base}_vocals`;
  const head = { ...pick("AlbumArt"), ArrangementName: "Vocals", DLC: true, DLCKey: key, LeaderboardChallengeRating: 0, ManifestUrn: urn, MasterID_RDV: rdv, PersistentID: id, Shipping: true, SKU: like.SKU ?? "RS2", SongKey: like.SongKey ?? key };
  const full = { ...pick("AlbumArt"), ArrangementName: "Vocals", ArrangementSort: 0, ...pick("BlockAsset"), DLC: true, DLCKey: key, DynamicVisualDensity: Array(20).fill(2), FullName: `${key}_Vocals`,
    InputEvent: "Play_Tone_Standard_Mic", LeaderboardChallengeRating: 0, ManifestUrn: urn, MasterID_PS3: -1, MasterID_RDV: rdv, MasterID_XBox360: -1, PersistentID: id, ...pick("PreviewBankPath"), RelativeDifficulty: 0, Shipping: true,
    ...pick("ShowlightsXML"), SKU: head.SKU, SongAsset: `urn:application:musicgame-song:${base}_vocals`, ...pick("SongBank", "SongEvent"), SongKey: head.SongKey, SongXml: `urn:application:xml:${base}_vocals` };
  return { head, full: { Entries: { [id]: { Attributes: full } }, ModelName: "RSEnumerable_Song", IterationVersion: 2, InsertRoot: "Static.Songs.Entries" } };
}
/* the graph: some lines per file, all beginning with that file's own number */
const graph = (s) => { const by = new Map(); for (const l of s.replace(/^\ufeff/, "").split(/\r?\n/)) { const id = l.match(/^<urn:uuid:([^>]+)>/)?.[1]; if (id) by.set(id, [...(by.get(id) || []), l]); } return [...by.values()]; };
const addLines = (s, lines) => { const nl = s.includes("\r\n") ? "\r\n" : "\n"; return s + (/\n$/.test(s) ? "" : nl) + lines.join(nl) + (/\n$/.test(s) ? nl : ""); };
const fresh = (lines) => { const id = dashed(newId()), ll = newId().slice(0, 8); return lines.map((l) => l.replace(/^<urn:uuid:[^>]+>/, `<urn:uuid:${id}>`).replace(/(\/llid> ")[0-9a-f]{8}/i, `$1${ll}`)); };

/* ── the song ──────────────────────────────────────────────────────────── */
export async function openSong(bytes, name) {
  let arc, names;
  try { arc = new Psarc(bytes); names = await arc.names(); } catch (e) { throw new Error(`${name} is damaged or is not a .psarc file.`); }
  const parts = names.map((path) => ({ path, m: path.match(/^songs\/bin\/(generic|macos)\/(.+)_([a-z]+\d*)\.sng$/i) })).filter((p) => p.m).map(({ path, m }) => ({ path, folder: m[1].toLowerCase(), base: m[2], kind: m[3].toLowerCase() }));
  const rank = (k) => { const i = ["lead", "combo", "rhythm", "bass"].indexOf(k); return i < 0 ? 9 : i; };
  const charts = parts.filter((p) => !/vocals/.test(p.kind)).sort((a, b) => rank(a.kind) - rank(b.kind)), first = charts[0];
  for (const p of parts) if (await signed(await arc.read(p.path), p.folder)) throw new Error(`${name} is an unsupported file.`);
  if (!first) throw new Error(`${name} has no guitar or bass part for a PC or Mac, so there is no song in it to open.`);
  if (new Set(charts.map((p) => p.base.toLowerCase())).size > 1) throw new Error(`${name} holds more than one song. Open a file with a single song.`);
  const { base, folder } = first, file = (re) => names.find((n) => re.test(n)), read = async (n) => dec.decode(await arc.read(n));
  const manifestName = file(new RegExp(`^manifests/.*/${quote(base)}_${first.kind}\\.json$`, "i"));
  let like = {}; try { like = Object.values(JSON.parse((await read(manifestName)).replace(/^\ufeff/, "")).Entries)[0].Attributes || {}; } catch (e) { like = {}; }

  const part = parts.find((p) => p.kind === "vocals"), old = part ? readVocals(await openPart(await arc.read(part.path), part.folder)) : null;
  const lyrics = (old?.words || []).map((w) => ({ t: r3(Math.max(0, w.time - LEAD)), d: w.length, w: w.word }));
  const chart = await openPart(await arc.read(first.path), folder), cv = new DataView(chart.buffer, chart.byteOffset), beats = [];
  for (let i = 0, p = 4; i < cv.getInt32(0, true); i++, p += 16) beats.push({ time: r3(cv.getFloat32(p, true)), measure: cv.getInt32(p + 12, true) & 1 ? cv.getInt16(p + 4, true) : -1 });

  /* the sound: the longer of the song and its preview */
  const wems = names.map((n, i) => [arc.entries[i + 1].length, n]).filter(([, n]) => /\.wem$/i.test(n)).sort((a, b) => b[0] - a[0]);
  let ogg = null;
  async function sound() {
    if (ogg) return ogg;
    const wem = await arc.read(wems[0][1]);
    for (const books of ["aoTuV_603", "standard"]) try { return ogg = WW2OGG.convertWwiseRiffToOgg(wem, { codebooks: WW2OGG.getPackedCodebooks(books), sourceName: "song" }).ogg; } catch (e) { /* the other set, then give up */ }
    throw new Error(`The sound in ${name} is packed in a way that this page cannot read.`);
  }
  const files = { "lyrics.json": async () => enc.encode(JSON.stringify(lyrics)), "beats.json": async () => enc.encode(JSON.stringify({ beats })), ...(wems.length ? { "full.ogg": sound } : {}) };

  /* gives the new file's bytes, and the letters that will stay empty in it */
  async function write(tokens) {
    let letters = old?.letters || usual(), sheet = null, without = [];
    const lower = base.toLowerCase(), updates = new Map(), put = (n, s) => updates.set(n, typeof s === "string" ? enc.encode(s) : s);
    const words = tokens.map((t) => ({ time: r3(t.t + LEAD), length: r3(Math.max(0.03, t.d ?? 0.25)), word: fit(tidy(String(t.w), letters.has)) })).filter((w) => w.word);
    const used = new Set(words.flatMap((w) => [...w.word]));
    if ([...used].some((c) => !letters.has.has(c))) {                      // letters of its own
      sheet = letters.sheet !== OWN_SHEET && names.find((n) => n.toLowerCase() === letters.sheet.replace(/\\/g, "/").toLowerCase()) || `assets/ui/lyrics/${lower}/lyrics_v_${lower}.dds`;
      if (enc.encode(sheet).length > 127) throw new Error("These lyrics need letters of their own, and this song's key is too long for that (48 characters at most).");
      const d = await drawLetters(used); without = d.without; put(sheet, d.dds); letters = { raw: ownLetters(d, sheet) };
    }
    const art = sheet && !names.includes(sheet) ? sheet.match(/([^/]+)\.dds$/)[1] : "";
    const target = part || { path: first.path.replace(/_[^_/]+\.sng$/i, "_vocals.sng"), folder };
    put(target.path, await sealPart(writeVocals(words, letters.raw, old?.rest || NOTHING), target.folder));

    const xmlName = names.find((n) => n.toLowerCase() === `songs/arr/${lower}_vocals.xml`);
    if (xmlName) {
      const safe = (s) => s.replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);
      put(xmlName, `<?xml version="1.0" encoding="utf-8"?>\n<vocals count="${words.length}">\n${words.map((w) => `  <vocal time="${w.time.toFixed(3)}" note="254" length="${w.length.toFixed(3)}" lyric="${safe(w.word)}" />`).join("\n")}\n</vocals>\n`);
    }
    if (!part || art) {
      const blockName = file(/^gamexblocks\/.*\.xblock$/i), graphName = file(/aggregategraph\.nt$/i), headName = file(/\.hsan$/i), like1 = `${base}_${first.kind}`;
      if (!blockName || !graphName || (!part && (!headName || !manifestName || !like.PersistentID))) throw new Error("A file that names the parts of the song is missing from this .psarc, so lyrics cannot be added to it.");
      let block = await read(blockName), lines = await read(graphName);
      if (!part) {
        const id = newId(), m = manifests(like, lower, id.toUpperCase()), nl = block.includes("\r\n") ? "\r\n" : "\n";
        put(manifestName.replace(/[^/]+$/, `${lower}_vocals.json`), JSON.stringify(m.full, null, 2));
        put(headName, change(await read(headName), /("Entries"\s*:\s*\{)/, (a) => `${a}\n    ${JSON.stringify(id.toUpperCase())}: ${JSON.stringify({ Attributes: m.head }, null, 2).replace(/\n/g, "\n    ")},`, "list of parts"));
        const mine = block.match(entity(like1))?.[0]; if (!mine) throw new Error("The list of parts of this .psarc has an unusual layout, so lyrics cannot be added to it.");
        const copy = mine.replace(/(<entity\b[^>]*?\bid=")[^"]*/i, `$1${id}`).replace(/(<entity\b[^>]*?\bname=")([^"]*)_[^"_]*"/i, "$1$2_Vocals\"").replace(new RegExp(`((?:json-db|musicgame-song):)${quote(like1)}"`, "gi"), `$1${lower}_vocals"`);
        block = change(block, /[ \t]*<\/entitySet>/, (a) => (copy.endsWith("\n") ? copy : copy + nl) + a, "list of parts");
        const kin = graph(lines).filter((g) => g.some((l) => new RegExp(`/relpath> "[^"]*/${quote(like1)}\\.(json|sng)"`, "i").test(l)));
        if (kin.length !== 2) throw new Error("The list of files of this .psarc has an unusual layout, so lyrics cannot be added to it.");
        lines = addLines(lines, kin.flatMap((g) => fresh(g).map((l) => l.replace(new RegExp(quote(like1) + '(?=[".])', "gi"), `${lower}_vocals`))));
      }
      if (art) {
        block = change(block, entity(`${lower}_vocals`), (a) => setSheet(a, `urn:image:dds:${art}`), "list of parts");
        const row = (kind, value) => `<urn:uuid:0> <http://emergent.net/aweb/1.0/${kind}> "${value}".`, dir = sheet.replace(/\/[^/]+$/, "");
        lines = addLines(lines, fresh([row("tag", "dds"), row("tag", "image"), row("canonical", `/${dir}`), row("name", art), row("llid", "00000000-0000-0000-0000-000000000000"), row("logpath", `/${sheet}`), row("relpath", `/${sheet}`)]));
      } else if (!part) block = change(block, entity(`${lower}_vocals`), (a) => (/name="LyricArt"/i.test(a) ? setSheet(a, "") : a), "list of parts");
      put(blockName, block); put(graphName, lines);
    }

    /* read back before anybody gets it: the lyrics are the ones asked for, and no other file has changed */
    const out = await replaceInPsarc(arc, updates), next = await openSong(out, name), got = new Psarc(out), bad = () => { throw new Error("The new file did not pass its check, so nothing was written."); };
    const all = await got.names(); if (all.length !== new Set([...names, ...updates.keys()]).size) bad();
    for (const n of all) if (!same(await got.read(n), updates.get(n) || await arc.read(n))) bad();
    if (next.words.length !== words.length || words.some((w, i) => next.words[i].word !== w.word || Math.abs(next.words[i].time - w.time) > 0.0011 || Math.abs(next.words[i].length - w.length) > 0.0011)) bad();
    for (const n of updates.keys()) if (/\.(json|hsan)$/i.test(n)) JSON.parse(dec.decode(await got.read(n)).replace(/^\ufeff/, ""));
    return { bytes: out, song: next, without };
  }
  return { words: old?.words || [], lyrics, write, zip: { names: Object.keys(files), has: (n) => n in files, read: async (n) => (files[n] ? files[n]() : null) },
    manifest: { title: like.SongName || "", artist: like.ArtistName || "", duration: +like.SongLength || 0, lyrics: "lyrics.json", arrangements: [{ file: "beats.json" }], stems: wems.length ? [{ id: "full", file: "full.ogg" }] : [] } };
}
