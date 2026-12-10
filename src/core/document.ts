import type { Layer, Mark } from "./mark.js";

type Listener = () => void;

/**
 * What has been drawn, region by region, with its history. Every change replaces the
 * list of layers, so undo and redo are a walk through earlier lists.
 */
export class CanvasDocument {
  private current: readonly Layer[] = [];
  private past: (readonly Layer[])[] = [];
  private future: (readonly Layer[])[] = [];
  private nextId = 1;
  private readonly listeners = new Set<Listener>();

  get layers(): readonly Layer[] {
    return this.current;
  }
  /** Nothing is painted in any layer. */
  get isEmpty(): boolean {
    return this.current.every((layer) => layer.marks.length === 0);
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Starts over with these layers and no history. */
  reset(layers: readonly { name: string; color: number }[]): void {
    this.nextId = 1;
    this.current = layers.map((layer) => ({ id: this.nextId++, name: layer.name, color: layer.color, marks: [] }));
    this.past = [];
    this.future = [];
    this.changed();
  }

  /** Starts over with layers that have marks already, and no history. */
  restore(layers: readonly { name: string; color: number; marks: readonly Mark[] }[]): void {
    this.reset(layers);
    this.current = this.current.map((layer, index) => ({ ...layer, marks: [...(layers[index]?.marks ?? [])] }));
    this.changed();
  }

  add(layerId: number, mark: Mark): void {
    if (!this.current.some((layer) => layer.id === layerId)) return;
    this.commit(this.current.map((layer) => (layer.id === layerId ? { ...layer, marks: [...layer.marks, mark] } : layer)));
  }

  /** Takes away everything painted. The layers stay. */
  clear(): void {
    if (!this.isEmpty) this.commit(this.current.map((layer) => ({ ...layer, marks: [] })));
  }

  /** Adds an empty layer and answers with its id. */
  addLayer(name: string, color: number): number {
    const id = this.nextId++;
    this.commit([...this.current, { id, name, color, marks: [] }]);
    return id;
  }

  /** Removes a layer with what is painted in it. The last layer stays. */
  removeLayer(layerId: number): void {
    if (this.current.length < 2 || !this.current.some((layer) => layer.id === layerId)) return;
    this.commit(this.current.filter((layer) => layer.id !== layerId));
  }

  renameLayer(layerId: number, name: string): void {
    const layer = this.current.find((candidate) => candidate.id === layerId);
    if (!layer || layer.name === name || !name) return;
    this.commit(this.current.map((candidate) => (candidate.id === layerId ? { ...candidate, name } : candidate)));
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

  private commit(next: readonly Layer[]): void {
    this.past.push(this.current);
    this.future = [];
    this.current = next;
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
