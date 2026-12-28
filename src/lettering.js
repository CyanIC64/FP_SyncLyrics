/* Lettering for lyrics in letters that a .psarc song cannot show by itself, such as Cyrillic: a picture of the letters
   with their shadow (.dds, DXT5) and where each one is on it. The red channel is the letter, the blue one its shadow. */
const PX = 32, WIDTH = 1024, HEIGHT = 512, ROW = 52, BASE = 38, SIDE = 4, TOP = 6, SPACE = 9;   // capitals 23 pixels tall
const FONT = `700 ${PX}px "Sync Lyrics letters", "Noto Sans CJK SC", "Yu Gothic", "Microsoft YaHei", "Hiragino Sans", sans-serif`;
let font = null;
const loadFont = () => (font ||= new FontFace("Sync Lyrics letters", `url("${new URL("fonts/NotoSans-Bold.ttf", document.baseURI)}")`, { weight: "700" })
  .load().then((f) => document.fonts.add(f), () => { font = null; }));                          // not there: the computer's own bold letters

function blur(a, w, h, sigma) {
  const r = Math.ceil(3 * sigma), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))), sum = k.reduce((x, y) => x + y);
  const pass = (from, step, len, lines, jump) => { const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < len; i++) { let v = 0; for (let j = -r; j <= r; j++) { const q = i + j; if (q >= 0 && q < len) v += k[j + r] * from[l * jump + q * step]; } to[l * jump + i * step] = v / sum; }
    return to; };
  return pass(pass(a, 1, w, h, w), w, h, w, 1);
}

/** chars: a list of letters. Gives { dds, width, height, symbols: [[letter, outer box, inner box]], without: [letters there is no picture for] };
    boxes are top, left, bottom, right, as parts of the picture. */
export async function drawLetters(chars) {
  await loadFont();
  const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.font = FONT; g.fillStyle = "#fff"; g.textBaseline = "alphabetic"; return g; };
  const small = canvas(96, 64), look = (c) => { small.clearRect(0, 0, 96, 64); small.fillText(c, 16, 44); return small.getImageData(0, 0, 96, 64).data.join(); };
  const none = look("\u{10FFFF}"), all = [...new Set([...chars, ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))])].sort();
  const without = all.filter((c) => c !== " " && look(c) === none), placed = [];
  let x = 0, row = 0;
  for (const c of all) {
    if (without.includes(c)) continue;
    const m = small.measureText(c), left = Math.min(0, Math.floor(-m.actualBoundingBoxLeft)), inner = Math.max(Math.round(m.width), Math.ceil(m.actualBoundingBoxRight)) - left + 1, outer = c === " " ? SPACE : inner + 2 * SIDE;
    if (x + outer > WIDTH) { x = 0; row++; }
    placed.push({ c, x, y: row * ROW, left, inner, outer });
    x += Math.ceil(outer / 4) * 4;                                       // the picture is packed in squares of 4 pixels
  }
  let height = HEIGHT; while ((row + 1) * ROW > height) height *= 2;
  const g = canvas(WIDTH, height), symbols = [];
  for (const p of placed) {
    if (p.c !== " ") g.fillText(p.c, p.x + SIDE - p.left, p.y + BASE);
    const a = p.c === " " ? p.x : p.x + SIDE, b = p.c === " " ? p.x + p.outer : a + p.inner;
    symbols.push([p.c, [p.y / height, p.x / WIDTH, (p.y + ROW) / height, (p.x + p.outer) / WIDTH], [(p.y + TOP) / height, a / WIDTH, (p.y + ROW - TOP) / height, b / WIDTH]]);
  }
  const n = WIDTH * height, px = g.getImageData(0, 0, WIDTH, height).data, letter = new Float32Array(n), moved = new Float32Array(n);
  for (let i = 0; i < n; i++) letter[i] = px[4 * i + 3] / 255;
  for (let y = 2; y < height; y++) for (let i = 2; i < WIDTH; i++) moved[y * WIDTH + i] = letter[(y - 2) * WIDTH + i - 2];
  const shadow = blur(moved, WIDTH, height, 0.8), alpha = shadow.map((s, i) => letter[i] + s * (1 - letter[i]));
  // clear pixels take the colour of the nearest letter or shadow, or a wrong one shows at the edges
  const nearLetter = blur(letter, WIDTH, height, 1.5), nearAlpha = blur(alpha, WIDTH, height, 1.5);
  const share = alpha.map((a, i) => Math.min(1, a > 0.03 ? letter[i] / a : nearAlpha[i] > 1e-4 ? nearLetter[i] / nearAlpha[i] : 1));
  return { dds: pack(share, alpha, WIDTH, height), width: WIDTH, height, symbols, without };
}

function pack(share, alpha, w, h) {
  const out = new Uint8Array(128 + w * h), v = new DataView(out.buffer);
  [0x20534444, 124, 0x81007, h, w, w * h].forEach((x, i) => v.setUint32(4 * i, x, true));
  v.setUint32(76, 32, true); v.setUint32(80, 4, true); v.setUint32(84, 0x35545844, true); v.setUint32(108, 0x1000, true);
  let at = 128;
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4, at += 16) {
    const a = [], s = [];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const q = (y + j) * w + x + i; a.push(Math.round(255 * alpha[q])); s.push(share[q]); }
    const a0 = Math.max(...a), a1 = Math.min(...a); out[at] = a0; out[at + 1] = a1;
    if (a0 > a1) { let bits = 0n; a.forEach((x, i) => { const k = Math.round(7 * (a0 - x) / (a0 - a1)); bits |= BigInt(k === 0 ? 0 : k === 7 ? 1 : k + 1) << BigInt(3 * i); }); for (let i = 0; i < 6; i++) out[at + 2 + i] = Number((bits >> BigInt(8 * i)) & 255n); }
    const s0 = Math.max(...s), s1 = Math.min(...s), colour = (x) => { const r = Math.round(31 * x); return (r << 11) | (31 - r); };
    v.setUint16(at + 8, colour(s0), true); v.setUint16(at + 10, colour(s1), true);
    if (s0 > s1) { let bits = 0; s.forEach((x, i) => { bits |= [0, 2, 3, 1][Math.round(3 * (s0 - x) / (s0 - s1))] << (2 * i); }); v.setUint32(at + 12, bits >>> 0, true); }
  }
  return out;
}
