#!/usr/bin/env python3
"""Regenerate the bundled offline global terrain basemap (Natural Earth I)."""
import argparse
import base64
import hashlib
import io
from pathlib import Path
import urllib.request
import zipfile

from PIL import Image

SOURCE = "https://naturalearth.s3.amazonaws.com/50m_raster/NE1_50M_SR.zip"
ARCHIVE_MD5 = "f193805e403ff7322aec64a8f80a2a9c"
OUTPUT = Path(__file__).resolve().parents[1] / "data" / "terrain.js"


def materialize(data, output):
    if hashlib.md5(data, usedforsecurity=False).hexdigest() != ARCHIVE_MD5:
        raise ValueError("Unexpected Natural Earth archive digest")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = [name for name in archive.namelist() if name.lower().endswith(".tif")]
        if len(members) != 1:
            raise ValueError("Expected one world raster")
        with archive.open(members[0]) as member:
            with Image.open(io.BytesIO(member.read())) as raster:
                if raster.width != 2 * raster.height or raster.height < 1024:
                    raise ValueError("Expected full-world 2:1 raster")
                image = raster.convert("RGB").resize((2048, 1024), Image.Resampling.LANCZOS)
    encoded = io.BytesIO()
    image.save(encoded, format="JPEG", quality=73, optimize=True, progressive=False)
    payload = base64.b64encode(encoded.getvalue()).decode("ascii")
    output.write_text(
        "// Natural Earth I with Shaded Relief, 1:50m, v3.2.0 (public domain).\n"
        "// Regenerate with tools/prepare-terrain.py; reference, not an aviation chart.\n"
        'globalThis.SkyTerrainData = {src:"data:image/jpeg;base64,' + payload + '"};\n',
        encoding="utf-8",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use a previously downloaded pinned archive")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    options = parser.parse_args()
    if options.archive:
        data = options.archive.read_bytes()
    else:
        with urllib.request.urlopen(SOURCE, timeout=60) as response:
            data = response.read(45_000_001)
    materialize(data, options.output)


if __name__ == "__main__":
    main()
