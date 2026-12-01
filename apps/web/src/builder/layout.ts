import { kits } from "@evo/core";
import { esc } from "./html.js";
import { quickBuildHtml } from "./mechanism-ui.js";

/** The builder page shell. Lists and panels inside it are filled by `panels.ts`. */
export function builderShellHtml(): string {
  return `
  <a class="skip-link" href="#builder-inspector">Skip to inspector</a>
  <header class="app-header builder-header">
    <a class="brand" href="#/">EVO SIMULATOR</a>
    <h1 class="builder-title">Robot builder</h1>
    <label class="visually-hidden" for="robot-name">Robot name</label><input id="robot-name" class="robot-name" />
    <div class="builder-actions" role="group" aria-label="Robot file">
      <button type="button" id="b-undo" aria-keyshortcuts="Control+Z Meta+Z">Undo</button>
      <button type="button" id="b-redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z">Redo</button>
      <button type="button" id="b-new">New</button>
      <button type="button" id="b-sample">Load sample</button>
      <button type="button" id="b-quickbuild" aria-expanded="false" aria-controls="b-qb">Quick Build</button>
      <button type="button" id="b-open">Open</button>
      <button type="button" id="b-save">Save</button>
      <button type="button" id="b-detail" aria-pressed="true" title="Switch between detailed part models and the simple boxes the checks use">Detailed parts</button>
      <label class="mode-label">Kit <select id="b-kit">${kits.map((kit) => `<option value="${esc(kit.sku)}">${esc(kit.name.replace(/^VEX /, ""))} (${esc(kit.sku)})</option>`).join("")}</select></label>
      <label class="mode-label">Rules <select id="b-mode"><option value="competition">V5RC competition</option><option value="practice">Practice (rules as warnings)</option></select></label>
    </div>
    <span id="b-save-status" role="status">Saved locally</span>
  </header>
  <section id="b-qb" class="quickbuild" hidden aria-labelledby="b-qb-title">${quickBuildHtml()}</section>
  <div class="builder-layout">
    <nav class="builder-library" aria-label="Part library">
      <h2>Parts</h2>
      <p id="b-parts-hint" class="muted-note">Press a part to add it above the robot, or drag it onto the 3D view to drop it on the nearest hole.</p>
      <label class="field"><span>Filter parts</span><input id="b-filter" type="search" /></label>
      <button type="button" class="button secondary" id="b-add-custom">Add imported Part Lab part</button>
      <ul id="b-parts" class="part-list" aria-describedby="b-parts-hint"></ul>
    </nav>
    <section class="builder-main" aria-label="Robot view and results">
      <div id="b-viewport" class="builder-viewport" role="img" aria-label="3D view of the robot. Use the part list and inspector to edit with the keyboard."><p class="viewport-fallback">3D view loading…</p></div>
      <fieldset id="b-joints" class="joint-preview" hidden><legend>Joint preview</legend><div id="b-joint-list"></div></fieldset>
      <div class="builder-tabs" role="tablist" aria-label="Results">
        <button type="button" role="tab" id="tab-check" data-panel="check">Checks</button>
        <button type="button" role="tab" id="tab-bom" data-panel="bom">Bill of materials</button>
        <button type="button" role="tab" id="tab-outputs" data-panel="outputs">Mass, tipping, outputs</button>
        <button type="button" role="tab" id="tab-mechanisms" data-panel="mechanisms">Mechanisms</button>
      </div>
      <section id="b-panel" role="tabpanel" class="builder-panel"></section>
    </section>
    <aside id="builder-inspector" class="builder-inspector" aria-label="Inspector" tabindex="-1">
      <h2>Robot parts</h2>
      <ul id="b-instances" class="instance-list" aria-label="Placed parts"></ul>
      <div id="b-inspector"></div>
    </aside>
  </div>
  <div id="b-status" class="visually-hidden" role="status" aria-live="polite"></div>
  <div id="b-alert" class="builder-alert" role="alert" aria-live="assertive"></div>`;
}
