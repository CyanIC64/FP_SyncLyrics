#!/usr/bin/env python3
"""Turn the singing model into small ONNX files a browser can run: one per layer.

    python export_singer.py MODEL_FOLDER OUT_DIR [--bits 8]

MODEL_FOLDER: a download of mrfakename/w2v-bert-2.0-music-lyrics-ctc (MIT licence). One file per layer means that no
more than one layer is ever held twice in memory, and that every file is well under a host's size limit. The matrices
are packed to 8 (or 4) bits in blocks (MatMulNBits); everything small stays as it is. The files are written directly
in ONNX's format, so nothing but numpy is needed.

  first.onnx   features [1,T,160]           -> x [1,T,1024]
  layerNN.onnx x, rel [1,1,T,T] (int32)      -> y        rel: clip(column - row, -64, 8) + 64
  last.onnx    x                            -> scores [1,T,921], log chance of every character
  chars.json   the characters"""
import argparse
import json
import struct
from pathlib import Path

import numpy as np

# ── ONNX's file format, as far as it is needed ───────────────────────────────
F32, U8, I32, I64 = 1, 2, 6, 7


def _int(n: int) -> bytes:
    n &= (1 << 64) - 1
    out = b""
    while n > 127:
        out += bytes([n & 127 | 128])
        n >>= 7
    return out + bytes([n])


def _f(field: int, v) -> bytes:
    if isinstance(v, int):
        return _int(field << 3) + _int(v)
    if isinstance(v, float):
        return _int(field << 3 | 5) + struct.pack("<f", v)
    v = v.encode() if isinstance(v, str) else v
    return _int(field << 3 | 2) + _int(len(v)) + v


def _tensor(name: str, a: np.ndarray) -> bytes:
    kind = {"float32": F32, "uint8": U8, "int32": I32, "int64": I64}[a.dtype.name]
    return b"".join(_f(1, int(d)) for d in a.shape) + _f(2, kind) + _f(8, name) + _f(9, a.tobytes())


def _attr(name: str, v) -> bytes:
    if isinstance(v, int):
        return _f(1, name) + _f(3, v) + _f(20, 2)
    if isinstance(v, float):
        return _f(1, name) + _f(2, v) + _f(20, 1)
    return _f(1, name) + b"".join(_f(8, int(x)) for x in v) + _f(20, 7)


def _value(name: str, kind: int, dims) -> bytes:
    shape = b"".join(_f(1, _f(1, d) if isinstance(d, int) else _f(2, d)) for d in dims)
    return _f(1, name) + _f(2, _f(1, _f(1, kind) + _f(2, shape)))


