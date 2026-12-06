"""Extract stable, player-facing item properties from installed item and skill stats."""
import html
import re

from names import _records, _strings

ITEM_TYPES = {"Weapon", "Armor", "Shield", "Potion", "Object"}
SCHOOLS = {"Warrior": "Warfare", "Ranger": "Huntsman", "Rogue": "Scoundrel",
           "Fire": "Pyrokinetic", "Water": "Hydrosophist", "Air": "Aerotheurge",
           "Earth": "Geomancer", "Death": "Necromancer", "Summoning": "Summoning",
           "Polymorph": "Polymorph"}
ARMOUR = {"PhysicalArmor": "Physical Armour", "MagicArmor": "Magic Armour"}
ABILITIES = {
    "WarriorLore": "Warfare", "RangerLore": "Huntsman", "RogueLore": "Scoundrel",
    "FireSpecialist": "Pyrokinetic", "WaterSpecialist": "Hydrosophist",
    "AirSpecialist": "Aerotheurge", "EarthSpecialist": "Geomancer",
    "Necromancy": "Necromancer", "Summoning": "Summoning", "Polymorph": "Polymorph",
    "DualWielding": "Dual Wielding", "SingleHanded": "Single-Handed",
    "TwoHanded": "Two-Handed", "Ranged": "Ranged",
}
ATTRIBUTES = ("Strength", "Finesse", "Intelligence", "Constitution", "Memory", "Wits")
ELEMENTS = ("Fire", "Water", "Air", "Earth", "Poison", "Physical", "Piercing")


def clean(text):
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip("| \r\n")


def positive(value):
    return bool(re.fullmatch(r"[1-9]\d*", value or ""))


def signed(value):
    return f"{int(value):+}"


def label(key):
    text = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", key.replace("_", " "))
    return ABILITIES.get(key, text)


def read_stats(files):
    entries = {}
    # Campaign and Shared records own the playable game, not the separate GM or Arena modes.
    for member in sorted(files, key=lambda m: ("/DivinityOrigins_" in m, m)):
        if "/Stats/Generated/Data/" not in member or member.startswith(("Public/GameMaster/", "Public/DOS2_Arena/")):
            continue
        kind = member.rsplit("/", 1)[-1].removesuffix(".txt")
        if kind not in ITEM_TYPES | {"SkillData", "StatusData"} and not kind.startswith(("Skill_", "Status_")):
            continue
        for key, fields, parent in _records(files[member].read(member)):
            entries[key] = kind, fields, parent
    return entries


def inherited(key, entries):
    fields = {}
    seen = set()
    while key in entries and key not in seen:
        seen.add(key)
        _, current, key = entries[key]
        fields = current | fields
    return fields


def bonuses(fields, consumable=False):
    lines = []
    for key in ATTRIBUTES:
        value = fields.get(key if consumable else key+"Boost", "0")
        if re.fullmatch(r"-?\d+", value) and int(value):
            lines.append(f"{signed(value)} {key}")
    if not consumable:
        for key, title in ABILITIES.items():
            value = fields.get(key, "0")
            if re.fullmatch(r"-?\d+", value) and int(value):
                lines.append(f"{signed(value)} {title}")
    for element in ELEMENTS:
        value = fields.get(element+"Resistance" if consumable else element, "0")
        if re.fullmatch(r"-?\d+", value) and int(value):
            lines.append(f"{signed(value)}% {element} resistance")
    for key, title, unit in [
        ("AccuracyBoost", "accuracy", "%"), ("DodgeBoost", "dodging", "%"),
        ("CriticalChance", "critical chance", "%"), ("Initiative", "initiative", ""),
        ("MagicArmorBoost", "magic armour", "%"), ("ArmorBoost", "physical armour", "%"),
        ("VitalityBoost", "maximum vitality", "%"),
    ]:
        value = fields.get(key, "0")
        if re.fullmatch(r"-?\d+", value) and int(value):
            lines.append(f"{signed(value)}{unit} {title}")
    return lines


def rune_effect(slot, fields):
    lines = bonuses(fields)
    if slot == "Weapon" and positive(fields.get("DamageFromBase")) and fields.get("Damage Type"):
        lines.insert(0, f"+{fields['DamageFromBase']}% damage as {fields['Damage Type']}")
    return lines


