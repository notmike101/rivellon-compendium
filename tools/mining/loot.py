"""Recover campaign loot-table sources from the selected edition's PAK index."""

from collections import defaultdict, deque
from fractions import Fraction
import re

from names import _records


_MEMBER = re.compile(
    r"Public/([^/]+)/Stats/Generated/(TreasureTable\.txt|Data/(?:Armor|Object|Potion|Shield|Weapon)\.txt)",
    re.I,
)
_ROW = re.compile(r'object category "([^"]+)"\s*,\s*(-?\d+)((?:\s*,\s*\d+)*)')
_LEVEL = re.compile(r'(MinLevel|MaxLevel|StartLevel|EndLevel) "(-?\d+)"')


def _campaign(module):
    return module in ("shared", "shared_dos") or module.startswith("divinityorigins_")


def _tables(text):
    for block in re.split(r"(?m)^new treasuretable ", text)[1:]:
        header, _, body = block.partition("\n")
        name = header.strip().strip('"')
        table_rules, *subtables = re.split(r"(?m)^new subtable ", body)
        table_levels = _LEVEL.findall(table_rules)
        rows = []
        for number, subtable in enumerate(subtables, 1):
            header, _, body = subtable.partition("\n")
            rule = header.strip().strip('"')
            if re.fullmatch(r"-\d+", rule):
                enabled = int(rule) < 0
            else:
                counts = re.findall(r"(\d+)\s*,\s*(\d+)", rule)
                enabled = any(int(count) > 0 and int(weight) > 0 for count, weight in counts)
            if not enabled:
                continue
            levels = table_levels + _LEVEL.findall(body)
            entries = []
            simple = rule == "1,1" and not levels and "IgnoreLevelDiff" not in table_rules + body
            for line in body.splitlines():
                line = line.strip()
                if not line.startswith("object category"):
                    continue
                row = _ROW.fullmatch(line)
                if not row:
                    simple = False
                    continue
                target, weight, rarity = row.groups()
                weight = int(weight)
                simple = simple and target.startswith("I_") and weight >= 0 and re.findall(r"\d+", rarity) == ["0"] * 7
                if weight > 0:
                    entries.append((target, weight))
            total = sum(weight for _, weight in entries)
            for target, weight in entries:
                evidence = [f"subtable {number}", f"rule {rule}", f"row weight {weight}"]
                evidence.extend(f"{key} {value}" for key, value in levels)
                if rule.startswith("-"):
                    evidence.append("negative rule meaning unverified")
                if simple:
                    share = Fraction(weight, total)
                    percent = share * 100
                    label = f"{percent}%" if percent.denominator == 1 else str(share)
                    evidence.append(f"{label} of listed row weight if one proportional draw uses all listed rows. "
                                    "World drop chance is unknown")
                rows.append((target, ", ".join(evidence)))
        yield name, rows


def _item_index(stats, template_stats):
    spellings = defaultdict(set)
    for key in stats.keys() | template_stats:
        spellings[key.casefold()].add(key)

    categories = defaultdict(dict)
    for key in sorted(stats):
        current, seen = key, set()
        while current in stats and current not in seen:
            seen.add(current)
            fields, parent, source = stats[current]
            if "ObjectCategory" in fields:
                category = fields["ObjectCategory"]
                if category and category != "EMPTY":
                    categories[category][key] = source
                break
            current = parent
    return spellings, categories


def loot_sources(files, owners, lookup):
    """Join placed owners to reachable item stats and cite the supporting table rows.

    Explicit item routes get named owners when available. Category-only routes
    describe eligibility and retain table names. Named sources with the same
    kind, name, and region share a representative route per item.
    """
    stats, template_stats = defaultdict(dict), defaultdict(set)
    tables = {}
    members = sorted(files, key=lambda path: (
        path.lower().startswith("public/divinityorigins_"), path.lower()
    ))
    for member in members:
        match = _MEMBER.fullmatch(member)
        if not match:
            continue
        module, filename = (part.lower() for part in match.groups())
        if module in ("gamemaster", "dos2_arena"):
            continue
        scope = "" if _campaign(module) else module
        pak = files[member]
        source = f"{pak.path.name} / {member}"
        raw = pak.read(member)
        if filename == "treasuretable.txt":
            for name, rows in _tables(raw.decode("utf-8-sig")):
                tables[scope, name] = (source, rows)
        else:
            for key, fields, parent in _records(raw):
                stats[scope][key] = (fields, parent, source)

    for template in getattr(lookup, "templates", {}).values():
        module = template.get("Module", "").lower()
        if template.get("Type") == "item" and (key := template.get("Stats")):
            template_stats["" if _campaign(module) else module].add(key)

    result = defaultdict(dict)
    for scope in sorted({scope for scope, _ in tables}):
        spellings, categories = _item_index(
            stats[""] | stats[scope], template_stats[""] | template_stats[scope]
        )
        # Optional tables can call campaign tables in the same generation context.
        available = {name: definition for (module, name), definition in tables.items() if not module}
        available.update({name: definition for (module, name), definition in tables.items() if module == scope})
        for module, root in sorted(tables):
            if module != scope:
                continue
            queue = deque([(root, (), ())])
            # shortcut: keep one route per item and table, expand routes if calculating aggregate odds.
            seen_tables, item_routes = {root}, {}
            placements = {}
            for owner in owners.get(root, ()):
                signature = (owner["kind"], owner["name"], owner.get("region"))
                placements.setdefault(signature, owner)
            fallback = {("Loot table", root, None): {"kind": "Loot table", "name": root}}
            while queue:
                table, route, evidence = queue.popleft()
                source, rows = available[table]
                evidence = (*evidence, source)
                for target, rule in rows:
                    step = f"{table} ({rule})"
                    if target.startswith("T_"):
                        child = target[2:]
                        if child in available and child not in seen_tables:
                            seen_tables.add(child)
                            queue.append((child, (*route, step), evidence))
                        continue
                    direct = target.startswith("I_")
                    if direct:
                        key = target[2:]
                        candidates = spellings[key.casefold()]
                        if key not in candidates:
                            if len(candidates) != 1:
                                continue
                            key = next(iter(candidates))
                        items = {key: ""}
                        relation = f"direct item {key}"
                    else:
                        items = categories.get(target, {})
                        relation = f"category {target} (eligible pool member)"
                    detail = " → ".join((*route, step, relation))
                    for key, stat_source in items.items():
                        previous = item_routes.get(key)
                        if previous is None or (direct and not previous[0]):
                            item_routes[key] = (direct, len(route), detail, (*evidence, stat_source))
            for key, (direct, depth, detail, evidence) in item_routes.items():
                matched = placements if direct and placements else fallback
                for signature, owner in matched.items():
                    signature = (*signature, scope)
                    previous = result[key].get(signature)
                    if previous is not None and previous[0] <= depth:
                        continue
                    record = dict(owner)
                    record["detail"] = " · ".join(filter(None, (owner.get("detail"), detail)))
                    sources = (owner.get("source"), *evidence)
                    record["source"] = " | ".join(dict.fromkeys(filter(None, sources)))
                    result[key][signature] = (depth, record)
    return {key: [record for _, record in sources.values()] for key, sources in result.items()}
