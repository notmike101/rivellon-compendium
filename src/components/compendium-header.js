const markup = `
<div class="binding-title"><span class="crest" aria-hidden="true">✥</span><div><p>Divinity &nbsp;◆&nbsp; Original Sin II</p><h1>The Rivellon Compendium</h1></div></div>
<label class="search-box"><span aria-hidden="true">⚲</span><input type="search" id="search" aria-label="Search item names and ingredients" placeholder="Find an item or ingredient…"></label>
<button id="open-browse" type="button" aria-haspopup="dialog" aria-controls="browse-dialog" hidden>Filters</button>
<div class="binding-tools" id="binding-tools">
  <label>Edition<select id="edition"></select></label>
  <details id="content" class="content">
    <summary id="content-label">Add-ons</summary>
    <div class="content-panel">
      <fieldset id="addons">
        <legend>Game add-ons</legend>
        <div id="addon-options"></div>
        <div class="addon-actions"><button id="enable-addons" type="button">Enable all</button><button id="disable-addons" type="button">Disable all</button></div>
      </fieldset>
      <label id="legacy-option" hidden><input id="legacy" type="checkbox" checked> Include Classic legacy definitions</label>
    </div>
  </details>
  <button id="character-settings" class="character-settings" type="button" aria-haspopup="dialog">Character profiles</button>
  <button id="combat-reference" class="character-settings" type="button" aria-haspopup="dialog">Combat</button>
</div>
`;

/** Persistent catalog controls shared by the index and item routes. */
class CompendiumHeader extends HTMLElement {
    /** Mount the header once to preserve its controls and listeners on reconnection. */
    connectedCallback() {
        if (!this.firstElementChild) {
            this.innerHTML = markup;
        }
    }
}

customElements.define('compendium-header', CompendiumHeader);
