import { node } from '../dom.js';

/** Native dialog title and close control. */
class DialogHeading extends HTMLElement {
    /** Associate the visible heading with the containing dialog's accessible name. */
    connectedCallback() {
        if (this.firstElementChild) {
            return;
        }

        const dialog = this.closest('dialog');
        const title = node('h2', this.dataset.title);
        const close = node('button', 'Close');

        title.id = dialog.getAttribute('aria-labelledby');
        close.type = 'button';
        close.addEventListener('click', () => this.closest('dialog').close());
        this.append(title, close);
    }
}

customElements.define('dialog-heading', DialogHeading);
