/* Fits known lyrics to a whole song at once. The model has scored, 50 times a second, how much the song sounds like
   each letter; one search over the whole song then finds the best way to sing all the lines in order, so a line that is
   hard to hear is held in place by the lines around it. A second pass measures how sure every word's place is. */
import { NUMBER, byLetter, isNumber, readings, share } from "./said.js";
export const FPS = 50, FLOOR = -15;
const READING_LEAD = 0.5, OTHER = 1, GAP_QUIET = 0.3, SCALE = 0.5, NEAR = 0.5, LOW = -1e18;
/* a line that is sung again: its rhythm can be trusted when its words are on average SURE_LINE sure; an unsure repeat with
   a word OFF_BEAT seconds off that rhythm is placed anew, its letters up to STRAY frames from their places in it, and
   only where they are on average heard as well as HEARD_RHYTHM */
const OFF_BEAT = 0.35, STRAY = 6, HEARD_RHYTHM = -4;
const HARDLY = -1.2, SNUG = 3;                                  // see snug()
const MIN_SYL = 0.05, DROP_DB = 9, HELD_SHARE = 0.85, INSIDE_WORD = 0.07, MAX_HELD = 6, HEARD_LATE = 0.12, SURE_LINE = 0.8, HEARD_WORD = 0.3;
const WORD = new RegExp(`(${NUMBER}|\\p{L}+(?:['’]\\p{L}+)*)`, "gu"), isLetter = (c) => /^\p{L}/u.test(c), isMark = (c) => /^\p{M}/u.test(c);

export function percentile(a, p) {
  const s = Float64Array.from(a).sort(), x = (s.length - 1) * p / 100, i = Math.floor(x);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (x - i);
}
const addLog = (a, b) => { const d = a - b; return d > 0 ? (d > 40 ? a : a + Math.log1p(Math.exp(-d))) : d < -40 ? b : b + Math.log1p(Math.exp(d)); };

/* the sheet: words per line, each with its own syllables ("ta-ble" is two) and, in braces behind each of these, how it is
   sung when that is given: 2004{two thousand and four} */
export function readSheet(text) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = ""; const cuts = new Set(), sayings = new Map();
    for (const [c, saying, more] of raw.replace(/\[[^\]]*\]/g, " ").matchAll(/\{([^{}]*)\}(-?)|[^]/gu)) {
      if (saying != null && line && !/\s$/.test(line)) { sayings.set(line.length, saying.trim().split(/\s+/).join(" ")); if (more) cuts.add(line.length); else line += " "; }
      else if (c === "-") cuts.add(line.length); else line += c;
    }
    const words = [...line.matchAll(WORD)].map((m) => {
      const w = m[1], at = [0]; for (let i = 1; i < w.length; i++) if (cuts.has(m.index + i)) at.push(i);
      const given = at.map((_, k) => sayings.get(m.index + (at[k + 1] ?? w.length)) || "");
      return { w, syls: at.map((a, k) => w.slice(a, at[k + 1])), ...(given.some(Boolean) && { given }) };
    });
    if (words.length) lines.push(words);
  }
  return lines;
}

/* ── how the model writes a word ───────────────────────────────────────── */
/* Japanese typed in Latin letters: the model writes what it hears in kana */
const KANA = { "": "あいうえお", k: "かきくけこ", g: "がぎぐげご", s: "さ すせそ", z: "ざじずぜぞ", t: "た  てと", d: "だ  でど", n: "なにぬねの", h: "はひふへほ",
  b: "ばびぶべぼ", p: "ぱぴぷぺぽ", m: "まみむめも", y: "や ゆ よ", r: "らりるれろ", l: "らりるれろ", w: "わ   を", v: "  ゔ  ", f: "  ふ  ", sh: " し   ", ch: " ち   ", ts: "  つ  ", j: " じ   ", dz: "  づ  " };
const MORA = new Map();
for (const [c, row] of Object.entries(KANA)) [..."aiueo"].forEach((v, i) => { if (row[i] !== " ") MORA.set(c + v, row[i]); });
for (const [k, v] of Object.entries({ si: "し", ti: "ち", tu: "つ", hu: "ふ", di: "ぢ", du: "づ" })) MORA.set(k, v);
for (const [c, k] of Object.entries({ ky: "き", gy: "ぎ", sh: "し", sy: "し", ch: "ち", ty: "ち", cy: "ち", ny: "に", hy: "ひ", by: "び", py: "ぴ", my: "み", ry: "り", j: "じ", jy: "じ", zy: "じ" }))
  [..."auo"].forEach((v, i) => MORA.set(c + v, k + "ゃゅょ"[i]));
