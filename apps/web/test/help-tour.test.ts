// @vitest-environment jsdom
import axe from "axe-core";
import type { StoragePort } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { installTour, tourSeenKey, tourSteps, type TourPage } from "../src/help/tour.js";

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const storage: StoragePort = { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } };
  return { storage, values };
}

/** A page with a header and one other control, like the real pages. */
async function mount(page: TourPage, seed?: Record<string, string>) {
  document.body.innerHTML = `<main id="app"><header><div class="actions" role="group" aria-label="Page actions"><button type="button" id="other">Other</button></div></header></main>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const memory = memoryStorage(seed);
  const tour = await installTour({ root, storage: memory.storage, page, buttonHost: root.querySelector(".actions")!, steps: tourSteps[page] });
  return { root, tour, ...memory, dialog: () => root.querySelector<HTMLElement>('[role="dialog"]')!, layer: () => root.querySelector<HTMLElement>(".tour-layer")! };
}

const press = (target: Element, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("first-run help tour", () => {
  it.each(["builder", "play", "code"] as const)("%s: opens on first run as a labelled modal dialog with no axe violations", async (page) => {
    const { root, dialog, layer } = await mount(page);
    expect(layer().hidden).toBe(false);
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    const title = root.querySelector(`#${dialog().getAttribute("aria-labelledby")}`)!;
    expect(title.textContent).toBe(`${tourSteps[page][0]!.title} (step 1 of ${tourSteps[page].length})`);
    expect(document.activeElement).toBe(title);
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });

  it("steps forward and back with the buttons, and Done closes it and remembers through the storage port", async () => {
    const { root, dialog, layer, values } = await mount("builder");
    const button = (name: string) => root.querySelector<HTMLButtonElement>(`[data-tour="${name}"]`)!;
    expect(button("back").disabled).toBe(true);
    button("next").click();
    expect(dialog().textContent).toMatch(/Move and rotate \(step 2 of 4\)/);
    button("back").click();
    expect(dialog().textContent).toMatch(/Add parts \(step 1 of 4\)/);
    for (let i = 0; i < 3; i += 1) button("next").click();
    expect(button("next").textContent).toBe("Done");
    button("next").click();
    expect(layer().hidden).toBe(true);
    await settle();
    expect(values.get(tourSeenKey("builder"))).toBe("seen");
    // Focus goes back to the Help button (nothing else had focus before).
    expect(document.activeElement).toBe(root.querySelector("#tour-builder-help"));
  });

  it("Escape closes it, keys inside it do not reach the page, and Tab stays inside", async () => {
    const { root, layer, values } = await mount("play");
    let pageKeys = 0;
    window.addEventListener("keydown", () => { pageKeys += 1; }, { once: true });
    const close = root.querySelector<HTMLButtonElement>('[data-tour="close"]')!;
    close.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    close.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('[data-tour="next"]'));
    press(document.activeElement!, { key: "w" });
    expect(pageKeys).toBe(0);
    press(document.activeElement!, { key: "Escape" });
    expect(layer().hidden).toBe(true);
    await settle();
    expect(values.get(tourSeenKey("play"))).toBe("seen");
  });

  it("does not open again once seen, and reopens from the Help button or the ? key", async () => {
    const { root, layer } = await mount("code", { [tourSeenKey("code")]: "seen" });
    expect(layer().hidden).toBe(true);
    const help = root.querySelector<HTMLButtonElement>("#tour-code-help")!;
    expect(help.getAttribute("aria-haspopup")).toBe("dialog");
    help.click();
    expect(layer().hidden).toBe(false);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    press(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(help);
    const other = root.querySelector<HTMLButtonElement>("#other")!;
    other.focus();
    press(other, { key: "?" });
    expect(layer().hidden).toBe(false);
    press(document.activeElement!, { key: "Escape" });
    // Focus returns to the control that was focused when the tour opened.
    expect(document.activeElement).toBe(other);
  });

  it("ignores ? while typing in a field", async () => {
    const { root, layer } = await mount("code", { [tourSeenKey("code")]: "seen" });
    const input = document.createElement("input");
    input.setAttribute("aria-label", "Name");
    root.append(input);
    press(input, { key: "?" });
    expect(layer().hidden).toBe(true);
  });
});
