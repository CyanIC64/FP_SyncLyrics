"""export_htdemucs.py - turn Demucs' htdemucs_6s into an ONNX model that runs in the browser.

    python tools/export_htdemucs.py [--check SONG.wav] [--out htdemucs_6s.onnx]

Needs: pip install demucs onnx onnxruntime soundfile. The weights are downloaded on first use.

The network goes into ONNX; everything around it that ONNX/the browser handle badly is done in JavaScript
(src/demucs.worker.js) and, here, in a numpy reference that the JavaScript copies line by line:

  spec(mix)   Demucs' STFT (nfft 4096, hop 1024, reflect padding, Hann, normalized), complex as 4 channels
  ONNX        normalisation, both encoders, the cross-transformer, both decoders, de-normalisation
                inputs  mag  [1, 4, 2048, 336]  (CaC spectrogram of one 7.8 s segment)
                        mix  [1, 2, 343980]     (the same segment, waveform)
                outputs spec [1, 6, 4, 2048, 336]  (each source's CaC spectrogram)
                        wave [1, 6, 2, 343980]      (each source's time-branch waveform)
  ispec       inverse STFT of `spec`, added to `wave`
  segments    7.8 s windows, 25 % overlap, triangular weights; a short last window is padded with the real
              audio around it (Demucs' TensorChunk.padded); the song is standardised by its mono mean/std
              (demucs.api.Separator). shifts=0: deterministic.

Writes htdemucs_6s.onnx (+ .json with the sources and sizes) beside this file, or where --out says.
"""
import argparse, json, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))

NFFT, HOP = 4096, 1024
SR = 44100


def load_model():
    from demucs.pretrained import get_model
    bag = get_model('htdemucs_6s')
    m = bag.models[0]
    m.eval()
    return m


# ---- the reference the JavaScript copies -----------------------------------------------------------------------
def hann(n):
    return 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(n) / n)          # periodic, as torch.hann_window


