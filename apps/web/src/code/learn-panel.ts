import { checkTutorial, TUTORIALS, type RunOutcome, type Tutorial } from "@evo/core";
import type { PlatformServices } from "@evo/platform";

export const TUTORIAL_PROGRESS_KEY = "evo.code.tutorials.v1";

export interface LearnPanel {
  /** A run ended: check it against the open lesson's goal. */
  runDone(outcome: RunOutcome): void;
  /** Whether "Restore my program" should be offered. */
  setBackup(available: boolean): void;
}

const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Beginner mode (Step 5): guided lessons. Loading a lesson keeps the
 * learner's own program so it can be restored; after each run the page
 * checks the lesson's goal and says, in words, what happened.
 */
export async function mountLearnPanel(container: HTMLElement, platform: PlatformServices, actions: { readonly load: (tutorial: Tutorial) => void; readonly restore: () => void }): Promise<LearnPanel> {
  const saved = await platform.storage.read(TUTORIAL_PROGRESS_KEY).catch(() => null);
  const done = new Set<string>(saved === null ? [] : (JSON.parse(saved) as string[]).filter((id) => TUTORIALS.some((t) => t.id === id)));
  let open: Tutorial | null = null;
  let loaded = false;

  container.innerHTML = `
    <p class="play-note">Short lessons for VEX V5 Python. Pick one, load its code, press <strong>▶ Start</strong>, and the page checks the goal.</p>
    <ol class="learn-list" id="c-learn-list"></ol>
    <section id="c-lesson" class="lesson" hidden aria-labelledby="c-lesson-title">
      <h3 id="c-lesson-title"></h3>
      <p><strong>Goal:</strong> <span id="c-lesson-goal"></span></p>
      <ol id="c-lesson-steps"></ol>
      <p><button type="button" id="c-lesson-load">Load this lesson's code</button></p>
      <p id="c-lesson-result" role="status" class="lesson-result"></p>
    </section>
    <p><button type="button" id="c-lesson-restore" hidden>Restore my program</button> <span class="play-note" id="c-lesson-note"></span></p>`;
  const $ = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;

  const renderList = () => {
    $("#c-learn-list").innerHTML = TUTORIALS.map((t) => `<li><button type="button" class="learn-item" data-lesson="${t.id}"${open?.id === t.id ? ' aria-current="true"' : ""}>${html(t.title)}${done.has(t.id) ? ' <span aria-label="completed">✓</span>' : ""}</button></li>`).join("");
  };
  const show = (t: Tutorial) => {
    open = t;
    loaded = false;
    $("#c-lesson").hidden = false;
    $("#c-lesson-title").textContent = t.title;
    $("#c-lesson-goal").textContent = t.goal;
    $("#c-lesson-steps").innerHTML = t.steps.map((s) => `<li>${html(s)}</li>`).join("");
    $("#c-lesson-result").textContent = done.has(t.id) ? "You have finished this lesson. You can do it again." : "";
    renderList();
  };

  container.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button");
    if (button === null) return;
    const id = button.dataset.lesson;
    if (id !== undefined) { show(TUTORIALS.find((t) => t.id === id)!); $("#c-lesson-title").focus?.(); }
    if (button.id === "c-lesson-load" && open !== null) {
      actions.load(open);
      loaded = true;
      $("#c-lesson-result").textContent = "Code loaded in the editor. Press ▶ Start.";
    }
    if (button.id === "c-lesson-restore") {
      actions.restore();
      $("#c-lesson-note").textContent = "Your program is back in the editor.";
    }
  });

  renderList();
  return {
    runDone(outcome) {
      if (open === null || !loaded) return;
      const verdict = checkTutorial(open, outcome);
      if (verdict.passed) {
        done.add(open.id);
        void platform.storage.write(TUTORIAL_PROGRESS_KEY, JSON.stringify([...done]));
        renderList();
      }
      $("#c-lesson-result").textContent = verdict.passed ? `✓ Goal reached! ${verdict.message}` : `Not yet: ${verdict.message}`;
    },
    setBackup(available) {
      $("#c-lesson-restore").hidden = !available;
      if (available) $("#c-lesson-note").textContent = "Your own program is kept; restore it any time.";
    },
  };
}
