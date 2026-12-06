import { el } from '../dom.js';

/** Present the existing catalog controls in one mobile dialog. */
class MobileBrowse extends HTMLElement {
    #dialog;
    #opener;
    #item = false;

    /** Close the dialog before moving focus to a destination outside the sheet. */
    dismiss() {
        this.#dialog.close();
    }

    /**
     * Select the sections for the active page.
     *
     * @param {boolean} item - Whether the route shows an item.
     */
    showRoute(item) {
        this.dismiss();
        this.#item = item;
        el('browse-title').textContent = item ? 'Contents' : 'Filters';

        for (const id of ['categories', 'filters', 'letters']) {
            el(`browse-${id}`).hidden = item;
        }

        el('browse-sections').hidden = !item;
        this.#updateOpener(this.dataset.filtered !== undefined);
    }

    /**
     * Indicate active index filters alongside search.
     *
     * @param {boolean} active - Whether any index filter differs from its default.
     */
    setFiltered(active) {
        this.toggleAttribute('data-filtered', active);
        this.#updateOpener(active);
    }

    /**
     * Update the visible and accessible indicator together.
     *
     * @param {boolean} active - Whether to show the filter indicator.
     */
    #updateOpener(active) {
        const filtered = active && !this.#item;

        this.#opener.textContent = this.#item ? 'Contents' : 'Filters';
        this.#opener.toggleAttribute('data-active', filtered);
        this.#opener.setAttribute('aria-label', filtered ? 'Filters, active' : this.#opener.textContent);
    }

    /** Move existing controls without rebuilding them or losing their values. */
    connectedCallback() {
        this.#dialog = el('browse-dialog');
        this.#opener = el('open-browse');
        const mobile = matchMedia('(max-width: 650px)');
        const placements = [
            [el('categories'), el('browse-categories')],
            [document.querySelector('.index-filters'), el('browse-filters')],
            [el('letters'), el('browse-letters')],
            [el('item-sections'), el('browse-sections')],
            [el('binding-tools'), el('browse-tools')],
        ].map(([control, destination]) => {
            const anchor = document.createComment('desktop control position');

            control.before(anchor);

            return { control, destination, anchor };
        });

        /** Restore desktop controls or place them in the mobile sheet. */
        const place = () => {
            this.dismiss();
            el('content').open = false;
            this.#opener.hidden = !mobile.matches;

            for (const { control, destination, anchor } of placements) {
                if (mobile.matches) {
                    destination.insertBefore(control, destination.querySelector('#browse-reset'));
                } else {
                    anchor.after(control);
                }
            }
        };

        mobile.addEventListener('change', place);
        place();
        this.#opener.addEventListener('click', () => {
            this.#dialog.showModal();
            this.#dialog.scrollTop = 0;
        });
        el('browse-reset').addEventListener('click', () => el('clear').click());

        for (const [control, dialog] of [['character-settings', 'character-dialog'], ['combat-reference', 'combat-dialog']]) {
            el(control).addEventListener('click', () => {
                if (this.#dialog.open) {
                    this.dismiss();
                    el(dialog).addEventListener('close', () => {
                        if (mobile.matches) {
                            this.#opener.focus();
                        }
                    }, { once: true });
                }
            });
        }
    }
}

customElements.define('mobile-browse', MobileBrowse);
