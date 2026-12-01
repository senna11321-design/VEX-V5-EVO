import {
  CALIBRATION_FIELDS,
  checkCalibrationInput,
  fromSI,
  MEASURED_STATUS,
  SIM_PARAM_DEFAULTS,
  SIM_PARAMS,
  simParamStatus,
  type CalibrationDocument,
  type CalibrationEntry,
  type CalibrationField,
} from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { readCalibration, writeCalibration } from "./store.js";

export interface CalibrationOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
}

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const PROCEDURE_URL = "https://github.com/senna11321-design/VEX-V5-EVO/blob/main/docs/CALIBRATION.md";
/** Digits shown for values converted back from SI (enough for the input steps in calibration.json). */
const SHOWN_DIGITS = 6;
const shown = (value: number) => String(Number(value.toPrecision(SHOWN_DIGITS)));
const unitSuffix = (field: CalibrationField) => (field.unit === "" ? "" : ` ${field.unit}`);

/** What the simulation uses when nothing is measured, with its provenance from the data. */
function dataDefault(field: CalibrationField): string {
  if (field.target.kind === "robot") return "Without a measurement: the sum of your builder robot's part masses.";
  const path = field.target.path;
  const param = SIM_PARAMS.find((p) => p.path === path);
  const value = SIM_PARAM_DEFAULTS[path];
  const status = param === undefined ? undefined : simParamStatus(param);
  return `Without a measurement: ${value === undefined ? "?" : shown(fromSI(field, value))}${unitSuffix(field)} from the data file${status === undefined ? "" : ` (${status})`}.`;
}

/**
 * Calibration page (`#/calibrate`): the user enters values measured on their
 * own robot and field (docs/CALIBRATION.md). Saved through the StoragePort,
 * they replace the data-file defaults on the play and code pages with the
 * status "measured by user".
 */
