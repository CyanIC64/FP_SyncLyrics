/* What the page asks for, in place of a server: opens a .feedpak or a .psarc in the page, prepares its
   audio, splits words, keeps the session in this browser and writes the song back. Nothing leaves the computer. */
import yaml from "./vendor/js-yaml.mjs";
import { Zip } from "./zip.js";
import { splitSong, tongues } from "./syllables.js";
import { NUMBER, readings } from "./said.js";
import { replaceInZip } from "./zipwrite.js";
import { editManifest } from "./manifest.js";
import { answers, events, lookReady, ready } from "./auto.js";
import { openSong } from "./psarcsong.js";
import EN from "./hyph_en_US.dic";

const $ = (id) => document.getElementById(id), RATE = 44100;
const dec = new TextDecoder(), enc = new TextEncoder();
const P = { name: "", handle: null, bytes: null, zip: null, manifestName: "", manifestText: "", manifest: null, song: null, audio: null, peaks: null, seen: [], session: "", said: null };

/* ── the song's file ──────────────────────────────────────────────────────────── */
async function openPack(file, handle) {
  if (!/\.(feedpak|psarc)$/i.test(file.name)) throw new Error(`${file.name} is not a .feedpak or .psarc file.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.psarc$/i.test(file.name)) {                              // from here on it looks like a pack with one full mix
    const song = await openSong(bytes, file.name);
    if (!song.zip.has("full.ogg")) throw new Error(`${file.name} has no sound in it.`);
    Object.assign(P, { name: file.name, handle: handle || null, bytes, song, zip: song.zip, manifest: song.manifest }); return;
  }
  let zip; try { zip = new Zip(bytes); } catch (e) { throw new Error(`${file.name} is damaged or is not a .feedpak file.`); }
  const manifestName = ["manifest.yaml", "manifest.yml"].find((n) => zip.has(n));
  if (!manifestName) throw new Error(`${file.name} has no manifest.yaml, so it is not a .feedpak file.`);
  const manifestText = dec.decode(await zip.read(manifestName));
  let manifest; try { manifest = yaml.load(manifestText, { schema: yaml.CORE_SCHEMA }); } catch (e) { throw new Error(`The manifest in ${file.name} cannot be read.`); }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error(`The manifest in ${file.name} cannot be read.`);
  Object.assign(P, { name: file.name, handle: handle || null, bytes, zip, manifestName, manifestText, manifest });
}
const json = async (name) => { try { const b = name && await P.zip.read(String(name)); return b ? JSON.parse(dec.decode(b)) : null; } catch (e) { return null; } };
async function packLyrics() { const d = await json(P.manifest.lyrics); return Array.isArray(d) ? d.filter((t) => t && typeof t === "object") : []; }
async function beats() {
  for (const a of Array.isArray(P.manifest.arrangements) ? P.manifest.arrangements : []) { const b = (await json(a?.file))?.beats; if (Array.isArray(b) && b.length) return b; }
  return [];
}
function stems() {
  const out = new Map();
  for (const s of Array.isArray(P.manifest.stems) ? P.manifest.stems : []) if (s && s.id && s.file && P.zip.has(String(s.file))) out.set(String(s.id), String(s.file));
  return out;
}
const split = () => { const s = stems(), band = [...s].filter(([id]) => id !== "vocals" && id !== "full").map(([, f]) => f);
  const voice = s.get("vocals") || s.get("full") || s.values().next().value || null; return { voice, band: s.has("vocals") ? band : [] }; };

/* ── audio: voice on channels 1-2, everything else on 3-4 of one WAV, so both share one clock and every
   position in it can be reached exactly ───────────────────────────────── */
async function decode(name) {
  const b = await P.zip.read(name), ctx = new OfflineAudioContext(2, 1, RATE);
  const a = await ctx.decodeAudioData(b.slice().buffer), L = a.getChannelData(0);
  return [L, a.numberOfChannels > 1 ? a.getChannelData(1) : L];
}
async function prepareAudio() {
  const { voice, band } = split();
  if (!voice) return null;
  const v = await decode(voice);
  P.peaks = envelope(v);
  let b = null;
  for (const f of band) {
    const s = await decode(f);
    if (!b) { b = s.map((x) => x.slice()); continue; }
    if (s[0].length > b[0].length) b = b.map((x) => { const y = new Float32Array(s[0].length); y.set(x); return y; });
    for (let c = 0; c < 2; c++) for (let i = 0; i < s[c].length; i++) b[c][i] += s[c][i];
  }
  const tracks = b ? [...v, ...b] : v, ch = tracks.length, n = Math.max(...tracks.map((x) => x.length)), size = n * ch * 2;
  const head = new DataView(new ArrayBuffer(44)), str = (o, s) => [...s].forEach((c, i) => head.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); head.setUint32(4, 36 + size, true); str(8, "WAVEfmt "); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, ch, true);
  head.setUint32(24, RATE, true); head.setUint32(28, RATE * ch * 2, true); head.setUint16(32, ch * 2, true); head.setUint16(34, 16, true); str(36, "data"); head.setUint32(40, size, true);
  const parts = [head.buffer], STEP = RATE * 20;
  for (let at = 0; at < n; at += STEP) {
    const m = Math.min(STEP, n - at), pcm = new Int16Array(m * ch);
    for (let c = 0; c < ch; c++) { const t = tracks[c]; for (let i = 0; i < m; i++) { const x = t[at + i] || 0; pcm[i * ch + c] = Math.max(-1, Math.min(1, x)) * 32767; } }
    parts.push(pcm.buffer);
    await new Promise((r) => setTimeout(r, 0));
  }
  return new Blob(parts, { type: "audio/wav" });
}
/* loudness of the voice, 100 values a second, 0 to 1 */
function envelope([l, r]) {
  const hop = RATE / 100, n = Math.floor(l.length / hop), e = new Float32Array(n);
  for (let k = 0; k < n; k++) { let s = 0; for (let i = k * hop, z = i + hop; i < z; i++) { const x = (l[i] + r[i]) / 2; s += x * x; } e[k] = Math.sqrt(s / hop); }
  const top = e.slice().sort()[Math.floor((n - 1) * 0.995)] || 1;
  return Array.from(e, (x) => +Math.min(1, Math.sqrt(x / top)).toFixed(3));
}
/* the song as "Time it for me" wants it */
const song = () => { const { voice, band } = split(); return { voice, band, voiceAlone: stems().has("vocals"), rate: RATE, decode,
  async key() { const b = await P.zip.read(voice), h = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest("SHA-256", b)) : [b.length & 255, (b.length >> 8) & 255, (b.length >> 16) & 255, b[b.length >> 1]]; return [...h].slice(0, 12).map((x) => x.toString(16).padStart(2, "0")).join(""); } }; };
const audio = () => (P.audio ||= prepareAudio());

/* ── the session, kept in this browser ─────────────────────────────────── */
const finger = (x) => { let h = 2166136261; const s = JSON.stringify(x); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h.toString(16); };
const PRE = "sync-lyrics:";
function readSession() { try { return JSON.parse(localStorage.getItem(PRE + P.session)); } catch (e) { return null; } }
function writeSession(data) {
  const old = readSession() || {}, text = () => JSON.stringify({ ...old, ...data, packs: P.seen, ...(P.said ? { said_saved: P.said } : {}), at: Date.now() });
  for (let tries = 0; tries < 20; tries++) {
    try { localStorage.setItem(PRE + P.session, text()); return; }
    catch (e) {                                                   // full: the oldest other session goes
      const others = Object.keys(localStorage).filter((k) => k.startsWith(PRE) && k !== PRE + P.session).map((k) => { let at = 0; try { at = JSON.parse(localStorage.getItem(k)).at || 0; } catch (x) { /* damaged: first to go */ } return [at, k]; }).sort((a, b) => a[0] - b[0]);
      if (!others.length) return;
      localStorage.removeItem(others[0][1]);
    }
  }
}

/* ── splitting words ───────────────────────────────────────────────────── */
function syllabify({ text, lang }) {
  return splitSong(text, lang, EN);
}

/* the ways each line's numbers can be said */
function ways({ text }) {
  const rows = text.split("\n"), of = tongues(rows), number = new RegExp(NUMBER, "gu");
  return { lines: rows.map((row, i) => Object.fromEntries((row.match(number) || []).map((w) => [w, readings(w, of[i])]))) };
}

/* ── saving ────────────────────────────────────────────────────────────── */
async function save({ tokens, meta }) {
  if (!tokens?.length) return { error: "Nothing is timed yet." };
  let write = false;                                              // asked first: the browser only allows it right after the click
  if (P.handle?.requestPermission) { try { write = await P.handle.requestPermission({ mode: "readwrite" }) === "granted"; } catch (e) { write = false; } }
  const next = P.song ? await intoSong(tokens) : await intoPack(tokens, meta);
  if (next.error) return next;
  const { bytes, note, lyrics } = next;
  if (write) {
    try { const w = await P.handle.createWritable(); await w.write(bytes); await w.close(); }
    catch (e) { write = false; }
  }
  if (!write) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" })); a.download = P.name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  Object.assign(P, next.now, { bytes }, P.song ? { said: meta?.said || [] } : {});     // a .psarc has no place for how a syllable is sung: this browser keeps it
  P.seen = [...new Set([...P.seen, finger(lyrics)])].slice(-30);
  WEB.saved = (write ? `Saved in ${P.name}` : "Saved as a new download") + (note ? `. ${note}` : "");
  return { ok: true, saved: tokens.length };
}
async function intoSong(tokens) {
  const { bytes, song, without } = await P.song.write(tokens);     // it reads the new file back and checks it
  return { bytes, lyrics: song.lyrics, now: { song, zip: song.zip, manifest: song.manifest }, note: without.length ? `There is no lettering for ${without.slice(0, 12).join(" ")}, so ${without.length > 1 ? "they stay" : "it stays"} empty in the song` : "" };
}
async function intoPack(tokens, meta) {
  const file = String(P.manifest.lyrics || "lyrics.json");
  const { text, manifest } = editManifest(yaml, P.manifestText, { lyrics: file, lyrics_source: "user", lyric_sync: { ...meta, tool: "sync_lyrics_web" } }, ["lyric_transcription"]);
  const bytes = await replaceInZip(P.bytes, { [file]: enc.encode(JSON.stringify(tokens)), [P.manifestName]: enc.encode(text) });
  const check = new Zip(bytes);                                   // read back before anything is overwritten
  if (dec.decode(await check.read(file)) !== JSON.stringify(tokens) || check.names.length < P.zip.names.length) return { error: "The new file did not pass its check, so nothing was written." };
  return { bytes, lyrics: tokens, now: { zip: check, manifestText: text, manifest } };
}

/* ── what the page asks for ────────────────────────────────────────────── */
async function info() {
  await opened;
  const m = P.manifest, lyrics = await packLyrics(), beat = await beats();
  P.session = finger([P.name.replace(/( ?\(\d+\))?\.(feedpak|psarc)$/i, (_, n, kind) => (/f/i.test(kind) ? "" : "." + kind.toLowerCase())), m.title || "", m.artist || ""]);
  const s = readSession(), here = finger(lyrics), mine = !!s && Array.isArray(s.lines) && s.lines.length && (s.packs || []).includes(here);
  P.seen = mine ? s.packs : [here];
  WEB.resumed = mine;
  await lookReady(stems().has("vocals"));
  return { pack: P.name, title: String(m.title || ""), artist: String(m.artist || ""), duration: +m.duration || 0, language: String(m.language || ""), lyrics, beats: beat,
    has_band: split().band.length > 0, sidecar_text: "", reference_text: "", reference_name: "", project: mine ? s : null, check_lines: m.lyric_transcription?.check_lines || [], said: (P.song ? mine && s.said_saved : m.lyric_sync?.said) || [] };
}
const ANSWERS = {
  "/api/info": info,
  "/api/peaks": async () => { await audio(); return { rate: 100, peaks: P.peaks || [] }; },
  "/api/syllabify": syllabify,
  "/api/readings": ways,
  "/api/project": (d) => { writeSession(d); return { ok: true }; },
  "/api/save": save,
  ...answers(song),
};
const WEB = globalThis.WEB = {
  saved: "", resumed: false, auto: ready,
  async fetch(path, opts) {
    try {
      if (path.startsWith("/api/merge/events")) return Response.json(events(+path.split("=")[1] || 0));
      if (path === "/audio/sync") { const b = await audio(); return new Response(b, { status: b ? 200 : 404 }); }
      return Response.json(await ANSWERS[path](opts?.body ? JSON.parse(opts.body) : {}));
    } catch (e) { return Response.json({ error: e.message || String(e) }, { status: 500 }); }
  },
};

/* ── the start screen ──────────────────────────────────────────────────── */
let goOn; const opened = new Promise((r) => { goOn = r; });
let busy = false;
async function take(file, handle) {
  if (busy || P.zip || !file) return;
  busy = true; $("startMsg").textContent = `Opening ${file.name}`; $("startMsg").className = "small dim";
  try { await openPack(file, handle); $("start").hidden = true; goOn(); }
  catch (e) { $("startMsg").textContent = e.message || String(e); $("startMsg").className = "small bad"; }
  busy = false;
}
$("startPick").onclick = async () => {
  if (window.showOpenFilePicker) {
    try { const [h] = await window.showOpenFilePicker({ types: [{ description: "Songs", accept: { "application/octet-stream": [".feedpak", ".psarc"] } }] }); await take(await h.getFile(), h); return; }
    catch (e) { if (e.name === "AbortError") return; }            // refused here (an embedded page): the plain picker
  }
  $("startFile").value = ""; $("startFile").click();
};
$("startFile").onchange = () => take($("startFile").files[0]);
$("btnOpen").onclick = () => location.reload();
document.addEventListener("dragover", (e) => { e.preventDefault(); $("start").classList.add("over"); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("start").classList.remove("over"); });
document.addEventListener("drop", async (e) => {
  e.preventDefault(); $("start").classList.remove("over");
  const f = e.dataTransfer.files[0], item = e.dataTransfer.items?.[0];
  const h = item?.getAsFileSystemHandle ? await item.getAsFileSystemHandle().catch(() => null) : null;
  take(f, h?.kind === "file" ? h : null);
});
