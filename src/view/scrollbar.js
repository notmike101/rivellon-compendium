import { el } from '../dom.js';

const pane = el('index-scroll');
const rail = el('journal-scroll');
const slider = el('scroll-position');

/**
 * Update the journal thumb position and accessibility text from the scroll pane.
 */
function syncScrollbar() {
    const max = pane.scrollHeight - pane.clientHeight;

    rail.hidden = max <= 0;
    slider.max = max;
    slider.value = Math.round(pane.scrollTop);
    slider.setAttribute('aria-valuetext', `${max ? Math.round(100 * pane.scrollTop / max) : 0}%`);
}

pane.addEventListener('scroll', syncScrollbar, { passive: true });
slider.addEventListener('input', () => {
    pane.scrollTop = slider.valueAsNumber;
});

for (const [name, step] of [['up', -1], ['down', 1]]) {
    rail.querySelector(`.scroll-${name}`).addEventListener('click', () => pane.scrollBy(0, step * 44));
}

rail.addEventListener('wheel', (event) => {
    if (event.ctrlKey) {
        return;
    }

    event.preventDefault();
    const units = [1, 16, pane.clientHeight][event.deltaMode] ?? 1;

    pane.scrollBy(0, event.deltaY * units);
}, { passive: false });

syncScrollbar();
const scrollbarObserver = new ResizeObserver(syncScrollbar);

scrollbarObserver.observe(pane);
scrollbarObserver.observe(el('entries'));
