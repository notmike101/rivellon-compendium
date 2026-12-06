"""Join campaign item variants with the sources recovered from the shipped packages."""
from collections import defaultdict
import re

from item_stats import ITEM_TYPES, inherited, label, read_stats
from names import campaign_module


ARMOUR_SLOTS = {
    "Breast": "Chest", "Helmet": "Head", "Leggings": "Legs", "Gloves": "Hands",
    "Boots": "Feet", "Amulet": "Amulets", "Ring": "Rings", "Belt": "Belts",
    "Wings": "Wings", "Horns": "Horns", "Overhead": "Overhead",
}


def choose_category(key, kind, fields, template, recipe_category, material, name):
    stock = fields.get("ObjectCategory", "")
    bucket = fields.get("InventoryTab")
    identifier = key.casefold()
    template_name = template.get("Name", "").casefold()
    if kind == "Weapon":
        return "Weapons"
    if kind in ("Armor", "Shield"):
        return "Armour"
    if identifier.startswith(("scroll_", "scrollskill", "book_scroll_")) or "Scroll" in stock or name.endswith(" Scroll"):
        return "Scrolls"
    if (identifier.startswith(("book_skill_", "skillbook_")) or stock.startswith("Skillbook")
            or name.endswith(" Skillbook")):
        return "Skillbooks"
    if key.startswith("WPN_Arrow") or recipe_category == "Arrows":
        return "Arrows"
    if key.startswith("GRN_Grenade"):
        return "Grenades"
    if fields.get("RuneLevel") or recipe_category == "Runes":
        return "Runes"
    is_food = fields.get("IsFood") == "Yes" or fields.get("StackId") == "Food"
    if key == "Quest_BlackRoseElixir" and kind == "Potion":
        return "Potions"
    if bucket == "Keys" or ((template.get("StoryItem") or identifier.startswith(("quest_", "puz_"))) and not is_food):
        return "Quest Items"
    if identifier.startswith(("tool_dye_", "book_paper", "item_paper")):
        return "Materials"
    if (identifier.startswith(("cont_", "tool_", "lab_")) or stock.startswith(("Tool", "Container"))
            or template_name.startswith("cont_") or identifier in ("fur_boilingpot_a",)):
        return "Tools & Containers"
    if bucket == "Ingredient" and (stock != "Food" and recipe_category != "Food" or stock.startswith("Ingredient")):
        return "Materials"
    if is_food or recipe_category == "Food":
        return "Food"
    if (identifier.startswith(("book_", "gen_book", "gen_note", "gen_letter"))
            or re.search(r"(?:^|_)(?:book|note|journal|letter)(?:_|$)", template_name)):
        return "Books & Notes"
    if recipe_category in ("Potions", "Weapons", "Armour", "Grenades"):
        return recipe_category
    if kind == "Potion" and (stock.endswith("Potion") or "Potion" in name or "Elixir" in name):
        return "Potions"
    if material or bucket == "Ingredient" or stock.startswith("Ingredient"):
        return "Materials"
    return "Miscellaneous"


def equipment_type(kind, fields):
    if kind == "Weapon":
        weapon = fields.get("WeaponType")
        return "Other weapons" if weapon in (None, "None") else label(weapon)
    if kind == "Shield":
        return "Shields"
    if kind == "Armor":
        return ARMOUR_SLOTS.get(fields.get("Slot"), "Other armour")
    return None


