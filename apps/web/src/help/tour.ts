import type { StoragePort } from "@evo/platform";

/**
 * First-run help tour: a short, dismissible modal dialog of steps for one
 * page. It opens by itself the first time the page is used (remembered through
 * the storage port) and again from the Help button or the `?` key.
 *
 * Accessibility (WAI-ARIA modal dialog pattern): role="dialog" with
 * aria-modal, labelled by the step title and described by its text; focus
 * moves into the dialog, Tab and Shift+Tab stay inside it, Escape closes it,
 * and focus returns to where it was. A live step count ("Step 2 of 4") is
 * part of the title so screen readers hear it on each step.
 */

export type TourPage = "builder" | "play" | "code";

export interface TourStep {
  readonly title: string;
  /** Plain text; shown as one paragraph. */
  readonly body: string;
}

export interface TourOptions {
  readonly root: HTMLElement;
  readonly storage: StoragePort;
  readonly page: TourPage;
  /** Element the Help button is appended to (usually the page header). */
  readonly buttonHost: HTMLElement;
  readonly steps: readonly TourStep[];
}

export interface TourHandle {
  readonly open: () => void;
  readonly close: () => void;
  readonly isOpen: () => boolean;
}

/** Storage key that records that the tour for `page` has been seen. */
export const tourSeenKey = (page: TourPage) => `evo.help.tour.${page}.v1`;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);

/** Adds the Help button and tour dialog to a page, and opens the tour if it has not been seen. */
export async function installTour(options: TourOptions): Promise<TourHandle> {
  const { root, storage, page, steps } = options;
  const id = (name: string) => `tour-${page}-${name}`;
  const button = document.createElement("button");
  button.type = "button";
  button.id = id("help");
  button.className = "help-button";
  button.textContent = "Help";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-keyshortcuts", "?");
  button.title = "Show the tour for this page (?)";
  options.buttonHost.append(button);

  const layer = document.createElement("div");
  layer.className = "tour-layer";
  layer.hidden = true;
  layer.innerHTML = `
    <div class="tour" role="dialog" aria-modal="true" aria-labelledby="${id("title")}" aria-describedby="${id("body")}">
      <h2 id="${id("title")}" class="tour-title" tabindex="-1"></h2>
      <p id="${id("body")}" class="tour-body"></p>
      <div class="tour-actions">
        <button type="button" data-tour="back">Back</button>
        <button type="button" data-tour="next" class="button primary"></button>
        <button type="button" data-tour="close">Close tour</button>
      </div>
      <p class="tour-note">Reopen it any time with <strong>Help</strong> or the <kbd>?</kbd> key.</p>
    </div>`;
  root.append(layer);
  const title = layer.querySelector<HTMLElement>(".tour-title")!;
  const body = layer.querySelector<HTMLElement>(".tour-body")!;
  const back = layer.querySelector<HTMLButtonElement>('[data-tour="back"]')!;
  const next = layer.querySelector<HTMLButtonElement>('[data-tour="next"]')!;

  let index = 0;
  let returnFocus: HTMLElement | null = null;

  const show = (step: number) => {
    index = step;
    const current = steps[index]!;
    title.textContent = `${current.title} (step ${index + 1} of ${steps.length})`;
    body.textContent = current.body;
    back.disabled = index === 0;
    next.textContent = index === steps.length - 1 ? "Done" : "Next";
    title.focus();
  };

  const open = () => {
    if (!layer.hidden) return;
    returnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : button;
    layer.hidden = false;
    button.setAttribute("aria-expanded", "true");
    show(0);
  };

  /** Closing by any route (Done, Close, Escape) counts as seen, so the tour opens by itself only once. */
  const close = () => {
    if (layer.hidden) return;
    layer.hidden = true;
    button.setAttribute("aria-expanded", "false");
    void storage.write(tourSeenKey(page), "seen").catch(() => undefined);
    (returnFocus?.isConnected === true ? returnFocus : button).focus();
  };

  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", open);
  layer.addEventListener("click", (event) => {
    const action = (event.target as Element).closest<HTMLElement>("[data-tour]")?.dataset.tour;
    if (action === "back" && index > 0) show(index - 1);
    else if (action === "next") {
      if (index < steps.length - 1) show(index + 1);
      else close();
    } else if (action === "close") close();
  });

  const focusable = () => [...layer.querySelectorAll<HTMLElement>("button:not([disabled])")];
  // Keys pressed in the tour belong to it: they must not drive the robot or trigger page shortcuts.
  const contain = (event: KeyboardEvent) => event.stopPropagation();
  layer.addEventListener("keyup", contain);
  layer.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusable();
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === title)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  const onKey = (event: KeyboardEvent) => {
    if (!root.isConnected) {
      document.removeEventListener("keydown", onKey);
      return;
    }
    if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    event.preventDefault();
    open();
  };
  document.addEventListener("keydown", onKey);

  let seen = true;
  try {
    seen = (await storage.read(tourSeenKey(page))) !== null;
  } catch {
    // Storage blocked: do not nag on every visit; Help still works.
  }
  if (!seen) open();
  return { open, close, isOpen: () => !layer.hidden };
}

/** Tour text for each page. Keys match the shortcuts the pages implement. */
export const tourSteps: Readonly<Record<TourPage, readonly TourStep[]>> = {
  builder: [
    { title: "Add parts", body: "Press a part in the Parts list to add it above the robot, or drag it onto the 3D view to drop it on the nearest hole." },
    { title: "Move and rotate", body: "Select a part under Robot parts. Arrow keys and Page Up or Page Down move it one grid step (hold Shift for 0.5 in). R rotates it 90 degrees. The inspector buttons do the same." },
    { title: "Attach", body: "Line a hole up with a neighbouring part, then press F or Attach with a screw and choose a screw from the list." },
    { title: "Check your robot", body: "The Checks tab lists build and rule problems, each with a fix. Ctrl+Z undoes. Your robot saves in this browser as you work; Save keeps a file." },
  ],
  play: [
    { title: "Pick a match", body: "Choose the match type, your robot and an opponent in the header, then press Start match. Before a match you can practise driving." },
    { title: "Drive", body: "W and S (or the up and down arrows) drive, A and D (or left and right) turn. Space grabs, E releases, R and F move arms and lifts, Q fires pneumatics. A gamepad also works." },
    { title: "Score and save", body: "The score panel explains every point. T marks a split, and Save run keeps the run so you can compare it on the Runs page." },
  ],
  code: [
    { title: "Write a program", body: "Edit the V5 Python program on the left. Press Escape, then Tab, to leave the editor with the keyboard. In Beginner mode the Learn tab has guided lessons." },
    { title: "Run it", body: "Start runs your program on the field; Run match runs a full 0:15 autonomous and 1:45 driver match. Errors appear in the Console." },
    { title: "Drive and test", body: "The Controller tab lists the keys for the simulated controller; change them on the Controls tab. Test runs your autonomous many times with small variations." },
    { title: "Take it to a robot", body: "Export .py checks the program against the V5 Brain's MicroPython, then saves it for VEXcode V5. It has not been verified on a real robot." },
  ],
};
