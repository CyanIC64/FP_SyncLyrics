/* Sets and removes top-level keys of a manifest and leaves every other line as it was written: re-writing the whole
   file could turn a title such as "12:51" into a number for another program. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function editManifest(yaml, text, set, remove = []) {
  const read = (t) => yaml.load(t, { schema: yaml.CORE_SCHEMA });
  const want = { ...read(text), ...set }; for (const k of remove) delete want[k];
  const drop = new Set([...Object.keys(set), ...remove]), keep = []; let skip = false;
  for (const line of text.replace(/\r\n/g, "\n").replace(/\n*$/, "\n").split("\n").slice(0, -1)) {
    if (/^[^\s#-]/.test(line)) { const m = line.match(/^(?:"([^"]+)"|'([^']+)'|([^:]+?))\s*:(?:\s|$)/); skip = !!m && drop.has(m[1] ?? m[2] ?? m[3]); }
    if (!skip) keep.push(line);
  }
  const added = yaml.dump(set, { lineWidth: -1 });
  let out = keep.join("\n") + "\n" + added, got = null;
  try { got = read(out); } catch (e) { got = null; }
  const sorted = (o) => o && Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (!got || !same(sorted(got), sorted(want))) out = yaml.dump(want, { lineWidth: -1 });    // an unusual layout: written anew
  return { text: out, manifest: want };
}
