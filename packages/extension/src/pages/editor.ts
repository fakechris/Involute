import { ANNOTATION_COLOR, AnnotationModel, normalize, renderAnnotations, toImagePoint, type Shape, type Tool } from '../lib/annotations';

/**
 * The screenshot editor on a canvas (INV-1147): the canvas holds the image at
 * full resolution and CSS scales it to the panel; pointer positions map back
 * to screenshot pixels, so the export is full resolution whatever the panel's
 * width.
 */
export class ScreenshotEditor {
  model = new AnnotationModel();
  tool: Tool = 'rect';
  color = ANNOTATION_COLOR;
  private image: HTMLImageElement | null = null;
  private scale = 1;
  private draft: Shape | null = null;
  private start: { x: number; y: number } | null = null;
  private stroke: number[] = [];
  private note: { box: HTMLTextAreaElement; close: (keep: boolean) => void } | null = null;
  private closedNote = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onChange: () => void,
  ) {
    canvas.addEventListener('pointerdown', (event) => this.down(event));
    canvas.addEventListener('pointermove', (event) => this.move(event));
    canvas.addEventListener('pointerup', (event) => this.up(event));
    canvas.addEventListener('pointercancel', () => this.cancel());
    canvas.addEventListener('click', (event) => this.click(event));
  }

  get hasImage(): boolean {
    return Boolean(this.image);
  }

  /**
   * Show a screenshot. `commit` runs once it is decoded, in the same step as
   * the swap: what belongs to the new image (its markup, its page) changes with
   * it, and the old image is never drawn without the strokes that cover it.
   */
  async load(dataUrl: string, scale: number, commit?: () => void): Promise<void> {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    this.image = image;
    this.scale = scale > 0 ? scale : 1;
    this.canvas.width = image.naturalWidth;
    this.canvas.height = image.naturalHeight;
    this.canvas.hidden = false;
    commit?.();
    this.draw();
  }

  setModel(model: AnnotationModel): void {
    this.note?.close(false);
    this.model = model;
    this.draw();
  }

  undo(): void {
    if (this.model.undo()) this.changed();
  }

  redo(): void {
    if (this.model.redo()) this.changed();
  }

  private changed(): void {
    this.draw();
    this.onChange();
  }

  private point(event: MouseEvent) {
    const image = this.image!;
    return toImagePoint(event.clientX, event.clientY, this.canvas.getBoundingClientRect(), { width: image.naturalWidth, height: image.naturalHeight });
  }

  private down(event: PointerEvent): void {
    if (!this.image || event.button !== 0) return;
    // This press takes focus from an open note, which places it; it does not open another.
    this.closedNote = Boolean(this.note);
    if (this.tool === 'text') return;
    const at = this.point(event);
    this.canvas.setPointerCapture(event.pointerId);
    this.start = at;
    this.stroke = [at.x, at.y];
    this.draft = this.tool === 'cover' ? this.shapeTo(at) : null;
    this.draw();
  }

  private click(event: MouseEvent): void {
    if (this.tool !== 'text' || !this.image || this.closedNote) return;
    this.openNote(event);
  }

  /** A text box on the image where the person clicked. Enter or leaving it places the note, Esc drops it. */
  private openNote(event: MouseEvent): void {
    const at = this.point(event);
    const color = this.color;
    const wrap = this.canvas.parentElement!;
    const bounds = wrap.getBoundingClientRect();
    const box = document.createElement('textarea');
    box.className = 'note';
    box.rows = 2;
    box.maxLength = 300;
    box.placeholder = 'Type a note, then Enter';
    box.setAttribute('aria-label', 'Note text');
    box.style.color = color;
    wrap.append(box);
    box.style.left = `${Math.max(0, Math.min(event.clientX - bounds.left, bounds.width - box.offsetWidth))}px`;
    box.style.top = `${Math.max(0, Math.min(event.clientY - bounds.top, bounds.height - box.offsetHeight))}px`;
    const close = (keep: boolean) => {
      if (this.note?.box !== box) return;
      this.note = null; // before remove(): that fires blur
      const text = box.value.trim();
      box.remove();
      if (!keep || !text) return;
      this.model.add({ kind: 'text', x: at.x, y: at.y, text, color });
      this.changed();
    };
    this.note = { box, close };
    box.addEventListener('blur', () => close(true));
    box.addEventListener('keydown', (key) => {
      if (key.isComposing) return; // Enter and Esc belong to the input method
      if (key.key === 'Escape') close(false);
      else if (key.key === 'Enter' && !key.shiftKey) {
        key.preventDefault();
        close(true);
      }
    });
    box.focus();
  }

  /** Add the pointer's path to the stroke; points closer than a page pixel or two add nothing but size. */
  private extendStroke(event: PointerEvent): void {
    const events = event.getCoalescedEvents?.() ?? [];
    for (const step of events.length > 0 ? events : [event]) {
      const at = this.point(step);
      if (Math.hypot(at.x - this.stroke.at(-2)!, at.y - this.stroke.at(-1)!) >= 2 * this.scale) this.stroke.push(at.x, at.y);
    }
  }

  private shapeTo(at: { x: number; y: number }): Shape | null {
    if (!this.start) return null;
    const { color } = this;
    if (this.tool === 'pen') return { kind: 'pen', points: [...this.stroke], color };
    if (this.tool === 'cover') return { kind: 'cover', points: [...this.stroke] };
    if (this.tool === 'arrow') return { kind: 'arrow', x1: this.start.x, y1: this.start.y, x2: at.x, y2: at.y, color };
    if (this.tool === 'rect' || this.tool === 'blur') {
      return { kind: this.tool, ...(this.tool === 'rect' ? { color } : {}), x: this.start.x, y: this.start.y, width: at.x - this.start.x, height: at.y - this.start.y };
    }
    return null;
  }

  private move(event: PointerEvent): void {
    if (!this.start) return;
    this.extendStroke(event);
    this.draft = this.shapeTo(this.point(event));
    this.draw();
  }

  private up(event: PointerEvent): void {
    if (!this.start) return;
    this.extendStroke(event);
    const shape = this.shapeTo(this.point(event));
    this.start = null;
    this.draft = null;
    if (shape) this.model.add(shape);
    this.changed();
  }

  private cancel(): void {
    this.start = null;
    this.draft = null;
    this.draw();
  }

  /** The region as already painted on `source`: covered pixels are gone from it. */
  private pixelate(source: HTMLCanvasElement, region: { x: number; y: number; width: number; height: number }, block: number): HTMLCanvasElement | null {
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(region.width / block));
    small.height = Math.max(1, Math.round(region.height / block));
    const context = small.getContext('2d');
    if (!context) return null;
    context.imageSmoothingEnabled = true;
    context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, small.width, small.height);
    return small;
  }

  /** Draw onto any canvas of the image's size (the visible one, or an export). */
  private paint(target: HTMLCanvasElement, shapes: readonly Shape[]): void {
    const context = target.getContext('2d');
    if (!context || !this.image) return;
    context.clearRect(0, 0, target.width, target.height);
    // An Image that is not in the document reports its natural size as width/height.
    renderAnnotations(
      context,
      this.image,
      shapes,
      this.scale,
      (region, block) => this.pixelate(target, region, block),
    );
  }

  draw(): void {
    if (!this.image) return;
    const shapes = this.draft ? [...this.model.shapes, normalize(this.draft)] : this.model.shapes;
    this.paint(this.canvas, shapes);
  }

  /** The annotated screenshot as base64 PNG (no data: prefix), at full resolution. */
  exportPng(): string | null {
    if (!this.image) return null;
    const output = document.createElement('canvas');
    output.width = this.image.naturalWidth;
    output.height = this.image.naturalHeight;
    this.paint(output, this.model.shapes);
    return output.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }
}
