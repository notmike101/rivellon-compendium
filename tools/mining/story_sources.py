"""Read explicit acquisition links from one edition's installed campaign data."""
from collections import defaultdict
import json
from pathlib import PurePosixPath
import re
import struct


_GUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$", re.I)
_CALL = re.compile(r"(\w+)\s*\((.*)\)\s*(;?)$")
_COMMENTS = re.compile(r'"(?:\\.|[^"\\])*"|/\*.*?\*/|//[^\n]*', re.S)
_ARG = re.compile(r'\s*((?:"(?:\\.|[^"\\])*"|[^,"])+)\s*(?:,|$)')
_GIFT = re.compile(r"\b(?:Rewards?|Gives?|Gift|Receive|Received|Recieved)\b", re.I)
_PLAYER_SPEAKER = "e0d1ff71-04a8-4340-ae64-9684d846eb83"
_REGIONS = {
    "TUT": "Merryweather", "FTJ": "Fort Joy", "RC": "Reaper’s Coast",
    "COS": "Nameless Isle", "ARX": "Arx", "VUL02": "Reaper’s Coast",
    "CON02": "Reaper’s Coast",
}


def _campaign(module):
    return module in {"Shared", "Shared_DOS", "ArmorSets"} or module.startswith("DivinityOrigins_")


def _guid(value):
    match = _GUID.search(value)
    return match[0].lower() if match else None


def _literal(value):
    return value[1:-1] if value.startswith('"') and value.endswith('"') else ""


def _text(value):
    parts = value.split("_")
    while len(parts) > 1 and (parts[0].upper() in _REGIONS or parts[0] in {
        "GLO", "LV", "DW", "DF", "GY", "FL", "SW", "MIL", "OIL", "BF", "UT", "WH",
    }):
        parts.pop(0)
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", " ".join(parts)).strip()


def _clean(value):
    return _COMMENTS.sub(lambda m: m[0] if m[0].startswith('"') else "\n" * m[0].count("\n"), value)


def _groups(blob):
    """Yield the conditions and actions of each rule, plus the goal's initial facts."""
    conditions, actions = [], []
    section = None
    for line_no, raw in enumerate(_clean(blob.decode("utf-8-sig")).splitlines(), 1):
        line = raw.strip().removeprefix("AND ").lstrip()
        if line in {"INITSECTION", "KBSECTION", "EXITSECTION", "IF", "PROC", "QRY"}:
            if actions:
                yield conditions, actions
            conditions, actions = [], []
            section = line
        elif line == "THEN" and section in {"IF", "PROC", "QRY"}:
            section = "THEN"
        elif match := _CALL.fullmatch(line):
            name, raw_args, terminator = match.groups()
            args = tuple(re.sub(r"^\(\w+\)\s*", "", m[1].strip()) for m in _ARG.finditer(raw_args))
            if section in {"IF", "PROC", "QRY"} and not terminator:
                conditions.append((name, args))
            elif section in {"INITSECTION", "THEN"} and terminator:
                actions.append((line_no, name, args))
    if actions:
        yield conditions, actions


def _placed_objects(blob, english):
    """Decode the GameObjects rows in DOS2's uncompressed extended LSF v3."""
    magic, version, _, strings, sc, nodes, nc, attrs, ac, values, vc, flags, extended = (
        struct.unpack_from("<4s12I", blob)
    )
    if (magic, version, sc, nc, ac, vc, flags, extended) != (b"LSOF", 3, 0, 0, 0, 0, 0, 1):
        return
    node_start = 52 + strings
    attr_start = node_start + nodes
    value_start = attr_start + attrs
    if value_start + values != len(blob):
        return
    pos = 56
    keys = {}
    fields = {"GameObjects", "MapKey", "TemplateName", "Stats", "DisplayName", "Name"}
    for bucket in range(struct.unpack_from("<I", blob, 52)[0]):
        count, = struct.unpack_from("<H", blob, pos)
        pos += 2
        for index in range(count):
            length, = struct.unpack_from("<H", blob, pos)
            pos += 2
            name = blob[pos:pos + length].decode()
            pos += length
            if name in fields:
                keys[bucket << 16 | index] = name
    for key, _, _, idx in struct.iter_unpack("<Iiii", memoryview(blob)[node_start:attr_start]):
        if keys.get(key) != "GameObjects":
            continue
        row = {}
        while idx >= 0:
            key, packed, idx, offset = struct.unpack_from("<IIiI", blob, attr_start + idx * 16)
            field = keys.get(key)
            if field is None:
                continue
            start = value_start + offset
            raw = blob[start:start + (packed >> 6)]
            if packed & 63 == 28 and field == "DisplayName":
                length, = struct.unpack_from("<I", raw)
                fallback = raw[4:4 + length].rstrip(b"\0").decode()
                handle = raw[8 + length:].rstrip(b"\0").decode()
                row[field] = (english.get(handle) or fallback).strip("| ")
            elif packed & 63 in (22, 23):
                row[field] = raw.rstrip(b"\0").decode()
        if row.get("MapKey"):
            yield row


