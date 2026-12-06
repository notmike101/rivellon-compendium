import { button, node } from '../dom.js';

/** The journal's scroll controls for the region identified by the for attribute. */
class JournalScrollbar extends HTMLElement {
    #events;
    #observer;

    /** Bind a fresh set of controls to the current scroll region. */
    connectedCallback() {
        const pane = document.getElementById(this.getAttribute('for'));

        if (!pane) {
            return;
        }

        const label = this.dataset.label;
        const slider = node('input');
        const target = label === 'Recipe' ? 'recipes' : label.toLowerCase();

        slider.type = 'range';
        slider.min = 0;
        slider.setAttribute('aria-label', `${label} scroll position`);
        slider.setAttribute('aria-orientation', 'vertical');
        slider.setAttribute('aria-controls', pane.id);
        slider.addEventListener('input', () => {
            pane.scrollTop = slider.valueAsNumber;
        });
        this.replaceChildren(slider);

        for (const [direction, step] of [['up', -1], ['down', 1]]) {
            const arrow = button('', () => pane.scrollBy(0, step * 44));

            arrow.className = `scroll-${direction}`;
            arrow.title = `Scroll ${direction}`;
            arrow.setAttribute('aria-label', `Scroll ${target} ${direction}`);

            if (step < 0) {
                slider.before(arrow);
            } else {
                slider.after(arrow);
            }
        }

        /** Keep the thumb in sync with scrolling and changes in the content height. */
        const sync = () => {
            const max = pane.scrollHeight - pane.clientHeight;

            this.hidden = max <= 0;
            slider.max = max;
            slider.value = Math.round(pane.scrollTop);
            slider.setAttribute('aria-valuetext', `${max ? Math.round(100 * pane.scrollTop / max) : 0}%`);
        };

        this.#events = new AbortController();
        const { signal } = this.#events;

        pane.addEventListener('scroll', sync, { passive: true, signal });
        this.addEventListener('wheel', (event) => {
            if (!event.ctrlKey) {
                event.preventDefault();
                pane.scrollBy(0, event.deltaY * ([1, 16, pane.clientHeight][event.deltaMode] ?? 1));
            }
        }, { passive: false, signal });
        this.#observer = new ResizeObserver(sync);
        this.#observer.observe(pane);

        for (const child of pane.children) {
            this.#observer.observe(child);
        }

        sync();
    }

    /** Release listeners and observers attached outside this component. */
    disconnectedCallback() {
        this.#events?.abort();
        this.#observer?.disconnect();
    }
}

customElements.define('journal-scrollbar', JournalScrollbar);
