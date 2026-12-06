"""Extract stable, player-facing item properties from installed item and skill stats."""
import html
import re

from names import _records, _strings, _templates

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


def damage_rules(files):
    member = "Public/Shared/Stats/Generated/Data/Data.txt"
    fields = dict(re.findall(r'key "([^"]+)","(-?[\d.]+)"', files[member].read(member).decode("utf-8-sig")))
    entries = read_stats(files)
    statuses = {key: inherited("Stats_" + key, entries)
                for key in ("Flesh_Sacrifice", "Burning", "Wet")}
    rolls = []
    member = "Public/Shared/Stats/Generated/DeltaModifier.txt"
    modifiers = files[member].read(member).decode("utf-8-sig")
    for block in re.split(r'new deltamod "[^"]+"', modifiers)[1:]:
        params = dict(re.findall(r'param "([^"]+)" "([^"]+)"', block))
        tier = params.get("BoostType", "")
        if params.get("ModifierType") != "Weapon" or tier not in ("BaseUncommon", "BaseRare", "BaseEpic", "Normal", "Legendary"):
            continue
        for key in re.findall(r'new boost "([^"]+)"', block):
            if not key.startswith("_Boost_Weapon_Damage_"):
                continue
            boost = weapon_profile(inherited(key, entries), entries)
            if not boost or not (boost["percent"] or boost["boost"]):
                continue
            rolls.append(dict(tier=tier, kind=params.get("WeaponType"), hands=params.get("Handedness"),
                              level=int(params.get("MinLevel", 1)), **boost))
    return dict(
        weaponRolls=rolls,
        combatStatuses=dict(
            flesh=int(statuses["Flesh_Sacrifice"]["DamageBoost"]),
            guardian=int(inherited("GUARDIAN_ANGEL", entries)["DamagePercentage"]),
            target={name: {kind: int(row[kind + "Resistance"]) for kind in ELEMENTS if kind + "Resistance" in row}
                    for name, row in statuses.items() if name in ("Burning", "Wet")},
        ),
        onslaughtHits=int(re.search(r"Attack (\d+) times", inherited("Target_Flurry", entries)["DescriptionRef"])[1]),
        strikeCounts={key: int(inherited(key, entries)[field]) for key, field in (
            ("MultiStrike_BlinkStrike", "MaxAttacks"), ("Projectile_Multishot", "AmountOfTargets"))},
        vitality=[float(fields[k]) for k in ("VitalityStartingAmount", "VitalityLinearGrowth", "VitalityExponentialGrowth")],
        leaps=[[float(fields[k + "VitalityLeap" + part]) for part in ("Level", "Growth")]
               for k in ("First", "Second", "Third", "Fourth")],
        ratio=[float(fields[k]) for k in ("VitalityToDamageRatio", "VitalityToDamageRatioGrowth")],
        attributeBase=int(fields["AttributeBaseValue"]),
        attributeBoost=float(fields["DamageBoostFromAttribute"]),
        abilityBoost=float(fields["CombatAbilityDamageBonus"]),
        highGround=[float(fields[k]) for k in ("HighGroundBaseDamageBonus", "SkillAbilityHighGroundBonusPerPoint")],
        lowGround=float(fields["LowGroundBaseDamagePenalty"]),
        offhand=float(fields["DualWieldingDamagePenalty"]),
        throwWeight=float(fields["DamageToThrownWeightRatio"]),
        unstable=float(fields["UnstableDamagePercentage"]),
        shackles=float(fields["Shackles Of Pain Damage Modifier"]),
        critical=[float(fields[k]) for k in ("CriticalBonusFromWits", "SkillAbilityCritMultiplierPerPoint",
                                             "CombatAbilityCritMultiplierBonus", "TalentViolentMagicCriticalChancePercent",
                                             "CombatAbilityCritBonus")],
        summonBoost=float(fields["SkillAbilitySummonsStatsPerPoint"]),
        lifeSteal=float(fields["SkillAbilityLifeStealPerPoint"]),
        weaponLevel=[float(fields[k]) for k in ("ExpectedDamageBoostFromWeaponAbilityPerLevel",
                                               "ExpectedDamageBoostFromAttributePerLevel",
                                               "ExpectedDamageBoostFromSkillAbilityPerLevel",
                                               "MonsterDamageBoostPerLevel")],
        elementBoost={element: float(fields["SkillAbility" + school + "DamageBoostPerPoint"])
                      for element, school in (("Fire", "Fire"), ("Poison", "PoisonAndEarth"), ("Earth", "PoisonAndEarth"),
                                              ("Air", "Air"), ("Water", "Water"), ("Physical", "Physical"))},
    )


