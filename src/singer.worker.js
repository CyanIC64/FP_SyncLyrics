/* "Time it for me": listens to a song with the singing model and fits the lyrics to it, away from the page.
   in:   {cmd:"cached", key}                                     out: {type:"cached", yes}
         {cmd:"line", key, sheet, line, from, to}                     {type:"line", result: null when it has not listened yet}
         {cmd:"run", key, voice, band, rate, sheet}                   {type:"load", p, text} {type:"heard", ...} {type:"stage", ...}
                                                                      {type:"aligned", ...} {type:"done", result} {type:"error", message} */
import * as ort from "./ort.webgpu.min.mjs";
import { listen, to16k } from "./hear.js";
import { readSheet, timeLyrics } from "./align.js";
import { tongues } from "./syllables.js";
import { openStore, loadPacks } from "./packs.js";

ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
ort.env.wasm.numThreads = 1;                                       // more of them need a page with special headers
ort.env.logLevel = "error";
const LAYERS = 24, say = (type, x = {}) => postMessage({ type, ...x });
const relOf = (T) => { const r = new Int32Array(T * T); for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) r[i * T + j] = Math.max(-64, Math.min(8, j - i)) + 64; return new ort.Tensor("int32", r, [1, 1, T, T]); };

async function engine(file) {
  const open = async (name, ep) => ort.InferenceSession.create(await file(name), { executionProviders: [ep], graphOptimizationLevel: "all" });
  const first = await open("first.onnx", "wasm"), last = await open("last.onnx", "wasm"), one = "layer00.onnx";
  let ep = "wasm";
  if (navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null)) {
    try {                                                          // some graphics chips get it wrong: one layer on both, compared
      const T = 40, x = Float32Array.from({ length: T * 160 }, (_, i) => Math.sin(i * 1.7) + Math.cos(i * 0.31));
      const h = (await first.run({ features: new ort.Tensor("float32", x, [1, T, 160]) })).x.data, got = [];
      for (const e of ["wasm", "webgpu"]) { const s = await open(one, e); got.push((await s.run({ x: new ort.Tensor("float32", h.slice(), [1, T, 1024]), rel: relOf(T) })).y.data.slice()); await s.release(); }
      let d = 0, n = 0; got[0].forEach((v, i) => { d += (v - got[1][i]) ** 2; n += v * v; });
      if (d / n < 0.01) ep = "webgpu";
    } catch (e) { console.warn("the graphics card cannot be used:", e.message); }
  }
  const layers = [];
  for (let i = 0; i < LAYERS; i++) { say("load", { p: i / LAYERS, text: ep === "webgpu" ? "Preparing the graphics card" : "Preparing the processor (slow without a graphics card)" }); layers.push(await open(`layer${String(i).padStart(2, "0")}.onnx`, ep)); }
  return { ep, async run(data, T) {
    const rel = relOf(T); let x = (await first.run({ features: new ort.Tensor("float32", data, [1, T, 160]) })).x;
    for (const l of layers) { const r = await l.run({ x, rel }); x = new ort.Tensor("float32", r.y.data, [1, T, 1024]); }
    return (await last.run({ x })).scores.data;
  } };
}

/* what was heard in a song is kept, so that corrected lyrics are timed again in seconds */
async function keepHeard(store, key, h) {
  const head = new TextEncoder().encode(JSON.stringify({ frames: h.frames, cols: h.cols, chars: h.chars, known: h.known })), s = Int16Array.from(h.score, (v) => Math.round(v * 2000));
  await store.put("heard-" + key, new Blob([Uint32Array.of(head.length), head, s, h.level]));
}
async function readHeard(store, key) {
  const f = await store.get("heard-" + key); if (!f) return null;
  try {
    const b = await f.arrayBuffer(), n = new Uint32Array(b.slice(0, 4))[0], h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))), a = 4 + n, m = h.frames * h.cols * 2;
    if (b.byteLength !== a + m + h.frames * 4) return null;
    return { ...h, score: Float32Array.from(new Int16Array(b.slice(a, a + m)), (v) => v / 2000), level: new Float32Array(b.slice(a + m)) };
  } catch (e) { return null; }
}

async function run({ key, voice, band, rate, sheet }) {
  const t0 = performance.now(), store = await openStore(); let h = await readHeard(store, key), ep = "kept";
  if (h) say("stage", { stage: "cached", words: 0 });
  else {
    const meta = await (await fetch(new URL("./singer.json", import.meta.url))).json();
    const file = await loadPacks(store, meta, new URL("./", import.meta.url), (p, text) => say("load", { p, text }));
    const e = await engine(file); ep = e.ep;
    say("stage", { stage: "listen" });
    const chars = JSON.parse(new TextDecoder().decode(await file("chars.json")));
    chars[0] = "";                                                 // the model's "<blank>": nothing new is sung
    h = await listen(to16k(voice, rate), band && to16k(band, rate), chars, e.run, (words, t, p) => say("heard", { words, t, p }));
    await keepHeard(store, key, h).catch(() => {});
  }
  const lines = readSheet(sheet);
  say("stage", { stage: "align", parts: lines.length });
  const r = timeLyrics(h, lines, undefined, tongues(lines.map((l) => l.map((w) => w.w).join(" "))));
  for (const a of r.aligned) postMessage(a);
  say("done", { result: { tokens: r.tokens, info: r.info }, ep, seconds: (performance.now() - t0) / 1000 });
}
/* one line again, between the lines beside it, from what was heard before */
async function again({ key, sheet, line, from, to }) {
  const h = await readHeard(await openStore(), key); if (!h) { say("line", { result: null }); return; }
  const lines = readSheet(sheet), r = timeLyrics(h, lines, undefined, tongues(lines.map((l) => l.map((w) => w.w).join(" "))), [line, from, to]);
  say("line", { result: { tokens: r.tokens, info: r.info } });
}
self.onmessage = async ({ data }) => {
  try {
    if (data.cmd === "cached") say("cached", { yes: !!await (await openStore()).get("heard-" + data.key) });
    else await (data.cmd === "line" ? again : run)(data);
  } catch (e) { say("error", { message: e?.message || String(e) }); }
};
