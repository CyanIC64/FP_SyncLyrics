#!/usr/bin/env python3
"""Put the converted models into public/models/ in packs of under 40 MB (GitHub takes no file over 100 MB), each with its
size and SHA-256, so that the page can check what it downloaded.

    python tools/export_singer.py MODEL_FOLDER singer_onnx --bits 4
    python tools/pack_models.py --singer singer_onnx

    python tools/export_htdemucs.py --out htdemucs_6s.onnx
    python tools/pack_models.py --demucs htdemucs_6s.onnx"""
import argparse
import hashlib
import json
from pathlib import Path

MODELS = Path(__file__).resolve().parent.parent / "public" / "models"
PACK = 40_000_000


def pack_singer(folder: Path, to: Path) -> None:
    """Many small files (one per layer) -> singer.packNN and singer.json: file -> [pack, first byte, bytes]."""
    for old in to.glob("singer.pack*"):
        old.unlink()
    packs, files, now = [], {}, b""

    def close() -> None:
        nonlocal now
        name = f"singer.pack{len(packs) + 1:02d}"
        (to / name).write_bytes(now)
        packs.append({"name": name, "bytes": len(now), "sha256": hashlib.sha256(now).hexdigest()})
        now = b""

    for f in sorted(folder.iterdir()):
        data = f.read_bytes()
        if now and len(now) + len(data) > PACK:
            close()
        files[f.name] = [len(packs), len(now), len(data)]
        now += data
    close()
    (to / "singer.json").write_text(json.dumps({"packs": packs, "files": files}, indent=1), encoding="utf-8", newline="\n")
    print(f"singing model -> {len(packs)} packs")


def pack_demucs(model: Path, to: Path) -> None:
    """One file -> htdemucs_6s.onnx.partN and htdemucs_6s.json, which names them."""
    data, meta = model.read_bytes(), json.loads(model.with_suffix(".json").read_text(encoding="utf-8"))
    for old in to.glob("htdemucs_6s.onnx.part*"):
        old.unlink()
    parts = []
    for i in range(0, len(data), PACK):
        parts.append(f"htdemucs_6s.onnx.part{len(parts) + 1}")
        (to / parts[-1]).write_bytes(data[i:i + PACK])
    meta.update(bytes=len(data), parts=parts, sha256=hashlib.sha256(data).hexdigest())
    (to / "htdemucs_6s.json").write_text(json.dumps(meta, indent=1), encoding="utf-8", newline="\n")
    print(f"Demucs -> {len(parts)} parts")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--singer", type=Path, help="the folder export_singer.py wrote")
    ap.add_argument("--demucs", type=Path, help="the model export_htdemucs.py wrote")
    ap.add_argument("--to", type=Path, default=MODELS)
    a = ap.parse_args()
    if not a.singer and not a.demucs:
        ap.error("nothing to do: give --singer or --demucs")
    a.to.mkdir(parents=True, exist_ok=True)
    if a.singer:
        pack_singer(a.singer, a.to)
    if a.demucs:
        pack_demucs(a.demucs, a.to)


if __name__ == "__main__":
    main()
