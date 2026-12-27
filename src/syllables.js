/* Splits words into sung syllables: a-way, fro-zen, ke-ka-sih, лю-бовь. English by the spelling rules below, which also
   ask the TeX hyphenation patterns (hyph_en_US.dic) where a printed word may be broken; the other languages by
   syllable_rules.json, which says what its fields mean. A song may mix languages: Cyrillic words are split as Russian
   wherever they stand, and the language of the other words is found out line by line. */
import RULES from "./syllable_rules.json";

const plain = (w) => [...w].map((c) => (c.normalize("NFD")[0] || c).toLowerCase().replace("’", "'")).join("");

const longest = (t) => (t ? t.split(" ") : []).sort((a, b) => b.length - a.length);
const made = {};
function byRule(code) {
  if (typeof RULES[code] === "string") code = RULES[code];
  if (made[code]) return made[code];
  const r = RULES[code], re = (k, f = "") => (r[k] ? new RegExp(r[k], f) : null);
  const silent = re("silent", "g"), sound = re("sound", "g"), apart = re("apart", "g"), join = re("join", "d"), mute = re("mute"), full = re("full"), stay = re("stay"), opens = re("opens");
  const start = new RegExp(`(?:${r.start}|.)$`, "g"), prefixes = longest(r.prefixes), pieces = longest(r.pieces);
  const words = new Map((r.words ? r.words.split(" ") : []).map((x) => [x.replace(/-/g, ""), x.split("-").map((p) => p.length)]));
  const begins = pieces.filter((p) => p[0] !== "|").map((p) => p.split("|")), ends = pieces.filter((p) => p[0] === "|").map((p) => p.slice(1));
  function sounds(w) {                                            // [start, end) of the vowel sounds of a word in lower case
    const shown = silent ? w.replace(silent, (m) => ".".repeat(m.length)) : w;
    let found = [...shown.matchAll(sound)].map((m) => [m.index, m.index + m[0].length]), m;
    if (join && (m = join.exec(shown))) { const [a, b] = m.indices[1]; found = [...found.filter((s) => s[1] <= a || s[0] >= b), [a, b]].sort((x, y) => x[0] - y[0]); }
    const last = found[found.length - 1];
    if (mute && found.length > 1 && last[1] - last[0] === 1 && (m = mute.exec(w)) && m.index === last[0] && !full.test(w)) found.pop();
    if (apart) for (const x of w.matchAll(apart)) { const at = x.index + x[0].length; found = found.flatMap(([a, b]) => (a < at && at < b ? [[a, at], [at, b]] : [[a, b]])); }
    return found;
  }
  function cut(w) {                                               // lengths of the syllables of a piece of a word
    const s = sounds(w), cuts = [0];
    for (let k = 1; k < s.length; k++) {
      const at = []; for (let i = s[k - 1][1]; i < s[k][0]; i++) if (w[i] !== "'") at.push(i);
      const between = at.map((i) => w[i]).join(""), m = stay?.exec(between);
      start.lastIndex = m ? m[0].length : 0;
      const x = start.exec(between); cuts.push(x ? at[x.index] : s[k][0]);
    }
    return cuts.map((a, i) => (cuts[i + 1] ?? w.length) - a);
  }
  function split(w) {                                             // the parts that keep to themselves: ver-|stehen, glück|-lich
    if (sounds(w).length < 2) return [w];
    for (const [a, b] of begins) { const rest = w.slice(a.length); if (w.startsWith(a + b) && (b || rest.length > 2) && sounds(rest).length) return [a, ...split(rest)]; }
    for (const p of prefixes) { const rest = w.slice(p.length); if (w.startsWith(p) && ["", ...prefixes].some((q) => rest.startsWith(q) && opens.test(rest.slice(q.length)))) return [p, ...split(rest)]; }
    for (const e of ends) if (w.endsWith(e) && sounds(w.slice(0, -e.length)).length) return [...split(w.slice(0, -e.length)), e];
    return [w];
  }
  return made[code] = (word) => {
    const units = word.match(/[^][\u0300-\u036f]*/g) || [];        // a letter and its accents
    const w = units.map((u) => u.normalize("NFC").toLowerCase().replace("’", "'")[0]).join("");
    let i = 0; return (words.get(w) || split(w).flatMap(cut)).map((n) => units.slice(i, i += n).join(""));
  };
}
function cutAt(word, cuts) {
  const out = []; let at = 0;
  for (const c of [...new Set(cuts)].sort((x, y) => x - y)) if (c > at && c < word.length) { out.push(word.slice(at, c)); at = c; }
  out.push(word.slice(at)); return out;
}

