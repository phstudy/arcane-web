"""Regenerates tests/fixtures/lzma-vectors.json from synthetic, seeded payloads (no game data).

    uv run --no-project --with lz4 python tests/fixtures/make_vectors.py

LZMA: Python's lzma FORMAT_ALONE (5 props bytes, 8-byte size, raw stream with an end marker); the test strips the
13-byte header and decodes with the known size, as a bundle block is decoded. LZ4: lz4.block without the size prefix.
"""

import base64
import hashlib
import json
import lzma
import pathlib
import random

import lz4.block


def text(rng: random.Random, n: int) -> bytes:
    words = [b"alpha", b"beta", b"gamma", b"delta", b"hero", b"skill", b"mana", b"turn", b"\n", b", "]
    out = bytearray()
    while len(out) < n:
        out += rng.choice(words) + b" "
    return bytes(out[:n])


def payloads() -> dict[str, bytes]:
    rng = random.Random(29)
    block = rng.randbytes(2048)
    ints = b"".join(i.to_bytes(4, "little") + (i * 7 % 251).to_bytes(2, "little") for i in range(1500))
    return {
        "empty": b"",
        "short": b"hello, unity",
        "random": rng.randbytes(1024),
        "text": text(rng, 12_000),
        "zeros": bytes(1 << 20),
        "zeros-64k": bytes(1 << 16),
        "far-repeat": block + bytes(300_000) + block + bytes(5) + block[:1000],
        "records": ints,
    }


LZMA_CASES = [
    ("empty", {}),
    ("short", {}),
    ("random", {}),
    ("text", {}),
    ("text", {"lc": 0, "lp": 2, "pb": 0, "dict_size": 1 << 16}),
    ("text", {"lc": 4, "lp": 0, "pb": 4}),
    ("zeros", {}),
    ("far-repeat", {"dict_size": 1 << 20}),
    ("records", {"lc": 1, "lp": 2, "pb": 2}),
]

LZ4_CASES = [("empty", "default"), ("short", "default"), ("random", "default"), ("text", "default"),
             ("text", "high_compression"), ("zeros-64k", "high_compression"), ("records", "high_compression")]


def main() -> None:
    data = payloads()
    lzma_vectors = []
    for name, opts in LZMA_CASES:
        filt = {"id": lzma.FILTER_LZMA1, "preset": 6, **opts}
        packed = lzma.compress(data[name], format=lzma.FORMAT_ALONE, filters=[filt])
        lzma_vectors.append({
            "name": f"{name} {opts}" if opts else name,
            "props": base64.b64encode(packed[:5]).decode(),
            "data": base64.b64encode(packed[13:]).decode(),
            "size": len(data[name]),
            "sha256": hashlib.sha256(data[name]).hexdigest(),
        })
    lz4_vectors = []
    for name, mode in LZ4_CASES:
        packed = lz4.block.compress(data[name], mode=mode, store_size=False)
        lz4_vectors.append({
            "name": f"{name} {mode}",
            "data": base64.b64encode(packed).decode(),
            "size": len(data[name]),
            "sha256": hashlib.sha256(data[name]).hexdigest(),
        })
    out = pathlib.Path(__file__).with_name("lzma-vectors.json")
    out.write_text(json.dumps({"lzma": lzma_vectors, "lz4": lz4_vectors}, indent=1) + "\n")
    print(out, out.stat().st_size)


if __name__ == "__main__":
    main()
