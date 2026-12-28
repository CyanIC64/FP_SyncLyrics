/* npm run build: src/ -> public/index.html and the two workers in public/models/.
   The page is one file with its scripts inside, so that it also opens straight from the disk. The models and
   ONNX Runtime in public/models/ are not touched: see tools/. */
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url)), src = (f) => path.join(root, "src", f), site = (f) => path.join(root, "public", f);
const all = { absWorkingDir: root, bundle: true, charset: "utf8", target: "es2022", logLevel: "warning", legalComments: "inline" };

const { outputFiles: [web] } = await esbuild.build({ ...all, entryPoints: [src("web.js")], format: "iife", write: false, loader: { ".dic": "text", ".bin": "binary" } });
const code = web.text.replaceAll("</script", "<\\/script").replace(/^\s*\/\/ \S+\.(?:js|mjs|dic|json|bin)$\n/gm, "");       // without the bundler's file names
const page = fs.readFileSync(src("index.html"), "utf8"), slot = '<script src="web.js"></script>\n';
if (page.split(slot).length !== 2) throw new Error("src/index.html has no single place for web.js");
fs.mkdirSync(site("models"), { recursive: true });
fs.writeFileSync(site("index.html"), page.replace(slot, () => "<script>\n" + code + "</script>\n"));

const worker = { ...all, format: "esm", external: ["./ort.webgpu.min.mjs"], minifyWhitespace: true };
for (const name of ["singer", "demucs"])
  await esbuild.build({ ...worker, entryPoints: [src(name + ".worker.js")], outfile: site(`models/${name}.worker.mjs`) });

for (const [from, to] of [["THIRD_PARTY.txt", "THIRD_PARTY.txt"], ["LICENSE", "LICENSE.txt"], ["src/hyph_en_US.LICENSE.txt", "hyph_en_US.LICENSE.txt"]])
  fs.copyFileSync(path.join(root, from), site(to));
console.log("public/ is up to date");