def skill_strings(files, english):
    strings = {}
    for member in sorted(files, key=lambda m: ("/DivinityOrigins_" in m, m)):
        if (member.endswith(("_Description.lsb", "_DisplayName.lsb")) and
                "/Localization/Stats/" in member and not member.startswith(("Public/GameMaster/", "Public/DOS2_Arena/"))):
            strings.update(_strings(files[member].read(member), english))
    return strings


def skill_text(f, entries, strings):
    text = clean(strings.get(f.get("Description")) or f.get("DescriptionRef", ""))
    params = f.get("StatsDescriptionParams", "").split(";")

    def replace(match):
        index = int(match[1]) - 1
        param = params[index] if 0 <= index < len(params) else ""
        trailing = text[match.end():]
        if param in ("Damage", "WeaponDamage") or param.startswith(("Weapon:", "Skill:")) and param.endswith(":Damage"):
            element = f.get("DamageType")
            damage = ("scaling " + element.lower()) if element and element != "None" else "scaling"
            return damage if re.match(r"\s+damage\b", trailing, re.I) else damage + " damage"
        if param.startswith("Potion:") and len(parts := param.split(":")) == 3:
            _, status, stat = parts
            if stat in ("Armor", "MagicArmor", "Vitality", "Damage"):
                return "a scaling amount"
            value = inherited(status, entries).get(stat)
        else:
            value = f.get(param)
        if value and re.fullmatch(r"-?\d+(?:\.\d+)?", value):
            unit = " m" if param.endswith(("Radius", "Distance")) and not re.match(r"\s*m\b", trailing) else ""
            return value + unit
        if re.match(r"\s*(?:m\s+)?radius", trailing):
            return "variable"
        return "a variable amount"

    return re.sub(r"\[(\d+)\]", replace, text).replace("variablem radius", "variable radius")


def status_lines(properties, entries, strings):
    effects = []
    for part in properties.split(";"):
        match = re.fullmatch(r"(?:(SELF|TARGET):)?([A-Z][A-Z_0-9]+),(\d+(?:\.\d+)?),([1-9]\d*)(?:\.0+)?", part.strip())
        if not match or match[2] not in entries or not entries[match[2]][0].startswith("Status"):
            continue
        target, key, chance, duration = match.groups()
        status = inherited(key, entries)
        name = clean(strings.get(status.get("DisplayName")) or status.get("DisplayNameRef") or label(key.title()))
        turns = "turn" if duration == "1" else "turns"
        line = f"Applies {name}" + (" to the caster" if target == "SELF" else "") + f" for {duration} {turns}"
        if float(chance) != 100:
            line += f" ({float(chance):g}% chance)"
        if armour := ARMOUR.get(status.get("SavingThrow")):
            line += f" · Resisted by {armour}"
        effects.append(line)
    return effects


def describe_skill(f, entries, strings, sprites, kind, item):
    info = {"name": clean(strings.get(f.get("DisplayName")) or f.get("DisplayNameRef", "")), "kind": kind}
    if icon := sprites.get(f.get("Icon", "").lower()):
        info["sprite"] = icon
    if description := skill_text(f, entries, strings):
        info["description"] = description
    is_item_cast = kind == "Casts skill"
    if is_item_cast and re.fullmatch(r"\d+", item.get("UseAPCost", "")):
        info["itemAP"] = int(item["UseAPCost"])
    # These costs describe the underlying spell. The consumable's use fields are separate.
    for stat, key in [("ActionPoints", "ap"), ("Magic Cost", "source"), ("Memory Cost", "memory"), ("Cooldown", "cooldown")]:
        if re.fullmatch(r"\d+", f.get(stat, "")):
            info[key] = int(f[stat])
    if school := SCHOOLS.get(f.get("Ability")):
        info["school"] = school
    facts = []
    for req in f.get("MemorizationRequirements", "").split(";"):
        if match := re.fullmatch(r"([A-Za-z]+) ([1-9]\d*)", req.strip()):
            caption = "To learn: " if is_item_cast else "Requires "
            facts.append(f"{caption}{label(match[1])} {match[2]}")
    for stat, name in [("TargetRadius","Range"), ("AreaRadius","Area radius"), ("ExplodeRadius","Blast radius")]:
        val = f.get(stat, "")
        if re.fullmatch(r"\d+(?:\.\d+)?", val) and float(val)>0:
            facts.append(f"{name}: {float(val):g} m")
    if f.get("AddWeaponRange") == "Yes":
        facts.append("Uses equipped weapon range")
    if f.get("UseWeaponDamage") == "Yes":
        facts.append("Damage scales with the equipped weapon")
    elif f.get("StatsDescriptionParams", "").startswith("Damage") or positive(f.get("Damage Multiplier")):
        facts.append("Damage amount depends on the caster or item")
    if facts:
        info["facts"] = facts
    if effects := status_lines(f.get("SkillProperties", ""), entries, strings):
        info["effects"] = effects
    return info


