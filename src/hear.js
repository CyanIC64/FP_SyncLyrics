/* The sound the singing model wants (mel features of 16 kHz audio, 50 frames a second) and how a whole song is put
   through it: in pieces of about 12 s with 2 s of context, without the silences, which make it go deaf. */
import { FPS, FLOOR, percentile } from "./align.js";
export const SR = 16000, HOP = 320;
const N = 512, WINDOW = 12, CONTEXT = 2, BAND_SHARE = 0.4, SILENT_DB = 40, SILENT_FOR = 25;

/* 44.1 kHz to 16 kHz: a windowed sinc, 160 different ones for the 160 places a sample can fall */
export function to16k(x, from) {
  if (from === SR) return x;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a), g = gcd(from, SR), o = from / g, n = SR / g, base = Math.min(o, n) * 0.99, width = Math.ceil(6 * o / base), taps = 2 * width + o;
  const k = new Float32Array(n * taps);
  for (let i = 0; i < n; i++) for (let j = 0; j < taps; j++) {
    const t = Math.max(-6, Math.min(6, (-i / n + (j - width) / o) * base)), win = Math.cos(t * Math.PI / 12) ** 2, a = t * Math.PI;
    k[i * taps + j] = (a === 0 ? 1 : Math.sin(a) / a) * win * base / o;
  }
  const len = Math.ceil(n * x.length / o), y = new Float32Array(len);
  for (let m = 0; m < len; m++) { const i = m % n, s = Math.floor(m / n) * o - width; let v = 0; for (let j = Math.max(0, -s), e = Math.min(taps, x.length - s), b = i * taps; j < e; j++) v += x[s + j] * k[b + j]; y[m] = v; }
  return y;
}

const mel = (f) => 1127 * Math.log(1 + f / 700), LO = mel(20), STEP = (mel(8000) - LO) / 81;
const FILTER = Array.from({ length: 80 }, (_, m) => { const w = []; for (let b = 0; b <= N / 2; b++) { const z = (mel(b * SR / N) - LO) / STEP - m, v = Math.min(z, 2 - z); if (v > 0) w.push([b, v]); } return w; });
const POVEY = Float64Array.from({ length: 400 }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * i / 399)) ** 0.85);
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), SIN = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
const REV = Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); return r; });
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = REV[i]; if (j > i) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) for (let half = size >> 1, step = N / size, s = 0; s < N; s += size) for (let k = 0; k < half; k++) {
    const a = s + k, b = a + half, wr = COS[k * step], wi = SIN[k * step], xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
  }
}
/* -> {data, frames}: 160 numbers for every 1/50 s */
export function features(x) {
  const n = x.length < 400 ? 0 : 1 + Math.floor((x.length - 400) / 160), F = new Float64Array(n * 80), re = new Float64Array(N), im = new Float64Array(N), P = new Float64Array(N / 2 + 1);
  for (let t = 0; t < n; t++) {
    re.fill(0); im.fill(0); let mean = 0; for (let i = 0; i < 400; i++) mean += re[i] = x[t * 160 + i] * 32768; mean /= 400;
    for (let i = 0; i < 400; i++) re[i] -= mean;
    for (let i = 399; i > 0; i--) re[i] -= 0.97 * re[i - 1]; re[0] *= 1 - 0.97;
    for (let i = 0; i < 400; i++) re[i] *= POVEY[i];
    fft(re, im); for (let b = 0; b <= N / 2; b++) P[b] = re[b] * re[b] + im[b] * im[b];
    for (let m = 0; m < 80; m++) { let v = 0; for (const [b, w] of FILTER[m]) v += w * P[b]; F[t * 80 + m] = Math.log(Math.max(v, 1.192092955078125e-7)); }
  }
  for (let m = 0; m < 80; m++) { let s = 0, q = 0; for (let t = 0; t < n; t++) s += F[t * 80 + m]; s /= n; for (let t = 0; t < n; t++) q += (F[t * 80 + m] - s) ** 2; const d = Math.sqrt(q / Math.max(1, n - 1) + 1e-7); for (let t = 0; t < n; t++) F[t * 80 + m] = (F[t * 80 + m] - s) / d; }
  const frames = n >> 1; return { data: Float32Array.from(F.subarray(0, frames * 160)), frames };
}