def build_catalog(rows, files, lookup, sprites, scans, module_names):
    entries = read_stats(files)
    categories = {i["id"]: r["category"] for r in rows for i in r["results"]}
    materials = {i["id"] for row in rows for i in row["ingredients"] if i["action"] in ("Consumed", "Transformed")}
    status_stats = {fields.get("StatsId") for kind, fields, _ in entries.values() if kind.startswith("Status")}
    records = {}
    templates = lookup.templates

    def pickup(row):
        seen = set()
        while row and row["MapKey"] not in seen:
            seen.add(row["MapKey"])
            if "CanBePickedUp" in row:
                return row["CanBePickedUp"]
            row = templates.get(row.get("TemplateID"))
        return False

    def register(key, module, stat=None):
        if key in records:
            return records[key]
        kind = entries.get(stat or key, ("",))[0]
        f = inherited(stat or key, entries)
        name = lookup(key)
        icon = lookup.icon(key)
        template = templates.get(key) or templates.get(f.get("RootTemplate"), {})
        category = choose_category(stat or key, kind, f, template, categories.get(key), (stat or key) in materials, name)
        record = dict(id=key, name=name if name != key else label(key), category=category)
        if key in lookup.aliases:
            labels = [alias for alias in lookup.aliases[key] if alias not in templates]
            if labels:
                record["aliases"] = labels
            record["templateIds"] = [alias for alias in lookup.aliases[key] if alias in templates]
        if gear := equipment_type(kind, f):
            record["gear"] = gear
        if module.startswith(("AS_", "CMP_")):
            record["addon"] = module_names.get(module, label(module.removeprefix("CMP_").removeprefix("AS_")))
        if stat and key != stat:
            record["stat"] = stat
        if icon and (sprite := sprites.get(icon.lower())):
            record["iconKey"] = icon
            record["sprite"] = sprite
        records[key] = record
        return record

    aliases = {guid: key for key, values in lookup.aliases.items() for guid in values if guid in templates}
    pickup_stats = set()
    for guid, template in templates.items():
        module = template["Module"]
        if not campaign_module(module) or not pickup(template) or template.get("Name", "").startswith("Helper_Stub_"):
            continue
        stat = template.get("Stats")
        if stat:
            pickup_stats.add(stat)
        display = lookup(guid)
        named_variant = display != guid and display != lookup(stat) and template.get("DisplayName")
        if named_variant or not stat:
            if display != guid:
                register(guid, module, stat)
                aliases[guid] = guid
        elif stat:
            aliases[guid] = stat

    for key, (kind, _, _) in entries.items():
        module = lookup.stats_modules.get(key, "")
        if key == "QUEST_Item":
            # Named templates carry their own entries; the shared stock record is a placeholder.
            continue
        if kind not in ITEM_TYPES or not campaign_module(module) or key.startswith("_"):
            continue
        f = inherited(key, entries)
        status_only = kind == "Potion" and (key in status_stats or bool(f.get("StatusIcon"))
            or key.casefold().startswith(("stats_", "skillboost_", "arena_initiative_")))
        if ((status_only or key == "Potion") and key not in pickup_stats
                and key not in categories and not f.get("RootTemplate")):
            continue
        if key in pickup_stats or (lookup(key) != key and (kind in ("Weapon", "Armor", "Shield", "Potion")
                                                            or f.get("InventoryTab") in ("Equipment", "Consumable", "Magical"))):
            register(key, module)
    for r in rows:
        for i in r["results"]:
            record = register(i["id"], lookup.stats_modules.get(i["id"], ""))
            record["name"] = i["name"]
            if i.get("sprite"):
                record["iconKey"] = i["iconKey"]
                record["sprite"] = i["sprite"]
        for ingredient in r["ingredients"]:
            key = ingredient["id"]
            template = templates.get(key, {})
            stat = template.get("Stats")
            module = lookup.stats_modules.get(stat or key, template.get("Module", ""))
            if (key not in records and key not in aliases and not ingredient.get("alternatives")
                    and entries.get(stat or key, ("",))[0] in ITEM_TYPES
                    and campaign_module(module) and lookup(key) != key):
                register(key, module, stat)

    by_sources = defaultdict(dict)
    for records_by_item in scans:
        for key, sources in records_by_item.items():
            target = aliases.get(key, key)
            if target not in records:
                template = templates.get(key, {})
                # Explicit world links can recover named pickup variants without a generic stat record.
                module = template.get("Module") or lookup.stats_modules.get(target,"")
                explicit_source = any(source["kind"] in ("Found", "Purchased", "Dropped", "Reward") or
                                      "direct item " in source.get("detail","") for source in sources)
                if (not campaign_module(module) or lookup(key) == key or
                        not (explicit_source or (template and pickup(template)))):
                    continue
                register(target,module,template.get("Stats"))
            for source in sources:
                signature = tuple(source.get(field,"") for field in ("kind","name","region","detail","source"))
                by_sources[target][signature] = source
    for key, sources in by_sources.items():
        records[key]["sources"] = [sources[sig] for sig in sorted(sources)]
    return records
