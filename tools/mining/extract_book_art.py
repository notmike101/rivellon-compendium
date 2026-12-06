"""Extract journal artwork, tooltip framing, and Quadraat from a DOS2 Definitive Edition install.
Usage: py tools/mining/extract_book_art.py "C:/path/to/Divinity Original Sin 2"
Dependencies: Pillow and lz4 (same as extract_artwork.py).
"""
import io
import struct
import sys
import zlib
from pathlib import Path

from PIL import Image, ImageFont

from extract_artwork import entries


def swf_bitmaps(movie, wanted):
    if movie[:3] != b"CWS":
        raise ValueError("Expected a zlib-compressed SWF")
    body = zlib.decompress(movie[8:])
    # Skip the variable-length stage rectangle, frame rate and frame count.
    pos = (5 + 4 * (body[0] >> 3) + 7) // 8 + 4
    wanted = dict(wanted)
    while pos < len(body) and wanted:
        header, = struct.unpack_from("<H", body, pos)
        pos += 2
        length = header & 63
        if length == 63:
            length, = struct.unpack_from("<I", body, pos)
            pos += 4
        start = pos
        pos += length
        tag = header >> 6
        if tag not in (20, 36):
            continue
        ident, fmt, width, height = struct.unpack_from("<HBHH", body, start)
        if ident not in wanted:
            continue
        name, size = wanted.pop(ident)
        if fmt != 5 or (width, height) != size:
            raise ValueError(f"Unexpected SWF bitmap {ident}")
        pixels = zlib.decompress(body[start + 7:pos])
        if tag == 36:
            # SWF stores premultiplied ARGB. Restore straight alpha for WebP.
            argb = Image.frombytes("RGBA", size, pixels)
            a, r, g, b = argb.split()
            image = Image.merge("RGBa", (r, g, b, a)).convert("RGBA")
        else:
            image = Image.frombytes("RGB", size, pixels, "raw", "XRGB")
        yield name, image
    if wanted:
        raise ValueError(f"Missing SWF bitmaps: {list(wanted)}")


def tooltip_frame(movie):
    """Pack the game's nine tooltip frame tiles for CSS border-image."""
    tiles = {
        31: (0, 0, 20, 20), 34: (20, 0, 4, 20), 37: (24, 0, 20, 20),
        40: (0, 20, 20, 4), 43: (20, 20, 4, 4), 46: (24, 20, 20, 4),
        49: (0, 24, 20, 20), 52: (20, 24, 4, 20), 55: (24, 24, 20, 20),
    }
    wanted = {ident: (ident, (w, h)) for ident, (_, _, w, h) in tiles.items()}
    frame = Image.new("RGBA", (44, 44))
    for ident, image in swf_bitmaps(movie, wanted):
        frame.paste(image, tiles[ident][:2])
    return frame


def extract(install):
    data = install / "DefEd/Data"
    assets = Path(__file__).resolve().parents[2] / "public" / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    journal = "Public/Game/GUI/journal.swf"
    tooltip = "Public/Game/GUI/tooltip.swf"
    movies = entries(data / "Patch8.pak", {journal, tooltip})
    images = dict(swf_bitmaps(movies[journal], {
        251: ("book-page", (480, 782)), 286: ("book-open", (1360, 944)),
        6: ("journal-scroll-up", (24, 32)), 8: ("journal-scroll-dots", (16, 8)),
        23: ("journal-scroll-thumb", (24, 40)), 25: ("journal-scroll-thumb-hover", (24, 40)),
        38: ("journal-scroll-down", (24, 32)),
    }))
    images["item-tooltip-frame"] = tooltip_frame(movies[tooltip])
    cover = "Public/Game/Assets/Textures/UI/ContainerBGs/DOSII_book.dds"
    font = "Public/Game/GUI/fonts/QuadraatOffcPro.ttf"
    base = entries(data / "Game.pak", {cover, font})
    images["book-leather-container"] = Image.open(io.BytesIO(base[cover]))
    for name, image in images.items():
        path = assets / (name + ".webp")
        image.save(path, lossless=True, exact=True)
        with Image.open(path) as saved:
            assert saved.convert("RGBA").tobytes() == image.convert("RGBA").tobytes()
        print(path.name, image.size)
    font_path = assets / "book-quadraat.ttf"
    font_path.write_bytes(base[font])
    print(font_path.name, ImageFont.truetype(str(font_path), 20).getname())


if __name__ == "__main__":
    extract(Path(sys.argv[1]))