[..."aieo"].forEach((v, i) => MORA.set("f" + v, "ふ" + "ぁぃぇぉ"[i]));
MORA.set("she", "しぇ").set("che", "ちぇ").set("je", "じぇ");
const SAME = { "わ": "は", "お": "をう", "え": "へい", "ず": "づ", "じ": "ぢ", "う": "お" };          // written one way, said another

function romaji(word, known) {
  const w = [...word.toLowerCase()].map((c) => c.normalize("NFD")[0]).join("");
  if (w.length !== word.length) return null;
  const out = [];
  for (let i = 0; i < w.length;) {
    if (!isLetter(w[i])) { i++; continue; }
    let kana = "", n = 3;
    for (; n > 0; n--) if (i + n <= w.length && MORA.has(w.slice(i, i + n))) { kana = MORA.get(w.slice(i, i + n)); break; }
    if (!kana) {
      n = 1;
      if ("nm".includes(w[i]) && (i + 1 === w.length || !"aiueoy".includes(w[i + 1]))) kana = "ん";
      else if (i + 1 < w.length && (w[i + 1] === w[i] || w.slice(i, i + 2) === "tc")) kana = "っ";
      else return null;
    }
    [...kana].forEach((c, k) => {
      let same = [c, ...(SAME[c] || "")];
      if (i && "あいうえお".includes(c)) same.push("ー");                         // a vowel held on: also written as a bar
      same = same.concat(same.filter((x) => x >= "ぁ" && x <= "ゔ").map((x) => String.fromCharCode(x.charCodeAt(0) + 0x60)));
      same = [...new Set(same)].filter((x) => known.has(x));
      if (same.length) out.push([i + Math.min(k, n - 1), same]);
    });
    i += n;
  }
  return out;
}
/* Russian as the model often writes it when it does not know the word: by ear, and in either alphabet (равно "no",
   земле "nie", крови "крави"). A letter also counts as these, for SOUNDS_LIKE less */
const SOUNDS = { "а": "aоя", "б": "bпp", "в": "vwфf", "г": "gкkвh", "д": "dтt", "е": "eиiэяyё", "ё": "еоoe", "ж": "шzjщ", "з": "zсs", "и": "iыеeйy", "й": "yiиj", "к": "kcгqg", "л": "l", "м": "m", "н": "n", "о": "oаa", "п": "pбb",
  "р": "r", "с": "scзz", "т": "tдd", "у": "uюo", "ф": "fвv", "х": "hkк", "ц": "csтt", "ч": "cщшt", "ш": "sщжh", "щ": "шsчh", "ы": "yiиe", "э": "eеa", "ю": "uуi", "я": "aаеиi" }, SOUNDS_LIKE = 2;
const CONSONANTS = "bcdfghjklmnpqrstvwxzбвгджзйклмнпрстфхцчшщъь";
function spell(word, known) {
  const out = [];
  for (let i = 0; i < word.length; i++) for (const c of word[i].normalize("NFKC").toLowerCase()) {
    if (!isLetter(c) && !/\d/.test(c)) continue;
    const parts = [...c.normalize("NFD")].filter((p) => !isMark(p));
    if (parts.length > 1 && !known.has(c)) { for (const p of parts) if (known.has(p)) out.push([i, [p]]); continue; }   // Korean: 1 block, 2-3 sounds
    const same = [...new Set([c, ...parts])].filter((x) => known.has(x));
    if (same.length) out.push([i, same]);
  }
  return out;
}
/* a word the way it is sung: for each of its syllables the words it is said with, spread over its characters, or null where
   it is as it is written */
