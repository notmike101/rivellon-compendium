import { catalog, records, regionNames, sourceAddonNames } from './data.js';
import { collator, el, node } from './dom.js';

/**
 * Refresh the weapon type or armour slot control for the active chapter.
 *
 * @param {string} edition - Game edition, or an empty string when both are active.
 * @param {string} selected - Selected catalog chapter.
 * @returns {string} The selected equipment type, if any.
 */
function gearFilter(edition, selected) {
    const enabled = selected === 'Weapons' || selected === 'Armour';

    el('gear-filter').hidden = !enabled;

    if (!enabled) {
        return '';
    }

    const select = el('gear');
    const label = selected === 'Weapons' ? 'Weapon type' : 'Armour slot';
    const all = selected === 'Weapons' ? 'All weapon types' : 'All armour slots';
    const options = [...new Set(catalog.filter((i) => i.category === selected && i.gear
        && (!edition || i.edition === edition) && !disabledAddons.has(i.addon)).map((i) => i.gear))].sort(collator.compare);
    const signature = `${label}|${options.join('|')}`;

    if (select.dataset.signature !== signature) {
        const previous = select.value;

        el('gear-label').textContent = label;
        select.replaceChildren(new Option(all, ''), ...options.map((gear) => new Option(gear, gear)));
        select.value = options.includes(previous) ? previous : '';
        select.dataset.signature = signature;
    }

    return select.value;
}

for (const value of ['Definitive Edition', 'Classic', '']) {
    el('edition').add(new Option(value || 'All editions', value));
}

const addonModules = [...new Set([
    ...records.filter((r) => r.scope === 'Optional add-on').map((r) => r.module),
    ...catalog.map((item) => item.addon).filter(Boolean), ...sourceAddonNames,
])].sort(collator.compare);
const preferenceKey = 'grimoire.disabledAddons';

const disabledAddons = new Set();

try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));

    if (Array.isArray(saved)) {
        for (const name of saved.filter((entry) => addonModules.includes(entry))) {
            disabledAddons.add(name);
        }
    }
} catch {
    // Storage can be unavailable in privacy-restricted browsers.
}

const options = addonModules.map((name) => {
    const label = node('label');
    const checkbox = node('input');

    checkbox.type = 'checkbox';
    checkbox.value = name;
    checkbox.checked = !disabledAddons.has(name);
    label.append(checkbox, document.createTextNode(name));
    el('addon-options').append(label);
    checkbox.addEventListener('change', saveAddons);

    return checkbox;
});

/**
 * Persist the enabled add-ons when local storage is available and redraw the index.
 */
function saveAddons() {
    disabledAddons.clear();

    for (const box of options.filter((option) => !option.checked)) {
        disabledAddons.add(box.value);
    }

    try {
        localStorage.setItem(preferenceKey, JSON.stringify([...disabledAddons]));
    } catch {
    // The current session still honors the selections.
    }

    el('addon-options').dispatchEvent(new Event('addonchange'));
}

for (const [id, checked] of [['enable-addons', true], ['disable-addons', false]]) {
    el(id).addEventListener('click', () => {
        for (const box of options) {
            box.checked = checked;
        }

        saveAddons();
    });
}

const content = el('content');

document.addEventListener('click', (event) => {
    if (content.open && !content.contains(event.target)) {
        content.open = false;
    }
});
content.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && content.open) {
        event.preventDefault();
        content.open = false;
        el('content-label').focus();
    }
});

for (const name of regionNames) {
    el('region').add(new Option(name, name));
}

export { gearFilter, addonModules, disabledAddons, content };
