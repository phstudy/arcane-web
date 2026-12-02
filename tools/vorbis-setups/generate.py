"""Makes src/unity/vorbis-setups.bin: the Vorbis setup headers an FSB5 Vorbis stream needs to become an Ogg Vorbis file.

    python3 tools/vorbis-setups/generate.py [--libvorbis DIR]

An FSB5 Vorbis stream holds its audio packets and the CRC-32 of its setup header, not the header. Each header is the
one libvorbis's encoder (BSD) writes for a quality, channel count and sample rate (table.py names them); this runs the
encoder for each, checks the header's CRC-32 against the table and writes them all, deflated (zlib), as

    "AVS1" | u32 count | per header: u32 crc, u8 log2(short block), u8 log2(long block), u16 0, u32 length, bytes

Needs libvorbis and libvorbisenc (shared libraries; e.g. Homebrew's libvorbis).
"""

from __future__ import annotations

import argparse
import ctypes
import ctypes.util
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from table import TABLE  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "src" / "unity" / "vorbis-setups.bin"
OV_ECTL_COUPLING_SET = 0x41


class OggPacket(ctypes.Structure):
    _fields_ = [
        ("packet", ctypes.POINTER(ctypes.c_ubyte)),
        ("bytes", ctypes.c_long),
        ("b_o_s", ctypes.c_long),
        ("e_o_s", ctypes.c_long),
        ("granulepos", ctypes.c_longlong),
        ("packetno", ctypes.c_longlong),
    ]


def load(name: str, folder: str | None) -> ctypes.CDLL:
    if folder:
        for ext in ("dylib", "so"):
            p = Path(folder) / f"lib{name}.{ext}"
            if p.exists():
                return ctypes.CDLL(str(p))
    found = ctypes.util.find_library(name)
    if not found:
        sys.exit(f"lib{name} not found (pass --libvorbis <folder holding it>)")
    return ctypes.CDLL(found)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--libvorbis", help="folder holding libvorbis and libvorbisenc")
    args = ap.parse_args()
    vorbis = load("vorbis", args.libvorbis)
    enc = load("vorbisenc", args.libvorbis)
    enc.vorbis_encode_setup_vbr.argtypes = [ctypes.c_void_p, ctypes.c_long, ctypes.c_long, ctypes.c_float]
    enc.vorbis_encode_ctl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
    vorbis.vorbis_info_blocksize.argtypes = [ctypes.c_void_p, ctypes.c_int]
    out = bytearray(b"AVS1" + struct.pack("<I", len(TABLE)))
    for crc, quality, channels, rate in TABLE:
        # opaque libvorbis structs, larger than they are
        info, comment, dsp = (ctypes.create_string_buffer(n) for n in (1024, 1024, 8192))
        vorbis.vorbis_info_init(info)
        vorbis.vorbis_comment_init(comment)
        # the quality 1..100 as libvorbis's -0.1..1.0
        if enc.vorbis_encode_setup_vbr(info, channels, rate, ctypes.c_float(-0.1 + 1.1 * (quality - 1) / 99)):
            sys.exit(f"libvorbis refused quality {quality}, {channels} channels, {rate} Hz")
        coupling = ctypes.c_int(1)
        enc.vorbis_encode_ctl(info, OV_ECTL_COUPLING_SET, ctypes.byref(coupling))
        if enc.vorbis_encode_setup_init(info) or vorbis.vorbis_analysis_init(dsp, info):
            sys.exit(f"libvorbis could not set up quality {quality}, {channels} channels, {rate} Hz")
        ident, comm, setup = OggPacket(), OggPacket(), OggPacket()
        vorbis.vorbis_analysis_headerout(dsp, comment, ctypes.byref(ident), ctypes.byref(comm), ctypes.byref(setup))
        header = bytes(setup.packet[: setup.bytes])
        if zlib.crc32(header) != crc:
            sys.exit(f"the header for quality {quality}, {channels} channels, {rate} Hz has CRC-32 {zlib.crc32(header)}, not {crc}")
        short, long_ = (vorbis.vorbis_info_blocksize(info, i) for i in (0, 1))
        out += struct.pack("<IBBHI", crc, short.bit_length() - 1, long_.bit_length() - 1, 0, len(header)) + header
    OUT.write_bytes(zlib.compress(bytes(out), 9))
    print(f"{OUT}: {len(TABLE)} headers, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