def herbmix_effects(virtual, lookup, entries, strings):
    """Join the Dreamer Pipe's story rules to the statuses and bonus stats they apply."""
    suffix = "/Story/RawFiles/Goals/RC_DW_DreamerHole.txt"
    member = next((key for key in virtual if key.startswith("Mods/DivinityOrigins_") and key.endswith(suffix)), None)
    if not member:
        return {}
    archive = virtual[member]
    script = archive.read(member).decode("utf-8-sig")
    duration = re.search(r"RealProduct\(([\d.]+),_PotentModifier,_Duration\)", script)
    multipliers = dict(re.findall(
        r"DB_RC_DW_Herbmix(_Potent)?\((?:_,)?_HerbmixTemplate,_Effect\)\s+THEN\s+"
        r"PROC_Herbmix_Effect\(_Character,_Effect,([\d.]+)\);", script))
    effects = {}
    for match in re.finditer(
            r'^DB_RC_DW_Herbmix(_Potent)?\((?:"[^"]+",)?"[^"]+_([\da-f-]{36})","(HERBMIX_[A-Z]+)"\);',
            script, re.M):
        potent, template, status_id = match.groups()
        item = lookup.templates.get(template, {}).get("Stats")
        multiplier = multipliers.get(potent or "")
        status = inherited(status_id, entries)
        if not (item and duration and multiplier and status.get("StatsId")):
            continue
        fields = inherited(status["StatsId"], entries)
        lines = bonuses(fields, consumable=True)
        for field, caption in (("APStart", "starting AP"), ("APRecovery", "AP recovery per turn")):
            if positive(fields.get(field)):
                lines.append(f"{signed(fields[field])} {caption}")
        seconds = float(duration.group(1)) * float(multiplier)
        lines.append(f"Duration: {seconds:g} seconds")
        effects[item] = {
            "name": clean(strings.get(status.get("DisplayName")) or status.get("DisplayNameRef", "")),
            "lines": lines,
            "source": f"{archive.path.name} / {member} · {status_id}",
        }
    return effects


