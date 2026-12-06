"""Check the shipped offline item index in headless Microsoft Edge."""
from pathlib import Path
from collections import defaultdict
import json
import sys
from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
records = json.loads((ROOT / "public/data/recipes.json").read_text(encoding="utf8"))
icon_maps = json.loads((ROOT / "tools/mining/icon-map.json").read_text(encoding="utf8"))
missing, checked, sheets = set(), set(), {}
for recipe in records:
    edition = recipe["edition"]
    for output in recipe["results"]:
        identity = (edition, output["id"])
        if not output.get("sprite"):
            missing.add(identity)
            continue
        sprite = output["sprite"]
        assert sprite == icon_maps[edition][output["iconKey"].lower()]
        sheet, x, y, w, h = sprite
        if sheet not in sheets:
            with Image.open(ROOT / "public/assets" / sheet) as image:
                sheets[sheet] = image.convert("RGBA")
        atlas = sheets[sheet]
        assert 0 <= x < x+w <= atlas.width and 0 <= y < y+h <= atlas.height
        assert atlas.crop((x, y, x+w, y+h)).getbbox()
        checked.add(identity)
assert missing == {("Definitive Edition", "VUL_Feather_Normal"),
                   ("Classic", "Quest_Food_SurvivalBread"), ("Classic", "QUEST_MusticalOmelet_A")}
feather = [output for recipe in records for output in recipe["results"] if output["id"] == "VUL_Feather_Normal"]
assert feather and all(output["name"] == "Vulture Feather" for output in feather)
print(f"Verified atlas coordinates and non-empty pixels for {len(checked)} edition/output pairs.")
metadata = json.loads((ROOT / "public/data/items.json").read_text(encoding="utf8"))
for recipe in records:
    assert all(i["id"] in metadata[recipe["edition"]] for i in recipe["results"])
assert metadata["Classic"]["SCROLL_Haste"]["skills"][0]["name"] == "Haste"
assert metadata["Definitive Edition"]["LOOT_Rune_Thunder_Small"]["groups"]["Socketed in armour"] == ["+5% Air resistance"]
catalog = json.loads((ROOT / "public/data/catalog.json").read_text(encoding="utf8"))
for edition, variants in catalog.items():
    for item in variants.values():
        if item.get("sprite"):
            assert item["sprite"] == icon_maps[edition][item["iconKey"].lower()]
    assert "sprite" not in variants["Gen_Container_Indestructible"]
for recipe in records:
    if not recipe["results"] and recipe.get("sprite"):
        assert recipe["sprite"] == icon_maps[recipe["edition"]][recipe["iconKey"].lower()]
coatings = [r for r in records if not r["results"] and r["notes"].startswith(
    ("Equipment effect: Weapon Crafting Damage Poison.", "Equipment effect: Weapon Crafting Damage Fire.")
)]
assert coatings and all(r.get("iconKey") != r.get("previewIconKey") for r in coatings)
axes = {r["edition"]: r for r in coatings if r["id"] == "Poison_Axe"}
assert axes["Definitive Edition"]["iconKey"] == "Item_WPN_Human_Normal_Axe_A"
assert axes["Classic"]["iconExample"] in axes["Classic"]["ingredients"][1]["alternatives"]
de = [r for r in records if r["edition"] == "Definitive Edition"]
de_items = catalog["Definitive Edition"]
assert all(key in metadata[edition] for edition, entries in catalog.items() for key in entries)
assert len(de_items) + sum(len(i.get("templateIds", [])) for i in de_items.values()) > 2500
assert "Stats_Burning" not in de_items and "Stats_Hasted" not in de_items
assert de_items["TOOL_Dye_Black"]["category"] == "Materials"
assert de_items["FUR_BoilingPot_A"]["category"] == "Tools & Containers"
assert de_items["SCROLL_Haste"]["category"] == "Scrolls"
assert metadata["Definitive Edition"]["SCROLL_Target_TentacleLash"]["skills"][0]["hit"]["attribute"] == "Strength"
assert de_items["SKILLBOOK_Ranger_FirstAid"]["category"] == "Skillbooks"
assert de_items["CON_GYH_Empty_Bucket"]["name"] == "Clay-Filled Bucket"
assert de_items["CON_GYH_Empty_Bucket"]["sprite"] == icon_maps["Definitive Edition"]["herb_pot"]
assert de_items["WPN_FTJ_UNIQUE_AncientEmpireSword"]["sprite"] == icon_maps["Definitive Edition"]["item_wpn_lizards_sword_1h_b_var"]
assert all("_" not in i["name"] for r in records for i in r["ingredients"])
for edition in catalog:
    assert "0560542d-03f4-4267-b46f-36423862422d" not in catalog[edition]
    assert catalog[edition]["LTS_Campfire_A"]["sprite"] == icon_maps[edition]["portrait_lts_campfire_a"]
    mixes = [r for r in records if r["edition"] == edition and r.get("scriptedEffect")]
    assert len([r for r in mixes if r["scope"] == "Base game"]) == 7
    for recipe in mixes:
        mix_id = recipe["ingredients"][0]["id"]
        lines = recipe["scriptedEffect"]["lines"]
        assert metadata[edition][mix_id]["groups"]["Dreamer Pipe effects"] == lines
        assert lines[-1] == ("Duration: 600 seconds" if mix_id.endswith("_Potent") else "Duration: 300 seconds")
    assert metadata[edition]["QUEST_Herbmix_Ferocity"]["groups"]["Dreamer Pipe effects"][:2] == [
        "+2 starting AP", "+2 AP recovery per turn"
    ]
items = defaultdict(list)
for recipe in de:
    for name in {i["name"] for i in recipe["results"]} or {recipe["name"]}:
        items[name].append(recipe)
