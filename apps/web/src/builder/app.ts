import {
  addArmPreset,
  armPresets,
  assemblyMesh,
  billOfMaterials,
  bomCsv,
  builderDefaults,
  checkAssembly,
  dimensionedDrawingSvg,
  emptyAssembly,
  exportBinaryStl,
  findAttachCandidates,
  findPart,
  findShaftCandidates,
  holePitch_m,
  instantiateMechanism,
  kits,
  loadPartDocument,
  loadRobotAssembly,
  placeAssembly,
  quickBuild,
  quickBuildPresets,
  removeMechanism,
  sampleRobot,
  type AssemblyInstance,
  type AttachCandidate,
  type CheckReport,
  type MechanismKind,
  type PartGeometryBackend,
  type QuickBuildConfig,
  type RobotAssembly,
  type Vector3,
} from "@evo/core";
import { fileText, textBytes, type PlatformServices } from "@evo/platform";
import { installTour, tourSteps } from "../help/tour.js";
import { createAutosaver, loadAutosave } from "./autosave.js";
import { abovePosition, addFastener, addInstance, linkShaft, moveInstance, newInstance, nextId, nextMechanismId, removeInstance, rotateInstance, updateInstance, type Axis } from "./commands.js";
import { dropPlacement } from "./drop.js";
import { History } from "./history.js";
import { slug } from "./html.js";
import { isTyping, keyCommand } from "./keyboard.js";
import { builderShellHtml } from "./layout.js";
import { readMechanismForm, readQuickBuildForm } from "./mechanism-ui.js";
import { inspectorHtml, instancesHtml, jointsHtml, jointValueText, libraryHtml, PANELS, PART_DRAG_TYPE, resultsPanelHtml, type Panel } from "./panels.js";
import type { BuilderViewport, ViewportFactory } from "./viewport.js";

export { BUILDER_AUTOSAVE_KEY } from "./autosave.js";
const IMPORTED_PART_KEY = "evo.simulator.imported-part.v1";
const MM = 1000;
const IN = 0.0254;

export interface BuilderOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly viewportFactory?: ViewportFactory;
  readonly backend?: PartGeometryBackend;
}

export interface BuilderHandle {
  readonly history: History<RobotAssembly>;
  select(id: string | null): void;
  flushAutosave(): Promise<void>;
}

/**
 * Robot builder page. Markup lives in `layout.ts` and `panels.ts`, edits in
 * `commands.ts`, drag-and-drop snapping in `drop.ts`; this module holds the
 * view state and wires events. Every pointer action has a keyboard path.
 */
