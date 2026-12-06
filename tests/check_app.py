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
assert len(de_items) > 2500
assert "Stats_Burning" not in de_items and "Stats_Hasted" not in de_items
assert de_items["TOOL_Dye_Black"]["category"] == "Materials"
assert de_items["FUR_BoilingPot_A"]["category"] == "Tools & Containers"
assert de_items["SCROLL_Haste"]["category"] == "Scrolls"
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
    page.goto(url)
    expect(page.get_by_role("heading",name="The Rivellon Compendium",exact=True)).to_be_visible()
    expect(page).to_have_title("The Rivellon Compendium · Divinity: Original Sin II")
    search = page.locator("#search")
    header_search = page.locator(".binding #item-search")
    expect(header_search).to_be_hidden()
    entries = page.locator("#entries article")
    status = page.locator("#status")
    expected_names = set(items) | {x["name"] for x in de_items.values()}
    expect(status).to_have_text(f"{len(expected_names):,} entries · {len(de):,} recipes")
    assert entries.count()==len(expected_names)
    assert page.get_by_role("heading",name="Acid Infusion Skillbook",exact=True).count()==1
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
        expect(search).to_be_hidden()
        return detail

    def return_to_index():
        back.click()
        expect(search).to_be_visible()

    def check_layout(width,height):
        page.set_viewport_size({"width":width,"height":height})
        pane=page.locator("#index-scroll")
        fixed=[page.locator(selector) for selector in (".binding","#index-contents",".page-head","#letters")]
        before=[control.bounding_box() for control in fixed]
        assert pane.evaluate("e=>e.clientHeight > 40 && e.scrollHeight > e.clientHeight")
        pane.evaluate("e=>e.scrollTop=e.scrollHeight")
        assert pane.evaluate("e=>e.scrollTop > 0")
        assert [control.bounding_box() for control in fixed]==before
        assert page.locator(".binding").bounding_box()["width"]==width
        assert page.locator(".book").bounding_box()["y"]+page.locator(".book").bounding_box()["height"]==height
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth && scrollY===0")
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
    page.locator("#item-page-scroll").evaluate("element => element.scrollTop = element.scrollHeight")
    assert header_search.bounding_box() == header_bounds
    header_search.focus()
    page.keyboard.type("Toy")
    expect(search).to_be_focused()
    expect(header_search).to_be_hidden()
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
    menu.click()
    panel = page.locator(".content-panel").bounding_box()
    assert panel["x"] >= 0 and panel["x"]+panel["width"] <= 320, panel
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("#content").get_by_role("button",name="Enable all",exact=True).click()
    assert "1,005 recipes" in status.inner_text()
    assert page.locator("#categories button:visible").count()==len(names)
    menu.press("Escape")
    search.fill("Haste Scroll")
    open_item("Haste Scroll", icon=True)
    expect(detail.locator(".item-properties").first).to_contain_text("Applies Hasted for 2 turns")
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    return_to_index()
    expect(search).to_have_value("Haste Scroll")
    assert not errors,errors
    browser.close()
print(f"Verified the index, item pages, recipes, acquisition, and navigation offline.")
