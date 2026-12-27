/* The models come as packs of a few dozen MB. Every pack is fetched once, checked against its SHA-256 and kept in the
   browser's own file storage. An interrupted download goes on with the packs that are still missing. */
export async function openStore() {
  let dir = null;
  try { dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("sync-lyrics", { create: true }); } catch (e) { dir = null; }
  const memory = new Map();                                         // no storage (a private window): kept until the page closes
  return {
    async get(name) { if (memory.has(name)) return memory.get(name); if (!dir) return null; try { const f = await (await dir.getFileHandle(name)).getFile(); return f.size ? f : null; } catch (e) { return null; } },
    async put(name, blob) {
      if (dir) { try { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(blob); await w.close(); return; } catch (e) { await dir.removeEntry(name).catch(() => {}); } }
      memory.set(name, blob);
    },
    async clean(keep) { if (dir) for await (const n of dir.keys()) if (n.startsWith("pack-") && !keep.has(n)) await dir.removeEntry(n).catch(() => {}); },
  };
}
const packName = (p) => "pack-" + p.sha256.slice(0, 16);
export async function missing(store, meta) { let n = 0; for (const p of meta.packs) if ((await store.get(packName(p)))?.size !== p.bytes) n += p.bytes; return n; }

/* -> file(name): the bytes of one of the files in the packs */
export async function loadPacks(store, meta, base, progress) {
  const total = meta.packs.reduce((n, p) => n + p.bytes, 0), mb = (n) => Math.round(n / 1e6); let done = 0;
  for (const p of meta.packs) {
    if ((await store.get(packName(p)))?.size === p.bytes) { done += p.bytes; continue; }
    let blob = null, why = "";
    for (let tries = 0; tries < 3 && !blob; tries++) {
      try {
        const r = await fetch(new URL(p.name, base)); if (!r.ok) throw new Error(`the server answered ${r.status}`);
        const bytes = new Uint8Array(p.bytes); let at = 0; const rd = r.body.getReader();
        for (;;) { const { done: end, value } = await rd.read(); if (end) break; if (at + value.length > p.bytes) throw new Error("it is longer than it should be"); bytes.set(value, at); at += value.length; progress((done + at) / total, `Downloading the singing model, once: ${mb(done + at)} of ${mb(total)} MB`); }
        if (at !== p.bytes) throw new Error("it broke off");
        if (globalThis.crypto?.subtle) { const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((x) => x.toString(16).padStart(2, "0")).join(""); if (h !== p.sha256) throw new Error("it arrived damaged"); }
        blob = new Blob([bytes]);
      } catch (e) { why = e.message; }
    }
    if (!blob) throw new Error(`The singing model could not be downloaded (${why}). What has arrived is kept, so you can start again later.`);
    await store.put(packName(p), blob); done += p.bytes;
  }
  await store.clean(new Set(meta.packs.map(packName)));
  return async (name) => { const [k, at, size] = meta.files[name], f = await store.get(packName(meta.packs[k])); if (!f) throw new Error("The browser has thrown the singing model away. Please start again."); return new Uint8Array(await f.slice(at, at + size).arrayBuffer()); };
}