const either = (a, b) => (a && a.length ? a : b());
const AS_WRITTEN = "as written", HEARD_DIGITS = 0.3;            // and only when its digits were on average at least this likely
const spellAny = (word, known, kana) => either(kana && romaji(word, known), () => spell(word, known));
function spellSaid({ w: word, syls }, way, known, kana = false) {
  const written = spellAny(word, known, kana), out = []; let at = 0, before = false;
  syls.forEach((syl, i) => {
    const sung = way[i], end = at + syl.length;
    if (sung == null) written.filter(([place]) => at <= place && place < end).forEach(([place, same], k) => out.push([place, same, before && !k]));
    else { const letters = sung.split(" ").flatMap((part) => spellAny(part, known, kana).map(([, same], k) => [same, !k])); letters.forEach(([same, fresh], j) => out.push([at + Math.floor(j * syl.length / letters.length), same, fresh])); }
    at = end; before = sung != null;
  });
  return out;
}
/* the ways a word may be sung, for each: what every syllable is said as, null where that is as it is written. None for a
   word that is only what it looks like. A syllable's own saying holds in all of them, but a number is also tried in digits:
   the model often writes it so itself. A word spelled out letter by letter is also looked for by how its letters sound */
function waysOf({ w: word, syls, given }, languages, known, kana) {
  const plain = syls.map(() => null), own = (way) => way.map((x, k) => given?.[k] || x || null), letters = kana ? [] : byLetter(syls); let ways;
  if (isNumber(word)) { ways = readings(word, languages).map((r) => own(share(r, syls))); if (!ways.length && given) ways = [own(plain)]; if (spell(word, known).length) ways.unshift(plain); }
  else ways = letters.length ? [own(plain), own(letters)] : given ? [own(plain)] : [];
  return [...new Map(ways.map((x) => [JSON.stringify(x), x])).values()];
}
const best = (h, t) => { let k = 0; for (let i = 1, o = t * h.cols; i < h.cols; i++) if (h.score[o + i] > h.score[o + k]) k = i; return k; };
function inKana(h) {
  let n = 0, kana = 0, prev = h.frames ? best(h, 0) : 0;
  for (let t = 1; t < h.frames; t++) { const b = best(h, t); if (b !== prev && isLetter(h.chars[b])) { n++; if (h.chars[b] >= "ぁ" && h.chars[b] <= "ヿ") kana++; } prev = b; }
  return n > 20 && kana > 0.3 * n;
}

