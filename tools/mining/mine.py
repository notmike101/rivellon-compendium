"""Build the offline codex from the installed Larian package tables."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re

from pak import archives

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / "public" / "data"
MODULES = {
    "Shared": "Shared",
    "ArmorSets": "Armour Sets",
    "CMP_CraftingOverhaul": "Crafter’s Kit",
    "CMP_SummoningImproved_Kamil": "Pet Power",
    "AS_GrowYourHerbs": "Herb Gardens",
    "CMP_LevelUpEquipment": "Equipment Upgrades",
    "CMP_OrganizedContainers_Marek": "Organized Containers",
    "AS_BlackCatPlus": "Black Cat Plus",
    "AS_ToggleSpeedAddon": "Toggle Speed",
    "CMP_EnemyRandomizer_Kamil": "Enemy Randomizer",
    "CMP_DivineTalents_Kamil": "Divine Talents",
    "CMP_FTJRespec_Kamil": "Fort Joy Magic Mirror",
}
ACTIONS = {"Consume": "Consumed", "Transform": "Transformed", "None": "Retained",
           "Poison": "Poisoned", "Boost": "Enhanced", "LevelUp": "Leveled up"}


def blocks(text):
    for match in re.finditer(r'^new (\w+)(?: "([^"]*)")?[^\S\n]*$(.*?)(?=^new |\Z)', text, re.M | re.S):
        kind, key, body = match.groups()
        yield kind, key, dict(re.findall(r'^data "([^"]+)" "([^"]*)"', body, re.M))


def humanize(value):
    return re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', value.replace('_', ' ')).strip()


def supporting_tables(files, lookup):
    categories, properties, previews = defaultdict(set), defaultdict(set), {}
    category_rows = {}
    for member, pak in files.items():
        if '/Stats/Generated/Data/' in member and member.rsplit('/', 1)[1] in ('Armor.txt', 'Weapon.txt', 'Object.txt', 'Potion.txt', 'Shield.txt'):
            for record in re.split(r'(?=^new entry ")', pak.read(member).decode('utf-8-sig'), flags=re.M):
                key = re.match(r'new entry "([^"]+)"', record)
                if key:
                    cat = re.search(r'^data "ComboCategory" "([^"]*)"', record, re.M)
                    parent = re.search(r'^using "([^"]+)"', record, re.M)
                    category_rows[key[1]] = (cat[1] if cat else None, parent[1] if parent else '')
        elif member.endswith('ItemComboPreviewData.txt'):
            for kind, key, data in blocks(pak.read(member).decode('utf-8-sig')):
                if data.get('Tooltip'):
                    previews[key] = data['Tooltip'].strip('|')
    for key in category_rows:
        ancestor, seen = key, set()
        while ancestor in category_rows and ancestor not in seen:
            seen.add(ancestor)
            category, ancestor = category_rows[ancestor]
            if category is not None:
                for value in filter(None, re.split('[;,]', category)):
                    categories[value.strip()].add(key)
                break
    for member, pak in files.items():
        if member.endswith('/ItemComboProperties.txt'):
            for kind, key, data in blocks(pak.read(member).decode('utf-8-sig')):
                if kind == 'ItemComboProperty':
                    prop = key
                    previews[key] = data.get('PreviewTooltip', humanize(key)).strip('|')
                elif kind == 'ItemComboPropertyEntry':
                    obj = data['ObjectID']
                    if data['Type'] == 'Category':
                        properties[prop].update({lookup(item) for item in categories[obj]} or {previews.get(obj, humanize(obj))})
                    else:
                        properties[prop].add(lookup(obj))
    return categories, properties, previews


def parse_combinations(text):
    recipes, outcomes = {}, defaultdict(list)
    for kind, key, fields in blocks(text):
        if kind == "ItemCombination":
            assert key not in recipes, key
            recipes[key] = fields
        elif kind == "ItemCombinationResult":
            parent, number = key.rsplit('_', 1)
            outcomes[parent].append((int(number), fields))
        else:
            raise ValueError(f"Unknown record {kind}")
    assert outcomes.keys() <= recipes.keys()
    return recipes, outcomes


def effect_icon(affected, modifiers, preview_icon, lookup, categories, sprites):
    """Use the game's weapon category art for coatings, and preserve authored effect previews elsewhere."""
    weapon_coating = any(modifier.startswith("Boost_Weapon_Crafting_Damage_") for modifier in modifiers)
    if weapon_coating:
        for ingredient in affected:
            icon = lookup.icon(ingredient)
            if icon and icon.lower() in sprites:
                return icon, None
            for example in sorted(categories.get(ingredient, ())):
                icon = lookup.icon(example)
                if icon and icon.lower() in sprites:
                    return icon, lookup(example)
        return None, None
    if preview_icon:
        return preview_icon, None
    for ingredient in affected:
        icon = lookup.icon(ingredient)
        if icon and icon.lower() in sprites:
            return icon, None
    return None, None