class Graph:
    def __init__(self, bits: int, block: int) -> None:
        self.nodes, self.inits, self.n, self.bits, self.block = [], [], 0, bits, block

    def const(self, a: np.ndarray) -> str:
        self.n += 1
        self.inits.append(_f(5, _tensor(f"c{self.n}", np.ascontiguousarray(a))))
        return f"c{self.n}"

    def op(self, kind: str, *inputs: str, out: str = "", domain: str = "", **attrs) -> str:
        self.n += 1
        out = out or f"v{self.n}"
        self.nodes.append(_f(1, b"".join(_f(1, i) for i in inputs) + _f(2, out) + _f(3, f"n{self.n}") + _f(4, kind)
                             + b"".join(_f(5, _attr(k, v)) for k, v in attrs.items()) + (_f(7, domain) if domain else b"")))
        return out

    def ints(self, *v: int) -> str:
        return self.const(np.array(v, np.int64))

    def num(self, v: float) -> str:
        return self.const(np.array(v, np.float32))

    def norm(self, x: str, w: np.ndarray, b: np.ndarray) -> str:
        return self.op("LayerNormalization", x, self.const(w), self.const(b), axis=-1, epsilon=1e-5)

    def swish(self, x: str) -> str:
        return self.op("Mul", x, self.op("Sigmoid", x))

    def linear(self, x: str, w: np.ndarray, b: np.ndarray | None = None) -> str:
        """x times a matrix [out, in], packed to a few bits: every `block` weights share one scale."""
        out, k = w.shape
        n = -(-k // self.block)
        half = 1 << (self.bits - 1)
        v = np.zeros((out, n * self.block), np.float32)
        v[:, :k] = w
        v = v.reshape(out, n, self.block)
        big = np.take_along_axis(v, np.abs(v).argmax(axis=2)[..., None], 2)       # the largest, with its sign, sits on -half
        scale = np.where(big == 0, 1.0, big / -half).astype(np.float32)
        q = np.clip(np.rint(v / scale) + half, 0, 2 * half - 1).astype(np.uint8)
        if self.bits == 4:
            q = q[..., 0::2] | q[..., 1::2] << 4
        y = self.op("MatMulNBits", x, self.const(q), self.const(scale[..., 0]), domain="com.microsoft",
                    K=k, N=out, bits=self.bits, block_size=self.block, accuracy_level=4)
        return y if b is None else self.op("Add", y, self.const(b))

    def save(self, path: Path, inputs: list, output: tuple) -> None:
        g = (b"".join(self.nodes) + _f(2, path.stem) + b"".join(self.inits)
             + b"".join(_f(11, _value(*i)) for i in inputs) + _f(12, _value(*output)))
        path.write_bytes(_f(1, 9) + _f(2, "export_singer.py") + _f(7, g) + _f(8, _f(1, "") + _f(2, 17))
                         + _f(8, _f(1, "com.microsoft") + _f(2, 1)))


# ── the model ────────────────────────────────────────────────────────────────
class Weights:
    def __init__(self, path: Path) -> None:
        self.f = open(path, "rb")
        n = struct.unpack("<Q", self.f.read(8))[0]
        self.index = json.loads(self.f.read(n))
        self.base = 8 + n

    def __call__(self, name: str) -> np.ndarray:
        e = self.index[name]
        assert e["dtype"] == "F32"
        a, b = e["data_offsets"]
        self.f.seek(self.base + a)
        return np.frombuffer(self.f.read(b - a), np.float32).reshape(e["shape"])


def layer(g: Graph, w) -> None:
    def norm(x, name):
        return g.norm(x, w(name + ".weight"), w(name + ".bias"))

    def lin(x, name):
        return g.linear(x, w(name + ".weight"), w(name + ".bias"))

    def half_step(x, name, out=""):
        y = lin(g.swish(lin(norm(x, name + "_layer_norm"), name + ".intermediate_dense")), name + ".output_dense")
        return g.op("Add", g.op("Mul", y, g.num(0.5)), x, out=out)

    x = half_step("x", "ffn1")
    # attention: 16 heads of 64; how far apart two frames are counts too (73 distances)
    h = norm(x, "self_attn_layer_norm")
    split = g.ints(1, -1, 16, 64)
    q, k, v = (g.op("Transpose", g.op("Reshape", lin(h, "self_attn.linear_" + c), split), perm=p)
               for c, p in (("q", [0, 2, 1, 3]), ("k", [0, 2, 3, 1]), ("v", [0, 2, 1, 3])))
    score = g.op("MatMul", q, k)
    far = g.op("MatMul", q, g.const(w("self_attn.distance_embedding.weight").T))
    far = g.op("GatherElements", far, g.op("Expand", "rel", g.op("Shape", score)), axis=3)
    a = g.op("Softmax", g.op("Mul", g.op("Add", score, far), g.num(64 ** -0.5)), axis=-1)
    y = g.op("Reshape", g.op("Transpose", g.op("MatMul", a, v), perm=[0, 2, 1, 3]), g.ints(1, -1, 1024))
    x = g.op("Add", lin(y, "self_attn.linear_out"), x)
    # convolution over time, looking back only; its two 1-wide convolutions are plain matrices
    h = g.linear(norm(x, "conv_module.layer_norm"), w("conv_module.pointwise_conv1.weight")[..., 0])
    left = g.op("Slice", h, g.ints(0), g.ints(1024), g.ints(2))
    gate = g.op("Slice", h, g.ints(1024), g.ints(2048), g.ints(2))
    h = g.op("Transpose", g.op("Mul", left, g.op("Sigmoid", gate)), perm=[0, 2, 1])
    h = g.op("Conv", h, g.const(w("conv_module.depthwise_conv.weight")), group=1024, kernel_shape=[31], pads=[30, 0])
    h = g.swish(norm(g.op("Transpose", h, perm=[0, 2, 1]), "conv_module.depthwise_layer_norm"))
    x = g.op("Add", g.linear(h, w("conv_module.pointwise_conv2.weight")[..., 0]), x)
    x = half_step(x, "ffn2")
    g.op("LayerNormalization", x, g.const(w("final_layer_norm.weight")), g.const(w("final_layer_norm.bias")),
         out="y", axis=-1, epsilon=1e-5)


def export(model: Path, out: Path, bits: int) -> None:
    out.mkdir(parents=True, exist_ok=True)
    w = Weights(model / "model.safetensors")
    block = 128 if bits == 8 else 32
    g, p = Graph(8, 32), "wav2vec2_bert.feature_projection."
    h = g.norm("features", w(p + "layer_norm.weight"), w(p + "layer_norm.bias"))
    g.op("Add", g.op("MatMul", h, g.const(w(p + "projection.weight").T)), g.const(w(p + "projection.bias")), out="x")
    g.save(out / "first.onnx", [("features", F32, [1, "T", 160])], ("x", F32, [1, "T", 1024]))
    for i in range(24):
        g = Graph(bits, block)
        layer(g, lambda n, i=i: w(f"wav2vec2_bert.encoder.layers.{i}.{n}"))
        g.save(out / f"layer{i:02d}.onnx", [("x", F32, [1, "T", 1024]), ("rel", I32, [1, 1, "T", "T"])],
               ("y", F32, [1, "T", 1024]))
    g = Graph(8, 32)
    h = g.op("Add", g.op("MatMul", "x", g.const(w("lm_head.weight").T)), g.const(w("lm_head.bias")))
    g.op("LogSoftmax", h, out="scores", axis=-1)
    g.save(out / "last.onnx", [("x", F32, [1, "T", 1024])], ("scores", F32, [1, "T", 921]))
    vocab = json.loads((model / "vocab.json").read_text(encoding="utf-8"))
    chars = [""] * (max(vocab.values()) + 1)
    for ch, i in vocab.items():
        chars[i] = ch
    (out / "chars.json").write_text(json.dumps(chars, ensure_ascii=False), encoding="utf-8")
    print(f"{bits} bits: {sum(f.stat().st_size for f in out.iterdir()) / 1e6:.0f} MB in {len(list(out.iterdir()))} files,"
          f" the largest {max(f.stat().st_size for f in out.iterdir()) / 1e6:.1f} MB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--bits", type=int, choices=(4, 8), default=8)
    a = ap.parse_args()
    export(a.model, a.out, a.bits)
