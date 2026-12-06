"""Resolve DOS2 crafting identifiers using the selected edition's installed data."""
import re
import struct
import xml.etree.ElementTree as ET

from pak import archives


_ENGLISH = "localization/english/english.xml"
_STATS = re.compile(r"/stats/generated/data/(armor|object|potion|shield|weapon)\.txt$")
_PREVIEW = ("itemcombopreviewdata.txt", "/itemcomboproperties.txt")
_PROGRESSION = ("/itemprogressionnames.txt", "/itemprogressionvisuals.txt")
_FIELDS = {"MapKey", "Name", "Stats", "Type", "TemplateID", "DisplayName", "Description", "Icon", "SkillID", "CanBePickedUp", "StoryItem",
           "Equipment", "SkillSet"}


def _templates(blob, english, object_type="item"):
    """Read GameObjects rows from DOS2's extended, uncompressed LSF v3 tables."""
    magic, version, _, strings, sc, nodes, nc, attrs, ac, values, vc, flags, extended = (
        struct.unpack_from("<4s12I", blob)
    )
    if (magic, version, sc, nc, ac, vc, flags, extended) != (b"LSOF", 3, 0, 0, 0, 0, 0, 1):
        raise ValueError("Unsupported root template format")
    node_start = 52 + strings
    attr_start = node_start + nodes
    value_start = attr_start + attrs
    if value_start + values != len(blob):
        raise ValueError("Invalid root template table sizes")

    pos = 56
    keys = {}
    for bucket in range(struct.unpack_from("<I", blob, 52)[0]):
        count, = struct.unpack_from("<H", blob, pos)
        pos += 2
        for index in range(count):
            length, = struct.unpack_from("<H", blob, pos)
            pos += 2
            name = blob[pos:pos + length].decode()
            pos += length
            if name in _FIELDS or name in ("GameObjects", "Attributes", "Action", "OnUsePeaceActions", "OnUseCombatActions"):
                keys[bucket << 16 | index] = name

    nodes = list(struct.iter_unpack("<Iiii", memoryview(blob)[node_start:attr_start]))

    def attributes(index):
        row = {}
        while index >= 0:
            key, packed, index, offset = struct.unpack_from("<IIiI", blob, attr_start + index * 16)
            field = keys.get(key)
            if field:
                start = value_start + offset
                raw = blob[start:start + (packed >> 6)]
                if field in ("CanBePickedUp", "StoryItem"):
                    row[field] = bool(int.from_bytes(raw, "little"))
                elif field in ("DisplayName", "Description") and (packed & 63) == 28:
                    length, = struct.unpack_from("<I", raw)
                    fallback = raw[4:4 + length].rstrip(b"\0").decode()
                    handle = raw[8 + length:].rstrip(b"\0").decode()
                    row[field] = english.get(handle) or fallback
                else:
                    row[field] = raw.rstrip(b"\0").decode()
        return row

    active = None
    for number, (kind, parent, _, index) in enumerate(nodes):
        if keys.get(kind) == "GameObjects":
            if active:
                yield active
            row = attributes(index)
            active = row if row.get("Type") == object_type and row.get("MapKey") else None
            active_node = number
        elif active and keys.get(kind) == "Attributes" and parent >= 0 and keys.get(nodes[parent][0]) == "Action":
            container = nodes[parent][1]
            if container < 0 or keys.get(nodes[container][0]) not in ("OnUsePeaceActions", "OnUseCombatActions"):
                continue
            ancestor = parent
            while ancestor >= 0 and ancestor != active_node:
                ancestor = nodes[ancestor][1]
            if ancestor == active_node:
                skill = attributes(index).get("SkillID")
                if skill:
                    active.setdefault("UseSkills", set()).add(skill)
    if active:
        yield active



def _strings(blob, english):
    """Read TranslatedStringKey leaves in the installed binary localization tables."""
    pos = 40

    def uint():
        nonlocal pos
        value, = struct.unpack_from("<I", blob, pos)
        pos += 4
        return value

    def string():
        nonlocal pos
        length = uint()
        start = pos
        pos += length
        return blob[start:pos].rstrip(b"\0").decode()

    keys = {}
    for _ in range(uint()):
        key = string()
        keys[uint()] = key
    regions = uint()
    if not regions:
        return
    uint()  # region name
    pos = uint()
    _, _, rows = struct.unpack_from("<III", blob, pos)
    pos += 12
    for _ in range(rows):
        _, count, _ = struct.unpack_from("<III", blob, pos)
        pos += 12
        row = {}
        for _ in range(count):
            key, kind = uint(), uint()
            if kind == 28:
                fallback, handle = string(), string()
                row[keys[key]] = english.get(handle) or fallback
            elif kind in (22, 23):
                row[keys[key]] = string()
            elif kind == 19:
                pos += 1
            else:
                raise ValueError(f"Unexpected localization attribute type {kind}")
        if row.get("UUID") and row.get("Content"):
            yield row["UUID"], row["Content"].strip("|")


