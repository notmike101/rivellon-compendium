"""Mine static item placements and loot-table owners from installed DOS2 PAKs."""
from collections import ChainMap, defaultdict
from math import isfinite
import re
from struct import Struct, error, unpack_from


_REGIONS = {
    "tut_tutorial_a": "Merryweather",
    "fj_fortjoy_main": "Fort Joy",
    "lv_hoe_main": "Lady Vengeance",
    "rc_main": "Reaper's Coast",
    "cos_main": "Nameless Isle",
    "cos_main_ending": "Nameless Isle",
    "arx_main": "Arx",
    "arx_endgame": "Arx",
}
_PLACEMENT = re.compile(
    r"mods/([^/]+)/(?:levels|globals)/([^/]+)/(?:items|characters)/[^/]+\.lsf"
)
_ROOT = re.compile(r"public/([^/]+)/roottemplates/.*\.lsf")
_FIELDS = {
    "MapKey", "Name", "Type", "Stats", "TemplateName", "TemplateID", "DisplayName",
    "CanBePickedUp", "IsLootable", "DefaultState", "Destroyed", "TreasureOnDestroy",
    "Position", "InventoryItem", "TreasureItem",
}
_LINKS = {
    "Inventorys": "InventoryItem",
    "Treasures": "TreasureItem",
    "TradeTreasures": "TreasureItem",
}
_HEADER = Struct("<4s12I")
_NODE = Struct("<Iiii")
_ATTRIBUTE = Struct("<IIiI")


def _objects(blob, english):
    """Decode relevant fields from the extended uncompressed LSF v3 layout."""
    magic, version, _, strings, sc, nodes, nc, attrs, ac, values, vc, flags, extended = (
        _HEADER.unpack_from(blob)
    )
    if (magic, version, sc, nc, ac, vc, flags, extended) != (b"LSOF", 3, 0, 0, 0, 0, 0, 1):
        raise ValueError("unsupported placement LSF layout")
    start = _HEADER.size + strings
    attr_start = start + nodes
    value_start = attr_start + attrs
    if value_start + values != len(blob) or nodes % _NODE.size or attrs % _ATTRIBUTE.size:
        raise ValueError("invalid placement LSF table sizes")

    pos = _HEADER.size
    buckets, = unpack_from("<I", blob, pos)
    pos += 4
    keys = {}
    for bucket in range(buckets):
        count, = unpack_from("<H", blob, pos)
        pos += 2
        for index in range(count):
            size, = unpack_from("<H", blob, pos)
            pos += 2
            keys[bucket << 16 | index] = blob[pos:pos + size].decode()
            pos += size
    if pos != start:
        raise ValueError("invalid placement LSF string table")

    def fields(index):
        data = {}
        previous = set()
        while index != -1:
            if not 0 <= index < attrs // _ATTRIBUTE.size or index in previous:
                raise ValueError("invalid placement LSF attribute link")
            previous.add(index)
            key, packed, index, offset = _ATTRIBUTE.unpack_from(
                blob, attr_start + index * _ATTRIBUTE.size
            )
            field = keys[key]
            if field not in _FIELDS:
                continue
            size, kind = packed >> 6, packed & 63
            if offset + size > values:
                raise ValueError("invalid placement LSF attribute value")
            raw = blob[value_start + offset:value_start + offset + size]
            if kind in (22, 23):
                data[field] = raw.rstrip(b"\0").decode()
            elif kind in (1, 19) and size == 1:
                data[field] = raw[0]
            elif kind == 12 and field == "Position":
                data[field] = unpack_from("<3f", raw)
            elif kind == 28 and field == "DisplayName":
                length, = unpack_from("<I", raw)
                handle_size, = unpack_from("<I", raw, length + 4)
                if length + 8 + handle_size != size:
                    raise ValueError("invalid placement LSF translated string")
                fallback = raw[4:4 + length].rstrip(b"\0").decode()
                handle = raw[length + 8:].rstrip(b"\0").decode()
                data[field] = english.get(handle) or fallback
        return data

    # InventoryList is an intermediate node. Its presence can override template loot.
    objects, inventories = {}, {}
    for number, (key, parent, _, index) in enumerate(
        _NODE.iter_unpack(memoryview(blob)[start:attr_start])
    ):
        node = keys[key]
        if node == "GameObjects":
            objects[number] = fields(index)
        elif node == "InventoryList" and parent in objects:
            inventories[number] = parent
            objects[parent]["Inventorys"] = []
        elif node == "Transform" and parent in objects:
            position = fields(index).get("Position")
            if position is not None:
                objects[parent]["Position"] = position
        elif node in _LINKS:
            owner = inventories.get(parent) if node == "Inventorys" else parent
            if owner in objects:
                links = objects[owner].setdefault(node, [])
                table = fields(index).get(_LINKS[node])
                if table and table != "Empty":
                    links.append(table)
    return objects.values()


def _read_objects(pak, member, english):
    try:
        return _objects(pak.read(member), english)
    except (ValueError, KeyError, error) as exc:
        raise ValueError(f"{pak.path.name} / {member}: {exc}") from exc