def clean(text):
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip("| \r\n")


def positive(value):
    return bool(re.fullmatch(r"[1-9]\d*", value or ""))


def weapon_profile(fields, entries):
    """Read the inputs used by the native Weapon Damage level map and damage components."""
    damage = fields.get("Damage", "0")
    spread = fields.get("Damage Range", "0")
    if not re.fullmatch(r"-?\d+", damage) or not spread.isdecimal():
        return None
    components = []
    for key in re.split(r"[;,]", fields.get("Boosts", "")):
        if entries.get(key, (None,))[0] != "Weapon":
            continue
        boost = inherited(key, entries)
        if any(positive(boost.get(field)) for field in ("DamageFromBase", "Damage", "DamageBoost")):
            components.append(dict(element=boost.get("Damage Type"), damage=int(boost.get("Damage", "0")),
                                   spread=int(boost.get("Damage Range", "0")), percent=int(boost.get("DamageFromBase", "0")),
                                   boost=int(boost.get("DamageBoost", "0"))))
    return dict(damage=int(damage), spread=int(spread), percent=int(fields.get("DamageFromBase", "0")),
                boost=int(fields.get("DamageBoost", "0")), minimum=int(fields.get("MinLevel", "1")),
                element=fields.get("Damage Type"), boosts=components)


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


def secondary_damage(properties, entries, strings):
    effects = []
    for part in properties.split(";"):
        match = re.fullmatch(r"(?:(?:SELF|TARGET):)?(?:OnHit:)?([A-Z][A-Z_0-9]+),(\d+(?:\.\d+)?),(\d+)(?:\.0+)?", part.strip())
        if not match:
            continue
        key, chance, turns = match.groups()
        status = inherited(key, entries)
        damage = inherited(status.get("DamageStats"), entries)
        if not (status.get("DamageEvent") and damage.get("Damage Type") and positive(damage.get("DamageFromBase"))):
            continue
        effects.append(dict(name=clean(strings.get(status.get("DisplayName")) or status.get("DisplayNameRef", "")),
                            event=status["DamageEvent"], turns=int(turns), chance=float(chance),
                            element=damage.get("Damage Type"), multiplier=int(damage["DamageFromBase"]),
                            spread=int(damage["Damage Range"]) if damage.get("Damage Range", "").isdecimal() else None,
                            weaponProfile=weapon_profile(damage, entries)))
    return effects


def summon_loadouts(virtual, entries, english, strings):
    sets, equipment, characters = {}, {}, {}
    for member, archive in virtual.items():
        if not member.startswith(("Public/Shared/", "Public/DivinityOrigins_")):
            continue
        if member.endswith(("/SkillSet.txt", "/Equipment.txt")):
            is_skill = member.endswith("/SkillSet.txt")
            text = archive.read(member).decode("utf-8-sig")
            for section in text.split("new skillset " if is_skill else "new equipment ")[1:]:
                name = re.match(r'"([^"]+)"', section)
                if name:
                    (sets if is_skill else equipment)[name[1]] = re.findall(
                        r'add skill "([^"]+)"' if is_skill else r'add equipment entry "([^"]+)"', section)
        elif "/RootTemplates/" in member and member.endswith(".lsf"):
            for row in _templates(archive.read(member), english, "character"):
                characters[row["MapKey"]] = row

    def attack(name, fields, weapon=False):
        multiplier = fields.get("DamageFromBase" if weapon else "Damage Multiplier")
        spread = fields.get("Damage Range", "")
        return dict(name=name, element=fields.get("Damage Type" if weapon else "DamageType"),
                    multiplier=int(multiplier) if positive(multiplier) else None,
                    basic=weapon,
                    weapon=fields.get("UseWeaponDamage") == "Yes",
                    spread=int(spread) if not weapon and spread.isdecimal() else None,
                    weaponProfile=weapon_profile(fields, entries) if weapon else None,
                    description=skill_text(fields, entries, strings) if not weapon else "",
                    secondary=secondary_damage(fields.get("SkillProperties", ""), entries, strings))

    loadouts = {}
    for guid, character in characters.items():
        if not character.get("Name", "").startswith("Summons_"):
            continue
        attacks = []
        for entry in equipment.get(character.get("Equipment"), []):
            if entries.get(entry, (None,))[0] == "Weapon":
                attacks.append(attack("Basic attack", inherited(entry, entries), weapon=True))
        for skill in sets.get(character.get("SkillSet"), []):
            fields = inherited(skill, entries)
            name = clean(strings.get(fields.get("DisplayName")) or fields.get("DisplayNameRef", ""))
            if name:
                attacks.append(attack(name, fields))
        if attacks:
            loadouts[guid] = dict(name=character.get("DisplayName") or "Summon", attacks=attacks)
    return loadouts