def _dialog_flags(blob):
    dialog = json.loads(blob)["save"]["regions"].get("dialog", {})
    speakers = {int(s["index"]["value"]): s["list"]["value"].lower()
                for group in dialog.get("speakerlist", []) for s in group.get("speaker", [])}
    for group in dialog.get("nodes", []):
        for node in group.get("node", []):
            for rules in node.get("setflags", []):
                for flags in rules.get("flaggroup", []):
                    if flags["type"]["value"] == "Character":
                        for flag in flags.get("flag", []):
                            if flag["value"]["value"] == 1:
                                yield flag["name"]["value"], speakers.get(flag["paramval"]["value"])


def story_sources(files, lookup):
    """Return item stat IDs and root template GUIDs mapped to scripted sources.

    Pass the priority-resolved member-to-Pak map for one edition with story goals,
    dialog LSJ files, generated treasure tables, and Globals/Levels Items and
    Characters LSF members.
    """
    goals, placements, tables = {}, {}, {}
    for member, pak in sorted(files.items(), key=lambda pair: (
        pair[1].priority, "/DivinityOrigins_" in pair[0], pair[0]
    )):
        parts = member.split("/")
        if len(parts) < 3 or not _campaign(parts[1]):
            continue
        if "/Story/RawFiles/Goals/" in member and member.endswith(".txt"):
            goals[member] = list(_groups(pak.read(member)))
        elif (parts[2] in {"Levels", "Globals"} and
              parts[-2] in {"Items", "Characters"} and member.endswith(".lsf")):
            for row in _placed_objects(pak.read(member), lookup.english):
                placements[row["MapKey"].lower()] = row, member
        elif member.endswith("/Stats/Generated/TreasureTable.txt"):
            data = _clean(pak.read(member).decode("utf-8-sig"))
            for block in re.split(r'(?m)^new treasuretable ', data)[1:]:
                header = re.match(r'"([^"]+)"', block)
                if header:
                    entries = re.findall(r'(?m)^object category "([IT]_[^"]+)",[ \t]*[1-9]\d*,', block)
                    tables[header[1]] = entries, member

    if not goals:
        return {}
    templates = lookup.templates
    stats = getattr(lookup, "stats_modules", None)
    if stats is None:
        from item_stats import ITEM_TYPES, read_stats

        stats = {key for key, (kind, _, _) in read_stats(files).items() if kind in ITEM_TYPES}
    result = defaultdict(list)
    gift_flags = set()
    for groups in goals.values():
        for conditions, actions in groups:
            gift_flags.update(_literal(args[0]) for call, args in conditions
                              if call == "ObjectFlagSet" and args and _GIFT.search(_text(_literal(args[0]))))
            gift_flags.update(_literal(args[1]) for _, call, args in actions
                              if call in {"DB_GiveItemToEvent", "DB_GiveItemToEventWithClear"}
                              and len(args) == 2 and _GIFT.search(_text(_literal(args[1]))))
    tokens = sorted(gift_flags | {"StartTrade"})
    dialog_token = re.compile(b'"(?:' + b"|".join(re.escape(s.encode()) for s in tokens) + b')"')
    player_flags, trade_dialogs = {}, {}
    for member, pak in sorted(files.items()):
        if "/Story/Dialogs/" not in member or not member.endswith(".lsj") or not _campaign(member.split("/")[1]):
            continue
        blob = pak.read(member)
        if dialog_token.search(blob):
            for flag, speaker in _dialog_flags(blob):
                if speaker == _PLAYER_SPEAKER and flag in gift_flags:
                    player_flags.setdefault(flag, member)
                elif flag == "StartTrade" and speaker == _PLAYER_SPEAKER:
                    trade_dialogs.setdefault(PurePosixPath(member).stem, member)

    def source(member, line=None):
        path = f"{files[member].path.name} / {member}"
        return f"{path}:{line}" if line else path

    def placed_item(ref):
        row, member = placements.get(_guid(ref), ({}, None))
        template = _guid(row.get("TemplateName", ""))
        stat = row.get("Stats")
        if stat in stats:
            # A named placement with a generic physics override cannot be keyed to that stat.
            if (row.get("DisplayName") and stat.startswith("Gen_") and
                    templates.get(template, {}).get("Stats") != stat):
                return None, None
            return stat, member
        return (template, member) if template in templates else (None, None)

    def actor(ref):
        row, member = placements.get(_guid(ref), ({}, None))
        return row.get("DisplayName"), member

    def add(key, kind, name, region, detail, *evidence):
        if not key:
            return
        row = dict(kind=kind, name=name, detail=detail, source=" | ".join(dict.fromkeys(evidence)))
        if region:
            row["region"] = region
        if not any(all(old[k] == row[k] for k in ("kind", "name", "detail"))
                   and old.get("region") == region for old in result[key]):
            result[key].append(row)

    def table_items(table, seen=()):
        entries, member = tables.get(table, ((), None))
        if table in seen:
            return
        for entry in entries:
            if entry.startswith("I_"):
                if entry[2:] in stats:
                    yield entry[2:], (source(member),)
            else:
                for key, evidence in table_items(entry[2:], (*seen, table)):
                    yield key, (source(member), *evidence)

    event_handlers = {}
    for member, groups in goals.items():
        if PurePosixPath(member).stem != "_GLOBAL_ItemEvents":
            continue
        for conditions, actions in groups:
            for call, args in conditions:
                if (call in {"DB_GiveItemToEvent", "DB_GiveItemToEventWithClear"} and args == ("_Item", "_Event")
                        and ("ObjectFlagSet", ("_Event", "_Char", "_")) in conditions):
                    for line, action, target in actions:
                        if action == "ItemToInventory" and target[:2] == ("_Item", "_Char"):
                            event_handlers[call] = source(member, line)

    for member, groups in goals.items():
        goal = PurePosixPath(member).stem
        if re.search(r"debug|^_?test|^_QA", goal, re.I):
            continue
        region = _REGIONS.get(goal.split("_")[0].upper())
        backup_dispatch = next((source(member, line) for conditions, actions in groups
                                if ("DB_GLO_SourcePointSecondaryReward", ("_NPC", "_RewardTemplate")) in conditions
                                for line, call, args in actions if call == "ItemTemplateAddTo"
                                and args[:2] == ("_RewardTemplate", "_Player")), None)
        lohar_dispatch = next((source(member, line) for conditions, actions in groups
                               for line, call, args in actions if call == "PROC_RC_DW_LoharFinished"
                               and args and any(name == "DialogGetInvolvedPlayer" and params[2:3] == args
                                                for name, params in conditions)), None)
        for conditions, actions in groups:
            if any(name == "TextEventSet" for name, _ in conditions):
                continue
            player_vars = {args[0] for name, args in conditions if name == "DB_IsPlayer" and args}
            player_vars.update(args[2] for name, args in conditions
                               if name == "DialogGetInvolvedPlayer" and len(args) > 2)
            flags = {args[1]: _literal(args[0]) for name, args in conditions
                     if name == "ObjectFlagSet" and len(args) > 1 and _GIFT.search(_text(_literal(args[0])))}
            dialog = next((_literal(args[0]) for name, args in conditions
                           if name == "DialogEnded" and args), "")
            deaths = {_guid(args[0]) for name, args in conditions
                      if name in {"CharacterDying", "CharacterDied"} and args and _guid(args[0])}
            for line, call, args in actions:
                if len(args) < 2:
                    continue
                first, second = args[:2]
                evidence = source(member, line)
                if call == "CharacterSetCustomTradeTreasure":
                    name, actor_member = actor(first)
                    if name:
                        for key, chain in table_items(_literal(second)):
                            add(key, "Purchased", name, region,
                                f"Conditional stock from {_literal(second)}. Treasure rolls and level rules apply.",
                                evidence, source(actor_member), *chain)
                elif call == "DB_GLO_SourcePointSecondaryReward" and backup_dispatch:
                    name, actor_member = actor(first)
                    key = _guid(_literal(second))
                    if name and key in templates:
                        add(key, "Reward", name, "Reaper’s Coast", "Backup reward at maximum Source capacity.",
                            evidence, backup_dispatch, source(actor_member))
                elif call in {"DB_GiveItemToEvent", "DB_GiveItemToEventWithClear"}:
                    flag = _literal(second)
                    if flag in player_flags and call in event_handlers:
                        key, item_member = placed_item(first)
                        if key:
                            add(key, "Reward", _text(flag), region, f"Dialogue handoff on {flag}.",
                                evidence, event_handlers[call], source(player_flags[flag]), source(item_member))
                elif call in {"ItemTemplateAddTo", "ItemToInventory"}:
                    if call == "ItemTemplateAddTo":
                        key = _guid(_literal(first))
                        key, item_member = (key if key in templates else None), None
                    else:
                        key, item_member = placed_item(first)
                    item_evidence = (source(item_member),) if item_member else ()
                    flag = flags.get(second)
                    if flag and (second in player_vars or re.match(r"(?:CHARACTERGUID_)?S_Player_", second)
                                 or second.startswith("_") and flag in player_flags):
                        dialog_evidence = (source(player_flags[flag]),) if flag in player_flags else ()
                        add(key, "Reward", _text(flag), region, "Scripted handoff on " + flag + ".",
                            evidence, *dialog_evidence, *item_evidence)
                    elif dialog and second in player_vars and dialog == "VUL02_TheVulture":
                        add(key, "Reward", "The Vulture", region, "Peaceful dialogue reward.",
                            evidence, *item_evidence)
                    elif goal == "ARX_AntiqueTraders" and not conditions and call == "ItemToInventory":
                        name, actor_member = actor(second)
                        trade_dialog = next((trade_dialogs.get(_literal(params[1]))
                                             for _, action, params in actions if action == "DB_Dialogs"
                                             and len(params) == 2 and _guid(params[0]) == _guid(second)), None)
                        if name and trade_dialog:
                            add(key, "Purchased", name, region, "Stock assigned by the antique traders’ story.",
                                evidence, source(trade_dialog), source(actor_member), *item_evidence)
                elif call == "CharacterGiveReward":
                    lohar = lohar_dispatch and ("PROC_RC_DW_LoharFinished", (first,)) in conditions
                    if first not in player_vars and flags.get(first) not in player_flags and not lohar:
                        continue
                    table = _literal(second)
                    if region and _REGIONS.get(table.split("_")[0].upper()) == region:
                        for key, chain in table_items(table):
                            dispatch = (lohar_dispatch,) if lohar else ()
                            add(key, "Reward", "Lohar" if lohar else _text(goal), region, f"Quest reward table {table}.",
                                evidence, *dispatch, *chain)
                elif call == "GenerateTreasure" and deaths:
                    for move_line, action, move in actions:
                        if (action == "MoveAllItemsTo" and len(move) >= 2 and move[0] == first
                                and _guid(move[1]) in deaths and move_line > line):
                            name, actor_member = actor(move[1])
                            if name:
                                for key, chain in table_items(_literal(second)):
                                    add(key, "Dropped", name, region, "Generated and transferred on death.",
                                        evidence, source(member, move_line), source(actor_member), *chain)
    return dict(result)
