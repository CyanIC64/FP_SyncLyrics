/* How a number in the lyrics is said. The singing model writes the letters it hears, so "2004" has to become words before
   it can be found in the song, and a singer may say "two thousand and four", "twenty oh four" or "two oh oh four".
   readings() gives the ways, the usual one first; align.js takes the one that fits the song best. */
import WORDS from "./number_words.json";
export const NUMBER = String.raw`[$€£#]?[.,]?\d(?:[\d.,:/'’]*\d)?(?:[%$€£ºª°½]|['’]?\p{L}+(?:['’]\p{L}+)*)?|½|&`;
const PARTS = /^([$€£#]?)([.,]?\d(?:[\d.,:/'’]*\d)?|½|&)(.*)$/su, MOST = 60;
export const isNumber = (w) => /\d/.test(w) || w === "&" || w === "½";
const uniq = (a) => [...new Set(a)], ways = (texts) => uniq(texts.flatMap((t) => (t || "").split("/")).filter(Boolean));
const tables = new Map();
const table = (code) => { if (!tables.has(code)) tables.set(code, [WORDS[code].to99.split("|"), ["", ...WORDS[code].hundreds.split("|")]]); return tables.get(code); };
const product = (lists) => lists.reduce((rows, l) => rows.flatMap((r) => l.map((x) => [...r, x])), [[]]);

/* n in full: two thousand (and) four */
export function count(n, code) {
  const d = WORDS[code], [to99, hundreds] = table(code), exact = d.exact?.[n];
  if (exact) return [exact];
  if (n < 100) return [to99[n]];
  const links = d.link || [" "];
  if (n < 1000) {
    let head = ways([hundreds[Math.floor(n / 100)]]); const rest = n % 100;
    if (code === "it" && to99[rest][0] === "o") head = head.map((h) => h.slice(0, -1));              // cent'otto
    return rest ? links.flatMap((k) => head.flatMap((h) => count(rest, code).map((r) => h + k + r))) : head;
  }
  const big = n >= 1e6, unit = big ? 1e6 : 1000, word = big ? d.million : d.thousand, many = Math.floor(n / unit), rest = n % unit;
  let head;
  if (many === 1) head = ways([word[0]]);
  else {
    let form = word[1], said = count(many, code);
    if (code === "ru" && many % 10 === 1 && many % 100 !== 11) form = big ? form.slice(0, -2) : form + "а";
    else if (d.few && [2, 3, 4].includes(many % 10) && ![12, 13, 14].includes(many % 100)) form = d.few[+big];
    if (code === "ru" && !big) said = said.map((s) => s.replace(/два$/, "две").replace(/один$/, "одна"));
    if (code === "es") said = said.map((s) => s.replace(/uno$/, "ún"));
    head = said.map((s) => form.replace("{}", s));
  }
  if (!rest) return head;
  const joins = rest < 100 || (d.short && rest % 100 === 0) ? links : [" "];
  return joins.flatMap((j) => head.flatMap((h) => count(rest, code).map((r) => h + j + r)));
}
/* one by one: two oh oh four */
const digits = (s, code) => (s.includes("0") ? ways([WORDS[code].zero]) : [""]).map((z) => [...s].map((c) => (c === "0" ? z : table(code)[0][+c])).join(" "));
/* two digits inside a longer number: oh four, forty seven */
const pair = (s, code) => (s[0] === "0" ? digits(s, code) : [table(code)[0][+s]]);

/* every way to say a row of digits */
function whole(s, code) {
  const d = WORDS[code], to99 = table(code)[0], n = +s, single = digits(s, code), other = ways([d.said?.[s]]);
  if (s.length === 1) return [...count(n, code), ...(n === 0 ? single : []), ...other];
  if (s[0] === "0" || s.length > 9) {
    const rest = s.replace(/^0+/, "");
    return rest.length > 1 && rest.length < 4 ? [...single, ...count(+rest, code).map((w) => single[0].split(" ").slice(0, -rest.length).join(" ") + " " + w)] : single;
  }
  const full = count(n, code);
  if (s.length === 2) return [...full, ...other, ...single];
  if (s.length === 3) return [...full, ...(s.slice(1) !== "00" ? pair(s.slice(1), code).map((w) => to99[+s[0]] + " " + w) : []),      // two forty seven
    ...(s[2] !== "0" ? pair(s.slice(0, 2), code).map((w) => w + " " + to99[+s[2]]) : []), ...single];                                  // twenty four seven
  if (s.length === 4) {
    const a = s.slice(0, 2), b = s.slice(2); let pairs = b !== "00" ? pair(a, code).flatMap((x) => pair(b, code).map((y) => x + " " + y)) : [];
    if (d.hundred && s[1] !== "0") { const head = to99[+a] + " " + d.hundred; pairs = [...pairs, ...(b === "00" ? [head] : (d.link || [" "]).map((k) => head + k + to99[+b]))]; }
    return [...((n >= 1100 && n < 2000) || n >= 2010 ? [...pairs, ...full] : [...full, ...pairs]), ...single];
  }
  return [...full, ...single, ...(s.length % 2 ? [] : product(s.match(/../g).map((p) => pair(p, code))).map((p) => p.join(" ")))];
}
/* a number with whatever stands inside it: 1,000  1.5  .9  24/7  3:16 */
function number(s, code) {
  const d = WORDS[code];
  if (s === "½" || s === "1/2") return [...ways([d.half]), ...(s === "½" ? [] : number("1:2", code))];
  if (s === "&") return [d.and];
  if (/^\d{1,3}([.,'’]\d{3})+$/.test(s)) return whole(s.replace(/\D/g, ""), code);
  const m = s.match(/^(\d*)[.,](\d+)$/);
  if (m) {                                                    // point nine, or only: nine
    const point = ways([d.point]), tail = uniq([...digits(m[2], code), ...(m[2].length < 4 ? whole(m[2], code).slice(0, 3) : [])]);
    if (!m[1]) return [...point.flatMap((p) => tail.map((t) => `${p} ${t}`)), ...tail];
    const head = whole(m[1], code).slice(0, 3);
    return [...point.flatMap((p) => tail.flatMap((t) => head.map((h) => `${h} ${p} ${t}`))), ...tail.flatMap((t) => head.map((h) => `${h} ${t}`))];
  }
  const parts = s.split(/\D+/).filter(Boolean).map((p) => whole(p, code).slice(0, 6));
  return parts.length === 1 ? parts[0] : product(parts.map((p) => p.slice(0, 3))).map((p) => p.join(" "));
}
/* 90s, 21st: the last word changes */
function englishTail(list, tail) {
  const nth = WORDS.en.ordinals, last = (f) => list.map((t) => t.replace(/\S+$/, f));
  if (["s", "'s", "’s"].includes(tail)) return last((x) => (x.endsWith("y") ? x.slice(0, -1) + "ies" : x + (x.endsWith("x") ? "es" : "s")));
  if (["st", "nd", "rd", "th"].includes(tail)) return last((x) => nth[x] || (x.endsWith("y") ? x.slice(0, -1) + "ieth" : x + "th"));
  return null;
}
/* how a word that is spelled out (U-S-A, every syllable one letter) sounds to the singing model: it writes what it
   hears, so a sung A is an "ey". One for each syllable; none for any other word, also for a stutter or a long vowel
   (b-b-b, o-o-o) */
export function byLetter(syls) {
  const parts = syls.map((s) => s.toLowerCase());
  return parts.length > 1 && new Set(parts).size > 1 && parts.every((p) => /^\p{L}$/u.test(p)) ? parts.map((p) => WORDS.en.letters[p] ?? p) : [];
}
/* what a whole word is said as, dealt out over its syllables by how much is written in each: 20-04, "two thousand and four"
   -> "two thousand", "and four". Its words stay whole unless there are fewer of them than syllables */
export function share(saying, syls) {
  const size = syls.map((s) => Math.max(1, (s.match(/[\p{L}\p{N}]/gu) || []).length)), all = size.reduce((a, b) => a + b, 0);
  const words = saying.split(/\s+/).filter(Boolean), whole = words.length >= syls.length, parts = whole ? words : [...words.join("")];
  const upto = [0]; for (const p of parts) upto.push(upto[upto.length - 1] + [...p].length);
  let at = 0, written = 0;
  return size.map((n, k) => {
    written += n; const last = parts.length - (size.length - 1 - k), off = (i) => Math.abs(upto[i] * all - upto[parts.length] * written);      // leave something for each that follows
    let end = Math.min(at + 1, parts.length); while (end < last && (k === size.length - 1 || off(end + 1) < off(end))) end++;
    const part = parts.slice(at, end).join(whole ? " " : ""); at = end; return part;
  });
}
/* the ways a word can be said in each of the languages; none when it has no number in it */
export function readings(word, languages = ["en"]) {
  const m = word.trim().match(PARTS); if (!m) return [];
  const [, sign0, num] = m, tail = m[3].toLowerCase(), out = new Set();
  for (const code of new Set(languages)) {
    const d = WORDS[code]; if (!d || code === "about") continue;
    let list = uniq(number(num, code).filter(Boolean)); const sign = sign0 || ("$€£".includes(tail) ? tail : "");
    if (sign === "#") list = [...list.map((w) => `${d.number} ${w}`), ...list];
    else if (sign) list = [...ways([d[sign]]).flatMap((c) => list.map((w) => `${w} ${c}`)), ...list];
    else if (tail === "%") list = [...ways([d.percent]).flatMap((c) => list.map((w) => `${w} ${c}`)), ...list];
    else if (tail === "½") list = ways([d.half]).flatMap((h) => list.map((w) => `${w} ${d.and} ${h}`));
    else if (d.nth?.includes(tail) && /^\d+$/.test(num) && +num >= 1 && +num <= 10) list = ways([d.ordinals10[+num - 1]]);
    else if (tail) list = (code === "en" && englishTail(list, tail)) || list.map((w) => `${w} ${tail}`);
    for (const w of list.slice(0, MOST)) out.add(w);
  }
  return [...out];
}
