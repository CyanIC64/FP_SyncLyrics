/* "Time it for me", the page's side: gets the voice (separating it first when the song has no vocals stem), starts
   the workers and passes on what they report. */
import { missing, openStore } from "./packs.js";
const HERE = new URL("models/", document.baseURI), onDisk = location.protocol === "file:";
const job = { run: 0, state: "idle", events: [], result: null, error: "", workers: [] };
const mono = ([l, r]) => { const o = new Float32Array(l.length); for (let i = 0; i < o.length; i++) o[i] = (l[i] + r[i]) / 2; return o; };
const add = (into, x) => { if (!into) return x; const [a, b] = into.length >= x.length ? [into, x] : [x, into]; for (let i = 0; i < b.length; i++) a[i] += b[i]; return a; };
const getJson = async (n) => { const r = await fetch(new URL(n, HERE)); if (!r.ok) throw new Error(`${n} is missing on this site`); return r.json(); };

/* one worker's messages until one of `last`; an error message rejects */
function talk(w, msg, transfer, last, on = () => {}) {
  return new Promise((ok, no) => {
    w.onmessage = ({ data }) => { if (data.type === last) ok(data); else if (data.type === "error") no(new Error(data.message)); else on(data); };
    w.onerror = (e) => { e.preventDefault?.(); no(new Error(e.message || "it could not start in this browser")); };
    w.postMessage(msg, transfer);
  });
}
const worker = (name) => { const w = new Worker(new URL(name, HERE), { type: "module" }); job.workers.push(w); return w; };
const end = () => { for (const w of job.workers) w.terminate(); job.workers = []; };

async function work(run, sheet, song) {
  const emit = (e) => { if (run === job.run) job.events.push(e); };
  const singer = worker("singer.worker.mjs"), key = await song.key();
  const kept = (await talk(singer, { cmd: "cached", key }, [], "cached")).yes;
  let voice = null, band = null;
  if (!kept) {
    navigator.storage?.persist?.().catch(() => {});
    emit({ type: "load", p: 0, text: "Reading the song" });
    if (song.voiceAlone) { voice = mono(await song.decode(song.voice)); for (const f of song.band) band = add(band, mono(await song.decode(f))); }
    else {
      const both = await song.decode(song.voice), meta = await getJson("htdemucs_6s.json"), w = worker("demucs.worker.mjs"); band = mono(both);
      const l = both[0].slice(), r = both[1].slice();
      const d = await talk(w, { cmd: "run", left: l, right: r, model: new URL("htdemucs_6s.onnx", HERE).href, wasm: HERE.href, meta }, [l.buffer, r.buffer], "done",
        (m) => { if (m.type === "progress") emit({ type: "load", p: m.p, text: /model/.test(m.text) ? "Downloading the stem separator, once" : "Separating the voice from the band", note: m.text }); });
      w.terminate(); voice = mono(d.stems[d.sources.indexOf("vocals")]);
    }
  }
  const r = await talk(singer, { cmd: "run", key, voice, band, rate: song.rate, sheet }, [voice, band].filter(Boolean).map((x) => x.buffer), "done", emit);
  WEB.lastRun = { ep: r.ep, seconds: r.seconds };
  return r.result;
}

export const ready = { text: "", ok: !onDisk };
/* what the button's text says about the download */
export async function lookReady(voiceAlone) {
  if (onDisk) { ready.text = " This only works when the page is on a web site, not when its file is opened from the disk. Tapping along works everywhere."; return; }
  try {
    const store = await openStore(); let n = await missing(store, await getJson("singer.json"));
    if (!voiceAlone) { const m = await getJson("htdemucs_6s.json"); let have = 0; try { have = (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("demucs")).getFileHandle("htdemucs_6s.onnx")).getFile()).size; } catch (e) { have = 0; } if (have !== m.bytes) n += m.bytes; }
    ready.text = n ? ` The first time, it downloads ${Math.round(n / 1e6)} MB, which this browser then keeps.` : "";
  } catch (e) { ready.ok = false; ready.text = " The models it needs are not on this site."; }
}
export const answers = (song) => ({
  "/api/merge/start": ({ text }) => {
    if (!ready.ok) return { error: "The models it needs are not here." };
    end(); const run = ++job.run; Object.assign(job, { state: "running", events: [], result: null, error: "" });
    work(run, text, song()).then((r) => { if (run === job.run) Object.assign(job, { state: "done", result: r }); }, (e) => { if (run === job.run && job.state === "running") Object.assign(job, { state: "failed", error: e.message.replace(/\.$/, "") }); })
      .finally(() => { if (run === job.run) { end(); lookReady(song().voiceAlone); } });
    return { ok: true, run };
  },
  "/api/retime": async ({ text, line, from, to }) => {
    if (onDisk) return { listen: true };
    const w = new Worker(new URL("singer.worker.mjs", HERE), { type: "module" });
    try { return (await talk(w, { cmd: "line", key: await song().key(), sheet: text, line, from, to }, [], "line")).result || { listen: true }; }
    catch (e) { return { error: e.message, room: true }; }
    finally { w.terminate(); }
  },
  "/api/merge/stop": () => { if (job.state === "running") { job.state = "stopped"; end(); } return { ok: true }; },
});
export const events = (since) => ({ run: job.run, state: job.state, events: job.events.slice(since), next: job.events.length, result: job.state === "done" ? job.result : null, error: job.error });
