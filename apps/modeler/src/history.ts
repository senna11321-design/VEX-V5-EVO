import type { PartDesign } from "@evo/core";

/** Bounded undo/redo over immutable part documents. */
export class EditHistory {
  private readonly undoStack: PartDesign[] = [];
  private redoStack: PartDesign[] = [];

  public constructor(private current: PartDesign, private readonly limit = 100) {}

  public get design(): PartDesign {
    return this.current;
  }

  public get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Records `next` as a new edit; clears redo. */
  public commit(next: PartDesign): void {
    if (next === this.current) return;
    this.undoStack.push(this.current);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.current = next;
  }

  /** Replaces the document without recording history (initial load). */
  public reset(design: PartDesign): void {
    this.current = design;
    this.undoStack.length = 0;
    this.redoStack = [];
  }

  public undo(): boolean {
    const previous = this.undoStack.pop();
    if (previous === undefined) return false;
    this.redoStack.push(this.current);
    this.current = previous;
    return true;
  }

  public redo(): boolean {
    const next = this.redoStack.pop();
    if (next === undefined) return false;
    this.undoStack.push(this.current);
    this.current = next;
    return true;
  }
}