def make_recipe(key, fields, variants, lookup, tables, sprites, module):
    categories, properties, previews = tables
    ingredients = []
    for i in range(1, 6):
        obj = fields.get(f'Object {i}')
        if not obj:
            continue
        kind = fields[f'Type {i}']
        label = lookup(obj) if kind == 'Object' else previews.get(obj, humanize(obj))
        rarity = fields.get(f'ItemRarity {i}', '')
        item = {'id': obj, 'name': f'{rarity} {label}'.strip(), 'action': ACTIONS[fields[f'Transform {i}']]}
        options = {lookup(option) for option in categories[obj]} if kind == 'Category' else properties[obj] if kind == 'Property' else ()
        if options:
            item['alternatives'] = sorted(options)
        ingredients.append(item)
    notes, results, modifiers = [], [], []
    title = preview_icon = None
    affected = [i['id'] for i in ingredients if i['action'] in ('Enhanced', 'Poisoned', 'Leveled up', 'Transformed')]
    for n, result in sorted(variants):
        for i in (1, 2):
            obj = result.get(f'Result {i}')
            if obj:
                item = {'id': obj, 'name': lookup(obj), 'amount': int(result.get(f'ResultAmount {i}', 1))}
                if len(variants) > 1:
                    item['variant'] = n
                results.append(item)
        preview = result.get('PreviewStatsID')
        title = title or result.get('PreviewTooltip', '').strip('|') or (lookup(preview) if preview else None)
        preview_icon = preview_icon or next((icon for icon in (result.get('PreviewIcon'), lookup.icon(preview or ''))
                                             if icon and icon.lower() in sprites), None)
        if modifier := result.get('Boost 1'):
            modifiers.append(modifier)
            notes.append('Equipment effect: ' + humanize(modifier.removeprefix('Boost_')).strip() + '.')
    if len(variants) > 1:
        notes.append(f'The game lists {len(variants)} possible outcomes.')
    if not results and not notes:
        notes.append('This combination acts on the ingredients. The recipe table specifies no separate output item.')
    if fields.get('AutoLevel') == '1':
        notes.append('The game sets the crafted item’s level automatically.')
    if not title:
        title = results[0]['name'] if results else (ingredients[0]['name'].removesuffix(' Upgrade') + ' Upgrade' if fields.get('Transform 1') == 'LevelUp' else ' + '.join(i['name'] for i in ingredients))
    category = fields.get('RecipeCategory')
    if not category or category == 'None':
        category = 'Equipment upgrades' if module == 'CMP_LevelUpEquipment' else 'Other combinations'
    recipe = dict(id=key, name=title, category=category, ingredients=ingredients, results=results, notes=' '.join(notes),
                  station=previews.get(fields.get('CraftingStation'), humanize(fields.get('CraftingStation',''))), sprite=None)
    if not results:
        icon, example = effect_icon(affected, modifiers, preview_icon, lookup, categories, sprites)
        if icon:
            recipe.update(sprite=sprites[icon.lower()], iconKey=icon)
        if example:
            recipe["iconExample"] = example
        if preview_icon and preview_icon != icon:
            recipe["previewIconKey"] = preview_icon
    return recipe


def legacy_recipes(text, lookup):
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith('//'):
            continue
        match = re.fullmatch(r'use (\w+) (\S+) on (\w+) (\S+) with transform code (\w+) parameters ([\w,]+) autolevel (\d+) autoValue (\d+)\s*', line)
        if not match:
            raise ValueError(line)
        a_kind, a, b_kind, b, action, params, _, _ = match.groups()
        ingredients = [dict(id=obj, name=lookup(obj) if kind=='object' else humanize(obj), action='') for obj,kind in [(a,a_kind),(b,b_kind)]]
        outputs = [dict(id=x, name=lookup(x), amount=1) for x in params.split(',')[:2] if x!='0']
        yield dict(id='legacy_'+a+'_'+b, name=outputs[0]['name'] if outputs else ' + '.join(i['name'] for i in ingredients),
                   category='Legacy combinations', ingredients=ingredients, results=outputs, station='',
                   sprite=None,
                   notes='From the legacy Classic table. Availability in play is unverified. Transform code: ' + action + '.')


