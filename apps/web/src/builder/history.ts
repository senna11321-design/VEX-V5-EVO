/** Bounded undo/redo over immutable documents. */
export class History<T> {
  private readonly undoStack: T[] = [];
  private redoStack: T[] = [];

  public constructor(private value: T, private readonly limit = 100) {}

  public get current(): T {
    return this.value;
  }

  public get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public commit(next: T): void {
    if (next === this.value) return;
    this.undoStack.push(this.value);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.value = next;
  }

  public undo(): boolean {
    const previous = this.undoStack.pop();
    if (previous === undefined) return false;
    this.redoStack.push(this.value);
    this.value = previous;
    return true;
  }

  public redo(): boolean {
    const next = this.redoStack.pop();
    if (next === undefined) return false;
    this.undoStack.push(this.value);
    this.value = next;
    return true;
  }
}
