/* npm start: public/ on http://localhost:8000, only for this computer */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = path.join(path.dirname(fileURLToPath(import.meta.url)), "public"), port = Number(process.env.PORT) || 8000;
const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8" };
http.createServer((ask, answer) => {
  let file = "";
  try { file = path.join(site, decodeURIComponent(new URL(ask.url, "http://localhost").pathname)); } catch { /* not an address */ }
  if (file.endsWith(path.sep)) file += "index.html";
  if (!file.startsWith(site + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) { answer.writeHead(404).end("not found"); return; }
  answer.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Content-Length": fs.statSync(file).size, "Cache-Control": "no-cache" });
  if (ask.method === "HEAD") answer.end(); else fs.createReadStream(file).pipe(answer);
}).listen(port, "127.0.0.1", () => console.log(`Sync Lyrics: http://localhost:${port}`));
