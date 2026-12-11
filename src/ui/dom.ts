/** The page's elements, found once and typed. */
export interface Dom {
  readonly app: HTMLElement;
  readonly title: HTMLElement;
  readonly rail: HTMLElement;
  readonly stage: HTMLElement;
  readonly frame: HTMLElement;
  readonly world: HTMLElement;
  readonly picture: HTMLImageElement;
  readonly paint: HTMLCanvasElement;
  readonly ants: HTMLCanvasElement;
  readonly ring: HTMLElement;
  readonly status: HTMLElement;
  readonly toolName: HTMLElement;
  readonly toolTip: HTMLElement;
  readonly preview: HTMLElement;
  readonly dot: HTMLElement;
  readonly sizing: HTMLElement;
  readonly size: HTMLInputElement;
  readonly sizeValue: HTMLElement;
  readonly regionsPanel: HTMLElement;
  readonly regions: HTMLElement;
  readonly addRegion: HTMLButtonElement;
  readonly viewPanel: HTMLElement;
  readonly overlayRow: HTMLElement;
  readonly overlay: HTMLInputElement;
  readonly overlayValue: HTMLElement;
  readonly referenceRow: HTMLElement;
  readonly reference: HTMLInputElement;
  readonly referenceValue: HTMLElement;
  readonly dimensions: HTMLElement;
  readonly coverage: HTMLElement;
  readonly undo: HTMLButtonElement;
  readonly redo: HTMLButtonElement;
  readonly clear: HTMLButtonElement;
  readonly invert: HTMLButtonElement;
  readonly compare: HTMLButtonElement;
  readonly zoomIn: HTMLButtonElement;
  readonly zoomOut: HTMLButtonElement;
  readonly zoomLevel: HTMLButtonElement;
  readonly zoomMenu: HTMLElement;
  readonly expand: HTMLButtonElement;
  readonly done: HTMLButtonElement;
  readonly give: HTMLElement;
  readonly given: HTMLImageElement;
  readonly choose: HTMLButtonElement;
  readonly file: HTMLInputElement;
}

function find<T extends HTMLElement>(root: Document, id: string, kind: new () => T): T {
  const element = root.getElementById(id);
  if (!(element instanceof kind)) throw new Error(`the page has no #${id}`);
  return element;
}

export function findDom(root: Document = document): Dom {
  const any = (id: string): HTMLElement => find(root, id, HTMLElement);
  const button = (id: string): HTMLButtonElement => find(root, id, HTMLButtonElement);
  const input = (id: string): HTMLInputElement => find(root, id, HTMLInputElement);
  return {
    app: any("app"),
    title: any("title"),
    rail: any("rail"),
    stage: any("stage"),
    frame: any("frame"),
    world: any("world"),
    picture: find(root, "picture", HTMLImageElement),
    paint: find(root, "paint", HTMLCanvasElement),
    ants: find(root, "ants", HTMLCanvasElement),
    ring: any("ring"),
    status: any("status"),
    toolName: any("tool-name"),
    toolTip: any("tool-tip"),
    preview: any("preview"),
    dot: any("dot"),
    sizing: any("sizing"),
    size: input("size"),
    sizeValue: any("size-value"),
    regionsPanel: any("regions-panel"),
    regions: any("regions"),
    addRegion: button("add-region"),
    viewPanel: any("view-panel"),
    overlayRow: any("overlay-row"),
    overlay: input("overlay"),
    overlayValue: any("overlay-value"),
    referenceRow: any("reference-row"),
    reference: input("reference"),
    referenceValue: any("reference-value"),
    dimensions: any("dimensions"),
    coverage: any("coverage"),
    undo: button("undo"),
    redo: button("redo"),
    clear: button("clear"),
    invert: button("invert"),
    compare: button("compare"),
    zoomIn: button("zoom-in"),
    zoomOut: button("zoom-out"),
    zoomLevel: button("zoom-level"),
    zoomMenu: any("zoom-menu"),
    expand: button("expand"),
    done: button("done"),
    give: any("give"),
    given: find(root, "given", HTMLImageElement),
    choose: button("choose"),
    file: input("file"),
  };
}
