"""Read directory tables and selected members of Larian version 13 packages."""
from pathlib import Path
import re
import struct
import zlib

import lz4.block


class Pak:
    def __init__(self, path):
        self.path = Path(path)
        with self.path.open("rb") as stream:
            stream.seek(-40, 2)
            version, offset, size, parts, flags, self.priority, _, length, magic = struct.unpack("<IIIHBB16sI4s", stream.read(40))
            if (version, length, magic) != (13, 40, b"LSPK"):
                raise ValueError(f"Unsupported package: {path}")
            stream.seek(offset)
            count, = struct.unpack("<I", stream.read(4))
            directory = lz4.block.decompress(stream.read(size - 4), uncompressed_size=count * 280)
        self.entries = {name.split(b"\0", 1)[0].decode(): fields for name, *fields in struct.iter_unpack("<256s6I", directory)}

    def read(self, member):
        offset, size, original, part, flags, crc = self.entries[member]
        path = self.path if part == 0 else self.path.with_stem(f"{self.path.stem}_{part}")
        with path.open("rb") as stream:
            stream.seek(offset)
            data = stream.read(size)
        codec = flags & 15
        if codec == 2:
            return lz4.block.decompress(data, uncompressed_size=original)
        if codec == 1:
            return zlib.decompress(data)
        if codec or len(data) != size:
            raise ValueError(f"Invalid or unsupported entry: {path}/{member}")
        return data


def archives(dataDir):
    paths = sorted(Path(dataDir).glob("*.pak")) + [Path(dataDir) / "Localization/English.pak"]
    for path in paths:
        if not re.search(r"_\d+$", path.stem) and path.exists():
            yield Pak(path)