source_text = json.loads((ROOT / "public/data/acquisition.json").read_text(encoding="utf8"))["strings"]
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4173/"
lockpick_tables = [source_text[src[3]] for src in de_items["TOOL_Lockpick"]["sources"] if source_text[src[0]] == "Loot table"]
assert any("40% of listed row weight" in detail and "World drop chance is unknown" in detail for detail in lockpick_tables)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="msedge", headless=True, args=["--disable-gpu"])
    page = browser.new_page(viewport={"width":1280,"height":850})
    errors = []
    page.set_default_timeout(6000)
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("console",lambda m:errors.append(m.text) if m.type=="error" else None)
    page.goto(f"{url.rstrip('/')}/?item=VUL_Feather_Normal&edition=Definitive+Edition")
    expect(page.locator("#item-page-title")).to_have_text("Vulture Feather")
    expect(page.locator(".item-properties")).to_contain_text("Availability in play is unverified.")
    expect(page.locator(".dossier-heading .tile")).to_have_count(0)
    # Exercise every mined alias through the same history navigation as item-page links.
    for edition, variants in catalog.items():
        routes = defaultdict(set)
        direct = {item["name"] for item in variants.values()}
        for key, item in variants.items():
            for guid in item.get("templateIds", []):
                assert guid not in variants
                routes[guid].add(item["name"])
            for alias in item.get("aliases", []):
                routes[alias].add(item["name"])
            if item.get("templateIds"):
                routes[key].add(item["name"])
        for name in routes.keys() & direct:
            routes[name] = {name}
        problems = page.evaluate("""([edition, cases]) => {
            const failures = [];
            for (const [name, expected] of cases) {
                history.replaceState(null, '', '?' + new URLSearchParams({edition, item: name}));
                window.dispatchEvent(new PopStateEvent('popstate'));
                const title = document.querySelector('#item-page-title')?.textContent;
                const links = [...document.querySelectorAll('#item-page-scroll a')].map(a => a.textContent);
                if (expected.length === 1 ? title !== expected[0] : !expected.every(label => links.includes(label))) {
                    failures.push([name, expected, title]);
                }
            }
            return failures;
        }""", [edition, [(name, sorted(expected)) for name, expected in routes.items()]])
        assert not problems, problems
    for edition in ("Definitive+Edition", "Classic"):
        for name in ("Attar+of+the+Blood+Rose", "Blood+Rose+Elixir", "8c89072f-820b-46cb-83af-757b3d469c93"):
            page.goto(f"{url.rstrip('/')}/?item={name}&edition={edition}")
            expect(page.locator("#item-page-title")).to_have_text("Attar of the Blood Rose")
            attar = page.locator("#item-page")
            expect(attar.get_by_role("heading", name="Crafting methods")).to_be_visible()
            expect(attar.get_by_role("link", name="Empty Potion Bottle")).to_be_visible()
            expect(attar.get_by_role("link", name="Blood Rose", exact=True)).to_be_visible()
            for attribute in ("Strength", "Finesse", "Intelligence", "Constitution", "Memory", "Wits"):
                expect(attar.get_by_text(f"+1 {attribute}", exact=True)).to_be_visible()
            expect(attar.get_by_text("Duration: No turn limit", exact=True)).to_be_visible()
    page.goto(url)
    expect(page.get_by_role("heading",name="The Rivellon Compendium",exact=True)).to_be_visible()
    expect(page).to_have_title("The Rivellon Compendium · Divinity: Original Sin II")
    search = page.locator("#search")
    header_search = page.locator(".binding #search")
    expect(header_search).to_be_visible()
    entries = page.locator("#entries article")
    status = page.locator("#status")
    expected_names = set(items) | {x["name"] for x in de_items.values()}
    expect(status).to_have_text(f"{len(expected_names):,} entries · {len(de):,} recipes")
    assert entries.count()==len(expected_names)
    assert page.get_by_role("heading",name="Acid Infusion Skillbook",exact=True).count()==1
    search.fill("Blood Rose Elixir")
    expect(entries.first.locator("h3")).to_have_text("Attar of the Blood Rose")
    search.fill("Pincers")
    expect(entries.first.locator("h3")).to_have_text("Tongs")
    search.fill("Toy")
    expect(entries.first.locator("h3")).to_have_text("Toy Barrel")
    expect(entries.get_by_role("heading", name="Toy Crossbow", exact=True)).to_have_count(1)
    expect(entries.get_by_role("heading", name="Acid Spores Skillbook", exact=True)).to_have_count(0)
    search.fill("Poisoned Axe")
    expect(entries.first.get_by_role("heading", name="Poisoned Axe", exact=True)).to_be_visible()
    assert entries.first.locator(".tile").evaluate("element => element.style.backgroundPosition") == (
        f"{-axes['Definitive Edition']['sprite'][1]}px {-axes['Definitive Edition']['sprite'][2]}px"
    )
    search.fill("First Aid")
    expect(entries.first.locator("h3")).to_have_text("First Aid Skillbook")
    search.fill("Toyseller Sanders")
    expect(entries).to_have_count(0)
    search.fill("")
    page.locator("#crafting").select_option("yes")
    crafted_names = {i["name"] for r in de for i in r["results"]}
    assert entries.count() == len(crafted_names)
    page.locator("#crafting").select_option("no")
    assert entries.count() == len(expected_names - crafted_names)
    page.locator("#crafting").select_option("")
    chapters = page.locator("#categories button")
    names = chapters.evaluate_all("(buttons)=>buttons.map(b=>b.dataset.category)")
    assert {"Skillbooks","Scrolls","Materials","Tools & Containers","Books & Notes","Quest Items","Miscellaneous"} <= set(names)
    assert "Grimoire" not in names and "Objects" not in names
    expect(entries.locator(".method")).to_have_count(0)
    detail = page.locator("#item-page")
    back = page.get_by_role("link", name="Back to the index")
    inspector = page.get_by_role("tooltip")

    def open_item(name, icon=False):
        link = entries.get_by_role("link", name=name, exact=True)
        (link.locator(".art") if icon else link).click()
        expect(detail.get_by_role("heading", name=name, exact=True, level=2)).to_be_focused()
        expect(search).to_be_visible()
        return detail

    def return_to_index():
        back.click()
        expect(search).to_be_visible()

    def check_layout(width,height):
        page.set_viewport_size({"width":width,"height":height})
        pane=page.locator("#index-scroll")
        fixed=[page.locator(selector) for selector in (".binding",".page-head")]
        before=[control.bounding_box() for control in fixed]
        assert pane.evaluate("e=>e.clientHeight > 40 && e.scrollHeight > e.clientHeight")
        pane.evaluate("e=>e.scrollTop=e.scrollHeight")
        assert pane.evaluate("e=>e.scrollTop > 0")
        assert [control.bounding_box() for control in fixed]==before
        assert page.locator(".binding").bounding_box()["width"]==width
        assert page.locator(".book").bounding_box()["y"]+page.locator(".book").bounding_box()["height"]==height
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth && scrollY===0")
    for width, height in [(320,568),(390,844),(568,320)]:
        check_layout(width,height)
        assert page.locator("#index-scroll").bounding_box()["height"] >= height * .70
        expect(search).to_be_visible()
    page.set_viewport_size({"width":390,"height":844})
    search.click()
    page.set_viewport_size({"width":390,"height":480})
    expect(search).to_be_focused()
    search.fill("Haste Scroll")
    expect(entries.get_by_role("heading", name="Haste Scroll", exact=True)).to_be_visible()
    search.fill("")
    page.locator("#index-scroll").focus()
    browse_button = page.locator("#open-browse")
    browse_panel = page.get_by_role("dialog", name="Filters")
    mobile_pane = page.locator("#index-scroll")
    mobile_pane.evaluate("e => e.scrollTop = 600")
    browse_button.click()
    expect(browse_panel).to_be_visible()
    browse_panel.press("Escape")
    expect(browse_panel).to_be_hidden()
    assert mobile_pane.evaluate("e => e.scrollTop") == 600
    browse_button.click()
    expect(browse_panel).to_be_visible()
    browse_panel.get_by_role("button", name="Potions", exact=False).click()
    expect(browse_panel).to_be_visible()
    browse_panel.locator("#crafting").select_option("yes")
    browse_panel.press("Escape")
    expect(browse_button).to_be_focused()
    expect(browse_button).to_have_accessible_name("Filters, active")
    browse_button.click()
    browse_panel.get_by_role("button", name="Reset filters", exact=True).click()
    expect(browse_button).to_have_accessible_name("Filters")
    browse_panel.get_by_text("Jump to a letter", exact=True).click()
    browse_panel.get_by_role("button", name="Jump to S", exact=True).click()
    expect(browse_panel).to_be_hidden()
    assert page.locator("article:focus h3").inner_text().startswith("S")
    browse_button.click()
    browse_panel.get_by_text("Game and tools", exact=True).click()
    browse_panel.get_by_role("button", name="Character profiles").click()
    profiles = page.get_by_role("dialog", name="Character profiles")
    expect(profiles).to_be_visible()
    profiles.press("Escape")
    expect(browse_button).to_be_focused()
    browse_button.click()
    page.set_viewport_size({"width":651,"height":720})
    expect(browse_panel).to_be_hidden()
    expect(page.locator("#index-contents #categories")).to_be_visible()
    for size in [(1920,1080),(1280,720),(320,720)]:
        check_layout(*size)
    page.set_viewport_size({"width":1280,"height":850})
    page.locator("#letters").get_by_role("button",name="Jump to S",exact=True).click()
    assert page.locator("article:focus h3").inner_text().startswith("S")
    assert page.locator("#index-scroll").evaluate("e=>e.scrollTop > 0")
    page.locator("#letters").get_by_role("button",name="Jump to A",exact=True).click()
    assert page.locator("article:focus h3").inner_text().startswith("A")
    rail = page.locator("#journal-scroll")
    slider = page.get_by_role("slider", name="Recipe scroll position")
    pane = page.locator("#index-scroll")
    rail.get_by_role("button", name="Scroll recipes down").click()
    page.wait_for_function("document.querySelector('#index-scroll').scrollTop > 0")
    slider.press("End")
    page.wait_for_function("""() => {
        const pane = document.querySelector('#index-scroll');
        return Math.abs(pane.scrollHeight - pane.clientHeight - pane.scrollTop) < 2;
    }""")
    slider.press("Home")
    assert pane.evaluate("e=>e.scrollTop") == 0
    bounds = slider.bounding_box()
    page.mouse.move(bounds["x"] + bounds["width"]/2, bounds["y"] + 13)
    page.mouse.down()
    page.mouse.move(bounds["x"] + bounds["width"]/2, bounds["y"] + bounds["height"]/2, steps=5)
    page.mouse.up()
    assert 25 < int(slider.get_attribute("aria-valuetext").rstrip("%")) < 75
    search.fill("Acid Infusion Skillbook")
    acid = open_item("Acid Infusion Skillbook", icon=True)
    acid_methods = acid.locator(".dossier-records .recipe")
    expect(acid_methods).to_have_count(len(items["Acid Infusion Skillbook"]))
    expect(acid_methods.get_by_role("heading", name="What you need")).to_have_count(len(items["Acid Infusion Skillbook"]))
    expect(acid.locator(".dossier-records > section > details")).to_have_count(0)
    page.get_by_role("navigation", name="Item sections").get_by_role("button", name="Crafting methods").click()
    expect(acid.get_by_role("heading", name="Crafting methods")).to_be_focused()
    assert "?item=" in page.url
    page.reload()
    expect(acid.get_by_role("heading",name="Acid Infusion Skillbook",exact=True,level=2)).to_be_visible()
    page.go_back()
    expect(search).to_have_value("Acid Infusion Skillbook")
    expect(entries.get_by_role("link",name="Acid Infusion Skillbook",exact=True)).to_be_focused()
    page.go_forward()
    expect(acid.get_by_role("heading",name="Acid Infusion Skillbook",exact=True,level=2)).to_be_visible()
    return_to_index()
    search.fill("Medium Healing Potion")
    potion = open_item("Medium Healing Potion")
    expect(potion).to_contain_text("Disguised poison")
    return_to_index()
    for name, atlas in [("Blessed Vulture Feather", "Icons_DOS2_LarianMods"),
                        ("Haste Scroll", "Items_Books")]:
        search.fill(name)
        item = entries.filter(has=page.get_by_role("heading",name=name,exact=True))
        assert atlas in item.locator(".item-head .tile").evaluate("e=>getComputedStyle(e).backgroundImage")
    search.fill("apple pie oven")
    expect(entries).to_have_count(0)
    search.fill("apple pie dough")
    expect(entries.get_by_role("heading", name="Apple Pie", exact=True)).to_have_count(1)
    search.fill("Improvised Staff")
    staff = open_item("Improvised Staff")
    variable = staff.locator(".dossier-records .recipe").filter(has_text="Variable outcome").first
    staff.get_by_text("Option 4",exact=False).first.wait_for()
    target = variable.locator(".method-output").filter(has_text="Option 3").get_by_role("button")
    variable.locator(".method-output").filter(has_text="Option 2").get_by_role("button").press("Tab")
    expect(target).to_be_focused()
    expect(inspector).to_contain_text("Poison damage")
    expect(inspector).to_contain_text("Intelligence 12")
    expect(inspector).to_contain_text("Staff Of Magus")
    target.press("Escape")
    expect(inspector).to_be_hidden()
    target.click()
    expect(inspector).to_contain_text("Poison damage")
    target.click()
    expect(inspector).to_be_hidden()
    return_to_index()
    search.fill("Haste Scroll")
    expect(entries.filter(has=page.get_by_role("link",name="Haste Scroll",exact=True))).to_contain_text("1 AP to use")
    haste = open_item("Haste Scroll")
    expect(haste).to_contain_text("Casts skill")
    expect(haste).to_contain_text("1 AP to use")
    expect(haste).to_contain_text("an additional 1 AP per turn")
    expect(haste).to_contain_text("Applies Hasted for 2 turns")
    expect(haste.get_by_role("heading", name="Crafting methods")).to_be_visible()
    return_to_index()
    search.fill("Necrofire Infusion Scroll")
    infusion = open_item("Necrofire Infusion Scroll")
    expect(infusion).to_contain_text("No crafting recipe is recorded for this scroll")
    expect(infusion.locator(".dossier-records .recipe")).to_have_count(0)
    infusion.get_by_role("link", name="Necrofire Infusion Skillbook", exact=True).click()
    expect(detail.get_by_role("heading", name="Necrofire Infusion Skillbook", exact=True, level=2)).to_be_focused()
    expect(detail.locator(".dossier-records .recipe")).to_have_count(3)
    return_to_index()
    spell_examples = {
        "Grasp of the Starved Skillbook": ["blood surfaces and clouds", "2 AP", "2 Source",
            "2 memory slots", "5 turn cooldown", "Requires Necromancer 3", "Range: 13 m",
            "Resisted by Physical Armour"],
        "Grasp of the Starved Scroll": ["2 AP to use this item", "Learned spell", "2 Source"],
        "Nailbomb Grenade": ["2 AP to use this item", "Blast radius: 4 m", "Applies Bleeding for 3 turns"],
    }
    for name, phrases in spell_examples.items():
        search.fill(name)
        properties = open_item(name).locator(".item-properties").first
        for phrase in phrases:
            expect(properties).to_contain_text(phrase)
        return_to_index()
    assert metadata["Classic"]["SKILLBOOK_Necromancy_GraspOfTheStarved"]["skills"][0]["effects"]
    search.fill("Potent Ferocity Herbmix")
    herbmix = open_item("Potent Ferocity Herbmix")
    expect(herbmix.locator(".item-properties")).to_contain_text("+2 starting AP")
    effect = herbmix.locator(".recipe").filter(has_text="Applies Ferocity to the character using the Dreamer Pipe.")
    expect(effect).to_contain_text("+2 AP recovery per turn")
    expect(effect).to_contain_text("Duration: 600 seconds")
    return_to_index()
    search.fill("boneduts")
    expect(status).to_contain_text("Close spelling matches")
    expect(entries.get_by_role("heading",name="Bonedust",exact=True)).to_have_count(1)
    search.fill("Bonedust")
    expect(status).not_to_contain_text("Close spelling matches")
    bone = open_item("Bonedust")
    expect(bone).to_contain_text("Mortar And Pestle",ignore_case=True)
    records = bone.locator(".dossier-records")
    assert records.evaluate("""e=>{
        const craft=e.querySelector('.recipe');
        return craft && !!(craft.compareDocumentPosition(e.querySelector('.acquisition')) & Node.DOCUMENT_POSITION_FOLLOWING);
    }""")
    expect(bone.get_by_role("heading",name="What you need")).to_be_visible()
    expect(bone.get_by_text("Kept after crafting")).to_be_visible()
    expect(bone.get_by_role("heading",name="What you get")).to_be_visible()
    bone.locator("#item-page-title").hover()
    expect(inspector).to_be_hidden()
    bone.locator(".dossier-heading .art").hover()
    expect(inspector).to_be_hidden()
    mortar = bone.get_by_role("link",name="Mortar And Pestle",exact=True)
    expect(mortar.locator(".tile")).to_have_count(1)
    mortar.locator(".art").hover()
    expect(inspector).to_contain_text("Mortar And Pestle")
    mortar.locator(".art").click()
    expect(detail.get_by_role("heading",name="Mortar And Pestle",exact=True,level=2)).to_be_focused()
    expect(inspector).to_be_hidden()
    page.go_back()
    expect(detail.get_by_role("heading",name="Bonedust",exact=True,level=2)).to_be_visible()
    recipe = records.locator(".recipe").first
    expect(recipe.get_by_text("Recipe ID",exact=False)).to_be_hidden()
    recipe.get_by_text("Game data",exact=True).click()
    expect(recipe.get_by_text("Recipe ID",exact=False)).to_be_visible()
    pixie = bone.get_by_role("link",name="Pixie Dust",exact=True)
    pixie.hover()
    expect(inspector).to_contain_text("Pixie Dust")
    pixie.click()
    expect(detail.get_by_role("heading",name="Pixie Dust",exact=True,level=2)).to_be_focused()
    page.go_back()
    expect(detail.get_by_role("heading",name="Bonedust",exact=True,level=2)).to_be_visible()
    bone.get_by_role("link",name="Pixie Dust",exact=True).click()
    return_to_index()
    expect(search).to_have_value("Bonedust")
    search.fill("Small Flame Rune")
    rune = open_item("Small Flame Rune")
    wood = rune.get_by_text("Wood",exact=True).first.locator("..")
    expect(wood.get_by_role("link",name="Wood",exact=True)).to_have_count(0)
    wood.locator("summary").click()
    branch_ingredient = wood.get_by_role("link",name="Long Branch",exact=True)
    branch_ingredient.hover()
    expect(inspector).to_contain_text("Long Branch")
    branch_ingredient.click()
    expect(detail.get_by_role("heading",name="Long Branch",exact=True,level=2)).to_be_visible()
    return_to_index()
    controls = [page.locator(selector).bounding_box() for selector in ("#edition", "#content-label")]
    assert abs((controls[0]["y"]+controls[0]["height"]/2) - (controls[1]["y"]+controls[1]["height"]/2)) < 1

    search.fill("")
    page.locator("#categories").get_by_role("button",name="Potions",exact=False).click()
    assert page.locator("#chapter").inner_text()=="Potions"
    ascending = entries.first.locator("h3").inner_text()
    page.locator("#sort").select_option("desc")
    assert entries.first.locator("h3").inner_text()!=ascending
    search.fill("zzqqzzz")
    assert entries.count()==0
    rail.wait_for(state="hidden")
    page.locator("#clear").click()
    acquisition = page.locator("#acquisition")
    region = page.locator("#region")
    acquisition.select_option("Purchased")
    region.select_option("Fort Joy")
    search.fill("Bahaara First Aid")
    expect(entries).to_have_count(0)
    search.fill("First Aid")
    first_aid = open_item("First Aid Skillbook")
    expect(first_aid.get_by_text("Bahara",exact=True)).to_be_visible()
    expect(first_aid.get_by_text("FTJ_Skillbook_RangerTrainer",exact=True)).to_have_count(0)
    return_to_index()
    acquisition.select_option("Found")
    search.fill("Long Branch")
    branch = open_item("Long Branch")
    expect(branch.get_by_role("link",name="Wood Chips",exact=True)).to_have_count(1)
    expect(branch.get_by_role("link",name="Small Flame Rune",exact=True)).to_have_count(1)
    expect(branch.get_by_text("Placed pickup",exact=True).first).to_be_visible()
    return_to_index()
    region.select_option("Nameless Isle")
    acquisition.select_option("Dropped")
    search.fill("Cowl of True Sight")
    cowl = open_item("Cowl of True Sight")
    expect(cowl.get_by_text("Bishop Alexandar",exact=True)).to_be_visible()
    return_to_index()
    acquisition.select_option("Reward")
    region.select_option("Reaper's Coast")
    search.fill("Lohar")
    hammer = open_item("Lohar's Two Handed Source Hammer")
    expect(hammer.get_by_text("Lohar",exact=True)).to_be_visible()
    return_to_index()
    acquisition.select_option("")
    region.select_option("")
    search.fill("")
    nav=page.locator("#categories")
    nav.locator('[data-category="Scrolls"]').click()
    search.fill("Haste Scroll")
    haste = open_item("Haste Scroll")
    assert haste.locator(".dossier-records .method:not(.acquisition):visible").count() > 0
    assert haste.locator(".acquisition").count()==1
    expect(header_search).to_be_visible()
    header_bounds = header_search.bounding_box()
    item_slider = page.get_by_role("slider", name="Item details scroll position")
    expect(item_slider).to_be_visible()
    item_slider.press("End")
    page.wait_for_function("""() => {
        const pane = document.querySelector('#item-page-scroll');
        return pane.scrollTop > 0 && Math.abs(pane.scrollHeight - pane.clientHeight - pane.scrollTop) < 2;
    }""")
    assert header_search.bounding_box() == header_bounds
    header_search.focus()
    page.keyboard.type("Toy")
    expect(search).to_be_focused()
    expect(header_search).to_be_visible()
    expect(search).to_have_value("Toy")
    expect(page.locator("#chapter")).to_have_text("All items")
    expect(entries.get_by_role("link",name="Toy Crossbow",exact=True)).to_be_visible()
    page.go_back()
    expect(haste.get_by_role("heading",name="Haste Scroll",exact=True,level=2)).to_be_visible()
    return_to_index()
    expect(page.locator("#chapter")).to_have_text("Scrolls")
    expect(search).to_have_value("Haste Scroll")
    search.fill("")
    nav.locator('[data-category="Weapons"]').click()
    page.get_by_label("Weapon type").select_option("Staff")
    expect(page.get_by_role("heading",name="Improvised Staff",exact=True)).to_have_count(1)
    assert entries.count()==len({i["name"] for i in de_items.values() if i.get("gear")=="Staff"})
    nav.locator('[data-category="Armour"]').click()
    page.get_by_label("Armour slot").select_option("Head")
    expect(page.get_by_role("heading",name="Cowl of True Sight",exact=True)).to_have_count(1)
    assert entries.count()==len({i["name"] for i in de_items.values() if i.get("gear")=="Head"})
    nav.locator('[data-category=""]').click()
    expect(page.locator("#gear-filter")).to_be_hidden()
    menu = page.locator("#content-label")
    if not page.locator("#content").evaluate("e=>e.open"):
        menu.press("Enter")
    expect(page.locator("#content")).to_have_attribute("open", "")
    crafting_modules = {r["module"] for r in de if r["scope"] == "Optional add-on"}
    modules = {element.get_attribute("value") for element in page.locator("#addon-options input").all()}
    assert crafting_modules <= modules
    assert page.locator("#addon-options input:checked").count() == len(modules)
    page.locator("#content").get_by_role("button",name="Disable all",exact=True).click()
    assert "798 recipes" in status.inner_text()
    for module in sorted(crafting_modules):
        checkbox = page.locator("#content").get_by_role("checkbox",name=module,exact=True)
        checkbox.check()
        count = sum(r["module"] == module for r in de)
        assert f"{798+count:,} recipes" in status.inner_text()
        checkbox.uncheck()
    herbs = page.locator("#content").get_by_role("checkbox",name="Herb Gardens",exact=True)
    herbs.check()
    page.reload()
    expect(status).to_contain_text("876 recipes")
    assert menu.inner_text().endswith(f"1/{len(modules)}")
    menu.click()
    assert herbs.is_checked()
    herbs.press("Escape")
    assert not page.locator("#content").evaluate("e=>e.open")
    page.locator("#edition").select_option("Classic")
    assert "929 recipes" in status.inner_text()
    menu.click()
    assert page.locator("#addons").is_hidden()
    page.locator("#content").get_by_role("checkbox",name="Include Classic legacy definitions").uncheck()
    assert "897 recipes" in status.inner_text()
    page.locator("#edition").select_option("Definitive Edition")
    assert "876 recipes" in status.inner_text()
    page.set_viewport_size({"width":320,"height":720})
    browse = page.get_by_role("button", name="Filters", exact=True)
    sheet = page.get_by_role("dialog", name="Filters")
    browse.click()
    page.get_by_role("dialog", name="Filters").get_by_text("Game and tools", exact=True).click()
    menu.click()
    panel = page.locator(".content-panel").bounding_box()
    assert panel["x"] >= 0 and panel["x"]+panel["width"] <= 320, panel
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("#content").get_by_role("button",name="Enable all",exact=True).click()
    assert page.locator("#categories button:visible").count()==len(names)
    menu.press("Escape")
    expect(sheet).to_be_visible()
    sheet.get_by_role("button", name="Close", exact=True).click()
    expect(status).to_contain_text("1,005 recipes")
    search.fill("Haste Scroll")
    open_item("Haste Scroll", icon=True)
    expect(detail.locator(".item-properties").first).to_contain_text("Applies Hasted for 2 turns")
    page.get_by_role("button", name="Contents", exact=True).click()
    sheet = page.get_by_role("dialog", name="Contents")
    expect(sheet.get_by_role("heading", name="Item sections")).to_be_visible()
    expect(sheet.locator("#browse-filters")).to_be_hidden()
    sheet.get_by_role("button", name="Crafting methods", exact=True).click()
    expect(sheet).to_be_hidden()
    expect(detail.get_by_role("heading", name="Crafting methods", exact=True)).to_be_focused()
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    return_to_index()
    expect(search).to_have_value("Haste Scroll")
    page.set_viewport_size({"width":1280,"height":850})
    page.goto(f"{url.rstrip('/')}/?item=Fireball+Scroll&edition=Definitive+Edition")
    expect(detail.get_by_role("heading", name="Fireball Scroll", exact=True)).to_be_visible()
    estimate = detail.locator(".damage-estimate").first
    expect(detail.locator(".damage-estimate")).to_have_count(0)
    settings = page.locator("#character-settings")
    settings.click()
    dialog = page.get_by_role("dialog", name="Character profiles")
    expect(dialog).to_be_visible()

    def save_profile(name, level, intelligence):
        dialog.get_by_role("button", name="New profile").click()
        dialog.get_by_label("Profile name").fill(name)
        dialog.get_by_label("Level", exact=True).fill(str(level))
        dialog.get_by_label("Intelligence").fill(str(intelligence))
        dialog.get_by_role("button", name="Save profile").click()
        expect(dialog.get_by_role("status")).to_have_text("Profile saved.")

    save_profile("Apprentice", 1, 10)
    save_profile("Pyromancer", 13, 30)
    dialog.get_by_role("button", name="Close", exact=True).click()
    expect(estimate).to_have_text("Estimated 108–120 fire damage per hit · level 13")
    page.reload()
    expect(settings).to_have_text("Pyromancer")
    expect(estimate).to_contain_text("level 13")
    settings.click()
    dialog.get_by_text("Combat abilities", exact=True).click()
    dialog.get_by_label("Huntsman", exact=True).fill("5")
    dialog.get_by_label("Scoundrel", exact=True).fill("5")
    dialog.get_by_label("Summoning", exact=True).fill("4")
    dialog.get_by_label("Necromancer", exact=True).fill("3")
    expect(dialog.locator("#indirect-combat")).to_contain_text("+16% summon stats. Necromancer grants 30% life steal.")
    dialog.get_by_text("Combat conditions", exact=True).click()
    dialog.get_by_label("Wits", exact=True).fill("20")
    dialog.get_by_label("Attack position").select_option("high")
    dialog.get_by_label("Savage Sortilege").check()
    dialog.get_by_label("Current physical armour").fill("200")
    dialog.get_by_role("button", name="Save profile").click()
    dialog.press("Escape")
    expect(estimate).to_have_text("Estimated 157–174 fire damage per hit · level 13 · high ground")
    expect(detail.get_by_text("Estimated critical hit 274–305 · 10% critical chance")).to_be_visible()
    expect(detail.get_by_text("Burning · 30% base fire damage per turn · 2 turns")).to_be_visible()
    page.goto(f"{url.rstrip('/')}/?item=Reactive+Armour+Scroll&edition=Definitive+Edition")
    expect(estimate).to_have_text("Estimated 39–41 physical damage per hit · from current physical armour")
    page.goto(f"{url.rstrip('/')}/?item=Fireball+Scroll&edition=Definitive+Edition")
    settings.click()
    dialog.get_by_label("Active character").select_option(label="Apprentice")
    dialog.get_by_text("Equipped weapon damage", exact=True).click()
    dialog.get_by_label("Attack minimum").fill("80")
    dialog.get_by_label("Attack maximum").fill("100")
    dialog.get_by_role("button", name="Save profile").click()
    dialog.press("Escape")
    expect(estimate).to_have_text("Estimated 6 fire damage per hit · level 1")
    page.goto(f"{url.rstrip('/')}/?item=Poison+Arrow&edition=Definitive+Edition")
    expect(estimate).to_have_text("Estimated 56–70 damage per hit · from equipped weapon range")
    settings.click()
    dialog.get_by_role("button", name="Delete profile").click()
    expect(dialog.get_by_label("Active character").locator("option")).to_have_count(2)
    dialog.get_by_label("Active character").select_option("")
    dialog.press("Escape")
    expect(detail.locator(".damage-estimate")).to_have_count(0)
    page.goto(f"{url.rstrip('/')}/?item=d8a3135a-1691-4ba4-ab1f-73301e8db3f6&edition=Definitive+Edition")
    rune = page.get_by_role("combobox", name="Rune slot 1", exact=True)
    expect(rune).to_have_value("")
    rune.select_option(label="Small Thunder Rune")
    expect(detail.get_by_text("+9% damage as Air", exact=True)).to_be_visible()
    page.reload()
    expect(rune).to_have_value("Small Thunder Rune")
    rune.select_option("")
    expect(detail.get_by_text("+9% damage as Air", exact=True)).to_have_count(0)
    page.get_by_role("button", name="Combat", exact=True).click()
    combat = page.get_by_role("dialog", name="Combat reference")
    combat.get_by_label("Find an attack").fill("summon fire slug")
    expect(combat.get_by_text("Laser Ray", exact=False)).to_be_visible()
    combat.get_by_label("Find an attack").fill("fire slug · laser ray")
    expect(combat.get_by_role("heading", name="Fire Slug · Laser Ray")).to_be_visible()
    combat.get_by_text("Check damage with known inputs", exact=True).click()
    combat.get_by_label("Damage source", exact=True).fill("57")
    combat.get_by_label("Attribute multiplier (%)", exact=True).fill("200")
    expect(combat.locator("#roll-result")).to_contain_text("Verified roll range")
    combat.get_by_label("Find an attack").fill("fireball")
    combat.locator("#combat-attack").select_option(label="Fireball")
    combat.get_by_label("Damage source", exact=True).fill("57")
    combat.get_by_label("Attribute multiplier (%)", exact=True).fill("200")
    combat.get_by_label("Post-roll boost (%)", exact=True).fill("25")
    expect(combat.locator("#roll-result")).to_have_text("Verified roll range · 135–150 damage with these inputs")
    combat.locator("#native-roll").get_by_label("Damage-type ability bonus (%)", exact=True).fill("30")
    expect(combat.locator("#roll-result")).to_have_text("Verified roll range · 176–195 damage with these inputs")
    combat.get_by_text("Active effects and target defences", exact=True).click()
    scenario = combat.locator("#combat-scenario")
    target_result = scenario.locator("#combat-scenario-result")
    scenario.get_by_label("Flesh Sacrifice").check()
    scenario.locator("#combat-incoming").fill("10")
    scenario.get_by_label("Target status").select_option("Wet")
    scenario.get_by_label("Resistance for this type (%)").fill("15")
    scenario.locator("#combat-magic").fill("50")
    expect(target_result).to_have_text("Fire (25% resistance) · 157–174 after resistance · 50 armour lost · 107–124 vitality lost")
    scenario.get_by_label("Resistance for this type (%)").fill("115")
    expect(target_result).to_have_text("Fire (125% resistance) · 0 after resistance · 0 armour lost · 0 vitality lost · 52–58 vitality healed")
    scenario.get_by_label("Flesh Sacrifice").uncheck()
    scenario.locator("#combat-incoming").fill("0")
    scenario.get_by_label("Target status").select_option("")
    scenario.get_by_label("Resistance for this type (%)").fill("0")
    scenario.get_by_text("Hit and critical rolls", exact=True).click()
    hit = scenario.locator("#combat-hit")
    hit_result = hit.locator("output")
    expect(hit_result).to_have_text("100% chance to hit · 0% critical chance on a hit")
    hit.get_by_label("Savage Sortilege", exact=True).check()
    expect(hit_result).to_contain_text("1% critical chance on a hit")
    hit.get_by_label("Savage Sortilege", exact=True).uncheck()
    combat.get_by_label("Find an attack").fill("off-hand")
    expect(combat.get_by_text("Off-hand damage factor · 50%", exact=False)).to_be_visible()
    expect(combat.locator("#native-roll")).to_be_hidden()
    combat.get_by_text("Check weapon or status damage", exact=True).click()
    combat.get_by_label("Component minimum", exact=True).fill("81")
    combat.get_by_label("Component maximum", exact=True).fill("97")
    expect(combat.locator("#weapon-roll-result")).to_have_text("Off-hand component · 41–49 damage")
    scenario.get_by_label("Damage type", exact=True).select_option("Piercing")
    scenario.locator("#combat-physical").fill("100")
    expect(target_result).to_have_text("Piercing (0% resistance) · 41–49 after resistance · 0 armour lost · 41–49 vitality lost")
    scenario.get_by_label("Flesh Sacrifice").check()
    expect(target_result).to_have_text("Piercing (0% resistance) · 45–54 after resistance · 0 armour lost · 45–54 vitality lost")
    scenario.get_by_label("Flesh Sacrifice").uncheck()
    hit.get_by_label("Target dodge (%)").fill("10")
    hit.get_by_label("Effective critical chance (%)").fill("33")
    hit.get_by_label("Hit roll (0–99)").fill("86")
    expect(hit_result).to_contain_text("86% chance to hit")
    expect(hit_result).to_contain_text("Miss")
    expect(target_result).to_contain_text("0 vitality lost")
    hit.get_by_label("Target has Duck Duck Goose").check()
    expect(hit_result).to_contain_text("Dodged")
    hit.get_by_label("Hit roll (0–99)").fill("85")
    hit.get_by_label("Critical roll (0–99)").fill("33")
    expect(target_result).to_contain_text("41–49 vitality lost")
    hit.get_by_label("Critical roll (0–99)").fill("32")
    expect(hit_result).to_contain_text("Critical hit")
    expect(target_result).to_contain_text("61–73 vitality lost")
    scenario.get_by_label("Damage type", exact=True).select_option("Physical")
    scenario.get_by_text("Additional damage components", exact=True).click()
    mixed = scenario.locator("#combat-mixed")
    mixed.get_by_role("button", name="Add damage component").click()
    mixed.get_by_label("Component type", exact=True).select_option("Corrosive")
    mixed.get_by_label("Minimum damage", exact=True).fill("90")
    mixed.get_by_label("Maximum damage", exact=True).fill("90")
    expect(target_result).to_have_text(
        "Mixed damage · 196–208 after resistance · 100 physical armour lost · 0 magic armour lost · 61–73 vitality lost")
    mixed.get_by_role("button", name="Remove component").click()
    hit.get_by_label("Hit roll (0–99)").fill("")
    hit.get_by_label("Critical roll (0–99)").fill("")
    hit.get_by_label("Effective critical chance (%)").fill("0")
    hit.get_by_label("Target dodge (%)").fill("0")
    hit.get_by_label("Shield Blocking stat").fill("20")
    hit.get_by_label("Shield block roll (0–99)").fill("20")
    expect(hit_result).to_contain_text("Blocked · the attack deals zero damage")
    expect(target_result).to_contain_text("0 vitality lost")
    hit.get_by_label("Shield block roll (0–99)").fill("21")
    expect(hit_result).to_contain_text("21 of 100 rolls block a connected hit")
    scenario.locator("#combat-physical").fill("0")
    scenario.get_by_label("Resistance for this type (%)").fill("25")
    scenario.get_by_text("Damage transfers", exact=True).click()
    transfer = scenario.locator("#combat-redirect")
    transfer_result = transfer.locator("output")
    transfer.get_by_label("Recipient physical armour").fill("5")
    transfer.locator("#combat-transfer").select_option("guardian")
    expect(target_result).to_contain_text("15–18 vitality lost")
    expect(transfer_result).to_contain_text("11–14 vitality lost")
    expect(transfer_result).to_contain_text("5 physical armour lost")
    transfer.locator("#combat-transfer").select_option("shackles")
    expect(target_result).to_contain_text("31–37 vitality lost")
    expect(transfer_result).to_contain_text("26–32 vitality lost")
    transfer.get_by_role("button", name="Add target").click()
    second_target = transfer.get_by_role("group", name="Target 2", exact=True)
    third_target = transfer.get_by_role("group", name="Target 3", exact=True)
    transfer.locator("#combat-transfer").select_option("guardian")
    second_target.get_by_label("Transfer effect", exact=True).select_option("shackles")
    second_target.get_by_label("Recipient", exact=True).select_option(label="Target 3")
    expect(transfer_result.get_by_text("Target 3 · 16–19 after resistance", exact=False)).to_be_visible()
    second_target.get_by_label("Resistances by damage component (%)").fill("25")
    third_target.get_by_label("Resistances by damage component (%)").fill("50")
    transfer.get_by_label("Damage event", exact=True).select_option("direct")
    expect(target_result).to_contain_text("0 vitality lost")
    expect(transfer_result.get_by_text("Target 2 · 24–28 after resistance", exact=False)).to_be_visible()
    expect(transfer_result.get_by_text("Target 3 · 12–14 after resistance", exact=False)).to_be_visible()
    transfer.get_by_label("Damage event", exact=True).select_option("hit")
    second_target.get_by_label("Transfer effect", exact=True).select_option("")
    second_target.get_by_label("Resistances by damage component (%)").fill("")
    third_target.get_by_label("Resistances by damage component (%)").fill("")
    transfer.locator("#combat-transfer").select_option("")
    scenario.get_by_label("Resistance for this type (%)").fill("0")

    combat.get_by_label("Find an attack").fill("onslaught")
    combat.locator("#combat-attack").select_option(label="Onslaught")
    combat.get_by_label("Component minimum", exact=True).fill("80")
    combat.get_by_label("Component maximum", exact=True).fill("100")
    hit.get_by_label("Effective critical chance (%)").fill("10")
    scenario.locator("#combat-physical").fill("75")
    sequence = scenario.locator("#combat-strikes")
    expect(sequence.get_by_label("Strike count")).to_have_value("5")
    for index, (roll, block, critical, amount) in enumerate([(0, 21, 90, 59), (0, 20, 0, 60), (95, 21, 0, 50), (0, 99, 9, 48), (0, 99, 10, 51)], 1):
        strike = sequence.get_by_role("group", name=f"Strike {index}")
        strike.get_by_label("Hit roll", exact=True).fill(str(roll))
        strike.get_by_label("Shield block roll", exact=True).fill(str(block))
        strike.get_by_label("Critical roll", exact=True).fill(str(critical))
        strike.get_by_label("Damage amounts").fill(str(amount))
    expect(sequence.get_by_role("listitem")).to_have_text([
        "Hit · 0 vitality lost · 16 physical and 50 magic armour left",
        "Blocked · 0 vitality lost · 16 physical and 50 magic armour left",
        "Dodged · 0 vitality lost · 16 physical and 50 magic armour left",
        "Critical hit · 56 vitality lost · 0 physical and 50 magic armour left",
        "Hit · 51 vitality lost · 0 physical and 50 magic armour left",
    ])
    expect(target_result).to_contain_text("107 vitality lost")
    sequence.get_by_role("group", name="Strike 4").get_by_label("Target", exact=True).select_option(label="Target 2")
    second_target.get_by_label("Recipient physical armour").fill("35")
    expect(sequence.get_by_role("listitem").nth(3)).to_have_text(
        "Target 2 · Critical hit · 37 vitality lost · 0 physical and 0 magic armour left")
    expect(sequence.get_by_role("listitem").nth(4)).to_have_text(
        "Target 1 · Hit · 35 vitality lost · 0 physical and 50 magic armour left")
    hit.get_by_label("Effective critical chance (%)").fill("0")
    hit.get_by_label("Shield Blocking stat").fill("0")
    for query, name, outcome in [
        ("basic attack", "Basic attack", "Verified component range · 81–97 damage before later adjustments"),
        ("fire slug · slug rush", "Fire Slug · Slug Rush", "Verified skill scaling · 41–49 damage before later adjustments"),
        ("burning · recurring", "Burning · recurring damage", "Verified tick · 89 damage before target defences"),
    ]:
        combat.get_by_label("Find an attack").fill(query)
        combat.locator("#combat-attack").select_option(label=name)
        combat.get_by_label("Component minimum", exact=True).fill("81")
        combat.get_by_label("Component maximum", exact=True).fill("97")
        expect(combat.locator("#weapon-roll-result")).to_have_text(outcome)
    combat.locator("#weapon-roll").get_by_label("Damage-type ability bonus (%)", exact=True).fill("30")
    expect(combat.locator("#weapon-roll-result")).to_have_text("Verified tick · 116 damage before target defences")
    combat.get_by_text("Build an unresolved damage component", exact=True).click()
    expect(combat.get_by_label("Damage from base component (%)")).to_have_value("30")
    combat.get_by_label("Component minimum", exact=True).fill("57")
    combat.get_by_label("Component maximum", exact=True).fill("62")
    expect(combat.locator("#weapon-roll-result")).to_have_text("Verified tick · 24 damage before target defences")
    for query, name, minimum, maximum, outcome in [
        ("brahmos", "Brahmos' Blade · basic attack", "52", "57", "Verified component range · 52–57 damage before later adjustments"),
        ("fire slug · slug rush", "Fire Slug · Slug Rush", "69", "72", "Verified skill scaling · 35–36 damage before later adjustments"),
        ("burning · recurring", "Burning · recurring damage", "37", "38", "Verified tick · 37 damage before target defences"),
    ]:
        combat.get_by_label("Find an attack").fill(query)
        combat.locator("#combat-attack").select_option(label=name)
        combat.get_by_label("Effective level", exact=True).fill("13")
        expect(combat.get_by_label("Component minimum", exact=True)).to_have_value(minimum)
        expect(combat.get_by_label("Component maximum", exact=True)).to_have_value(maximum)
        expect(combat.locator("#weapon-roll-result")).to_have_text(outcome)
    combat.get_by_label("Effective level", exact=True).fill("20")
    expect(combat.get_by_label("Component minimum", exact=True)).to_have_value("174")
    expect(combat.get_by_label("Component maximum", exact=True)).to_have_value("183")
    scenario.get_by_label("Target status").select_option("Burning")
    expect(target_result).to_have_text("Fire (-15% resistance) · 204 after resistance · 50 armour lost · 154 vitality lost")
    expect(scenario.get_by_label("Flesh Sacrifice")).to_be_hidden()
    scenario.get_by_label("Target status").select_option("")
    expect(transfer.get_by_label("Damage event", exact=True)).to_have_value("direct")
    transfer.locator("#combat-transfer").select_option("guardian")
    expect(target_result).to_have_text("Fire (0% resistance) · 0 after resistance · 0 armour lost · 0 vitality lost")
    expect(transfer_result.get_by_text("Target 2 · 178 after resistance", exact=False)).to_be_visible()
    transfer.locator("#combat-transfer").select_option("")
    combat.press("Escape")
    settings.click()
    long_name = "Alexandria, Keeper of the Rivellon Compendium and Relics"
    save_profile(long_name, 13, 30)
    dialog.press("Escape")
    expect(settings).to_have_text(long_name)
    expect(detail.get_by_role("heading", name="Level 13 weapon damage before character bonuses")).to_be_visible()
    expect(detail.get_by_text("52–57 physical damage", exact=True)).to_be_visible()
    rune.select_option(label="Small Thunder Rune")
    expect(detail.locator(".weapon-level-ranges")).to_contain_text("air damage")
    page.get_by_role("button", name="Combat", exact=True).click()
    combat.get_by_label("Find an attack").fill("brahmos")
    combat.locator("#combat-attack").select_option(label="Brahmos' Blade · basic attack")
    if combat.locator("#weapon-roll").get_attribute("open") is None:
        combat.get_by_text("Check weapon or status damage", exact=True).click()
    combat.locator("#weapon-roll").get_by_label("Damage type", exact=True).select_option("Air")
    expect(combat.get_by_label("Component minimum", exact=True)).to_have_value("5")
    expect(combat.get_by_label("Component maximum", exact=True)).to_have_value("6")
    combat.get_by_label("Rolled base damage").select_option(label="+10% weapon damage")
    combat.get_by_label("Rolled damage type").select_option(label="+11% base damage as Fire")
    combat.locator("#weapon-roll").get_by_label("Damage type", exact=True).select_option("Fire")
    expect(combat.get_by_label("Component minimum", exact=True)).to_have_value("7")
    expect(combat.get_by_label("Component maximum", exact=True)).to_have_value("8")
    combat.locator("#weapon-roll").get_by_label("Damage type", exact=True).select_option("Physical")
    expect(combat.get_by_label("Component minimum", exact=True)).to_have_value("56")
    expect(combat.get_by_label("Component maximum", exact=True)).to_have_value("62")
    mixed.get_by_role("button", name="Load other weapon damage types").click()
    expect(mixed.get_by_label("Component type")).to_have_count(2)
    expect(target_result).to_contain_text("13–15 magic armour lost")
    combat.press("Escape")
    rune.select_option("")
    page.locator("#edition").select_option("Classic")
    page.get_by_role("button", name="Combat", exact=True).click()
    combat.get_by_label("Find an attack").fill("burning · recurring")
    combat.locator("#combat-attack").select_option(label="Burning · recurring damage")
    if combat.locator("#weapon-roll").get_attribute("open") is None:
        combat.get_by_text("Check weapon or status damage", exact=True).click()
    expect(combat.get_by_label("Effective level", exact=True)).to_have_value("13")
    expect(combat.get_by_label("Component minimum", exact=True)).to_have_value("49")
    expect(combat.get_by_label("Component maximum", exact=True)).to_have_value("51")
    expect(combat.locator("#weapon-roll-result")).to_have_text("Verified tick · 50 damage before target defences")
    combat.get_by_label("Find an attack").fill("onslaught")
    combat.locator("#combat-attack").select_option(label="Onslaught")
    combat.get_by_label("Component minimum", exact=True).fill("80")
    combat.get_by_label("Component maximum", exact=True).fill("100")
    expect(combat.locator("#weapon-roll-result")).to_have_text("Verified skill scaling · 40–50 damage before later adjustments")
    expect(combat.locator("#combat-strikes").get_by_label("Strike count")).to_have_value("5")
    for name, count in [("Blitz Attack", "2"), ("Barrage", "3")]:
        combat.get_by_label("Find an attack").fill(name)
        combat.locator("#combat-attack").select_option(label=name)
        combat.get_by_label("Component minimum", exact=True).fill("80")
        combat.get_by_label("Component maximum", exact=True).fill("100")
        expect(combat.locator("#combat-strikes").get_by_label("Strike count")).to_have_value(count)
        if name == "Blitz Attack":
            expect(combat.get_by_role("group", name="Strike 2").get_by_label("Target", exact=True)).to_have_value("1")
    combat.get_by_role("button", name="Close", exact=True).click()
    expect(combat).to_be_hidden()
    item_path = page.url
    for game_edition in ("Classic", "Definitive Edition"):
        header_layouts = {}
        for path in [item_path, url]:
            page.goto(path)
            page.locator("#edition").select_option(game_edition)
            expect(settings).to_have_text(long_name)
            for width in (320, 480, 650, 800, 1000, 1280, 1920):
                page.set_viewport_size({"width": width, "height": 850})
                if width <= 650:
                    expect(browse_button).to_be_visible()
                else:
                    expect(browse_button).to_be_hidden()
                layout = page.locator(".binding, .binding > *").evaluate_all(
                    "nodes => nodes.map(node => node.getBoundingClientRect().toJSON())")
                assert layout == header_layouts.setdefault(width, layout), (path, width, layout, header_layouts[width])
                if width <= 650:
                    browse_button.click()
                    tools = page.locator("#browse-tools")
                    if not tools.evaluate("e => e.open"):
                        tools.locator("summary").first.click()
                    expect(settings).to_be_visible()
                assert settings.evaluate("""(button) => {
                    const bounds = button.getBoundingClientRect();
                    const text = new Range();
                    text.selectNodeContents(button);
                    return [...text.getClientRects()].every((rect) => rect.left >= bounds.left && rect.right <= bounds.right + 1)
                        && bounds.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
                }"""), (path, width)
                if width <= 650:
                    page.locator("#browse-dialog").get_by_role("button", name="Close", exact=True).click()
            assert settings.evaluate("""(button) => {
                const range = new Range();
                range.selectNodeContents(button);
                return range.getClientRects().length === 1;
            }""")
    assert not errors,errors
    browser.close()
print(f"Verified the index, item pages, recipes, acquisition, and navigation offline.")
