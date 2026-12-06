"""Extract base Definitive Edition UI art. Usage: py extract_artwork.py GAME_INSTALL
Requires Pillow and lz4. Reads only PAK indexes and the selected entries.
"""
import io
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image


from pak import Pak, archives


def entries(package, paths):
    pak = Pak(package)
    return {member: pak.read(member) for member in paths}


def extract(install, assets):
    data = install / "DefEd/Data"
    banner = "Public/Game/Assets/Textures/UI/DOS2_Loadscreen_DE.dds"
    raw = entries(data / "Game.pak", {banner})[banner]
    picture = Image.open(io.BytesIO(raw))
    assert picture.size == (1920, 1080)
    assets.mkdir(parents=True, exist_ok=True)
    picture.crop((0, 144, 1920, 672)).convert("RGB").save(assets / "banner.jpg", quality=92)

    maps = {}
    sheets = {"Icons_DOS2_Items", "Items_Icons", "Icons_DOS2_Books", "Icons_DOS2_Runes",
              "Items_Books", "Icons_DOS2_LarianMods", "Ability_Skill_Status_Icons",
              "Portraits_DOS2_Animals_Exceptions_Icons", "Portraits_Animals_Exceptions_Icons",
              "Portraits_DOS2_Enemies_Icons", "Generated_3da57b9d-8b41-46c7-a33c-afb31eea38a3_Icons"}
    for edition, folder, prefix in [("Definitive Edition", data, ""), ("Classic", install/"Data", "classic-")]:
        files = {m: p for p in sorted(archives(folder), key=lambda p: p.priority) for m in p.entries}
        icons = maps[edition] = {}
        for member in sorted(files):
            path = Path(member)
            if path.suffix != ".lsx" or path.stem not in sheets or path.parent.name != "GUI":
                continue
            layout = ET.fromstring(files[member].read(member))
            texture = layout.find(".//node[@id='TextureAtlasPath']/attribute[@id='Path']").get("value")
            if not texture.startswith("Public/"):
                texture = str(path.parent.parent / texture).replace(chr(92), "/")
            atlas = Image.open(io.BytesIO(files[texture].read(texture)))
            filename = prefix + path.stem + ".webp"
            atlas.save(assets / filename, lossless=True, method=3)
            for node in layout.findall(".//node[@id='IconUV']"):
                attrs = {a.get("id"): a.attrib["value"] for a in node.findall("attribute")}
                # UVs specify texel centers.
                x, y = [math.floor(float(attrs[k]) * dim) for k, dim in zip(("U1", "V1"), atlas.size)]
                right, bottom = [math.ceil(float(attrs[k]) * dim) for k, dim in zip(("U2", "V2"), atlas.size)]
                assert 0 <= x < right <= atlas.width and 0 <= y < bottom <= atlas.height
                icons[attrs["MapKey"].lower()] = [filename, x, y, right - x, bottom - y]
        print(edition, len(icons), "icon keys")
    (Path(__file__).resolve().with_name("icon-map.json")).write_text(json.dumps(maps, sort_keys=True).replace("], ", "],\n") + "\n", encoding="utf-8")


if __name__ == "__main__":
    extract(Path(sys.argv[1]), Path(__file__).resolve().parents[2] / "public" / "assets")