def spec(x):
    """[C, L] -> complex [C, 2048, le]: HTDemucs._spec."""
    C, L = x.shape
    le = int(math.ceil(L / HOP))
    pad = HOP // 2 * 3
    x = np.pad(x, ((0, 0), (pad, pad + le * HOP - L)), mode='reflect')
    x = np.pad(x, ((0, 0), (NFFT // 2, NFFT // 2)), mode='reflect')   # torch.stft center=True
    nfr = 1 + (x.shape[1] - NFFT) // HOP
    w = hann(NFFT)
    idx = np.arange(NFFT)[None, :] + HOP * np.arange(nfr)[:, None]
    z = np.fft.rfft(x[:, idx] * w, axis=-1) / math.sqrt(NFFT)         # normalized=True
    z = np.transpose(z, (0, 2, 1))[:, :-1, :]                         # [C, 2048, frames]
    return z[:, :, 2:2 + le]


def ispec(z, length):
    """complex [..., 2048, le] -> [..., length]: HTDemucs._ispec."""
    *lead, F, le = z.shape
    z = z.reshape(-1, F, le)
    z = np.pad(z, ((0, 0), (0, 1), (2, 2)))
    pad = HOP // 2 * 3
    out_len = HOP * int(math.ceil(length / HOP)) + 2 * pad
    nfr = z.shape[-1]
    w = hann(NFFT)
    frames = np.fft.irfft(np.transpose(z, (0, 2, 1)), n=NFFT, axis=-1) * math.sqrt(NFFT) * w   # [B, nfr, NFFT]
    full = (nfr - 1) * HOP + NFFT
    y = np.zeros((z.shape[0], full))
    wsum = np.zeros(full)
    for f in range(nfr):
        y[:, f * HOP:f * HOP + NFFT] += frames[:, f]
        wsum[f * HOP:f * HOP + NFFT] += w * w
    y = y[:, NFFT // 2:NFFT // 2 + out_len] / np.maximum(wsum[NFFT // 2:NFFT // 2 + out_len], 1e-11)
    y = y[:, pad:pad + length]
    return y.reshape(*lead, length)


def cac(z):
    """complex [C, F, T] -> [C*2, F, T] (re, im per channel), HTDemucs._magnitude."""
    C, F, T = z.shape
    return np.stack([z.real, z.imag], axis=1).reshape(C * 2, F, T).astype(np.float32)


# ---- the ONNX part ----------------------------------------------------------------------------------------------
def wrapper(m):
    import torch

    class Core(torch.nn.Module):
        """HTDemucs.forward between _magnitude and _mask (see demucs/htdemucs.py), static segment."""

        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, mag, mix):
            m = self.m
            x = mag
            B, C, Fq, T = x.shape
            mean = x.mean(dim=(1, 2, 3), keepdim=True)
            std = x.std(dim=(1, 2, 3), keepdim=True)
            x = (x - mean) / (1e-5 + std)
            xt = mix
            meant = xt.mean(dim=(1, 2), keepdim=True)
            stdt = xt.std(dim=(1, 2), keepdim=True)
            xt = (xt - meant) / (1e-5 + stdt)
            saved, saved_t, lengths, lengths_t = [], [], [], []
            for idx, encode in enumerate(m.encoder):
                lengths.append(x.shape[-1])
                inject = None
                if idx < len(m.tencoder):
                    lengths_t.append(xt.shape[-1])
                    tenc = m.tencoder[idx]
                    xt = tenc(xt)
                    if not tenc.empty:
                        saved_t.append(xt)
                    else:
                        inject = xt
                x = encode(x, inject)
                if idx == 0 and m.freq_emb is not None:
                    frs = torch.arange(x.shape[-2], device=x.device)
                    emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                    x = x + m.freq_emb_scale * emb
                saved.append(x)
            if m.crosstransformer:
                if m.bottom_channels:
                    b, c, f, t = x.shape
                    x = x.reshape(b, c, f * t)
                    x = m.channel_upsampler(x)
                    x = x.reshape(b, -1, f, t)
                    xt = m.channel_upsampler_t(xt)
                x, xt = m.crosstransformer(x, xt)
                if m.bottom_channels:
                    b, c, f, t = x.shape
                    x = x.reshape(b, c, f * t)
                    x = m.channel_downsampler(x)
                    x = x.reshape(b, -1, f, t)
                    xt = m.channel_downsampler_t(xt)
            for idx, decode in enumerate(m.decoder):
                skip = saved.pop(-1)
                x, pre = decode(x, skip, lengths.pop(-1))
                offset = m.depth - len(m.tdecoder)
                if idx >= offset:
                    tdec = m.tdecoder[idx - offset]
                    length_t = lengths_t.pop(-1)
                    if tdec.empty:
                        pre = pre[:, :, 0]
                        xt, _ = tdec(pre, None, length_t)
                    else:
                        skip = saved_t.pop(-1)
                        xt, _ = tdec(xt, skip, length_t)
            S = len(m.sources)
            x = x.view(B, S, -1, Fq, T)
            x = x * std[:, None] + mean[:, None]
            xt = xt.view(B, S, -1, mix.shape[-1])
            xt = xt * stdt[:, None] + meant[:, None]
            return x, xt

    return Core(m)


def segment_length(m):
    return int(float(m.segment) * m.samplerate)


def separate_reference(run, wav, seg_len, n_src):
    """The whole-song procedure in numpy; `run(mag, mix)` is the network (torch or ONNX)."""
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8                  # torch .std is unbiased: matched below
    std = ref.std(ddof=1) + 1e-8
    x = (wav - mean) / std
    C, L = x.shape
    stride = int(0.75 * seg_len)
    weight = np.concatenate([np.arange(1, seg_len // 2 + 1), np.arange(seg_len - seg_len // 2, 0, -1)]).astype(np.float64)
    weight /= weight.max()
    out = np.zeros((n_src, C, L))
    wsum = np.zeros(L)
    for off in range(0, L, stride):
        chunk_len = min(seg_len, L - off)
        delta = seg_len - chunk_len
        start = off - delta // 2
        a, b = max(0, start), min(L, start + seg_len)
        seg = np.pad(x[:, a:b], ((0, 0), (a - start, start + seg_len - b)))
        z = spec(seg)
        sp, wv = run(cac(z)[None], seg[None].astype(np.float32))
        sp = sp[0].reshape(n_src, C, 2, *sp.shape[-2:])
        zc = sp[:, :, 0] + 1j * sp[:, :, 1]
        y = ispec(zc, seg_len) + wv[0]
        trim = (seg_len - chunk_len) // 2                    # center_trim
        y = y[..., trim:trim + chunk_len]
        out[..., off:off + chunk_len] += weight[:chunk_len] * y
        wsum[off:off + chunk_len] += weight[:chunk_len]
    return out / wsum * std + mean


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', help='a WAV: separate 20 s of it with torch and with the ONNX pipeline and compare')
    ap.add_argument('--out', default=os.path.join(HERE, 'htdemucs_6s.onnx'))
    a = ap.parse_args()
    import torch
    # nn.MultiheadAttention's fused fast path (aten::_native_multi_head_attention) has no ONNX form: trace the
    # plain operations instead (same maths)
    torch.backends.mha.set_fastpath_enabled(False)
    m = load_model()
    L = segment_length(m)
    core = wrapper(m).eval()
    le = int(math.ceil(L / HOP))
    mag = torch.randn(1, 4, NFFT // 2, le)
    mix = torch.randn(1, 2, L)
    if not os.path.isfile(a.out):
        print(f'exporting: segment {L} samples, {le} frames ...', flush=True)
        with torch.no_grad():
            torch.onnx.export(core, (mag, mix), a.out, input_names=['mag', 'mix'], output_names=['spec', 'wave'],
                              opset_version=17, dynamo=False, do_constant_folding=True)
        json.dump({'model': 'htdemucs_6s', 'sources': list(m.sources), 'samplerate': m.samplerate,
                   'segment': L, 'frames': le, 'nfft': NFFT, 'hop': HOP, 'overlap': 0.25},
                  open(os.path.splitext(a.out)[0] + '.json', 'w'), indent=1)
        print(f'wrote {a.out} ({os.path.getsize(a.out) / 1e6:.1f} MB)')
    # 1. the network: ONNX vs torch on random input
    import onnxruntime as ort
    sess = ort.InferenceSession(a.out, providers=['CPUExecutionProvider'])
    with torch.no_grad():
        ts, tw = core(mag, mix)
    os_, ow = sess.run(None, {'mag': mag.numpy(), 'mix': mix.numpy()})
    rel = lambda p, q: 20 * math.log10(np.sqrt(np.mean((p - q) ** 2)) / np.sqrt(np.mean(q ** 2)) + 1e-30)
    print(f'network ONNX vs torch: spec {rel(os_, ts.numpy()):.1f} dB, wave {rel(ow, tw.numpy()):.1f} dB')
    # 2. the whole pipeline on music: numpy+ONNX vs Demucs itself
    if a.check:
        import soundfile as sf
        from demucs.apply import apply_model
        wav, sr = sf.read(a.check, dtype='float32', always_2d=True)
        assert sr == SR, f'{a.check}: {sr} Hz, need {SR}'
        wav = wav.T[:, :20 * SR]
        if wav.shape[0] == 1:
            wav = np.repeat(wav, 2, 0)
        ref = wav.mean(0)
        mean, std = ref.mean(), ref.std(ddof=1) + 1e-8
        with torch.no_grad():
            want = apply_model(m, torch.from_numpy((wav - mean) / std)[None], shifts=0, split=True,
                               overlap=0.25)[0].numpy() * std + mean
        got = separate_reference(lambda mg, mx: sess.run(None, {'mag': mg, 'mix': mx}), wav, L, len(m.sources))
        for i, s in enumerate(m.sources):
            print(f'  {s:7s} numpy+ONNX vs Demucs: {rel(got[i], want[i]):.1f} dB')
        np.save(os.path.join(HERE, '_check_in.npy'), wav)
        np.save(os.path.join(HERE, '_check_out.npy'), got.astype(np.float32))
    return 0


if __name__ == '__main__':
    sys.exit(main())