/* ── which language ──────────────────────────────────────────────────────── */
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu, short = (lang) => String(lang || "").toLowerCase().split(/[-_]/)[0];
const known = new Map(); for (const [code, r] of Object.entries(RULES)) if (r.common) for (const w of new Set(r.common.split(" "))) known.set(w, [...(known.get(w) || []), code]);
const FILLER = new Set(RULES.filler.split(" ")), near = (x) => Math.round(x * 1e6);
const top = (votes) => Object.keys(votes).reduce((a, b) => (a && (near(votes[a]) - near(votes[b]) || (a > b ? 1 : -1)) > 0 ? a : b), "");
/* the language of every line's Latin words; lang: the song's, when it is known. A line counts as another language than
   the song only when its words say so clearly */
export function languages(lines, lang) {
  const song = {}, real = [], votes = lines.map((line) => {
    const v = {}, n = {};
    for (const w of new Set(line.replace(/-/g, "").normalize("NFC").toLowerCase().replaceAll("’", "'").match(WORD))) {
      const of = known.get(w) || [], fill = FILLER.has(w);
      for (const c of of) { v[c] = (v[c] || 0) + (fill ? 0.2 : 1) / of.length; n[c] = (n[c] || 0) + (!fill && !of.includes("en") ? 1 : 0); }
    }
    for (const c in v) song[c] = (song[c] || 0) + v[c];
    real.push(n); return v;
  });
  let main = short(lang);
  if (main === "ru" || !main) {                                   // Russian says nothing about the Latin words
    const words = new Set(lines.join("\n").toLowerCase().match(WORD)), sure = {};
    for (const w of words) if (!FILLER.has(w)) { const of = known.get(w) || []; if (!of.includes("en")) for (const c of of) sure[c] = (sure[c] || 0) + 1; }
    for (const c in song) if (c !== "en" && !(sure[c] >= 2)) delete song[c];
    main = top(song) || "en"; if (song.en && near(song.en) === near(song[main])) main = "en";
  }
  return votes.map((v, i) => { const b = top(v) || main; return (real[i][b] || 0) >= 2 && v[b] >= (v[main] || 0) + 1 && song[b] >= 4 ? b : main; });
}

/* the languages a number in each line may be said in, the line's own first */
export function tongues(lines) {
  const codes = languages(lines, ""), cyrillic = lines.map((l) => /[\u0400-\u04ff]/.test(l)), said = codes.map((c, i) => (cyrillic[i] ? "ru" : c));
  const n = new Map(); for (const c of codes) n.set(c, (n.get(c) || 0) + 1); const main = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || "en";
  return said.map((c, i) => [...new Set([c, ...said.slice(Math.max(0, i - 2), i + 3), main, ...(cyrillic.includes(true) ? ["ru"] : []), "en"])]);
}