const middle = (a) => { const s = Float64Array.from(a).sort(), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/* A line that is sung more than once: where it is unsure and its words are not spaced as in its sure repeats, an echo in
   the song was probably taken for it. It is put where its letters, in the rhythm of the sure ones, are heard best between
   the lines beside it. It stays unsure. */
function byRhythm(words, { tok, owner, first }, start, end, scores) {
  const lines = new Map(), F = scores[0].length;                // line -> its first and last letter, its words' first letters
  first.forEach((k, j) => { const li = words[owner[k]].line, o = lines.get(li); if (o) { o.b = first[j + 1] ?? tok.length; o.heads.push(k); } else lines.set(li, { a: k, b: first[j + 1] ?? tok.length, heads: [k] }); });
  const alike = new Map(), near = new Map();
  for (const o of lines.values()) {
    o.sure = o.heads.reduce((n, k) => n + words[owner[k]].sure, 0) / o.heads.length;
    const key = `${tok.slice(o.a, o.b)}|${o.heads.map((k) => k - o.a)}`; if (o.heads.length > 1) alike.set(key, [...(alike.get(key) || []), o]);
  }
  const stray = (c) => { if (!near.has(c)) { const s = scores[c], x = new Float64Array(F); for (let t = 0; t < F; t++) { let m = FLOOR; for (let i = Math.max(0, t - STRAY); i < Math.min(F, t + STRAY + 1); i++) m = Math.max(m, s[i]); x[t] = m; } near.set(c, x); } return near.get(c); };
  for (const same of alike.values()) {
    const good = same.filter((o) => o.sure >= SURE_LINE), n = same[0].b - same[0].a; if (!good.length || good.length === same.length) continue;
    const usual = (x) => Array.from({ length: n }, (_, k) => Math.floor(middle(good.map((o) => x[o.a + k] - start[o.a])) + 0.5)), begins = usual(start), ends = usual(end);
    const heard = Array.from(tok.slice(same[0].a, same[0].b), stray);
    for (const o of same) {
      if (good.includes(o)) continue;
      const off = o.heads.map((k) => start[k] - start[o.a] - begins[k - o.a]), mid = middle(off); if (Math.max(...off.map((x) => Math.abs(x - mid))) < OFF_BEAT * FPS) continue;
      const low = o.a ? end[o.a - 1] : 0, high = o.b < tok.length ? start[o.b] : F; let top = null;
      for (let t = low; t < high - begins[n - 1]; t += 2) { let s = 0; for (let k = 0; k < n; k++) s += heard[k][t + begins[k]]; s /= n; if (!top || s > top[0]) top = [s, t]; }
      if (!top || top[0] < HEARD_RHYTHM) continue;
      for (let k = 0; k < n; k++) { start[o.a + k] = top[1] + begins[k]; end[o.a + k] = Math.min(top[1] + ends[k], high); }
      for (const k of o.heads) words[owner[k]].echo = true;
    }
  }
}
/* frames a to b, still judged by how loud the whole song is and what it is sung in */
/* a consonant that was hardly heard can lie anywhere in the pause before the letter it leads into, and cuts short what is
   sung before it. It is put right in front of that letter */
function snug(owner, start, end, peak, soft) {
  for (let k = start.length - 2; k >= 0; k--) if (soft[k] && peak[k] < HARDLY && owner[k] === owner[k + 1] && start[k + 1] - start[k] > SNUG) {
    start[k] = start[k + 1] - SNUG; end[k] = Math.max(start[k] + 1, Math.min(end[k], start[k + 1]));
  }
}
const loudOf = (h) => h.loud ?? percentile(h.level, 90), kanaOf = (h) => h.kana ?? inKana(h);
const cut = (h, a, b) => ({ ...h, frames: b - a, score: h.score.subarray(a * h.cols, b * h.cols), level: h.level.subarray(a, b), loud: loudOf(h), kana: kanaOf(h) });

/* ── the fit. h: {score (frames x cols), frames, cols, chars, known, level}. States: 2k+1 = letter k, 2k = the gap
   before it. A word that can be sung in more than one way, such as a number, is tried in all of them (waysOf); the one that
   fits best is used ── */
export function fit(h, lines, progress = () => {}, languages = null) {
  const known = new Set([...h.known, ...h.chars]); known.delete("|"); known.delete("");
  const kana = kanaOf(h) && !lines.some((l) => l.some((w) => /[ぁ-ヿ]/.test(w.w)));
  const words = [], spelled = [], F = h.frames, col = new Map(h.chars.map((c, i) => [c, i]));
  lines.forEach((line, li) => line.forEach((x, wi) => {
    words.push({ ...x, line: li, wi, places: [], spans: [], sure: 0, heard: 0 });
    spelled.push(isNumber(x.w) ? [] : spellAny(x.w, known, kana));
  }));
  const sets = new Map(), scores = [];                          // the song's score for every letter in use
  const column = (same) => {
    const key = same.join(""); if (sets.has(key)) return sets.get(key);
    const s = new Float64Array(F).fill(FLOOR); for (const c of same) if (col.has(c)) {
      for (let t = 0, i = col.get(c); t < F; t++) s[t] = addLog(s[t], h.score[t * h.cols + i]);
      for (const near of SOUNDS[c] ?? "") if (col.has(near)) for (let t = 0, i = col.get(near); t < F; t++) s[t] = addLog(s[t], h.score[t * h.cols + i] - SOUNDS_LIKE);
    }
    sets.set(key, scores.length); scores.push(s); return scores.length - 1;
  };
  /* the letters of some words in a row: their columns, the kind of gap before each, whose they are, where words begin */
  const layOut = (some) => {
    const tok = [], gap = [], owner = [], first = []; let before = null;
    for (const n of some) {
      if (!spelled[n].length) continue;
      first.push(tok.length);
      spelled[n].forEach(([, same, fresh], j) => { tok.push(column(same)); owner.push(n); gap.push(j ? (fresh ? 1 : 0) : before === words[n].line ? 1 : 2); });
      before = words[n].line;
    }
    gap.push(2); return { tok, gap, owner, first };
  };
  const bar = col.get("|"), none = new Float64Array(F), inside = new Float64Array(F), spaced = new Float64Array(F), free = new Float64Array(F);
  const loud = loudOf(h) - 22;
  for (let t = 0; t < F; t++) {
    const o = t * h.cols, reach = GAP_QUIET * Math.min(1, Math.max(0, (loud - (h.level[t] ?? -99)) / 8));
    let other = h.score[o + best(h, t)] - OTHER; if (bar != null) other = Math.max(other, h.score[o + bar]);
    none[t] = h.score[o]; free[t] = Math.max(none[t], other); inside[t] = none[t] - reach; spaced[t] = free[t] - reach;
  }
  const scorer = ({ tok, gap }, from = 0) => { const s = tok.map((c) => scores[c]), g = gap.map((k) => [inside, spaced, free][k]), K = tok.length;
    return (t, x) => { t += from; for (let k = 0; k < K; k++) { x[2 * k] = g[k][t]; x[2 * k + 1] = s[k][t]; } x[2 * K] = g[K][t]; }; };
  const skips = (tok) => { const s = new Uint8Array(2 * tok.length + 1); for (let k = 1; k < tok.length; k++) s[2 * k + 1] = tok[k] !== tok[k - 1] ? 1 : 0; return s; };      // letter to letter without a gap, unless it is the same letter
  /* the best way through: {back, last: the state it ends in, found: its score} */
  const search = (at, F, skip, share) => {
    const N = skip.length, back = new Uint8Array(F * N), x = new Float64Array(N); let p = new Float64Array(N).fill(LOW), q = new Float64Array(N);
    at(0, x); p[0] = x[0]; p[1] = x[1];
    for (let t = 1; t < F; t++) {
      at(t, x);
      for (let s = 0, o = t * N; s < N; s++) { let b = p[s], k = 0; if (s && p[s - 1] > b) { b = p[s - 1]; k = 1; } if (skip[s] && p[s - 2] > b) { b = p[s - 2]; k = 2; } q[s] = b + x[s]; back[o + s] = k; }
      [p, q] = [q, p];
      if (share && t % 500 === 0) progress(share * t / F);
    }
    const last = p[N - 1] >= p[N - 2] ? N - 1 : N - 2; return { back, last, found: p[last] };
  };
  /* settle how each number is said: fitted with the usual reading to find the place, then every reading against that
     stretch of the song, with the lines before and after it */
  const several = words.map((w, n) => [n, waysOf(w, languages?.[w.line], known, kana)]).filter(([, r]) => r.length);
  const asSaid = (n, way) => spellSaid(words[n], way, known, kana && !!words[n].given), sing = (n, way) => { words[n].way = way; spelled[n] = asSaid(n, way); };
  for (const [n, r] of several) sing(n, r[r.length > 1 && r[0].includes(null) ? 1 : 0]);
  if (several.some(([, r]) => r.length > 1)) {
    const all = layOut(words.keys()), N = 2 * all.tok.length + 1, { back, last } = search(scorer(all), F, skips(all.tok)), at = new Map();
    for (let t = F - 1, s = last; t >= 0; t--) { if (s & 1) { const n = all.owner[s >> 1], o = at.get(n); at.set(n, [t, o ? o[1] : t]); } s -= back[t * N + s]; }
    for (const [n, r] of several) {
      const near = [...words.keys()].filter((m) => Math.abs(words[m].line - words[n].line) <= 1), placed = near.map((m) => at.get(m)).filter(Boolean);
      if (r.length < 2 || !placed.length) continue;
      const a = Math.max(0, Math.min(...placed.map((p) => p[0])) - FPS), b = Math.min(F, Math.max(...placed.map((p) => p[1])) + FPS); let top = null;
      for (const way of r) {
        spelled[n] = asSaid(n, way);
        const some = layOut(near); if (some.tok.length * 2 > b - a && top) continue;
        const { back, last, found } = search(scorer(some, a), b - a, skips(some.tok));
        if (way === r[0] && way.includes(null)) {                // one short digit fits anywhere: was it there?
          const peak = new Map(), N = 2 * some.tok.length + 1, from = some.owner.indexOf(n), plain = new Set(); let at = 0;
          words[n].syls.forEach((syl, i) => { for (let k = 0; k < syl.length; k++, at++) if (way[i] == null) plain.add(at); });
          for (let t = b - a - 1, s = last; t >= 0; t--) { if (s & 1 && some.owner[s >> 1] === n && plain.has(spelled[n][(s >> 1) - from][0])) peak.set(s, Math.max(peak.get(s) ?? FLOOR, scores[some.tok[s >> 1]][a + t])); s -= back[t * N + s]; }
          if (peak.size && Math.exp([...peak.values()].reduce((x, y) => x + y, 0) / peak.size) < HEARD_DIGITS) continue;
        }
        if (!top || found > top[0] + READING_LEAD) top = [found, way];
      }
      sing(n, top[1]);
    }
  }
  for (const w of words) if (w.way) { w.sung = w.way.map((x) => x || AS_WRITTEN); w.said = w.way.some(Boolean) ? w.way.map((x, k) => x || w.syls[k]).join(" ") : AS_WRITTEN; }
  words.forEach((w, n) => { w.places = spelled[n].map((s) => s[0]); });

  const whole = layOut(words.keys()), { tok, owner, first } = whole, K = tok.length, N = 2 * K + 1;
  if (!K) return words;
  const at = scorer(whole), skip = skips(tok), { back, last } = search(at, F, skip, 0.3), x = new Float64Array(N); let p = new Float64Array(N), q = new Float64Array(N);
  const start = new Int32Array(K).fill(-1), end = new Int32Array(K).fill(-1), peak = new Float64Array(K).fill(FLOOR);
  for (let t = F - 1, s = last; t >= 0; t--) {
    if (s & 1) { const k = s >> 1; start[k] = t; if (end[k] < 0) end[k] = t + 1; peak[k] = Math.max(peak[k], scores[tok[k]][t]); }
    s -= back[t * N + s];
  }
  if (start.some((s) => s < 0)) throw new Error("These lyrics have more in them than fits in the song. Are they this song's?");

  // how sure: the chance, over every way to fit the lyrics, that a word starts where it was put
  const W = first.length, enter = new Float32Array(F * W).fill(LOW); p.fill(LOW); at(0, x); p[0] = x[0] * SCALE; p[1] = x[1] * SCALE; enter[0] = p[1];
  for (let t = 1; t < F; t++) {
    at(t, x);
    for (let s = 0; s < N; s++) { let e = s ? p[s - 1] : LOW; if (skip[s]) e = addLog(e, p[s - 2]); q[s] = addLog(p[s], e) + x[s] * SCALE; if (s & 1) x[s - 1] = e + x[s] * SCALE; }
    for (let w = 0; w < W; w++) enter[t * W + w] = x[2 * first[w]];
    [p, q] = [q, p];
    if (t % 500 === 0) progress(0.3 + 0.35 * t / F);
  }
  const total = addLog(p[N - 1], p[N - 2]), near = NEAR * FPS; let b = new Float64Array(N).fill(LOW), y = new Float64Array(N); b[N - 1] = b[N - 2] = 0;
  const sure = new Float64Array(W);
  for (let t = F - 1; t >= 0; t--) {
    for (let w = 0; w < W; w++) if (Math.abs(t - start[first[w]]) <= near) sure[w] += Math.exp(Math.min(0, enter[t * W + w] + b[2 * first[w] + 1] - total));
    if (!t) break;
    at(t, x); for (let s = 0; s < N; s++) y[s] = b[s] + x[s] * SCALE;
    for (let s = 0; s < N; s++) { let v = y[s]; if (s + 1 < N) v = addLog(v, y[s + 1]); if (s + 2 < N && skip[s + 2]) v = addLog(v, y[s + 2]); b[s] = v; }
    if (t % 500 === 0) progress(1 - 0.35 * t / F);
  }
  first.forEach((k, w) => { const o = words[owner[k]], n = o.places.length; o.sure = Math.min(1, sure[w]); let m = 0; for (let j = 0; j < n; j++) m += peak[k + j]; o.heard = Math.exp(m / n); });
  byRhythm(words, whole, start, end, scores);
  snug(owner, start, end, peak, [...new Set(owner)].flatMap((n) => spelled[n].map(([, same]) => CONSONANTS.includes(same[0].normalize("NFD")[0]))));
  for (const k of first) { const o = words[owner[k]]; o.spans = o.places.map((pl, j) => [pl, start[k + j] / FPS, end[k + j] / FPS]); }
  return words;
}

/* ── from letters to syllables ─────────────────────────────────────────── */
const r3 = (v) => Math.round(v * 1000) / 1000;
/* a word ends most of the way from its last letter to where the voice drops */
function held(start, end, limit, level) {
  const a = Math.trunc(start * FPS), b = Math.max(Math.trunc(end * FPS), a + 1), stop = Math.trunc(limit * FPS);
  if (a >= level.length) return end;
  let top = -Infinity; for (let i = a; i < Math.min(b + 3, level.length); i++) top = Math.max(top, level[i]);
  const floor = Math.max(-45, top - DROP_DB); let t = b; while (t < Math.min(stop, level.length) && level[t] >= floor) t++;
  return end + Math.max(0, t / FPS - end) * HELD_SHARE;
}
function syllables(words, level) {
  const out = words.map((word) => {
    const at = new Map(); for (const [pl, s, e] of word.spans) { const o = at.get(pl); at.set(pl, o ? [Math.min(o[0], s), Math.max(o[1], e)] : [s, e]); }
    let pos = 0;
    return word.syls.map((w) => { const sp = []; for (let i = pos; i < pos + w.length; i++) if (at.has(i)) sp.push(at.get(i)); pos += w.length;
      return sp.length ? { t: sp[0][0], e: sp[sp.length - 1][1], w } : { t: null, e: null, w }; });
  });
  const flat = out.flat(), more = out.flatMap((syls) => syls.map((_, k) => k + 1 < syls.length));      // more: of the same word follows
  for (let i = 0; i < flat.length;) {                       // nothing the model can read: share the room between the neighbours
    if (flat[i].t != null) { i++; continue; }
    let j = i; while (j < flat.length && flat[j].t == null) j++;
    const a = i ? flat[i - 1].e : Math.max(0, (j < flat.length ? flat[j].t : 0) - 0.3 * (j - i)), b = j < flat.length ? flat[j].t : a + 0.3 * (j - i), step = Math.min(0.5, Math.max(0.01, (b - a) / (j - i)));
    for (let k = i; k < j; k++) { flat[k].t = a + (k - i) * step; flat[k].e = a + (k - i + 1) * step; }
    i = j;
  }
  flat.forEach((s, i) => { const nxt = i + 1 < flat.length ? flat[i + 1].t : s.t + MAX_HELD, e = more[i] ? Math.max(s.e, nxt - Math.min(INSIDE_WORD, 0.3 * (nxt - s.t))) : held(s.t, s.e, Math.min(nxt, s.t + MAX_HELD), level); s.d = Math.min(Math.max(MIN_SYL, e - s.t), Math.max(0.01, nxt - s.t)); });
  for (const s of flat) { s.t = r3(s.t - Math.min(HEARD_LATE, s.t / 2)); s.d = r3(s.d); delete s.e; }
  flat.forEach((s, i) => { if (i + 1 < flat.length) s.d = Math.min(s.d, Math.max(0.01, r3(flat[i + 1].t - s.t))); });
  return out;
}
/* the lyrics' tokens, the lines as they are placed, and which of them to check. only: [line, from, to] times just that
   line, counted from 0, in that stretch of the song in seconds */
export function timeLyrics(h, sheet, progress, languages, only) {
  const frame = (s) => Math.min(h.frames, Math.max(0, Math.round(s * FPS))), a = only ? frame(only[1]) : 0, chosen = only ? [only[0]] : [...sheet.keys()];
  const words = fit(only ? cut(h, a, frame(only[2])) : h, chosen.map((i) => sheet[i]), progress, languages && chosen.map((i) => languages[i]));
  for (const w of words) { w.line = chosen[w.line]; w.spans = w.spans.map(([pl, s, e]) => [pl, s + a / FPS, e + a / FPS]); }
  const syls = syllables(words, h.level), tokens = [], aligned = [], check_lines = [];
  chosen.forEach((li) => {
    const line = sheet[li];
    const own = words.map((w, i) => [w, syls[i]]).filter(([w]) => w.line === li), t = own[0][1][0].t;
    aligned.push({ type: "aligned", part: li + 1, parts: sheet.length, t, words: own.map(([w, s]) => ({ line: li, wi: w.wi, w: w.w, syls: s.map((x) => ({ ...x })) })) });
    for (const [, s] of own) s.forEach((x, k) => tokens.push({ ...x, w: x.w + (k < s.length - 1 ? "-" : "") }));
    tokens[tokens.length - 1].w += "+";
    if (own.reduce((n, [w]) => n + w.sure, 0) / own.length < SURE_LINE) check_lines.push({ line: li + 1, t, text: line.map((w) => w.w).join(" "), why: "hard to hear in the song, so its place is less sure" });
  });
  return { tokens, aligned, info: { match_rate: words.filter((w) => w.heard >= HEARD_WORD).length / words.length, check_lines, numbers: words.filter((w) => w.said && isNumber(w.w)).map((w) => ({ line: w.line + 1, wi: w.wi, w: w.w, said: w.said, syls: w.sung })) }, words };
}