export async function mountBuilder(options: BuilderOptions): Promise<BuilderHandle> {
  const { root, platform, backend } = options;
  const history = new History<RobotAssembly>(await loadAutosave(platform.storage));
  let selected: string | null = null;
  let panel: Panel = "check";
  let filter = "";
  let attach: readonly AttachCandidate[] | null = null;
  let report: CheckReport = checkAssembly(history.current, backend);
  let viewport: BuilderViewport | null = null;
  let mechanismKind: MechanismKind = "basic-arm";
  /** Joint positions shown in the 3D view only; not part of the robot file or undo history. */
  let jointPreview: Record<string, number> = {};

  root.innerHTML = builderShellHtml();

  const $ = <T extends Element>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (element === null) throw new Error(`Missing builder control ${selector}`);
    return element;
  };
  const announce = (message: string) => {
    const status = $<HTMLElement>("#b-status");
    status.textContent = "";
    status.textContent = message;
  };
  const alertError = (message: string) => {
    $<HTMLElement>("#b-alert").textContent = message;
  };
  const design = () => history.current;
  const autosave = createAutosaver(platform.storage, design, (text) => { $<HTMLElement>("#b-save-status").textContent = text; });

  /** Records an edit if the document is structurally valid; rechecks and announces the result. */
  const apply = (next: RobotAssembly, message: string): boolean => {
    try {
      loadRobotAssembly(next);
      placeAssembly(next, undefined, backend);
    } catch (error) {
      alertError(error instanceof Error ? error.message : "That edit is not valid.");
      return false;
    }
    $<HTMLElement>("#b-alert").textContent = "";
    history.commit(next);
    afterChange(message);
    return true;
  };

  const afterChange = (message: string) => {
    if (selected !== null && !design().instances.some((instance) => instance.id === selected)) selected = null;
    attach = null;
    report = checkAssembly(design(), backend);
    render();
    autosave.queue();
    const errors = report.issues.filter((issue) => issue.severity === "error").length;
    const warnings = report.issues.filter((issue) => issue.severity === "warning").length;
    announce(`${message} Check: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`);
  };

  /** Selector for the focused control so focus survives re-rendering (keyboard users keep their place). */
  function focusKey(): string | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
    if (active.id) return `#${CSS.escape(active.id)}`;
    const attributes = ["action", "id", "part", "axis", "sign", "index", "panel", "edit"].filter((name) => active.dataset[name] !== undefined);
    return attributes.length === 0 ? null : attributes.map((name) => `[data-${name}="${CSS.escape(active.dataset[name]!)}"]`).join("");
  }

  function render(): void {
    const focused = focusKey();
    const current = design();
    $<HTMLInputElement>("#robot-name").value = current.name;
    $<HTMLSelectElement>("#b-mode").value = current.mode;
    $<HTMLSelectElement>("#b-kit").value = current.kit;
    $<HTMLButtonElement>("#b-undo").disabled = !history.canUndo;
    $<HTMLButtonElement>("#b-redo").disabled = !history.canRedo;
    renderLibrary();
    $<HTMLElement>("#b-instances").innerHTML = instancesHtml(current, selected, report);
    renderInspector();
    renderPanel();
    renderJoints();
    updateViewport();
    if (focused !== null) root.querySelector<HTMLElement>(focused)?.focus();
  }

  function updateViewport(): void {
    const current = design();
    try {
      viewport?.update(placeAssembly(current, undefined, backend, jointPreview), selected, current);
    } catch {
      // The checker already reports placement errors.
    }
  }

  /** Values reset when a joint's limits no longer contain them. */
  function renderJoints(): void {
    const joints = design().joints;
    jointPreview = Object.fromEntries(joints.flatMap((joint) => {
      const q = jointPreview[joint.id];
      return q !== undefined && q >= joint.limits[0] && q <= joint.limits[1] ? [[joint.id, q]] : [];
    }));
    $<HTMLFieldSetElement>("#b-joints").hidden = joints.length === 0;
    $<HTMLElement>("#b-joint-list").innerHTML = jointsHtml(joints, jointPreview);
  }

  const renderLibrary = () => { $<HTMLElement>("#b-parts").innerHTML = libraryHtml(design(), filter); };
  const renderInspector = () => { $<HTMLElement>("#b-inspector").innerHTML = inspectorHtml(design(), selected, attach, report); };

  function renderPanel(): void {
    for (const name of PANELS) {
      const tab = $<HTMLButtonElement>(`#tab-${name}`);
      tab.setAttribute("aria-selected", String(panel === name));
      tab.tabIndex = panel === name ? 0 : -1;
      tab.classList.toggle("selected", panel === name);
    }
    const el = $<HTMLElement>("#b-panel");
    el.setAttribute("aria-labelledby", `tab-${panel}`);
    el.innerHTML = resultsPanelHtml({ panel, design: design(), selected, mechanismKind, report, backend });
  }

  // ---------- Editing actions ----------
  const select = (id: string | null) => {
    selected = id;
    attach = null;
    render();
    if (id !== null) announce(`Selected ${id}.`);
  };

  /** Adds a library part at `position_m` (default: above the robot) as one undoable edit, and selects it. */
  const addPart = (partId: string, position_m?: Vector3, where = "above the robot") => {
    const part = findPart(partId);
    const id = nextId(design(), part?.family ?? "part");
    const instance = newInstance(id, partId, position_m ?? abovePosition(design(), backend));
    if (apply(addInstance(design(), instance), `Added ${part?.name ?? partId} as ${id}, ${where}.`)) select(id);
  };

  const move = (axis: Axis, sign: number, coarse: boolean) => {
    if (selected === null) return;
    const step = (coarse ? holePitch_m : builderDefaults.gridStep_m) * sign;
    apply(moveInstance(design(), selected, axis, step), `Moved ${selected} ${axis.toUpperCase()} ${sign > 0 ? "+" : "−"}${((Math.abs(step) / IN)).toFixed(3)} in.`);
  };

  const rotate = (index: 0 | 1 | 2) => {
    if (selected === null) return;
    apply(rotateInstance(design(), selected, index), `Rotated ${selected} 90° about ${"XYZ"[index]}.`);
  };

  const remove = () => {
    if (selected === null) return;
    const id = selected;
    apply(removeInstance(design(), id), `Deleted ${id} and its screws.`);
  };

  const showAttach = () => {
    if (selected === null) return;
    attach = findAttachCandidates(design(), selected, backend);
    renderInspector();
    announce(attach.length === 0 ? "No aligned holes to attach." : `${attach.length} attach positions found. Choose one from the list.`);
    root.querySelector<HTMLElement>(".attach-list button:not([disabled])")?.focus();
  };

  root.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-action], button[id], [data-panel]");
    if (target === null) return;
    const data = target.dataset;
    if (data.panel !== undefined) {
      panel = data.panel as Panel;
      renderPanel();
      $<HTMLElement>(`#tab-${panel}`).focus();
      return;
    }
    switch (data.action) {
      case "add-part": addPart(data.part!); return;
      case "select": select(data.id!); return;
      case "move": move(data.axis as Axis, Number(data.sign), false); return;
      case "rotate": rotate(Number(data.index) as 0 | 1 | 2); return;
      case "delete": remove(); return;
      case "attach": showAttach(); return;
      case "do-attach": {
        const candidate = attach?.[Number(data.index)];
        if (candidate?.screwPartId === undefined) return;
        apply(addFastener(design(), { ...candidate, screwPartId: candidate.screwPartId }), `Attached with ${findPart(candidate.screwPartId)!.name}.`);
        return;
      }
      case "shaft-candidates": {
        if (selected === null) return;
        const holes = findShaftCandidates(design(), selected, backend);
        if (holes.length === 0) {
          alertError("No holes lie on this shaft's axis. Move the shaft until it passes through a motor socket, wheel hub, or bearing hole.");
          return;
        }
        apply(linkShaft(design(), selected, holes.map((candidate) => candidate.hole)), `Shaft linked through ${holes.map((candidate) => candidate.description).join(", ")}.`);
        return;
      }
      case "focus-issue": {
        const issue = report.issues[Number(data.index)];
        const first = issue?.instances[0];
        if (first !== undefined) {
          select(first);
          $<HTMLElement>("#builder-inspector").focus();
        }
        return;
      }
      case "remove-mechanism": {
        const id = data.id!;
        const label = design().mechanisms.find((mechanism) => mechanism.id === id)?.label ?? id;
        apply(removeMechanism(design(), id), `Removed ${label} and its parts.`);
        return;
      }
      case "arm-preset": {
        const preset = armPresets.find((entry) => entry.id === data.id);
        if (preset === undefined) return;
        const result = addArmPreset(design(), preset.id);
        const skipped = result.skipped.map((entry) => `${entry.label} left out: ${entry.why}`).join(" ");
        if (result.added.length === 0) {
          announce(`${preset.name} could not be added. ${skipped}`);
          return;
        }
        apply(result.assembly, `Added ${result.added.join(", ")}.${skipped === "" ? "" : ` ${skipped}`}`);
        return;
      }
      case "qb-preset": {
        const preset = quickBuildPresets.find((entry) => entry.id === data.id);
        if (preset !== undefined) runQuickBuild(preset.config, preset.name);
        return;
      }
      case "export-bom": void save(`${slug(design().name)}-bom.csv`, "text/csv", textBytes(bomCsv(billOfMaterials(design(), backend))), "BOM exported."); return;
      case "export-drawing": void save(`${slug(design().name)}-drawing.svg`, "image/svg+xml", textBytes(dimensionedDrawingSvg(design(), undefined, backend)), "Drawing exported."); return;
      case "export-stl": void save(`${slug(design().name)}.stl`, "model/stl", exportBinaryStl(assemblyMesh(design(), undefined, backend)), "Assembly STL exported (millimetres)."); return;
    }
    switch (target.id) {
      case "b-undo": if (history.undo()) afterChange("Undone."); return;
      case "b-redo": if (history.redo()) afterChange("Redone."); return;
      case "b-new": apply(emptyAssembly(), "Started a new robot."); return;
      case "b-sample": apply(sampleRobot(), "Loaded the sample drive base."); return;
      case "b-quickbuild": {
        const section = $<HTMLElement>("#b-qb");
        section.hidden = !section.hidden;
        target.setAttribute("aria-expanded", String(!section.hidden));
        if (!section.hidden) section.querySelector<HTMLElement>("button")?.focus();
        return;
      }
      case "b-save": void save(`${slug(design().name)}.evorobot.json`, "application/vnd.evo.robot+json", textBytes(JSON.stringify(design(), null, 2)), "Robot file saved."); return;
      case "b-open": void openRobot(); return;
      case "b-add-custom": void addCustom(); return;
      case "b-detail": {
        const detailed = target.getAttribute("aria-pressed") !== "true";
        target.setAttribute("aria-pressed", String(detailed));
        viewport?.setDetailed(detailed);
        announce(detailed ? "Showing detailed part models." : "Showing simple boxes (the shapes the checks use).");
        return;
      }
    }
  });

  root.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement | HTMLSelectElement;
    if (input.id === "robot-name" && input.value.trim()) apply({ ...design(), name: input.value.trim() }, "Robot renamed.");
    if (input.id === "b-kit") {
      const kit = kits.find((entry) => entry.sku === input.value)!;
      apply({ ...design(), kit: kit.sku as RobotAssembly["kit"] }, `Kit: ${kit.name} (${kit.sku}). Part counts and kit checks now use this kit.`);
      return;
    }
    if (input.id === "b-mode") apply({ ...design(), mode: input.value as RobotAssembly["mode"] }, `Rules mode: ${input.value}.`);
    if (input.id === "b-mech-kind") {
      mechanismKind = input.value as MechanismKind;
      renderPanel();
      $<HTMLElement>("#b-mech-kind").focus();
      return;
    }
    if (selected === null) return;
    switch (input.dataset.edit) {
      case "position": {
        const value = Number(input.value) / MM;
        if (!Number.isFinite(value)) return alertError("Enter a position in millimetres.");
        apply(updateInstance(design(), selected, (instance) => ({ ...instance, position_m: { ...instance.position_m, [input.dataset.axis!]: value } })), "Position updated.");
        return;
      }
      case "subsystem":
        apply(updateInstance(design(), selected, (instance) => ({ ...instance, subsystem: input.value === "" ? undefined : (Number(input.value) as 2 | 3) })), "Subsystem updated.");
        return;
      case "cut": {
        const holes = Number(input.value);
        const full = findPart(design().instances.find((instance) => instance.id === selected)!.partId)?.lengthHoles;
        apply(updateInstance(design(), selected, (instance) => ({ ...instance, cutToHoles: holes === full ? undefined : holes })), `Cut to ${holes} holes.`);
        return;
      }
    }
  });

  /** Builds a Quick Build robot as one undoable edit, and says what it adjusted or why it could not build. */
  function runQuickBuild(config: QuickBuildConfig, name: string): void {
    const status = $<HTMLElement>("#b-qb-status");
    const result = quickBuild(config);
    if (result.status === "unsupported") {
      status.textContent = `${name} cannot be built yet: ${result.reasons.join(" ")}`;
      return;
    }
    selected = null;
    const notes = result.adjustments.map((adjustment) => `${adjustment.what} ${adjustment.why}`).join(" ");
    if (apply({ ...result.assembly, name }, `Built ${name}.${notes === "" ? "" : ` ${notes}`}`)) {
      status.textContent = `Built ${name}. ${result.report.buildable && result.report.legal ? "It passes the build and rule checks." : "See the Checks tab for what still needs fixing."}${notes === "" ? "" : ` ${notes}`}`;
    }
  }

  root.addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    event.preventDefault();
    if (form.id === "b-qb-form") {
      runQuickBuild(readQuickBuildForm(form, design().kit), "Quick Build robot");
      return;
    }
    if (form.id === "b-mech-form" && selected !== null) {
      const mount = form.querySelector<HTMLSelectElement>("#b-mech-mount");
      if (mount === null) return;
      const id = nextMechanismId(design(), mechanismKind);
      try {
        const next = instantiateMechanism(design(), { id, kind: mechanismKind, params: readMechanismForm(form), mount: { instance: selected, hole: mount.value } });
        apply(next, `Added ${id} on ${selected}:${mount.value}.`);
      } catch (error) {
        alertError(error instanceof Error ? error.message : "That mechanism could not be added.");
      }
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id === "b-filter") {
      filter = input.value;
      renderLibrary();
    }
    const jointId = input.dataset.joint;
    const joint = jointId === undefined ? undefined : design().joints.find((candidate) => candidate.id === jointId);
    if (joint !== undefined) {
      const q = Math.min(joint.limits[1], Math.max(joint.limits[0], Number(input.value)));
      jointPreview = { ...jointPreview, [joint.id]: q };
      const text = jointValueText(joint.kind, q);
      input.setAttribute("aria-valuetext", text);
      const output = root.querySelector<HTMLOutputElement>(`output[data-joint-value="${CSS.escape(joint.id)}"]`);
      if (output !== null) output.textContent = text;
      updateViewport();
    }
  });

  root.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const typing = isTyping(target);
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !typing) {
      event.preventDefault();
      if (event.shiftKey ? history.redo() : history.undo()) afterChange(event.shiftKey ? "Redone." : "Undone.");
      return;
    }
    if (target.getAttribute("role") === "tab" && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      panel = PANELS[(PANELS.indexOf(panel) + (event.key === "ArrowRight" ? 1 : PANELS.length - 1)) % PANELS.length]!;
      renderPanel();
      $<HTMLElement>(`#tab-${panel}`).focus();
      return;
    }
    if (typing || selected === null || target.getAttribute("role") === "tab") return;
    const command = keyCommand(event);
    if (command === null) return;
    event.preventDefault();
    switch (command.kind) {
      case "move": move(command.axis, command.sign, command.coarse); return;
      case "rotate": rotate(command.index); return;
      case "attach": showAttach(); return;
      case "delete": remove(); return;
    }
  });

  // ---------- Drag a library part onto the 3D view (pressing the part is the keyboard and single-pointer path) ----------
  /** Part being dragged, captured when the drag starts (drag-over events cannot read the drag data). */
  let dragging: { partId: string } | null = null;
  /** Last marker position, so the snap is only recomputed when the pointer moves to a different spot. */
  let markerKey = "";
  const viewportBox = $<HTMLElement>("#b-viewport");
  root.addEventListener("dragstart", (event) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-action="add-part"]');
    if (row === null || event.dataTransfer === null) return;
    event.dataTransfer.setData(PART_DRAG_TYPE, row.dataset.part!);
    event.dataTransfer.setData("text/plain", row.dataset.part!);
    event.dataTransfer.effectAllowed = "copy";
    dragging = { partId: row.dataset.part! };
    markerKey = "";
  });
  const endDrag = () => {
    dragging = null;
    viewport?.setDropMarker(null);
  };
  root.addEventListener("dragend", endDrag);
  viewportBox.addEventListener("dragover", (event) => {
    if (viewport === null || dragging === null) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy";
    const point = viewport.pointAt(event.clientX, event.clientY);
    const key = point === null ? "none" : `${Math.round(point.x / 0.002)},${Math.round(point.y / 0.002)}`;
    if (key === markerKey) return;
    markerKey = key;
    if (point === null) {
      viewport.setDropMarker(null);
      return;
    }
    try {
      viewport.setDropMarker(dropPlacement(design(), dragging.partId, point, backend).anchor_m);
    } catch {
      viewport.setDropMarker(null);
    }
  });
  viewportBox.addEventListener("dragleave", (event) => {
    if (!viewportBox.contains(event.relatedTarget as Node | null)) viewport?.setDropMarker(null);
  });
  viewportBox.addEventListener("drop", (event) => {
    const partId = event.dataTransfer?.getData(PART_DRAG_TYPE) || dragging?.partId;
    endDrag();
    if (viewport === null || partId === undefined || partId === "" || findPart(partId) === undefined) return;
    event.preventDefault();
    const point = viewport.pointAt(event.clientX, event.clientY);
    if (point === null) {
      alertError("Drop the part on the robot or the floor grid, or press the part in the list to add it above the robot.");
      return;
    }
    let placement: ReturnType<typeof dropPlacement>;
    try {
      placement = dropPlacement(design(), partId, point, backend);
    } catch (error) {
      alertError(error instanceof Error ? error.message : "The part could not be placed there.");
      return;
    }
    const p = placement.position_m;
    const at = `at ${(p.x / IN).toFixed(1)}, ${(p.y / IN).toFixed(1)} in`;
    addPart(partId, p, placement.restingOn === null ? `on the floor ${at}` : `on ${placement.restingOn} ${at}`);
  });

  async function save(name: string, mime: string, bytes: Uint8Array, message: string): Promise<void> {
    try {
      await platform.files.save({ suggestedName: name, mimeType: mime, bytes });
      announce(message);
    } catch (error) {
      alertError(`Could not save ${name}: ${error instanceof Error ? error.message : "unknown error"}. Check download permissions and try again.`);
    }
  }

  async function openRobot(): Promise<void> {
    const file = await platform.files.open({ accept: [".evorobot.json", ".json"] });
    if (file === null) return;
    try {
      const robot = loadRobotAssembly(JSON.parse(fileText(file)));
      selected = null;
      apply(robot, `Opened ${file.name}.`);
    } catch (error) {
      alertError(`Could not open ${file.name}: ${error instanceof Error ? error.message : "unknown format"}.`);
    }
  }

  async function addCustom(): Promise<void> {
    const stored = await platform.storage.read(IMPORTED_PART_KEY);
    if (stored === null) {
      alertError("No Part Lab part has been imported yet. In Part Lab, use “Import in simulator”, then try again.");
      return;
    }
    try {
      const design_ = loadPartDocument(JSON.parse(stored));
      const current = design();
      const partKey = nextId(current, "custom-part");
      const id = nextId(current, "custom");
      const instance: AssemblyInstance = { id, partId: `custom:${partKey}`, position_m: { x: 0, y: 0, z: holePitch_m }, rotation: [0, 0, 0] };
      if (apply({ ...current, customParts: [...current.customParts, { id: partKey, design: design_ }], instances: [...current.instances, instance] }, `Added custom part ${design_.name} (${design_.manufacturing}).`)) select(id);
    } catch (error) {
      alertError(`The imported part could not be used: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
  }

  render();
  if (options.viewportFactory !== undefined) {
    viewport = await options.viewportFactory(viewportBox, (id) => select(id)).catch(() => null);
    viewportBox.querySelector(".viewport-fallback")?.replaceWith(Object.assign(document.createElement("p"), {
      className: "viewport-fallback",
      textContent: viewport === null ? "3D view unavailable (WebGL is off). Every action works from the part list and inspector." : "",
    }));
    render();
  }
  await installTour({ root, storage: platform.storage, page: "builder", buttonHost: $<HTMLElement>(".builder-header"), steps: tourSteps.builder });

  return {
    history,
    select,
    flushAutosave: () => autosave.flush(),
  };
}