def _records(blob):
    for record in re.split(r"(?m)^new ", blob.decode("utf-8-sig"))[1:]:
        match = re.match(r'(entry|CraftingPreviewData|ItemComboProperty) "([^"]+)"', record)
        if match:
            fields = dict(re.findall(r'(?m)^data "([^"]+)" "([^"]*)"', record))
            parent = re.search(r'(?m)^using "([^"]+)"', record)
            yield match[2], fields, parent[1] if parent else ""


class _Lookup:
    def __init__(self, names, icons, descriptions, use_skills, english, templates, stats_modules, aliases):
        self.names = names
        self.icons = icons
        self.descriptions = descriptions
        self.use_skills = use_skills
        self.english = english
        self.templates = templates
        self.stats_modules = stats_modules
        self.aliases = aliases

    def __call__(self, identifier):
        return self.names.get(identifier, identifier)

    def icon(self, identifier):
        return self.icons.get(identifier)


def campaign_module(module):
    return module in ("Shared", "Shared_DOS", "ArmorSets") or module.startswith(("DivinityOrigins_", "AS_", "CMP_"))


def resolver(dataDir):
    """Return an English name lookup. Unknown IDs pass through and missing icons return None."""
    members = {}
    for pak in archives(dataDir):
        for member in pak.entries:
            path = member.lower()
            if (path == _ENGLISH or "/roottemplates/" in path and path.endswith(".lsf")
                    or _STATS.search(path) or path.endswith(_PREVIEW + _PROGRESSION)
                    or path.endswith(("/localization/stats.lsb", "/localization/itemprogression.lsb"))):
                priority = getattr(pak, "priority", 0)
                if path not in members or priority >= members[path][0]:
                    members[path] = priority, pak, member

    english = {}
    if _ENGLISH in members:
        _, pak, member = members.pop(_ENGLISH)
        english = {el.attrib["contentuid"]: "".join(el.itertext())
                   for el in ET.fromstring(pak.read(member)) if "contentuid" in el.attrib}

    templates, stats, previews, translated, stats_modules = {}, {}, {}, {}, {}
    groups, group_names, group_text, group_icons = {}, {}, {}, {}
    # Shared and campaign records take precedence over optional modes with colliding IDs.
    def module_order(path):
        return (path.startswith(("public/shared/", "public/divinityorigins_")),
                path.startswith("public/divinityorigins_"), path)

    for path in sorted(members, key=module_order):
        _, pak, member = members[path]
        blob = pak.read(member)
        if "/roottemplates/" in path:
            for row in _templates(blob, english):
                row["Module"] = member.split("/")[1]
                templates[row["MapKey"]] = row
        elif path.endswith("/localization/itemprogression.lsb"):
            group_text.update(_strings(blob, english))
        elif path.endswith(_PROGRESSION):
            for block in re.split(r"(?m)^new ", blob.decode("utf-8-sig"))[1:]:
                header = re.match(r'(namegroup|itemgroup) "([^"]+)"', block)
                if not header:
                    continue
                # Level/rarity can vary in game. Use the first ordinary name for the catalog.
                if header[1] == "namegroup":
                    first = re.search(r'(?m)^add name "([^"]+)"', block)
                    if first:
                        group_names[header[2]] = first[1].strip("|")
                else:
                    root = re.search(r'(?m)^add rootgroup "([^"]+)"', block)
                    name = re.search(r'(?m)^add namegroup "([^"]+)"', block)
                    groups[header[2]] = root[1] if root else None, name[1] if name else None
                    if icon := re.search(r'(?m)^add namegroup "[^"]+","[^"]*","([^"]+)"', block):
                        group_icons[header[2]] = icon[1]
        elif path.endswith(".lsb"):
            translated.update(_strings(blob, english))
        elif _STATS.search(path):
            for key, fields, parent in _records(blob):
                stats[key] = fields.get("RootTemplate"), fields.get("ItemGroup"), parent
                stats_modules[key] = member.split("/")[1]
        else:
            for key, fields, _ in _records(blob):
                previews[key] = fields

    names, icons, by_stat, descriptions, use_skills = {}, {}, {}, {}, {}
    for guid, row in templates.items():
        name = icon = None
        seen = set()
        current = row
        while current and current["MapKey"] not in seen:
            seen.add(current["MapKey"])
            name = name or current.get("DisplayName")
            icon = icon or current.get("Icon")
            if name and icon:
                break
            current = templates.get(current.get("TemplateID"))
        for key in (guid, row.get("Name")):
            if key and name:
                names[key] = name
            if key and icon:
                icons[key] = icon
        if row.get("Stats"):
            by_stat.setdefault(row["Stats"], []).append(guid)

    for key in stats.keys() | by_stat.keys():
        root, group, _ = stats.get(key, (None, None, None))
        group_root, _ = groups.get(group or key, (None, None))
        candidates = by_stat.get(key, ())
        template = templates.get(root) or templates.get(group_root) or (templates[candidates[0]] if candidates else None)
        seen_templates = set()
        while template and template["MapKey"] not in seen_templates:
            seen_templates.add(template["MapKey"])
            if template.get("Description"):
                descriptions.setdefault(key, template["Description"])
            if template.get("UseSkills"):
                use_skills.setdefault(key, sorted(template["UseSkills"]))
            template = templates.get(template.get("TemplateID"))
        current = key
        seen = set()
        while current and current not in seen:
            seen.add(current)
            root, group, parent = stats.get(current, (None, None, None))
            group_root, name_group = groups.get(group or current, (None, None))
            explicit = next((candidate for candidate in (root, group_root) if candidate in templates), None)
            candidates = by_stat.get(current, ())
            guid = explicit or (candidates[0] if candidates else None)
            label = group_names.get(name_group)
            display = translated.get(current) or group_text.get(label) or label or names.get(guid)
            if display:
                names[key] = display
            if explicit in icons:
                icons[key] = icons[explicit]
            elif icon := group_icons.get(group or current):
                icons.setdefault(key, icon)
            elif not explicit and candidates:
                related = [candidate for candidate in candidates if candidate in icons
                           and templates[candidate]["Module"] not in ("GameMaster", "DOS2_Arena")]
                matches = [candidate for candidate in related if names.get(candidate) == display]
                candidate_icons = {icons[candidate] for candidate in matches or related}
                if len(candidate_icons) == 1:
                    icons[key] = next(iter(candidate_icons))
            if display:
                break
            current = parent

    names.update(translated)
    for key, fields in previews.items():
        name = fields.get("Tooltip") or fields.get("PreviewTooltip") or names.get(fields.get("StatsID"))
        icon = fields.get("Icon") or fields.get("PreviewIcon") or icons.get(fields.get("StatsID"))
        if name:
            names[key] = name
        if icon:
            icons[key] = icon
    # ArmorSets/Stats/Generated/ItemCombos.txt references an intermediate
    # without an Object.txt entry. Keep it identifiable without borrowing sibling art.
    normal_feather = "VUL_Feather_Normal"
    cursed_feather = names.get("VUL_Feather_Cursed", "")
    if normal_feather not in stats and normal_feather not in names and cursed_feather.startswith("Cursed "):
        names[normal_feather] = cursed_feather.removeprefix("Cursed ")
        descriptions[normal_feather] = (
            "Compendium label for VUL_Feather_Normal. The installed crafting table references this intermediate. "
            "The installed files have no matching item definition or icon. Availability in play is unverified."
        )
    if cursed_feather and "CAS01_Pearl" not in stats:
        names.setdefault("CAS01_Pearl", "Pearl (crafting reference)")
    if stats_modules.get("QUEST_Herbmix") == "GameMaster":
        names.setdefault("QUEST_Herbmix", "Herbmix (legacy reference)")
    aliases = {}
    for key, (root, group, _) in stats.items():
        if not campaign_module(stats_modules[key]):
            continue
        candidates = [v for v in by_stat.get(key, ()) if campaign_module(templates[v]["Module"])]
        if root in candidates and root in names:
            chosen = root
        else:
            # Shared art and inherited equipment progression do not identify a specific item.
            matched = [v for v in candidates if templates[v].get("Name") == key]
            if not matched and (group in (key, "EMPTY") or (group or key) not in groups):
                matched = candidates
            if not matched or len({names.get(v) for v in matched}) != 1:
                continue
            chosen = matched[0]
            row = templates[chosen]
            visited = set()
            while row and "CanBePickedUp" not in row and row["MapKey"] not in visited:
                visited.add(row["MapKey"])
                row = templates.get(row.get("TemplateID"))
            if not row or not row.get("CanBePickedUp") or not templates[chosen].get("DisplayName"):
                continue
        display = names.get(chosen)
        if not display or names.get(key) == display:
            continue
        old = names.get(key)
        aliases[key] = sorted(v for v in candidates if names.get(v) == display)
        if old and (root not in templates or root in candidates or old != names.get(root) or old == translated.get(key)):
            aliases[key].insert(0, old)
        names[key] = display
        if chosen in icons:
            icons[key] = icons[chosen]
        row = templates[chosen]
        seen = set()
        descriptions.pop(key, None)
        use_skills.pop(key, None)
        while row and row["MapKey"] not in seen:
            seen.add(row["MapKey"])
            if row.get("Description"):
                descriptions.setdefault(key, row["Description"])
            if row.get("UseSkills"):
                use_skills.setdefault(key, sorted(row["UseSkills"]))
            row = templates.get(row.get("TemplateID"))
    return _Lookup(names, icons, descriptions, use_skills, english, templates, stats_modules, aliases)


if __name__ == "__main__":
    import sys

    for folder in sys.argv[1:]:
        lookup = resolver(folder)
        assert lookup("LOOT_ClawFinger_A") == "Zaikk's Talon"
        assert lookup("TOOL_Pouch_Dust_Bone_A") == "Bonedust"
        assert lookup("ClothArmor") == "Cloth Armour"
        assert lookup.icon("ClothArmor") == "Item_ARM_Cloth_A_Torso"
        assert lookup("unknown-id") == "unknown-id" and lookup.icon("unknown-id") is None
