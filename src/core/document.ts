import type { Stroke } from "./stroke.js";

type Listener = () => void;

/**
 * What has been drawn, with its history. Every change replaces the list of strokes,
 * so undo and redo are a walk through earlier lists.
 */
export class CanvasDocument {
  private current: readonly Stroke[] = [];
  private past: (readonly Stroke[])[] = [];
  private future: (readonly Stroke[])[] = [];
  private readonly listeners = new Set<Listener>();

  get strokes(): readonly Stroke[] {
    return this.current;
  }
  get isEmpty(): boolean {
    return this.current.length === 0;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  add(stroke: Stroke): void {
    this.commit([...this.current, stroke]);
  }

  clear(): void {
    if (!this.isEmpty) this.commit([]);
  }

  undo(): boolean {
    const earlier = this.past.pop();
    if (!earlier) return false;
    this.future.push(this.current);
    this.current = earlier;
    this.changed();
    return true;
  }

  redo(): boolean {
    const later = this.future.pop();
    if (!later) return false;
    this.past.push(this.current);
    this.current = later;
    this.changed();
    return true;
  }

  /** Calls `listener` after every change. Returns a function that stops it. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private commit(next: readonly Stroke[]): void {
    this.past.push(this.current);
    this.future = [];
    this.current = next;
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