/* ── English ─────────────────────────────────────────────────────────────── */
const EN_ON = new Set("bl br ch cl cr dr fl fr gl gr kn ph pl pr qu sc sch scr sh shr sk sl sm sn sp spl spr squ st str sw th thr tr tw wh wr".split(" "));
const EN_WHOLE = ["tch", "dge", "ch", "sh", "th", "ph", "ck", "ng", "wh", "gh"];
function patterns(text) {
  const map = new Map(); let max = 0;
  for (const row of text.split(/\r?\n/).slice(1)) {
    const p = row.trim();
    if (!p || /^[%#]|^[A-Z]{4}|[/=]/.test(p)) continue;
    const key = p.replace(/\d/g, ""), val = [0]; 
    for (const ch of p) if (/\d/.test(ch)) val[val.length - 1] = +ch; else val.push(0);
    map.set(key, val); max = Math.max(max, key.length);
  }
  return (w) => {
    const s = `.${w}.`, v = new Array(s.length + 1).fill(0);
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j <= Math.min(s.length, i + max); j++) {
      const p = map.get(s.slice(i, j)); if (p) p.forEach((x, k) => { if (x > v[i + k]) v[i + k] = x; });
    }
    const out = new Set(); for (let i = 1; i < w.length; i++) if (v[i + 1] % 2) out.add(i);
    return out;
  };
}
function vowels(w) {
  const found = [...w.matchAll(/^y(?=[aeiou])|(?<=[aeiou])y(?=[aeiou])|(?<=q)u|(?<=g)u(?=[aeiy])|([aeiouy]+)/g)].filter((m) => m[1]).map((m) => [m.index, m.index + m[1].length]);
  const stem = w.replace(/'(s|ll|d|re|ve|m)$/, ""), last = found[found.length - 1];
  if (found.length > 1 && last[1] - last[0] === 1 && w[last[0]] === "e") {
    const tail = stem.slice(last[0]);
    if ((tail === "e" && !/[^aeiouylr']le$|[^aeiou]re$/.test(stem)) || (tail === "ed" && !/[td]ed$/.test(stem)) || (tail === "es" && !/([szxc]|ch|sh|g|[^aeiouylr]l)es$/.test(stem))) found.pop();
  }
  return found;
}
/* endings that start their own syllable after one consonant: walk-ing, but fro-zen */
const SPLIT_BEFORE = /^(ing|in'|ings|ed|est|able|ish)$/;
const SUFFIX = /(ing|in'|ings|ness|less|ful|ment|ments|ly|er|ers|est|en|ed|es|y|able|ish)$/;
const SILENT_E = /[aeiouy][^aeiouywx']e(ly|less|ful|ment|ments|ness|time|thing|where|body|one|side|how|day|times|man|land|line|long)$/;
/* common words the rules get wrong */
const ODD = new Map("may-be some-one some-where some-thing some-times some-bod-y ev-ery ev-ery-thing ev-ery-one ev-ery-where ev-ery-bod-y ev-ery-day an-y an-y-one an-y-thing an-y-where an-y-more an-y-bod-y an-y-way man-y sa-cred na-ked wick-ed hun-dred be-lov-ed eve-ning be-fore there-fore ev-er nev-er for-ev-er what-ev-er o-pen o-ver o-kay a-lone a-live a-lien you're they're a-sleep riv-er cit-y pit-y sev-en heav-en list-en fast-en bod-y stud-y cop-y stor-y mem-o-ry sto-ries lone-ly home-less care-less use-less peace-ful hope-ful hope-less bro-ken wo-man wom-en clos-er mod-ern per-fect to-geth-er an-oth-er fa-ther moth-er broth-er oth-er ei-ther nei-ther weath-er whis-per".split(" ").map((x) => [x.replace(/-/g, ""), x]));
function english(printed) {
  const split = (word) => {
    const w = plain(word); if (w.length !== word.length) return [word];
    const tail = w.match(/^(.+)('(?:re|ve))$/);                  // could-'ve, there-'re; but I've
    if (tail) {
      const stem = tail[1], v = vowels(stem), own = !/[aeiouyw]$/.test(stem) || (stem.endsWith("e") && v.length > 0 && v[v.length - 1][1] < stem.length);
      const parts = split(word.slice(0, stem.length)), rest = word.slice(stem.length); if (own) parts.push(rest); else parts[parts.length - 1] += rest;
      return parts;
    }
    if (ODD.has(w)) { let i = 0; return ODD.get(w).split("-").map((p) => word.slice(i, i += p.length)); }
    let sounds = vowels(w);
    const m = w.match(SILENT_E);                                 // some-times: the e in the middle is silent
    if (m) { const e = w.length - m[1].length - 1; if (sounds.length > 2) sounds = sounds.filter(([a, b]) => !(a === e && b === e + 1)); }
    const pr = printed(w), cuts = [];
    for (let k = 1; k < sounds.length; k++) {
      const a = sounds[k - 1][1], b = sounds[k][0];
      const known = [...pr].filter((i) => i >= a && i <= b);
      cuts.push(known.length ? known[0] : place(w, a, b));
    }
    for (const [a, b] of sounds) for (let i = a + 1; i < b; i++) {   // two vowels sung apart: be-ing, cre-ate
      const two = w.slice(i - 1, i + 1), rest = w.slice(i);
      if (pr.has(i) || /^(eing|ying|aing|oing|uing|oin'|yin'|ein')/.test(w.slice(i - 1)) || (/^(ia|io|iu|eo|ua|uo)$/.test(two) && !/[tcsgx]i[ao]|qu|gu|^(eo)ple|[lnv]ion|ssio|peo|geo|pia$/.test(w.slice(Math.max(0, i - 2))) && rest.length < 6 && !/[td]ua?l?ity/.test(w))) cuts.push(i);
    }
    return cutAt(word, cuts);
  };
  return split;
}
function place(w, a, b) {
  const mid = w.slice(a, b), n = b - a;
  if (n <= 0) return b;
  const rest = w.slice(b);
  if (n === 1) {
    if (mid === "x") return b;                                   // tax-i
    const suffix = SUFFIX.exec(w);
    if (suffix && suffix.index === b && SPLIT_BEFORE.test(suffix[0]) && suffix[0].length > 1) return b;
    return a;                                                    // a-way
  }
  if (/le(s|d)?$/.test(w) && w.length - b <= 2 && mid.endsWith("l")) return b - 2;      // lit-tle
  for (const g of EN_WHOLE) if (mid === g) return /^(th|ph|wh|sh|ch)$/.test(g) && !SUFFIX.test(rest) ? a : b;
  for (let i = a + 1; i < b; i++) if (EN_ON.has(w.slice(i, b)) || i === b - 1) {
    const g = w.slice(i - 1, i + 1);
    return EN_WHOLE.includes(g) ? i + 1 : i;
  }
  return b - 1;
}

/* splitter(lang, englishPatterns) -> word => [syllables], or null when there are no rules for the language */
export function splitter(lang, englishPatterns) {
  const code = short(lang) || "en";
  const f = code === "en" ? english(splitter.en ||= patterns(englishPatterns)) : code.length === 2 && RULES[code] ? byRule(code) : null;
  if (!f) return null;
  return (word) => {                                            // punctuation stays on the first and last syllable
    const m = word.match(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*['’]?/u); if (!m) return [word];
    const parts = f(m[0]); parts[0] = word.slice(0, m.index) + parts[0]; parts[parts.length - 1] += word.slice(m.index + m[0].length);
    return parts;
  };
}
/* a whole song: {text, lang, langs}, langs being the names of the languages of the words it split. Words with a hyphen stay */
export function splitSong(text, lang, englishPatterns) {
  const lines = String(text || "").split(/\r?\n/), codes = languages(lines, lang), used = {}; let rules = false;
  const out = lines.map((l, i) => l.split(/\s+/).filter(Boolean).map((w) => {
    if (!/\p{L}/u.test(w)) return w;
    const code = /[\u0400-\u04ff]/.test(w) ? "ru" : codes[i], f = splitter(code, englishPatterns);
    rules ||= !!f; if (w.includes("-") || !f) return w;
    const parts = f(w); if (parts.length > 1) used[code] = (used[code] || 0) + 1;
    return parts.join("-");
  }).join(" "));
  return { text: out.join("\n"), lang: rules ? codes[0] : null, langs: Object.keys(used).sort((a, b) => used[b] - used[a]).map((c) => RULES[c]?.name || c) };
}