def build(root):
    from names import resolver
    from item_stats import damage_rules, item_details
    from catalog import build_catalog
    from placements import placements
    from loot import loot_sources
    from story_sources import story_sources
    edition_sprites = json.loads((HERE/'icon-map.json').read_text(encoding='utf-8-sig'))
    rows, evidence = [], []
    item_data = {}
    damage_data = {}
    attacks = {}
    catalogs = {}
    table_owners = {}
    for edition, subdir in [('Definitive Edition', 'DefEd/Data'), ('Classic', 'Data')]:
        first_row = len(rows)
        data = root/subdir
        lookup = resolver(data)
        sprites = edition_sprites[edition]
        files = {}
        virtual = {}
        # A patch replaces a virtual file in full. Highest package-header priority wins.
        for pak in sorted(archives(data), key=lambda p:p.priority):
            for member in pak.entries:
                virtual[member] = pak
                if '/Stats/' in member and member.endswith(('.txt', '_Description.lsb', '_DisplayName.lsb')):
                    files[member] = pak
        tables = supporting_tables(files, lookup)
        for member, pak in files.items():
            if not member.lower().endswith('/itemcombos.txt'):
                continue
            raw = pak.read(member)
            text = raw.decode('utf-8-sig')
            module = member.split('/')[1]
            scope = 'Optional add-on' if module.startswith(('AS_', 'CMP_')) else 'Base game'
            if '/Generated/' in member:
                recipes, variants = parse_combinations(text)
                records = [make_recipe(k,v,variants[k],lookup,tables,sprites,module) for k,v in recipes.items()]
                assert len(records) == text.count('new ItemCombination "')
            else:
                records = list(legacy_recipes(text, lookup))
                scope = 'Legacy definition'
            for row in records:
                for item in row['results']:
                    icon = lookup.icon(item['id'])
                    if icon:
                        item['iconKey'] = icon
                        item['sprite'] = sprites.get(icon.lower())
                if row['results']:
                    row['sprite'] = row['results'][0].get('sprite')
                row.update(edition=edition, module=MODULES.get(module, 'Origins' if module.startswith('DivinityOrigins') else module),
                           scope=scope, source=f'{pak.path.name} / {member}')
            rows.extend(records)
            evidence.append(dict(edition=edition, archive=pak.path.name, priority=pak.priority, member=member,
                                 sha256=hashlib.sha256(raw).hexdigest(), records=len(records)))
        placed, owners = placements(virtual, lookup)
        scripted = story_sources(virtual, lookup)
        tables_by_item = loot_sources(virtual, {}, lookup)
        table_owners[edition] = owners
        catalogs[edition] = build_catalog(rows[first_row:], files, lookup, sprites, [placed, scripted, tables_by_item], MODULES)
        item_data[edition], attacks[edition] = item_details(rows[first_row:], files, lookup, sprites, catalogs[edition], virtual)
        damage_data[edition] = damage_rules(files)
        print(edition, len(catalogs[edition]), "item variants")
    assert all(r['name'] and r['ingredients'] for r in rows)
    source_values = {None: 0}
    def source_codes(source):
        source = dict(source)
        if source.get("region"):
            source["region"] = source["region"].replace("’", "'")
        match = re.search(r"(?:Mods|Public)/((?:AS|CMP)_[^/]+)/", source.get("source",""))
        if match:
            module = match[1]
            source["addon"] = MODULES.get(module, humanize(module.removeprefix("CMP_").removeprefix("AS_")))
        return [source_values.setdefault(source.get(field), len(source_values))
                for field in ("kind", "name", "region", "detail", "source", "addon")]
    for catalog in catalogs.values():
        for item in catalog.values():
            if "sources" in item:
                item["sources"] = [source_codes(source) for source in item["sources"]]
    encoded_owners = {edition: {table: [source_codes(owner) for owner in owners] for table,owners in tables.items()}
                      for edition,tables in table_owners.items()}
    DATA.mkdir(parents=True, exist_ok=True)
    datasets = {
        "recipes": rows,
        "items": item_data,
        "damage": damage_data,
        "attacks": attacks,
        "catalog": catalogs,
        "acquisition": {"strings": list(source_values), "owners": encoded_owners},
    }
    for name, value in datasets.items():
        (DATA / f"{name}.json").write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n",
                                          encoding="utf-8")
    (DATA / "sources.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    for e in evidence:
        print(e['edition'],e['archive'],e['member'],e['records'])


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('install', type=Path, help='Divinity Original Sin 2 installation folder')
    build(parser.parse_args().install)