def _template_fields(guid, templates, lookup_templates):
    fields = {}
    seen = set()
    while guid and guid not in seen:
        seen.add(guid)
        row = templates.get(guid) or lookup_templates.get(guid, {})
        for key in ("Stats", "DisplayName", "Name", "CanBePickedUp", "IsLootable",
                    "TreasureOnDestroy", "DefaultState", *_LINKS):
            if key in row:
                fields.setdefault(key, row[key])
        guid = row.get("TemplateID")
    return fields


def _source(kind, region, name, action, row, evidence, addon):
    detail = [action]
    if addon:
        detail.append(f"Optional add-on: {addon}")
    position = row.get("Position")
    if position is not None and all(map(isfinite, position)):
        x, _, z = position
        detail.append(f"X {round(x)}, Z {round(z)}")
    return dict(kind=kind, region=region, name=name, detail=" · ".join(detail), source=evidence)


def _append(sources, key, source, seen):
    signature = (key, *source.values())
    if signature not in seen:
        seen.add(signature)
        sources[key].append(source)


def placements(files, lookup):
    """Return (placed items, loot-table owners) for one edition's archive index.

    Include Mods level/global item and character LSFs and Public root template
    LSFs in files. The caller selects the winning PAK for each virtual member.
    """
    english = getattr(lookup, "english", {})
    lookup_templates = getattr(lookup, "templates", {})
    levels = []
    roots = {}
    for member, pak in files.items():
        path = member.lower()
        if match := _PLACEMENT.fullmatch(path):
            module, level = match.groups()
            if level in _REGIONS and (module.startswith(("divinityorigins_", "as_", "cmp_"))
                                      or module == "armorsets"):
                levels.append((member, pak, module, _REGIONS[level]))
        elif match := _ROOT.fullmatch(path):
            module = match[1]
            if module.startswith(("divinityorigins_", "as_", "cmp_")) or module in (
                "shared", "shared_dos", "armorsets"
            ):
                roots[member] = pak, module
    if not levels:
        return {}, {}

    template_sets = defaultdict(dict)
    for member, (pak, module) in sorted(roots.items(), key=lambda entry: entry[0].lower()):
        for row in _read_objects(pak, member, english):
            if row.get("Type") in ("item", "character") and row.get("MapKey"):
                template_sets[module][row["MapKey"]] = row
    campaign_templates = {
        guid: row
        for module, templates in template_sets.items() if module.startswith("divinityorigins_")
        for guid, row in templates.items()
    }
    base = ChainMap(campaign_templates, template_sets["shared_dos"], template_sets["shared"])
    resolved = {}
    items, owners = defaultdict(list), defaultdict(list)
    item_seen, owner_seen = set(), set()

    # shortcut: mine authored campaign maps and same-map add-ons, expand separate
    # level-template imports and evaluate story changes when runtime state is needed.
    for member, pak, module, region in sorted(levels, key=lambda entry: entry[0].lower()):
        campaign = module.startswith("divinityorigins_")
        addon = member.split("/")[1] if module.startswith(("as_", "cmp_")) else None
        templates = base if campaign else base.new_child(template_sets[module])
        evidence = f"{pak.path.name} / {member}"
        for row in _read_objects(pak, member, english):
            kind = row.get("Type")
            if kind not in ("item", "character"):
                continue
            guid = row.get("TemplateName")
            cache_key = (module, guid)
            if cache_key not in resolved:
                resolved[cache_key] = _template_fields(guid, templates, lookup_templates)
            inherited = resolved[cache_key]
            attributes = ChainMap(row, inherited)
            stat = attributes.get("Stats")
            key = stat or guid
            if kind == "item" and attributes.get("Destroyed"):
                continue
            name = attributes.get("DisplayName")
            if not name and key:
                label = lookup(key)
                if label != key:
                    name = label
            name = name or row.get("Name") or inherited.get("Name") or key
            if not name:
                continue

            if kind == "item" and key and attributes.get("CanBePickedUp"):
                template = lookup_templates.get(guid, {})
                item_key = guid if template.get("DisplayName") and lookup(guid) != lookup(stat) else key
                _append(items, item_key, _source("Found", region, name, "Placed item", row,
                                            evidence, addon), item_seen)

            if kind == "item":
                action = "Container treasure table"
                if attributes.get("TreasureOnDestroy"):
                    action = "Treasure table on destruction"
                links = [("Inventorys", "Found", action)]
            else:
                links = [("TradeTreasures", "Purchased", "Trade treasure table")]
                if attributes.get("IsLootable") != 0:
                    if attributes.get("DefaultState") == 1:
                        links.append(("Treasures", "Found", "Placed corpse treasure table"))
                    else:
                        links.append(("Treasures", "Dropped", "NPC treasure table"))
            for link, source_kind, action in links:
                for table in attributes.get(link, ()):
                    _append(owners, table, _source(source_kind, region, name, action, row,
                                                   evidence, addon), owner_seen)
    return dict(items), dict(owners)