export async function mountCalibration(options: CalibrationOptions): Promise<void> {
  const { root, platform } = options;
  const stored = await readCalibration(platform.storage);
  let document: CalibrationDocument = stored.document;

  const row = (field: CalibrationField) => {
    const entry = document.entries[field.id];
    const id = `cal-${field.id}`;
    return `<fieldset class="cal-row" data-field="${field.id}">
      <legend>${esc(field.label)}</legend>
      <p class="cal-help" id="${id}-help">${esc(field.help)} <a href="${PROCEDURE_URL}#${field.procedure}" target="_blank" rel="noreferrer">How to measure<span class="visually-hidden"> ${esc(field.label)} (opens in a new tab)</span></a></p>
      <div class="cal-inputs">
        <label for="${id}">Measured value${field.unit === "" ? " (coefficient)" : ` (${esc(field.unit)})`}</label>
        <input id="${id}" name="value" type="number" inputmode="decimal" min="${field.min}" max="${field.max}" step="${field.step}" value="${entry === undefined ? "" : shown(fromSI(field, entry.value))}" aria-describedby="${id}-help ${id}-default ${id}-error">
        <label for="${id}-date">Measured on</label>
        <input id="${id}-date" name="measuredOn" type="date" value="${esc(entry?.measuredOn ?? "")}">
        <label for="${id}-note">How (equipment, repeats, spread)</label>
        <input id="${id}-note" name="note" type="text" value="${esc(entry?.note ?? "")}">
      </div>
      <p class="cal-default" id="${id}-default">${entry === undefined ? esc(dataDefault(field)) : `<strong>In use: ${esc(shown(fromSI(field, entry.value)))}${esc(unitSuffix(field))}, ${esc(MEASURED_STATUS)}.</strong> ${esc(dataDefault(field))}`}</p>
      <p class="cal-error" id="${id}-error"></p>
    </fieldset>`;
  };

  const render = (message: string, problems: readonly string[] = []) => {
    root.innerHTML = `
    <header class="app-header builder-header">
      <a class="brand" href="#/">EVO SIMULATOR</a>
      <h1 class="builder-title">Calibrate</h1>
      <nav aria-label="Pages"><a href="#/play">Play Override</a><a href="#/code">Code</a><a href="#/builder">Builder</a></nav>
    </header>
    <div class="runs-page cal-page">
      <p>Enter values you measured on your own robot, motors and field tiles. They replace the simulator's built-in values (many are placeholders) on the Play and Code pages, marked <em>${esc(MEASURED_STATUS)}</em>. Leave a box empty to keep the built-in value. Values are saved in this browser only.</p>
      <p>Follow the <a href="${PROCEDURE_URL}" target="_blank" rel="noreferrer">measurement procedure (docs/CALIBRATION.md, opens in a new tab)</a>: it lists the equipment, method and number of repeats for each value. Expert physics changes on the Code page still apply on top of these values.</p>
      ${problems.length === 0 ? "" : `<div class="error-card" role="alert"><p>Some saved values were not used:</p><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>`}
      <form id="cal-form" novalidate>
        ${CALIBRATION_FIELDS.map(row).join("")}
        <p class="cal-actions"><button type="submit" class="primary">Save measured values</button> <button type="button" id="cal-clear">Clear all measured values</button></p>
      </form>
      <div id="cal-status" role="status" aria-live="polite">${esc(message)}</div>
    </div>`;
  };

  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = (text: string) => ($("#cal-status").textContent = text);

  const save = async () => {
    const entries: Record<string, CalibrationEntry> = {};
    const errors: { field: CalibrationField; message: string }[] = [];
    for (const field of CALIBRATION_FIELDS) {
      const set = $(`fieldset[data-field="${field.id}"]`);
      const input = set.querySelector<HTMLInputElement>("input[name=value]")!;
      const errorText = set.querySelector<HTMLElement>(".cal-error")!;
      input.removeAttribute("aria-invalid");
      errorText.textContent = "";
      const raw = input.value.trim();
      if (raw === "") {
        // A browser leaves value empty for text it cannot read as a number.
        if (input.validity.badInput) errors.push({ field, message: `${field.label}: enter a number${unitSuffix(field)}, or clear the box to keep the built-in value.` });
        continue;
      }
      const check = checkCalibrationInput(field, Number(raw));
      if ("error" in check) { errors.push({ field, message: check.error }); continue; }
      const measuredOn = set.querySelector<HTMLInputElement>("input[name=measuredOn]")!.value.trim();
      const note = set.querySelector<HTMLInputElement>("input[name=note]")!.value.trim();
      entries[field.id] = { value: check.value, ...(measuredOn === "" ? {} : { measuredOn }), ...(note === "" ? {} : { note }) };
    }
    if (errors.length > 0) {
      for (const { field, message } of errors) {
        const input = $<HTMLInputElement>(`#cal-${field.id}`);
        input.setAttribute("aria-invalid", "true");
        $(`#cal-${field.id}-error`).textContent = message;
      }
      $<HTMLInputElement>(`#cal-${errors[0]!.field.id}`).focus();
      status(`Not saved: ${errors.length} value${errors.length === 1 ? " needs" : "s need"} fixing. ${errors.map((e) => e.message).join(" ")}`);
      return;
    }
    const next: CalibrationDocument = { ...document, entries };
    try {
      await writeCalibration(platform.storage, next);
    } catch (error) {
      status(`Not saved: browser storage refused the values (${error instanceof Error ? error.message : "storage error"}). Free some browser storage or allow site data, then try again.`);
      return;
    }
    document = next;
    const count = Object.keys(entries).length;
    render(count === 0 ? "Saved. No measured values: the simulator uses its built-in values." : `Saved ${count} measured value${count === 1 ? "" : "s"}. The Play and Code pages use them the next time they load.`);
    $<HTMLButtonElement>("#cal-form button[type=submit]").focus();
  };

  const clear = async () => {
    try {
      await writeCalibration(platform.storage, { ...document, entries: {} });
    } catch (error) {
      status(`Not cleared: browser storage refused the change (${error instanceof Error ? error.message : "storage error"}). Try again.`);
      return;
    }
    document = { ...document, entries: {} };
    render("Cleared. The simulator uses its built-in values again.");
    $<HTMLButtonElement>("#cal-clear").focus();
  };

  root.addEventListener("submit", (event) => {
    if ((event.target as HTMLElement).id !== "cal-form") return;
    event.preventDefault();
    void save();
  });
  root.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")?.id === "cal-clear") void clear();
  });

  render("", stored.problems);
}
