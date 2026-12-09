/** The page's elements, found once and typed. */
export interface Dom {
  readonly bar: HTMLElement;
  readonly frame: HTMLElement;
  readonly world: HTMLElement;
  readonly picture: HTMLImageElement;
  readonly paint: HTMLCanvasElement;
  readonly ring: HTMLElement;
  readonly status: HTMLElement;
  readonly sizing: HTMLElement;
  readonly size: HTMLInputElement;
  readonly brush: HTMLButtonElement;
  readonly eraser: HTMLButtonElement;
  readonly move: HTMLButtonElement;
  readonly undo: HTMLButtonElement;
  readonly redo: HTMLButtonElement;
  readonly clear: HTMLButtonElement;
  readonly zoomIn: HTMLButtonElement;
  readonly zoomOut: HTMLButtonElement;
  readonly expand: HTMLButtonElement;
  readonly done: HTMLButtonElement;
}

function find<T extends HTMLElement>(root: Document, id: string, kind: new () => T): T {
  const element = root.getElementById(id);
  if (!(element instanceof kind)) throw new Error(`the page has no #${id}`);
  return element;
}

export function findDom(root: Document = document): Dom {
  const button = (id: string): HTMLButtonElement => find(root, id, HTMLButtonElement);
  return {
    bar: find(root, "bar", HTMLElement),
    frame: find(root, "frame", HTMLElement),
    world: find(root, "world", HTMLElement),
    picture: find(root, "picture", HTMLImageElement),
    paint: find(root, "paint", HTMLCanvasElement),
    ring: find(root, "ring", HTMLElement),
    status: find(root, "status", HTMLElement),
    sizing: find(root, "sizing", HTMLElement),
    size: find(root, "size", HTMLInputElement),
    brush: button("brush"),
    eraser: button("eraser"),
    move: button("move"),
    undo: button("undo"),
    redo: button("redo"),
    clear: button("clear"),
    zoomIn: button("zoom-in"),
    zoomOut: button("zoom-out"),
    expand: button("expand"),
    done: button("done"),
  };
}