/* loudness in dB, per frame (the loudest within 0.1 s) */
export function loudness(v) {
  const n = Math.floor(v.length / HOP), db = new Float32Array(n), out = new Float32Array(n);
  for (let t = 0; t < n; t++) { let s = 0; for (let i = t * HOP, e = i + HOP; i < e; i++) s += v[i] * v[i]; db[t] = 20 * Math.log10(Math.sqrt(s / HOP) + 1e-9); }
  for (let t = 0; t < n; t++) { let m = -Infinity; for (let i = Math.max(0, t - 5); i <= Math.min(n - 1, t + 5); i++) m = Math.max(m, db[i]); out[t] = m; }
  return out;
}
function sounding(level) {
  const on = percentile(level, 90) - SILENT_DB, out = [];
  level.forEach((v, t) => { if (!(v > on)) return; const l = out[out.length - 1]; if (l && t - l[1] < SILENT_FOR) l[1] = t + 1; else out.push([t, t + 1]); });
  return out.filter(([a, b]) => b - a >= Math.floor(FPS / 4));
}
/* what it sounds like without knowing the lyrics: only to show progress */
export function heardWords(score, cols, chars, a, b) {
  const out = []; let cur = null, prev = -1;
  for (let t = a; t < b; t++) { let k = 0; for (let i = 1, o = t * cols; i < cols; i++) if (score[o + i] > score[o + k]) k = i;
    const c = chars[k]; if (k !== prev && c) { if (c === "|") cur = null; else if (!cur) out.push(cur = { w: c, t: Math.round(t / FPS * 100) / 100 }); else cur.w += c; } prev = k; }
  for (const w of out) w.w = w.w.normalize("NFC");
  return out;
}

/* model(features, frames) -> Promise of log chances, frames x chars.length */
export async function listen(voice, band, chars, model, heard) {
  let e = 0; for (const v of voice) e += v * v;
  if (Math.sqrt(e / voice.length) < 0.005) throw new Error("Nobody sings in this song, so there is nothing to time the lyrics to.");
  const n = Math.floor(voice.length / HOP), C = chars.length, song = new Float32Array(voice.length); let top = 1;
  for (let i = 0; i < song.length; i++) { song[i] = voice[i] * (1 + BAND_SHARE) + (band ? band[i] || 0 : 0) * BAND_SHARE; top = Math.max(top, Math.abs(song[i])); }
  if (top > 1) for (let i = 0; i < song.length; i++) song[i] /= top;
  const level = loudness(voice), score = new Float32Array(n * C).fill(FLOOR); for (let t = 0; t < n; t++) score[t * C] = 0;
  const piece = async (a, b, lo, hi) => {
    const a0 = Math.max(lo, a - CONTEXT * FPS), b0 = Math.min(hi, b + CONTEXT * FPS), f = features(song.subarray(a0 * HOP, b0 * HOP + 80)), r = new Float32Array((b - a) * C).fill(FLOOR);
    for (let t = 0; t < b - a; t++) r[t * C] = 0;
    if (f.frames) { const s = await model(f.data, f.frames), m = Math.min(b - a, f.frames - (a - a0)); for (let i = 0, o = (a - a0) * C; i < m * C; i++) r[i] = Math.max(FLOOR, s[o + i]); }
    return r;
  };
  const sung = (r) => { let k = 0; for (let t = 0; t < r.length; t += C) for (let i = 1; i < C; i++) if (r[t + i] > r[t]) { k++; break; } return k; };
  const todo = [];
  for (const [lo, hi] of sounding(loudness(song))) { const parts = Math.max(1, Math.round((hi - lo) / (WINDOW * FPS))); for (let i = 0; i < parts; i++) todo.push([Math.trunc(lo + (hi - lo) * i / parts), Math.trunc(lo + (hi - lo) * (i + 1) / parts), lo, hi]); }
  let done = 0;
  for (const [a, b, lo, hi] of todo) {
    let max = -Infinity, loud = 0; for (let t = a; t < b; t++) { max = Math.max(max, level[t]); if (level[t] > -30) loud++; }
    if (max > -50) {
      let r = await piece(a, b, lo, hi);
      if (loud / (b - a) > 0.25 && sung(r) / (b - a) < 0.03) {              // someone sings and it heard next to nothing: once more, in two halves
        const h = (a + b) >> 1, x = await piece(a, h, a, h), y = await piece(h, b, h, b), again = new Float32Array(r.length); again.set(x); again.set(y, x.length);
        if (sung(again) > sung(r)) r = again;
      }
      score.set(r, a * C);
    }
    heard(heardWords(score, C, chars, a, b), b / FPS, ++done / todo.length);
  }
  // keep the characters that can matter: the alphabet, and any other it thought it heard
  const keep = chars.map((_, i) => i).filter((i) => { const c = chars[i]; if (!i || c === "|" || c === "'" || (c >= "a" && c <= "z" && c.length === 1)) return true; if (!c) return false; for (let t = i; t < score.length; t += C) if (score[t] > -6) return true; return false; });
  const small = new Float32Array(n * keep.length); for (let t = 0; t < n; t++) for (let k = 0; k < keep.length; k++) small[t * keep.length + k] = score[t * C + keep[k]];
  return { score: small, frames: n, cols: keep.length, chars: keep.map((i) => chars[i]), known: [...new Set(chars.filter((c) => [...c].length === 1))], level };
}
