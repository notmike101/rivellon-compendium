import { el, node } from './dom.js';

const key = 'rivellon-character-profiles-v1';
const stats = {
    Level: [1, 1, 35], Strength: [10, 1, 100], Finesse: [10, 1, 100], Intelligence: [10, 1, 100],
    Constitution: [10, 1, 100], Memory: [10, 1, 100], Wits: [10, 1, 100],
    Warfare: [0, 0, 100], Pyrokinetic: [0, 0, 100], Geomancer: [0, 0, 100], Aerotheurge: [0, 0, 100],
    Hydrosophist: [0, 0, 100], 'Single-Handed': [0, 0, 100], 'Two-Handed': [0, 0, 100], Ranged: [0, 0, 100],
    Huntsman: [0, 0, 100], Scoundrel: [0, 0, 100], 'Dual Wielding': [0, 0, 100],
    Necromancer: [0, 0, 100], Summoning: [0, 0, 100], Polymorph: [0, 0, 100],
    Retribution: [0, 0, 100], Leadership: [0, 0, 100], Perseverance: [0, 0, 100],
    'Bonus critical chance (%)': [0, 0, 100], 'Bonus critical damage (%)': [0, 0, 1_000],
    'Shield physical armour': ['', 0, 1_000_000], 'Current physical armour': ['', 0, 1_000_000],
    'Weapon item level': ['', 1, 35], 'Attack minimum': ['', 0, 1_000_000], 'Attack maximum': ['', 0, 1_000_000],
};
let profiles = [];
let active = '';

try {
    const saved = JSON.parse(localStorage.getItem(key));

    if (Array.isArray(saved?.profiles)) {
        profiles = saved.profiles.filter((profile) =>
            typeof profile?.id === 'string' && typeof profile.name === 'string' && profile.stats);
    }

    active = profiles.find((profile) => profile.id === saved?.active)?.id || '';
} catch {
    // A fresh session works when saved settings are unavailable.
}

/**
 * Look up the selected profile.
 *
 * @returns {object|undefined} The active saved character.
 */
function activeCharacter() {
    return profiles.find((profile) => profile.id === active);
}

/**
 * Connect the character settings dialog to the current item view.
 *
 * @param {function(): void} changed - Refresh the active item with the selected profile.
 * @param {function(): object} combatRules - Damage rules for the selected edition.
 */
function initCharacters(changed, combatRules) {
    const dialog = el('character-dialog');
    const form = el('character-form');
    const picker = el('active-character');
    const fields = el('character-fields');
    const status = el('character-status');
    const name = form.elements.namedItem('name');
    let editing = '';

    /** Show ability effects that have their own calculations outside the hit range. */
    function indirectEffects() {
        const rules = combatRules();

        if (rules) {
            const summoning = form.elements.namedItem('Summoning').valueAsNumber || 0;
            const necromancer = form.elements.namedItem('Necromancer').valueAsNumber || 0;

            el('indirect-combat').textContent = `Summoning grants +${summoning * rules.summonBoost}% summon stats. Necromancer grants ${necromancer * rules.lifeSteal}% life steal.`;
        }
    }

    for (const [label, [initial, min, max]] of Object.entries(stats)) {
        const field = node('label', label);
        const input = node('input');

        input.type = 'number';
        input.name = label;
        input.min = min;
        input.max = max;
        input.required = initial !== '';
        field.append(input);
        let section = 'combat-stats';

        if (label.startsWith('Attack')) {
            section = 'weapon-stats';
        } else if (label.includes('critical') || label.endsWith('armour')) {
            section = 'condition-stats';
        } else if (min === 1) {
            section = 'character-stats';
        }

        el(section).append(field);
    }

    /**
     * Load saved stats or defaults into the editor.
     *
     * @param {object} [profile] - The saved profile to edit.
     */
    function edit(profile) {
        fields.hidden = false;
        editing = profile?.id || '';
        name.value = profile?.name || '';
        name.setCustomValidity('');
        el('delete-character').hidden = !editing;
        form.elements.namedItem('Position').value = profile?.stats.Position || 'level';
        form.elements.namedItem('Setup').value = profile?.stats.Setup || 'single';
        form.elements.namedItem('Savage Sortilege').checked = !!profile?.stats['Savage Sortilege'];

        for (const [label, [initial]] of Object.entries(stats)) {
            form.elements.namedItem(label).value = profile?.stats[label] ?? initial;
        }

        indirectEffects();
    }

    /** Refresh the profile choices and summarize the selection in the header. */
    function refresh() {
        picker.replaceChildren(new Option('No active profile', ''), ...profiles.map((profile) => new Option(profile.name, profile.id)));
        picker.value = active;
        el('character-settings').textContent = activeCharacter()?.name || 'Character profiles';
        el('character-settings').setAttribute('aria-label', activeCharacter() ? `Character profiles · ${activeCharacter().name}` : 'Character profiles');
    }

    /** Save the current selection and handle unavailable browser storage. */
    function persist() {
        try {
            localStorage.setItem(key, JSON.stringify({ profiles, active }));
            status.textContent = '';
        } catch {
            status.textContent = 'Browser storage is unavailable. Changes apply for this session.';
        }

        refresh();
        changed();
    }

    el('character-settings').addEventListener('click', () => {
        fields.hidden = true;

        if (activeCharacter()) {
            edit(activeCharacter());
        }

        dialog.showModal();
    });
    el('close-characters').addEventListener('click', () => dialog.close());
    el('new-character').addEventListener('click', () => {
        edit();
        name.focus();
    });
    picker.addEventListener('change', () => {
        active = picker.value;
        fields.hidden = !active;

        if (active) {
            edit(activeCharacter());
        }

        persist();
    });
    name.addEventListener('input', () => name.setCustomValidity(''));
    el('combat-stats').addEventListener('input', indirectEffects);
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const title = name.value.trim();

        if (!title) {
            name.setCustomValidity('Enter a profile name.');
            name.reportValidity();

            return;
        }

        const values = Object.fromEntries(Object.keys(stats).map((label) => [label, form.elements.namedItem(label).valueAsNumber])
            .filter(([, value]) => Number.isFinite(value)));

        values.Position = form.elements.namedItem('Position').value;
        values.Setup = form.elements.namedItem('Setup').value;
        values['Savage Sortilege'] = form.elements.namedItem('Savage Sortilege').checked;

        const low = values['Attack minimum'];
        const high = values['Attack maximum'];

        if ((low !== undefined || high !== undefined) && !(high >= low)) {
            status.textContent = 'Enter both attack values with the maximum at least as large as the minimum.';

            return;
        }

        active = editing || crypto.randomUUID();
        profiles = [...profiles.filter((profile) => profile.id !== active), { id: active, name: title, stats: values }];
        edit(activeCharacter());
        persist();

        if (!status.textContent) {
            status.textContent = 'Profile saved.';
        }
    });
    el('delete-character').addEventListener('click', () => {
        profiles = profiles.filter((profile) => profile.id !== editing);
        active = profiles[0]?.id || '';
        fields.hidden = !active;

        if (active) {
            edit(activeCharacter());
        }

        persist();
    });
    refresh();
}

export { activeCharacter, initCharacters };