def item_details(rows, files, lookup, sprites, catalog, virtual):
    entries = read_stats(files)
    strings = skill_strings(files, lookup.english)
    pipe_effects = herbmix_effects(virtual, lookup, entries, strings)
    for recipe in rows:
        ingredient_ids = {ingredient["id"] for ingredient in recipe["ingredients"]}
        if "QUEST_DreamerPipe" in ingredient_ids:
            for ingredient in recipe["ingredients"]:
                if effect := pipe_effects.get(ingredient["id"]):
                    recipe["scriptedEffect"] = effect
    output_types = {key: record["category"] for key,record in catalog.items()}
    items = {}
    for key, category in output_types.items():
        stat = catalog[key].get("stat", key)
        kind = entries.get(stat, ("",))[0]
        f = inherited(stat, entries)
        kind_label = {"Armor": "Armour", "Potion": "Consumable"}.get(kind, kind)
        if kind == "Weapon":
            kind_label = label(f.get("WeaponType", "Weapon"))
            if f.get("IsTwoHanded") == "Yes":
                kind_label += " · Two-handed"
        elif f.get("Slot") and kind == "Armor":
            kind_label = "Armour · " + label(f["Slot"])
        elif category in ("Food", "Potions", "Arrows", "Grenades", "Runes"):
            kind_label = {"Potions": "Potion", "Arrows": "Arrow", "Grenades": "Grenade", "Runes": "Rune"}.get(category, category)
        elif category in ("Scrolls", "Skillbooks"):
            kind_label = "Scroll" if category == "Scrolls" else "Skillbook"
        info = {"type": kind_label or "Crafted item"}
        groups = {}

        if kind == "Weapon":
            if f.get("Damage Type"):
                info["damage"] = f["Damage Type"]
            info["scales"] = "Damage varies with the item level and character."
        elif kind in ("Armor", "Shield"):
            info["scales"] = "Armour values vary with the item level."
        equipment = kind in ("Weapon", "Armor", "Shield")
        stats = bonuses(f, consumable=kind=="Potion") if equipment or kind=="Potion" else []
        if equipment and positive(f.get("CriticalDamage")):
            stats.insert(0, f"{f['CriticalDamage']}% critical damage")
        if kind == "Potion":
            vitality = f.get("VitalityPercentage", "0")
            if re.fullmatch(r"-?\d+", vitality) and int(vitality):
                stats.insert(0, f"{'Restores' if int(vitality)>0 else 'Removes'} {abs(int(vitality))}% vitality")
            elif positive(f.get("Vitality")):
                stats.insert(0, "Restores vitality")
            if positive(f.get("Armor")):
                stats.append("Grants physical armour")
            if positive(f.get("MagicArmor")):
                stats.append("Grants magic armour")
            if positive(f.get("Duration")):
                stats.append(f"Duration: {f['Duration']} turns")
        if f.get("DamageType"):
            info["damage"] = f["DamageType"]
        stats.extend(status_lines(f.get("ExtraProperties", ""), entries, strings))
        if stats:
            groups["Bonuses & effects"] = stats
        if effect := pipe_effects.get(stat):
            groups["Dreamer Pipe effects"] = effect["lines"]

        requirements = []
        for req in f.get("Requirements","").split(";"):
            if match := re.fullmatch(r"([A-Za-z]+) ([1-9]\d*)", req.strip()):
                requirements.append(f"{label(match[1])} {match[2]}")
        if requirements:
            groups["Requirements"] = requirements
        handling = []
        for field, caption in [("AttackAPCost","AP per attack"),("UseAPCost","AP to use"),("Durability","durability")]:
            if positive(f.get(field)):
                handling.append(f"{f[field]} {caption}")
        if positive(f.get("WeaponRange")):
            handling.append(f"{int(f['WeaponRange'])/100:g} m weapon range")
        slots = f.get("RuneSlots") if "RuneSlots" in f else f.get("RuneSlots_V1")
        if positive(slots):
            handling.append(f"{slots} rune {'slot' if slots=='1' else 'slots'}")
        if handling:
            groups["Item properties"] = handling
        for field, slot in [("RuneEffectWeapon","Weapon"),("RuneEffectUpperbody","Armour"),("RuneEffectAmulet","Amulet")]:
            if f.get(field) in entries:
                _, stats_entry, _ = entries[f[field]]
                if effects := rune_effect(slot, stats_entry):
                    groups[f"Socketed in {slot.lower()}"] = effects
        if groups:
            info["groups"] = groups
        skills = []
        for key_skill in dict.fromkeys(re.split(r"[;,]", f.get("Skills","")) + lookup.use_skills.get(key,lookup.use_skills.get(stat, []))):
            if not key_skill or key_skill not in entries:
                continue
            skill = inherited(key_skill, entries)
            relation = "Grants skill" if equipment else "Teaches skill" if kind_label=="Skillbook" else "Casts skill"
            skill_info = describe_skill(skill, entries, strings, sprites, relation, f)
            if skill_info["name"]:
                skill_info["id"] = key_skill
                skills.append(skill_info)
        if skills:
            info["skills"] = skills
        if description := clean(lookup.descriptions.get(key,lookup.descriptions.get(stat,""))):
            info["description"] = description
        if positive(f.get("Weight")):
            info["weight"] = f"{int(f['Weight'])/1000:g}"
        if positive(f.get("Value")):
            info["value"] = int(f["Value"])
        if f.get("Unique") in ("1","Yes"):
            info["rarity"] = "Unique"
        items[key] = info
    return items