def describe_skill(skill_id, f, entries, strings, sprites, kind, item):
    info = {"name": clean(strings.get(f.get("DisplayName")) or f.get("DisplayNameRef", "")), "kind": kind, "id": skill_id}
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
    multiplier = f.get("Damage Multiplier")
    element = f.get("DamageType")
    spread = f.get("Damage Range", "")
    if positive(multiplier) and "Damage" in f.get("StatsDescriptionParams", "").split(";"):
        ranged = f.get("SkillType") in {"Projectile", "ProjectileStrike"}
        armor = {"SourceShieldPhysicalArmor": "Shield physical armour",
                 "SourceCurrentPhysicalArmor": "Current physical armour"}.get(f.get("Damage"))
        attribute = {"Target_TentacleLash": "Strength", "Projectile_LaunchOilBlob": "Strength",
                     "Shout_PetrifyingVisage": "Strength", "Projectile_Chloroform": "Finesse"}.get(skill_id)
        if f.get("UseWeaponDamage") == "Yes":
            info["hit"] = dict(mode="weaponSkill", multiplier=int(multiplier), element=element, ranged=ranged)
        elif armor and spread.isdecimal():
            info["hit"] = dict(mode="armor", multiplier=int(multiplier), element=element, spread=int(spread),
                               armor=armor, ranged=ranged)
        elif (element in ELEMENTS and spread.isdecimal() and not f.get("Damage") and
              (f.get("Ability") in {"Fire", "Water", "Air", "Earth", "Death"} or f.get("ProjectileType") == "Grenade")):
            info["hit"] = dict(mode="spell", multiplier=int(multiplier), element=element, spread=int(spread),
                               attribute=None if f.get("ProjectileType") == "Grenade" else "Intelligence", ranged=ranged)
        elif attribute and spread.isdecimal():
            info["hit"] = dict(mode="spell", multiplier=int(multiplier), element=element, spread=int(spread),
                               attribute=attribute, ranged=ranged)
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
    if secondary := secondary_damage(f.get("SkillProperties", ""), entries, strings):
        info["secondary"] = secondary
    if surface_events := re.findall(r'(?:^|;)CreateSurface,([\d.]+),([\d.]*),([A-Za-z_]+)', f.get("SkillProperties", "")):
        info["surfaces"] = [dict(name=label(surface), radius=float(radius), turns=float(turns) if turns else None)
                            for radius, turns, surface in surface_events if surface != "None"]
    if skill_id != "Summon_Incarnate":
        infusions = re.findall(r"\b(INF_[A-Z_]+),100,-1", f.get("SkillProperties", ""))
        grants = {}
        for status_id in infusions:
            status = inherited(status_id, entries)
            for granted in filter(None, status.get("Skills", "").split(";")):
                fields = inherited(granted, entries)
                name = clean(strings.get(fields.get("DisplayName")) or fields.get("DisplayNameRef", ""))
                if name:
                    grants[name] = dict(name=name, element=fields.get("DamageType"), weapon=fields.get("UseWeaponDamage") == "Yes",
                                        multiplier=int(fields["Damage Multiplier"]) if positive(fields.get("Damage Multiplier")) else None,
                                        spread=int(fields["Damage Range"]) if fields.get("Damage Range", "").isdecimal() else None,
                                        description=skill_text(fields, entries, strings),
                                        secondary=secondary_damage(fields.get("SkillProperties", ""), entries, strings))
        if grants:
            info["grantsAttacks"] = list(grants.values())
    if f.get("SkillType") == "Summon":
        info["summonTemplates"] = list(dict.fromkeys(f[key] for key in ("Template", "TemplateAdvanced") if f.get(key)))
    if positive(f.get("ProjectileCount")) and int(f["ProjectileCount"]) > 1:
        info["projectiles"] = int(f["ProjectileCount"])
    if positive(multiplier):
        info["coefficient"] = {"percent": int(multiplier), "element": element}
        if spread.isdecimal() and f.get("UseWeaponDamage") != "Yes":
            info["coefficient"]["spread"] = int(spread)
    if f.get("Damage"):
        info["damageSource"] = f["Damage"]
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
    items, key_skills = {}, set()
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
            if profile := weapon_profile(f, entries):
                info["weaponProfile"] = profile
                info["weaponKind"] = f.get("WeaponType")
                info["weaponHands"] = "2" if f.get("IsTwoHanded") == "Yes" else "1"
            weapon_type = f.get("WeaponType")
            attribute = {"Bow": "Finesse", "Crossbow": "Finesse", "Dagger": "Finesse", "Spear": "Finesse",
                         "Staff": "Intelligence", "Wand": "Intelligence", "Sword": "Strength", "Axe": "Strength",
                         "Mace": "Strength", "Club": "Strength"}.get(weapon_type)
            if attribute and f.get("Damage Type") in ELEMENTS and positive(f.get("DamageFromBase")) and f.get("Damage Range", "").isdecimal():
                ability = ("Ranged" if weapon_type in ("Bow", "Crossbow") else
                           "Two-Handed" if f.get("IsTwoHanded") == "Yes" else "Single-Handed")
                info["hit"] = dict(mode="weapon", element=f["Damage Type"], multiplier=int(f["DamageFromBase"]),
                                   spread=int(f["Damage Range"]), attribute=attribute, ability=ability,
                                   boost=int(f.get("DamageBoost") or 0), minimum=int(f.get("MinLevel") or 1),
                                   critical=int(f.get("CriticalDamage") or 150), ranged=weapon_type in ("Bow", "Crossbow", "Wand"),
                                   dual=weapon_type not in ("Bow", "Crossbow") and f.get("IsTwoHanded") != "Yes")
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
            elif stat == "Quest_BlackRoseElixir" and f.get("Duration") == "-1":
                stats.append("Duration: No turn limit")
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
            socket = "Weapon" if kind == "Weapon" else {"Breast": "Armour", "Amulet": "Amulet"}.get(f.get("Slot"))
            info["sockets"] = dict(count=int(slots), socket=socket)
        if handling:
            groups["Item properties"] = handling
        for field, slot in [("RuneEffectWeapon","Weapon"),("RuneEffectUpperbody","Armour"),("RuneEffectAmulet","Amulet")]:
            if f.get(field) in entries:
                _, stats_entry, _ = entries[f[field]]
                if effects := rune_effect(slot, stats_entry):
                    groups[f"Socketed in {slot.lower()}"] = effects
                    rune = {"effects": effects, "attributes": {key: int(stats_entry[key + "Boost"]) for key in ATTRIBUTES
                            if re.fullmatch(r"-?\d+", stats_entry.get(key + "Boost", ""))}}
                    if slot == "Weapon" and positive(stats_entry.get("DamageFromBase")) and stats_entry.get("Damage Type"):
                        rune["damage"] = {"percent": int(stats_entry["DamageFromBase"]), "element": stats_entry["Damage Type"]}
                    info.setdefault("rune", {})[slot] = rune
        if groups:
            info["groups"] = groups
        skills = []
        for key_skill in dict.fromkeys(re.split(r"[;,]", f.get("Skills","")) + lookup.use_skills.get(key,lookup.use_skills.get(stat, []))):
            if not key_skill or key_skill not in entries:
                continue
            skill = inherited(key_skill, entries)
            relation = "Grants skill" if equipment else "Teaches skill" if kind_label=="Skillbook" else "Casts skill"
            skill_info = describe_skill(key_skill, skill, entries, strings, sprites, relation, f)
            if skill_info["name"]:
                skills.append(skill_info)
                key_skills.add(key_skill)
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
    summons = summon_loadouts(virtual, entries, lookup.english, strings)
    attack_index = []
    for key, (kind, _, _) in entries.items():
        if not kind.startswith("Skill") or re.search(r'_(?:Enemy|GM)|_-\d+$', key):
            continue
        fields = inherited(key, entries)
        if key not in key_skills and (not fields.get("MemorizationRequirements") or re.search(r"_Quest_|_Incarnate", key)):
            continue
        skill = describe_skill(key, fields, entries, strings, sprites, "Skill", {})
        if skill["name"] and any(field in skill for field in ("coefficient", "secondary", "summonTemplates", "grantsAttacks", "surfaces")):
            attack_index.append(skill)
    return items, {"skills": sorted(attack_index, key=lambda skill: (skill["name"].lower(), skill["id"])), "summons": summons}
