# Sync Lyrics

Put the lyrics of a song in time, syllable by syllable. Tap along, or let the computer listen to the singer and do it for
you. Everything runs in the browser: there is no server part, and your songs never leave your computer.

![The Check step: the lines of a song, and each syllable of the selected line under the loudness of the voice](docs/screenshot.png)

- **Three steps**: Text, Timing, Check. Type or paste the lyrics, time them, then go through the lines that need a look.
- **Time it for me**: a model made for singing listens to the whole song, then all the lines are fitted to it at once.
- **Songs without a separate voice** work too: the voice is separated first, in the browser.
- **Splits words into syllables** in English, Spanish, Italian, Portuguese, French, German, Dutch, Russian, Indonesian and
  Malay, also when a song mixes them.
- **Numbers and odd words**: 2004 or 24/7 are timed however they are sung, and any syllable can be given its sound without
  changing the lyrics. A word split into its letters, such as U-S-A, is also listened for by the sound of the letters.

It opens songs in the `.feedpak` format, described [below](#the-feedpak-file), and custom songs (CDLC) in the
[`.psarc`](#songs-in-a-psarc) format.

## Use

1. **Open** a `.feedpak` or a `.psarc`, or drop it on the page.
2. **Text**: type or paste the lyrics, one sung line per row. *Split words into syllables* adds the hyphens. For a syllable
   that is sung differently from how it is written, point at it when it is underlined, or put the cursor in it and choose
   *Set it for the syllable at the cursor*. Lyrics can also be imported from a JSON file, LRCLib's included.
3. **Timing**: play the song and tap Space on every syllable, or choose **Time it for me**.
4. **Check**: go through the lines that need a look. Drag or type times, or change what a syllable is *sung as* and time it
   again. Then **Save to song**.

Chrome and Edge ask for permission and then write into the file you opened. Other browsers, or when you say no, download a
new copy. Only the lyrics and what belongs to them change; everything else in the song file is copied as it is.
Unsaved work is kept in the browser and comes back when you open the same song again.

### What it needs

A current Chrome, Edge or Firefox on a desktop computer. Safari has not been tested.

*Time it for me* also needs about 2 GB of free memory, and downloads its models once:

| | Size | When |
|---|---|---|
| Singing model | 372 MB | the first time |
| ONNX Runtime | 29 MB | the first time |
| Demucs | 115 MB | for a `.psarc`, and a `.feedpak` without a `vocals` stem |

The models are checked and stay in the browser's storage; an interrupted download goes on where it stopped. On a
laptop with a simple graphics chip, listening takes a little longer than the song itself, and separating the voice about
twice as long as the song. Without a graphics card that the browser can use (WebGPU) the processor does the work, and
listening alone takes about six times as long as the song. The same song again takes seconds, also with corrected lyrics.

## Put it on Vercel

The finished site is in [`public/`](public), and [`vercel.json`](vercel.json) tells Vercel to serve it as it is. There is
nothing to build or to set.

1. In Vercel choose **Add New… → Project** and import this repository, or your fork of it.
2. Press **Deploy**.

Good to know:

- Import the repository rather than running `vercel` on your computer: the command line tool takes 100 MB at most on the free
  Hobby plan, and the site is 517 MB with its models.
- The Hobby plan includes 100 GB of traffic a month. That is about 190 first-time visitors who download everything; visitors
  who come back, or who only tap along, need next to nothing.

Any other static host works too: upload the contents of `public/`.

## Run it on your own computer

```
git clone https://github.com/CyanIC64/FP_SyncLyrics.git
cd FP_SyncLyrics
npm start
```

Then open <http://localhost:8000>. This needs [Node.js](https://nodejs.org) 20 or newer, and no `npm install`.
`public/index.html` also opens straight from the disk, but then only for tapping along: browsers do not let a page on the
disk read the models.

## Change it

```
npm ci
npm run build
```

This turns `src/` into `public/index.html` and the two workers in `public/models/`. Commit `public/` together with your
change, since that folder is what gets served.

| | |
|---|---|
| `src/index.html` | the page: its look and the three steps |
| `src/web.js` | opens and saves songs, prepares the sound, keeps the session |
| `src/psarcsong.js`, `psarc.js`, `psarcwrite.js` | reads a `.psarc` song and writes its lyrics |
| `src/lettering.js`, `letters.bin` | the letters of the lyrics in a `.psarc` |
| `src/auto.js` | *Time it for me* on the page's side |
| `src/singer.worker.js`, `hear.js` | runs the singing model over the song |
| `src/align.js` | fits the lyrics to what the model heard |
| `src/syllables.js`, `syllable_rules.json` | splits words into syllables, and finds out the language |
| `src/said.js`, `number_words.json` | how numbers can be said |
| `src/demucs.worker.js` | separates the voice |
| `src/packs.js` | downloads, checks and keeps the models |
| `tools/` | converts the models to ONNX and packs them; only needed to replace a model |

## The .feedpak file

A `.feedpak` is a zip file with a `manifest.yaml`. Sync Lyrics uses these parts of it:

```yaml
title: Amazing Grace
artist: Traditional
stems:                     # the sound: a "vocals" stem and the rest, or one "full" mix
  - { id: vocals, file: stems/vocals.ogg }
  - { id: other, file: stems/other.ogg }
lyrics: lyrics.json        # written by Sync Lyrics when there is none yet
```

`lyrics.json` is a list of syllables with their start and length in seconds. A `-` at the end joins a syllable to the
next one, and a `+` ends the line:

```json
[
  { "t": 1.2, "d": 0.7, "w": "A-" },
  { "t": 1.9, "d": 1.4, "w": "ma-" },
  { "t": 3.3, "d": 0.5, "w": "zing" },
  { "t": 3.8, "d": 1.9, "w": "grace+" }
]
```

## Songs in a .psarc

Sync Lyrics helps people who make or repair custom songs (CDLC). It opens a finished `.psarc` for PC (`_p.psarc`) or Mac
(`_m.psarc`) and gives it lyrics, or better ones.

- **What it reads**: title, beats, the lyrics that are there, and the sound. The sound is one full mix, so *Time it for me*
  separates the voice first.
- **What it writes**: the lyrics. A song without a lyrics part gets one, and the song's own lists of its parts name it. All
  other files are copied as they are. The new file is read back and compared with the old one before anything is written.
- **Times**: programs show a syllable a tenth of a second before its time in a `.psarc`. The lyrics are written that much
  later, so that they show when they are sung.
- **Letters**: Western European letters show by themselves. For others, such as Cyrillic, the song gets its own lettering,
  drawn in Noto Sans.
- **A syllable** has room for 47 bytes: 47 plain letters, fewer with accents or in other scripts. Longer ones are cut.
- **Sung as**: a `.psarc` has no place for it, so it stays in this browser.
- **Not opened**: official DLC, files with several songs, and files for consoles. Official DLC is known by the signature on
  its parts, and the page refuses it.

A browser may name a second download `song_p (1).psarc`. Give it its old name back: it has to end in `_p.psarc` or `_m.psarc`.

## Privacy

Songs are opened and saved on your own computer. Nothing is uploaded, and the page loads nothing from other sites: the
models come from the same place as the page.

## Licence

[MIT](LICENSE). Sync Lyrics is an independent tool: it is not made or endorsed by the makers of any program that plays these
files, and it contains none of their pictures, sounds or fonts.

These parts are by others:

- [w2v-bert-2.0-music-lyrics-ctc](https://huggingface.co/mrfakename/w2v-bert-2.0-music-lyrics-ctc) by mrfakename, MIT: the
  singing model, converted to ONNX with its weights packed to 4 bits.
- [Demucs](https://github.com/facebookresearch/demucs) (htdemucs_6s) by Meta, MIT, converted to ONNX.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 by Microsoft, MIT.
- [js-yaml](https://github.com/nodeca/js-yaml) 4.1.0, MIT.
- [ww2ogg-ts](https://github.com/warths/ww2ogg-ts) by warths, after [ww2ogg](https://github.com/hcs64/ww2ogg) by Adam
  Gashlin, BSD: turns the sound of a `.psarc` into Ogg.
- `src/letters.bin`, the table of the usual lyric letters, from the libraries of DLC Builder by Tapio Malmberg, MIT.
- `public/fonts/NotoSans-Bold.ttf`, [Noto Sans](https://github.com/notofonts/latin-greek-cyrillic), SIL Open Font License; see
  [its licence](public/fonts/OFL.txt).
- `hyph_en_US.dic`, English hyphenation patterns by László Németh, based on the plain TeX hyphenation table and the TUGboat
  hyphenation exceptions list (Copyright 2007 TeX Users Group). BSD-style; see
  [its licence](src/hyph_en_US.LICENSE.txt).

The notices of these parts are in [THIRD_PARTY.txt](THIRD_PARTY.txt).
