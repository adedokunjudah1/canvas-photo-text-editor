import {
  ActiveSelection,
  Canvas,
  Canvas2dFilterBackend,
  Circle,
  Ellipse,
  FabricImage,
  FabricObject,
  Gradient,
  Group,
  IText,
  Line,
  Path,
  Pattern,
  PencilBrush,
  Point,
  Polygon,
  Polyline,
  Rect,
  Shadow,
  StaticCanvas,
  Triangle,
  filters,
  setFilterBackend,
} from 'fabric';
import { mixColor, parseColor, rgbToHex } from './color';
import {
  cornerNodes,
  createMeshCanvas,
  curveMidpoint,
  curvePathData,
  nodesFromPoints,
  smoothNodes,
  splitCurveSegment,
  traceImageData,
  transformNodes,
  warpCanvas,
  type CurveNode,
  type EnvelopePreset,
  type TraceOptions,
  type XY,
} from './vector-tools';
import { APP_VERSION } from './version';

export type { EnvelopePreset, TraceOptions };

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type ToolId =
  | 'select'
  | 'text'
  | 'pen'
  | 'node'
  | 'brush'
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'line'
  | 'star'
  | 'crop';
export type ShapeTool = 'rect' | 'ellipse' | 'triangle' | 'line' | 'star';

export const SHAPE_TOOLS: ShapeTool[] = ['rect', 'ellipse', 'triangle', 'line', 'star'];
export function isShapeTool(tool: ToolId): tool is ShapeTool {
  return (SHAPE_TOOLS as string[]).includes(tool);
}

export type FilterPreset =
  | 'none'
  | 'grayscale'
  | 'sepia'
  | 'vintage'
  | 'invert'
  | 'brownie'
  | 'vivid'
  | 'fade'
  | 'drama';

export interface FilterState {
  preset: FilterPreset;
  brightness: number;
  contrast: number;
  saturation: number;
  vibrance: number;
  hue: number;
  blur: number;
  pixelate: number;
}

export const DEFAULT_FILTERS: FilterState = {
  preset: 'none',
  brightness: 0,
  contrast: 0,
  saturation: 0,
  vibrance: 0,
  hue: 0,
  blur: 0,
  pixelate: 0,
};

export type ShadowPreset = 'none' | 'soft' | 'medium' | 'hard' | 'glow';

export interface Defaults {
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontFamily: string;
  fontSize: number;
}

export interface ActionBarState {
  mode: 'crop' | 'pen' | 'node';
  text: string;
  applyLabel: string;
}

export interface CurveInfo {
  isCurve: boolean;
  editing: boolean;
  closed: boolean;
  nodes: number;
  selectedNode: number;
}

export interface ColorTarget {
  hex: string;
  target: 'fill' | 'stroke' | 'default';
  label: string;
}

export interface MeshFillState {
  rows: number;
  cols: number;
  colors: string[];
}

export interface BlendInfo {
  steps: number;
  from: string;
  to: string;
}

interface HistoryEntry {
  json: string;
  width: number;
  height: number;
}

interface NodeEditState {
  path: Path;
  nodes: CurveNode[];
  closed: boolean;
  selected: number;
  drag: { kind: 'anchor' | 'in' | 'out'; index: number } | null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function starPoints(spikes = 5, outer = 50, inner = 20): XY[] {
  const pts: XY[] = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI * i) / spikes - Math.PI / 2;
    pts.push({ x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius });
  }
  return pts;
}

function getFilterState(img: FabricImage): FilterState {
  return { ...DEFAULT_FILTERS, ...((img as any).filterState ?? {}) };
}

function isCurvePath(obj: FabricObject | null): obj is Path {
  return !!obj && obj instanceof Path;
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

export class Editor {
  readonly canvas: Canvas;
  private readonly wrap: HTMLElement;

  tool: ToolId = 'select';
  zoom = 1;
  baseScale = 1;
  snap = true;
  exportScale = 1;
  defaults: Defaults = {
    fill: '#3b82f6',
    stroke: '#111827',
    strokeWidth: 0,
    fontFamily: "'Inter', system-ui, Arial, sans-serif",
    fontSize: 48,
  };

  onChange: () => void = () => {};
  onStatus: (message: string) => void = () => {};
  onToolChange: (tool: ToolId) => void = () => {};
  onActionBar: (state: ActionBarState | null) => void = () => {};
  onZoom: (zoom: number) => void = () => {};

  private restoring = false;
  private historyPaused = false;
  private history: HistoryEntry[] = [];
  private historyIndex = -1;
  private historyTimer: number | undefined;

  private counters = { shape: 0, text: 0, image: 0, path: 0 };
  private drawing: { start: XY; shape: FabricObject; kind: ShapeTool } | null = null;
  private cropRect: Rect | null = null;
  private cropStart: XY | null = null;
  private penPoints: XY[] = [];
  private penPreview: Polyline | null = null;
  private penListening = false;
  private nodeEdit: NodeEditState | null = null;

  constructor(canvasEl: HTMLCanvasElement, wrap: HTMLElement) {
    this.wrap = wrap;
    setFilterBackend(new Canvas2dFilterBackend());
    FabricObject.customProperties = [
      'filterState',
      'layerName',
      'locked',
      'curveNodes',
      'curveClosed',
      'meshFill',
      'blendInfo',
      'traceInfo',
      'envelopeInfo',
    ];

    this.canvas = new Canvas(canvasEl, {
      width: 1080,
      height: 1080,
      backgroundColor: '#ffffff',
      preserveObjectStacking: true,
      selectionColor: 'rgba(91,140,255,0.12)',
      selectionBorderColor: '#5b8cff',
      selectionLineWidth: 1,
    });
    (this.canvas as any).freeDrawingBrush = new PencilBrush(this.canvas);
    this.bindEvents();
    this.pushHistory();
  }

  /* ----------------------------- events --------------------------- */

  private bindEvents() {
    const c = this.canvas;
    c.on('selection:created', () => this.onChange());
    c.on('selection:updated', () => this.onChange());
    c.on('selection:cleared', () => this.onChange());
    c.on('object:added', () => this.queueHistory());
    c.on('object:removed', () => this.queueHistory());
    c.on('object:modified', () => {
      this.queueHistory();
      this.onChange();
    });
    c.on('text:changed', () => {
      this.queueHistory();
      this.onChange();
    });
    c.on('text:editing:exited', () => {
      this.queueHistory();
      this.onChange();
    });
    c.on('path:created', (opt: any) => this.handlePathCreated(opt.path as Path));
    c.on('object:moving', (opt: any) => this.snapMove(opt.target as FabricObject | undefined));
    c.on('mouse:down', (opt: any) => this.onMouseDown(opt));
    c.on('mouse:move', (opt: any) => this.onMouseMove(opt));
    c.on('mouse:up', (opt: any) => this.onMouseUp(opt));
    c.on('mouse:wheel', (opt: any) => {
      const e = opt.e as WheelEvent;
      e.preventDefault();
      e.stopPropagation();
      if (!e.deltaY) return;
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0015));
    });
    if (!this.penListening) {
      this.penListening = true;
      c.upperCanvasEl.addEventListener('dblclick', (event: MouseEvent) => {
        if (this.tool === 'pen') {
          this.finishPen();
          return;
        }
        if (this.tool === 'node' && this.nodeEdit) {
          const p = this.canvas.getScenePoint(event as any);
          this.nodeDoubleClick({ x: p.x, y: p.y });
        }
      });
    }
  }

  /* ---------------------------- history --------------------------- */

  private withoutTemps<T>(fn: () => T): T {
    const temps = this.canvas.getObjects().filter((o) => (o as any).__temp);
    if (!temps.length) return fn();
    const wasPaused = this.historyPaused;
    this.historyPaused = true;
    temps.forEach((o) => this.canvas.remove(o));
    try {
      return fn();
    } finally {
      temps.forEach((o) => this.canvas.add(o));
      this.historyPaused = wasPaused;
      this.canvas.requestRenderAll();
    }
  }

  private queueHistory() {
    if (this.restoring || this.historyPaused) return;
    window.clearTimeout(this.historyTimer);
    this.historyTimer = window.setTimeout(() => this.pushHistory(), 220);
  }

  pushHistory() {
    if (this.restoring || this.historyPaused) return;
    const json = this.withoutTemps(() => JSON.stringify(this.canvas.toJSON()));
    const current = this.history[this.historyIndex];
    if (
      current &&
      current.json === json &&
      current.width === this.canvas.width &&
      current.height === this.canvas.height
    ) {
      return;
    }
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({ json, width: this.canvas.width, height: this.canvas.height });
    if (this.history.length > 30) this.history.shift();
    this.historyIndex = this.history.length - 1;
    this.onChange();
  }

  get canUndo() {
    return this.historyIndex > 0;
  }

  get canRedo() {
    return this.historyIndex < this.history.length - 1;
  }

  private async restore(entry: HistoryEntry) {
    this.restoring = true;
    try {
      this.clearNodeEdit();
      this.cancelPen();
      this.clearCrop();
      this.drawing = null;
      this.canvas.setDimensions({ width: entry.width, height: entry.height });
      await this.canvas.loadFromJSON(entry.json);
      this.canvas.getObjects().forEach((obj) => {
        if (obj instanceof FabricImage && (obj as any).filterState) this.applyFilters(obj);
      });
      this.setTool(this.tool === 'node' ? 'node' : this.tool, { quiet: true });
      this.canvas.requestRenderAll();
      this.fit();
    } finally {
      this.restoring = false;
    }
    this.onChange();
  }

  async undo() {
    if (!this.canUndo) return;
    window.clearTimeout(this.historyTimer);
    this.historyIndex -= 1;
    await this.restore(this.history[this.historyIndex]);
    this.onStatus('Undo');
  }

  async redo() {
    if (!this.canRedo) return;
    window.clearTimeout(this.historyTimer);
    this.historyIndex += 1;
    await this.restore(this.history[this.historyIndex]);
    this.onStatus('Redo');
  }

  /* --------------------------- selection -------------------------- */

  getSelection(): FabricObject[] {
    return this.canvas.getActiveObjects().filter((o) => !(o as any).__temp);
  }

  single(): FabricObject | null {
    const objs = this.getSelection();
    return objs.length === 1 ? objs[0] : null;
  }

  singleText(): IText | null {
    const obj = this.single();
    return obj instanceof IText ? obj : null;
  }

  singleImage(): FabricImage | null {
    const obj = this.single();
    return obj instanceof FabricImage ? obj : null;
  }

  private modifySelection(fn: (obj: FabricObject) => void, history = true) {
    const objs = this.getSelection();
    if (!objs.length) return false;
    const active = this.canvas.getActiveObject();
    const multi = active instanceof ActiveSelection && objs.length > 1;
    if (multi) this.canvas.discardActiveObject();
    objs.forEach(fn);
    if (multi) {
      const alive = objs.filter((o) => this.canvas.getObjects().includes(o));
      if (alive.length > 1) {
        this.canvas.setActiveObject(new ActiveSelection(alive, { canvas: this.canvas } as any));
      }
    }
    this.canvas.requestRenderAll();
    if (history) this.queueHistory();
    this.onChange();
    return true;
  }

  selectObject(obj: FabricObject) {
    if ((obj as any).locked || obj.visible === false) return;
    if (this.tool !== 'select') this.setTool('select');
    this.canvas.discardActiveObject();
    this.canvas.setActiveObject(obj);
    this.canvas.requestRenderAll();
    this.onChange();
  }

  selectAll() {
    const objs = this.canvas
      .getObjects()
      .filter((o) => !(o as any).__temp && o.visible !== false && !(o as any).locked && o.selectable);
    if (!objs.length) return;
    if (this.tool !== 'select') this.setTool('select');
    this.canvas.discardActiveObject();
    if (objs.length === 1) this.canvas.setActiveObject(objs[0]);
    else this.canvas.setActiveObject(new ActiveSelection(objs, { canvas: this.canvas } as any));
    this.canvas.requestRenderAll();
    this.onChange();
  }

  deselect() {
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.onChange();
  }

  /* ----------------------------- tools ---------------------------- */

  setTool(next: ToolId, opts: { quiet?: boolean } = {}) {
    if (this.tool !== next) {
      if (this.tool === 'pen') this.cancelPen();
      if (this.tool === 'crop') this.clearCrop();
      if (this.tool === 'node') this.clearNodeEdit();
      this.drawing = null;
    }
    this.tool = next;
    this.canvas.selection = next === 'select';
    this.canvas.isDrawingMode = next === 'brush';
    const interactive = next === 'select' || next === 'text';
    this.canvas.getObjects().forEach((o) => {
      if ((o as any).__temp || (o as any).__drawing || (o as any).__nodeControl) return;
      this.applyInteraction(o, interactive);
    });
    if (next === 'brush') {
      const brush = (this.canvas as any).freeDrawingBrush as PencilBrush | undefined;
      if (brush) {
        brush.color = this.defaults.stroke || '#111827';
        brush.width = Math.max(2, this.defaults.strokeWidth || 4);
      }
    }
    if (next === 'crop') {
      this.onActionBar({ mode: 'crop', text: 'Drag a box on the canvas, then press Apply crop.', applyLabel: 'Apply crop' });
    } else if (next === 'pen') {
      this.onActionBar({
        mode: 'pen',
        text: 'Tap to add curve points. Double-click, press Enter or Finish to end the curve.',
        applyLabel: 'Finish curve',
      });
    } else if (next === 'node') {
      if (!this.nodeEdit) {
        const target = this.single();
        if (isCurvePath(target)) this.beginNodeEdit(target);
      }
      const hasCurve = !!this.nodeEdit;
      if (!opts.quiet) {
        this.onStatus(
          hasCurve ? 'Edit nodes: drag a node or handle. Tap + to add a node.' : 'Select a curve in Select mode, then press Nodes. You can also click a curve here.',
        );
      }
      this.onActionBar({
        mode: 'node',
        text: hasCurve
          ? 'Drag nodes or handles. Tap + to add a node. Double-click a node to delete it.'
          : 'Click a curve to edit its nodes, then press Done.',
        applyLabel: 'Done',
      });
    } else {
      this.onActionBar(null);
    }
    if (!opts.quiet) this.onToolChange(next);
    this.canvas.requestRenderAll();
    this.onChange();
  }

  private applyInteraction(obj: FabricObject, interactive: boolean) {
    const locked = !!(obj as any).locked;
    const visible = obj.visible !== false;
    const can = interactive && visible && !locked;
    obj.selectable = can;
    obj.evented = can;
  }

  private applyFlags(obj: FabricObject) {
    this.applyInteraction(obj, this.tool === 'select' || this.tool === 'text');
    obj.setCoords();
  }

  private setDefaultsInternal(patch: Partial<Defaults>) {
    this.defaults = { ...this.defaults, ...patch };
    if (this.tool === 'brush') {
      const brush = (this.canvas as any).freeDrawingBrush as PencilBrush | undefined;
      if (brush) {
        brush.color = this.defaults.stroke || '#111827';
        brush.width = Math.max(2, this.defaults.strokeWidth || 4);
      }
    }
  }

  /* --------------------------- mouse/tools ------------------------ */

  private scenePoint(e: Event): XY {
    const p = this.canvas.getScenePoint(e as any);
    return { x: p.x, y: p.y };
  }

  private onMouseDown(opt: any) {
    if (this.restoring) return;
    const p = this.scenePoint(opt.e);
    if (this.tool === 'node') {
      this.nodeMouseDown(p);
    } else if (this.tool === 'crop') {
      this.startCrop(p);
    } else if (this.tool === 'pen') {
      this.addPenPoint(p);
    } else if (this.tool === 'text') {
      this.addTextAt(p.x, p.y);
    } else if (isShapeTool(this.tool)) {
      if (this.drawing) return;
      const shape = this.createShape(this.tool, p.x, p.y);
      (shape as any).__drawing = true;
      this.historyPaused = true;
      this.canvas.add(shape);
      this.historyPaused = false;
      this.drawing = { start: p, shape, kind: this.tool };
      this.canvas.requestRenderAll();
    }
  }

  private onMouseMove(opt: any) {
    const p = this.scenePoint(opt.e);
    if (this.tool === 'node') {
      this.nodeMouseMove(p);
      return;
    }
    if (this.drawing) {
      this.updateShapeDrag(p);
      return;
    }
    if (this.tool === 'crop' && this.cropStart && this.cropRect) {
      const x = clamp(p.x, 0, this.canvas.width);
      const y = clamp(p.y, 0, this.canvas.height);
      this.cropRect.set({
        left: Math.min(x, this.cropStart.x),
        top: Math.min(y, this.cropStart.y),
        width: Math.abs(x - this.cropStart.x),
        height: Math.abs(y - this.cropStart.y),
      });
      this.cropRect.setCoords();
      this.canvas.requestRenderAll();
    }
  }

  private onMouseUp(opt: any) {
    if (this.tool === 'node') {
      this.nodeMouseUp();
      return;
    }
    if (!this.drawing) return;
    const p = this.scenePoint(opt.e);
    this.finishShapeDrag(p);
  }

  private createShape(kind: ShapeTool, x: number, y: number): FabricObject {
    const fill = this.defaults.fill || '#3b82f6';
    const strokeWidth = Math.max(0, this.defaults.strokeWidth || 0);
    const stroke = this.defaults.stroke || '#111827';
    const base = {
      left: x,
      top: y,
      originX: 'left' as const,
      originY: 'top' as const,
      selectable: false,
      evented: false,
    };
    switch (kind) {
      case 'rect':
        return new Rect({ ...base, width: 1, height: 1, rx: 0, ry: 0, fill, stroke: strokeWidth ? stroke : '', strokeWidth });
      case 'ellipse':
        return new Ellipse({ ...base, rx: 0.5, ry: 0.5, fill, stroke: strokeWidth ? stroke : '', strokeWidth });
      case 'triangle':
        return new Triangle({ ...base, width: 1, height: 1, fill, stroke: strokeWidth ? stroke : '', strokeWidth });
      case 'line':
        return new Line([x, y, x + 1, y + 1], {
          stroke,
          strokeWidth: Math.max(2, strokeWidth || 3),
          strokeLineCap: 'round',
          selectable: false,
          evented: false,
        });
      case 'star':
        return new Polygon(starPoints(), {
          ...base,
          fill,
          stroke: strokeWidth ? stroke : '',
          strokeWidth,
        });
    }
  }

  private updateShapeDrag(p: XY) {
    if (!this.drawing) return;
    const { start, shape, kind } = this.drawing;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const x = clamp(p.x, 0, cw);
    const y = clamp(p.y, 0, ch);
    if (kind === 'line') {
      this.historyPaused = true;
      this.canvas.remove(shape);
      const line = new Line([start.x, start.y, x, y], {
        stroke: this.defaults.stroke || '#111827',
        strokeWidth: Math.max(2, this.defaults.strokeWidth || 3),
        strokeLineCap: 'round',
        selectable: false,
        evented: false,
      });
      (line as any).__drawing = true;
      this.canvas.add(line);
      this.historyPaused = false;
      this.drawing.shape = line;
      this.canvas.requestRenderAll();
      return;
    }
    const left = Math.min(start.x, x);
    const top = Math.min(start.y, y);
    const w = Math.max(1, Math.abs(x - start.x));
    const h = Math.max(1, Math.abs(y - start.y));
    if (kind === 'rect') shape.set({ left, top, width: w, height: h });
    else if (kind === 'ellipse') shape.set({ left, top, rx: w / 2, ry: h / 2 });
    else if (kind === 'triangle') shape.set({ left, top, width: w, height: h });
    else if (kind === 'star') shape.set({ left, top, scaleX: w / 100, scaleY: h / 100 });
    shape.setCoords();
    this.canvas.requestRenderAll();
  }

  private finishShapeDrag(p: XY) {
    if (!this.drawing) return;
    const { start, shape, kind } = this.drawing;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const x = clamp(p.x, 0, cw);
    const y = clamp(p.y, 0, ch);
    const dx = Math.abs(x - start.x);
    const dy = Math.abs(y - start.y);
    const tap = kind === 'line' ? Math.hypot(dx, dy) < 14 : dx < 10 || dy < 10;

    if (tap) {
      if (kind === 'line') {
        this.updateShapeDrag({ x: clamp(start.x + 180, 0, cw), y: clamp(start.y + 90, 0, ch) });
      } else {
        const w = 180;
        const h = 130;
        const left = clamp(start.x - w / 2, 0, Math.max(0, cw - w));
        const top = clamp(start.y - h / 2, 0, Math.max(0, ch - h));
        if (kind === 'rect') shape.set({ left, top, width: w, height: h });
        else if (kind === 'ellipse') shape.set({ left, top, rx: w / 2, ry: h / 2 });
        else if (kind === 'triangle') shape.set({ left, top, width: w, height: h });
        else if (kind === 'star') shape.set({ left, top, scaleX: w / 100, scaleY: h / 100 });
      }
    }

    const finalShape = this.drawing.shape;
    this.drawing = null;
    delete (finalShape as any).__drawing;
    const names: Record<ShapeTool, string> = {
      rect: 'Rectangle',
      ellipse: 'Ellipse',
      triangle: 'Triangle',
      line: 'Line',
      star: 'Star',
    };
    (finalShape as any).layerName = `${names[kind]} ${++this.counters.shape}`;
    (finalShape as any).locked = false;
    this.setTool('select');
    this.canvas.setActiveObject(finalShape);
    finalShape.setCoords();
    this.pushHistory();
    this.onChange();
    this.onStatus(`${names[kind]} added. Drag the handles to resize it.`);
  }

  /* ----------------------------- pen ------------------------------ */

  private penHint() {
    this.onActionBar({
      mode: 'pen',
      text: `${this.penPoints.length} point${this.penPoints.length === 1 ? '' : 's'}. Double-click, press Enter or Finish to end the curve.`,
      applyLabel: 'Finish curve',
    });
  }

  private addPenPoint(p: XY) {
    const last = this.penPoints[this.penPoints.length - 1];
    if (last && Math.hypot(last.x - p.x, last.y - p.y) < 8) return;
    const pt = { x: clamp(p.x, 0, this.canvas.width), y: clamp(p.y, 0, this.canvas.height) };
    this.penPoints.push(pt);
    this.updatePenPreview();
    this.penHint();
  }

  private updatePenPreview() {
    this.historyPaused = true;
    if (this.penPreview) this.canvas.remove(this.penPreview);
    this.penPreview = null;
    if (this.penPoints.length) {
      const preview = new Polyline(this.penPoints, {
        fill: '',
        stroke: '#5b8cff',
        strokeWidth: 2,
        strokeDashArray: [6, 4],
        selectable: false,
        evented: false,
        excludeFromExport: true,
      });
      (preview as any).__temp = true;
      this.penPreview = preview;
      this.canvas.add(preview);
    }
    this.historyPaused = false;
    this.canvas.requestRenderAll();
  }

  cancelPen() {
    this.penPoints = [];
    this.historyPaused = true;
    if (this.penPreview) this.canvas.remove(this.penPreview);
    this.penPreview = null;
    this.historyPaused = false;
    if (this.tool === 'pen') this.onActionBar(null);
    this.canvas.requestRenderAll();
  }

  /** Finish the pen curve. The path stores editable Bezier nodes. */
  finishPen() {
    if (this.tool !== 'pen') return;
    if (this.penPoints.length < 2) {
      this.cancelPen();
      if (this.tool === 'pen') this.setTool('select');
      return;
    }
    const points = [...this.penPoints];
    this.penPoints = [];
    this.historyPaused = true;
    if (this.penPreview) this.canvas.remove(this.penPreview);
    this.penPreview = null;
    this.historyPaused = false;
    const nodes = nodesFromPoints(points, false);
    const strokeWidth = Math.max(2, this.defaults.strokeWidth || 3);
    const path = new Path(curvePathData(nodes, false), {
      fill: '',
      stroke: this.defaults.stroke || '#111827',
      strokeWidth,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      selectable: false,
      evented: false,
      objectCaching: false,
    });
    (path as any).layerName = `Curve ${++this.counters.path}`;
    (path as any).locked = false;
    (path as any).curveNodes = nodes;
    (path as any).curveClosed = false;
    this.setTool('select');
    this.canvas.add(path);
    this.applyFlags(path);
    this.canvas.setActiveObject(path);
    path.setCoords();
    this.pushHistory();
    this.onChange();
    this.onStatus('Curve added. Press Nodes, or use the Vector tab, to edit its points.');
  }

  private handlePathCreated(path: Path) {
    (path as any).layerName = `Path ${++this.counters.path}`;
    (path as any).locked = false;
    path.set({
      stroke: path.stroke || this.defaults.stroke || '#111827',
      strokeWidth: path.strokeWidth || Math.max(2, this.defaults.strokeWidth || 4),
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
    });
    this.setTool('select');
    this.applyFlags(path);
    this.canvas.setActiveObject(path);
    path.setCoords();
    this.pushHistory();
    this.onChange();
    this.onStatus('Freehand stroke added. Press Nodes to edit its curve points.');
  }

  cancelToolAction() {
    if (this.tool === 'node') {
      this.finishNodeEdit();
    } else if (this.tool === 'pen') {
      this.cancelPen();
      this.setTool('select');
    } else if (this.tool === 'crop') {
      this.setTool('select');
    }
  }

  /* ------------------------- curves / nodes ----------------------- */

  private findPathAt(p: XY): Path | null {
    const point = new Point(p.x, p.y);
    const objs = this.canvas.getObjects().slice().reverse();
    for (const obj of objs) {
      if (!(obj instanceof Path) || (obj as any).__temp || (obj as any).__nodeControl) continue;
      if (obj.visible === false || (obj as any).locked) continue;
      if (obj.containsPoint(point)) return obj;
    }
    return null;
  }

  /** Read anchors and handles from any Fabric path (SVG, brush, or old project). */
  private nodesFromFabricPath(path: Path): { nodes: CurveNode[]; closed: boolean } {
    const cmds = (path.path ?? []) as any[];
    const nodes: CurveNode[] = [];
    let closed = false;
    let cx = 0;
    let cy = 0;
    const pushNode = (x: number, y: number, inX = x, inY = y, outX = x, outY = y) => {
      const node: CurveNode = { x, y, inX, inY, outX, outY };
      nodes.push(node);
      return node;
    };
    for (const cmd of cmds) {
      const op = cmd[0];
      if (op === 'M') {
        cx = cmd[1];
        cy = cmd[2];
        const last = nodes[nodes.length - 1];
        if (!last || Math.hypot(last.x - cx, last.y - cy) > 0.01) pushNode(cx, cy);
      } else if (op === 'L') {
        cx = cmd[1];
        cy = cmd[2];
        pushNode(cx, cy);
      } else if (op === 'C') {
        const last = nodes[nodes.length - 1];
        if (last) {
          last.outX = cmd[1];
          last.outY = cmd[2];
        }
        cx = cmd[5];
        cy = cmd[6];
        pushNode(cx, cy, cmd[3], cmd[4], cx, cy);
      } else if (op === 'Q') {
        const qx = cmd[1];
        const qy = cmd[2];
        const ex = cmd[3];
        const ey = cmd[4];
        const last = nodes[nodes.length - 1];
        if (last) {
          last.outX = cx + ((qx - cx) * 2) / 3;
          last.outY = cy + ((qy - cy) * 2) / 3;
        }
        pushNode(ex, ey, ex + ((qx - ex) * 2) / 3, ey + ((qy - ey) * 2) / 3, ex, ey);
        cx = ex;
        cy = ey;
      } else if (op === 'Z') {
        closed = true;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (first && last && nodes.length > 1 && Math.hypot(last.x - first.x, last.y - first.y) < 0.01) {
          first.inX = last.inX;
          first.inY = last.inY;
          nodes.pop();
        }
      }
    }
    if (nodes.length < 2) {
      const left = path.left ?? 0;
      const top = path.top ?? 0;
      const w = path.width || 40;
      const h = path.height || 40;
      return {
        closed: true,
        nodes: [
          { x: left - w / 2, y: top - h / 2, inX: left - w / 2, inY: top - h / 2, outX: left - w / 2, outY: top - h / 2 },
          { x: left + w / 2, y: top - h / 2, inX: left + w / 2, inY: top - h / 2, outX: left + w / 2, outY: top - h / 2 },
          { x: left + w / 2, y: top + h / 2, inX: left + w / 2, inY: top + h / 2, outX: left + w / 2, outY: top + h / 2 },
          { x: left - w / 2, y: top + h / 2, inX: left - w / 2, inY: top + h / 2, outX: left - w / 2, outY: top + h / 2 },
        ],
      };
    }
    return { nodes, closed: closed && nodes.length >= 3 };
  }

  private beginNodeEdit(path: Path) {
    let nodes: CurveNode[] | undefined = Array.isArray((path as any).curveNodes)
      ? ((path as any).curveNodes as CurveNode[]).map((n) => ({ ...n }))
      : undefined;
    let closed = !!(path as any).curveClosed;
    if (!nodes || nodes.length < 2) {
      const extracted = this.nodesFromFabricPath(path);
      nodes = extracted.nodes;
      closed = extracted.closed;
    } else {
      // Saved nodes live in the path command space. Move them to path-local space,
      // then apply the object transform so rotation and scale are baked into the nodes.
      const off = path.pathOffset ?? new Point(0, 0);
      const localNodes = nodes.map((n) => ({
        ...n,
        x: n.x - off.x,
        y: n.y - off.y,
        inX: n.inX - off.x,
        inY: n.inY - off.y,
        outX: n.outX - off.x,
        outY: n.outY - off.y,
      }));
      nodes = transformNodes(localNodes, path.calcTransformMatrix() as [number, number, number, number, number, number]);
    }
    if (closed && nodes.length < 3) closed = false;

    const fresh = new Path(curvePathData(nodes, closed), {
      fill: path.fill,
      stroke: path.stroke,
      strokeWidth: path.strokeWidth,
      strokeLineCap: path.strokeLineCap,
      strokeLineJoin: path.strokeLineJoin,
      strokeDashArray: path.strokeDashArray,
      strokeUniform: path.strokeUniform,
      opacity: path.opacity,
      shadow: path.shadow,
      globalCompositeOperation: path.globalCompositeOperation,
      selectable: false,
      evented: false,
      objectCaching: false,
    } as any);
    (fresh as any).layerName = (path as any).layerName || `Curve ${++this.counters.path}`;
    (fresh as any).locked = false;
    (fresh as any).curveNodes = nodes;
    (fresh as any).curveClosed = closed;

    const index = this.canvas.getObjects().indexOf(path);
    const active = this.canvas.getActiveObjects();
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    this.canvas.remove(path);
    if (index >= 0) this.canvas.insertAt(index, fresh);
    else this.canvas.add(fresh);
    this.historyPaused = false;
    this.applyInteraction(fresh, false);
    this.nodeEdit = { path: fresh, nodes: nodes.map((n) => ({ ...n })), closed, selected: -1, drag: null };
    this.renderNodeControls();
    this.canvas.requestRenderAll();
    this.onChange();
    if (active.includes(path)) this.onStatus('Nodes are shown. Drag a node or handle. Tap + to add a node.');
  }

  /** Public entry for the "Edit nodes" buttons. */
  editNodes(path?: Path) {
    if (path) this.selectObject(path);
    if (this.tool !== 'node') {
      this.setTool('node');
      return;
    }
    if (!this.nodeEdit) {
      const target = this.single();
      if (isCurvePath(target)) this.beginNodeEdit(target);
      else this.onStatus('Select a curve first, then press Nodes.');
    }
  }

  private clearNodeControls() {
    const controls = this.canvas.getObjects().filter((o) => (o as any).__nodeControl);
    if (!controls.length) return;
    const wasPaused = this.historyPaused;
    this.historyPaused = true;
    this.canvas.remove(...controls);
    this.historyPaused = wasPaused;
  }

  private clearNodeEdit() {
    this.clearNodeControls();
    this.nodeEdit = null;
  }

  private renderNodeControls() {
    if (!this.nodeEdit) return;
    const e = this.nodeEdit;
    const scale = Math.max(0.05, this.baseScale * this.zoom);
    const r = 7.5 / scale;
    const hr = 5.5 / scale;
    const wasPaused = this.historyPaused;
    this.historyPaused = true;
    this.clearNodeControls();
    const add = (obj: FabricObject) => {
      (obj as any).__temp = true;
      (obj as any).__nodeControl = true;
      (obj as any).excludeFromExport = true;
      obj.set({ selectable: false, evented: false, objectCaching: false });
      this.canvas.add(obj);
    };
    const sel = e.selected >= 0 ? e.nodes[e.selected] : null;
    if (sel) {
      const handles: { x: number; y: number }[] = [
        { x: sel.inX, y: sel.inY },
        { x: sel.outX, y: sel.outY },
      ];
      handles.forEach((h) => {
        if (Math.hypot(h.x - sel.x, h.y - sel.y) < 0.5) return;
        add(
          new Line([sel.x, sel.y, h.x, h.y], {
            stroke: '#5b8cff',
            strokeWidth: 1.5 / scale,
            selectable: false,
            evented: false,
          }),
        );
        add(
          new Circle({
            left: h.x,
            top: h.y,
            originX: 'center',
            originY: 'center',
            radius: hr,
            fill: '#ffffff',
            stroke: '#5b8cff',
            strokeWidth: 1.6 / scale,
          }),
        );
      });
    }
    const segments = e.closed ? e.nodes.length : e.nodes.length - 1;
    for (let i = 0; i < segments; i += 1) {
      const mid = curveMidpoint(e.nodes, e.closed, i);
      add(
        new Circle({
          left: mid.x,
          top: mid.y,
          originX: 'center',
          originY: 'center',
          radius: r * 0.6,
          fill: 'rgba(91,140,255,0.28)',
          stroke: '#9db8ff',
          strokeWidth: 1.2 / scale,
        }),
      );
    }
    e.nodes.forEach((node, i) => {
      const active = i === e.selected;
      add(
        new Circle({
          left: node.x,
          top: node.y,
          originX: 'center',
          originY: 'center',
          radius: active ? r * 1.2 : r,
          fill: active ? '#5b8cff' : '#ffffff',
          stroke: '#5b8cff',
          strokeWidth: 1.8 / scale,
        }),
      );
    });
    this.historyPaused = wasPaused;
    this.canvas.requestRenderAll();
  }

  private updateNodePath() {
    if (!this.nodeEdit) return;
    const e = this.nodeEdit;
    const path = e.path;
    (path as any).curveNodes = e.nodes.map((n) => ({ ...n }));
    (path as any).curveClosed = e.closed;
    (path as any)._setPath(curvePathData(e.nodes, e.closed), false);
    path.set({
      left: path.pathOffset.x,
      top: path.pathOffset.y,
      originX: 'center',
      originY: 'center',
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      skewX: 0,
      skewY: 0,
    });
    path.setCoords();
    this.canvas.requestRenderAll();
  }

  private nodeThreshold() {
    return 12 / Math.max(0.05, this.baseScale * this.zoom);
  }

  private nodeMouseDown(p: XY) {
    if (!this.nodeEdit) {
      const found = this.findPathAt(p);
      if (found) this.beginNodeEdit(found);
      return;
    }
    const e = this.nodeEdit;
    const th = this.nodeThreshold();
    if (e.selected >= 0) {
      const sel = e.nodes[e.selected];
      if (Math.hypot(p.x - sel.inX, p.y - sel.inY) <= th) {
        e.drag = { kind: 'in', index: e.selected };
        return;
      }
      if (Math.hypot(p.x - sel.outX, p.y - sel.outY) <= th) {
        e.drag = { kind: 'out', index: e.selected };
        return;
      }
    }
    let best = -1;
    let bestDist = th;
    e.nodes.forEach((node, i) => {
      const d = Math.hypot(p.x - node.x, p.y - node.y);
      if (d <= bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best >= 0) {
      e.selected = best;
      e.drag = { kind: 'anchor', index: best };
      this.renderNodeControls();
      return;
    }
    const segments = e.closed ? e.nodes.length : e.nodes.length - 1;
    const midTh = th * 0.92;
    for (let i = 0; i < segments; i += 1) {
      const mid = curveMidpoint(e.nodes, e.closed, i);
      if (Math.hypot(p.x - mid.x, p.y - mid.y) <= midTh) {
        const res = splitCurveSegment(e.nodes, e.closed, i);
        e.nodes = res.nodes;
        e.selected = res.index;
        e.drag = { kind: 'anchor', index: res.index };
        this.updateNodePath();
        this.renderNodeControls();
        this.onChange();
        return;
      }
    }
    e.selected = -1;
    e.drag = null;
    this.renderNodeControls();
  }

  private nodeMouseMove(p: XY) {
    const e = this.nodeEdit;
    if (!e || !e.drag) return;
    const node = e.nodes[e.drag.index];
    if (!node) return;
    const x = clamp(p.x, 0, this.canvas.width);
    const y = clamp(p.y, 0, this.canvas.height);
    if (e.drag.kind === 'anchor') {
      const dx = x - node.x;
      const dy = y - node.y;
      node.x = x;
      node.y = y;
      node.inX += dx;
      node.inY += dy;
      node.outX += dx;
      node.outY += dy;
    } else if (e.drag.kind === 'in') {
      node.inX = x;
      node.inY = y;
    } else {
      node.outX = x;
      node.outY = y;
    }
    this.updateNodePath();
    this.renderNodeControls();
  }

  private nodeMouseUp() {
    const e = this.nodeEdit;
    if (!e || !e.drag) return;
    e.drag = null;
    this.pushHistory();
    this.onChange();
    this.onStatus(`Curve: ${e.nodes.length} nodes${e.closed ? ', closed' : ', open'}.`);
  }

  private nodeDoubleClick(p: XY) {
    const e = this.nodeEdit;
    if (!e) return;
    const th = this.nodeThreshold() * 0.95;
    let best = -1;
    let bestDist = th;
    e.nodes.forEach((node, i) => {
      const d = Math.hypot(p.x - node.x, p.y - node.y);
      if (d <= bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best >= 0) {
      e.selected = best;
      this.deleteSelectedNode();
    }
  }

  deleteSelectedNode(): boolean {
    const e = this.nodeEdit;
    if (!e) {
      this.onStatus('Press Nodes and tap a node first.');
      return false;
    }
    if (e.selected < 0) {
      this.onStatus('Tap a node first, then press Delete node.');
      return false;
    }
    const min = e.closed ? 3 : 2;
    if (e.nodes.length <= min) {
      this.onStatus(`A curve needs at least ${min} nodes.`);
      return false;
    }
    e.nodes.splice(e.selected, 1);
    e.selected = -1;
    e.drag = null;
    this.updateNodePath();
    this.renderNodeControls();
    this.pushHistory();
    this.onChange();
    this.onStatus('Node deleted.');
    return true;
  }

  /** Make the handles smooth (rounded) for every node on the edited curve. */
  smoothCurve(): boolean {
    const e = this.nodeEdit;
    if (!e) return false;
    e.nodes = smoothNodes(e.nodes, e.closed);
    e.drag = null;
    this.updateNodePath();
    this.renderNodeControls();
    this.pushHistory();
    this.onChange();
    this.onStatus('Curve nodes smoothed.');
    return true;
  }

  /** Remove the handles so every node becomes a sharp corner. */
  cornerCurve(): boolean {
    const e = this.nodeEdit;
    if (!e) return false;
    e.nodes = cornerNodes(e.nodes);
    e.drag = null;
    this.updateNodePath();
    this.renderNodeControls();
    this.pushHistory();
    this.onChange();
    this.onStatus('Curve nodes set to corners.');
    return true;
  }

  setCurveClosed(closed: boolean): boolean {
    const e = this.nodeEdit;
    if (!e) {
      this.onStatus('Press Nodes to edit a curve first.');
      return false;
    }
    if (closed && e.nodes.length < 3) {
      this.onStatus('A closed curve needs at least 3 nodes.');
      return false;
    }
    e.closed = closed;
    this.updateNodePath();
    this.renderNodeControls();
    this.pushHistory();
    this.onChange();
    this.onStatus(closed ? 'Curve closed.' : 'Curve opened.');
    return true;
  }

  finishNodeEdit() {
    if (this.tool !== 'node' && !this.nodeEdit) return;
    const target = this.nodeEdit?.path ?? null;
    const hadEdit = !!this.nodeEdit;
    this.clearNodeEdit();
    if (hadEdit) this.pushHistory();
    if (this.tool !== 'select') this.setTool('select');
    if (target && this.canvas.getObjects().includes(target)) {
      this.canvas.setActiveObject(target);
      this.canvas.requestRenderAll();
    }
    this.onChange();
    this.onStatus('Curve updated. Press Nodes again to keep editing.');
  }

  curveInfo(): CurveInfo {
    if (this.nodeEdit) {
      const e = this.nodeEdit;
      return { isCurve: true, editing: true, closed: e.closed, nodes: e.nodes.length, selectedNode: e.selected };
    }
    const obj = this.single();
    if (obj instanceof Path) {
      const nodes = Array.isArray((obj as any).curveNodes) ? ((obj as any).curveNodes as CurveNode[]) : null;
      return {
        isCurve: true,
        editing: false,
        closed: !!(obj as any).curveClosed,
        nodes: nodes ? nodes.length : this.nodesFromFabricPath(obj).nodes.length,
        selectedNode: -1,
      };
    }
    return { isCurve: false, editing: false, closed: false, nodes: 0, selectedNode: -1 };
  }

  /* ----------------------------- text ----------------------------- */

  addTextAt(x?: number, y?: number, style: Record<string, unknown> = {}) {
    const text = new IText((style.text as string) ?? 'Your text here', {
      left: 0,
      top: 0,
      originX: 'left',
      originY: 'top',
      fontFamily: this.defaults.fontFamily,
      fontSize: this.defaults.fontSize,
      fill: this.defaults.fill || '#111827',
      editable: true,
      padding: 2,
      fontWeight: 'normal',
      selectable: false,
      evented: false,
      ...style,
    } as any);
    (text as any).layerName = `Text ${++this.counters.text}`;
    (text as any).locked = false;
    const cx = x ?? (this.canvas.width - (text.width || 0)) / 2;
    const cy = y ?? (this.canvas.height - (text.height || 0)) / 2;
    text.set({
      left: clamp(cx, 0, Math.max(0, this.canvas.width - 20)),
      top: clamp(cy, 0, Math.max(0, this.canvas.height - 20)),
    });
    this.setTool('select');
    this.canvas.add(text);
    this.applyFlags(text);
    this.canvas.setActiveObject(text);
    text.setCoords();
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus('Text added. Double-tap it to edit.');
    return text;
  }

  setTextProp(patch: Record<string, unknown>) {
    return this.modifySelection((obj) => {
      if (obj instanceof IText) obj.set(patch as any);
      obj.setCoords();
    });
  }

  /** Re-measure text objects after a web font has loaded. */
  refreshTextMetrics() {
    this.canvas.getObjects().forEach((obj) => {
      if (obj instanceof IText) {
        (obj as any).initDimensions?.();
        obj.setCoords();
      }
    });
    this.canvas.requestRenderAll();
  }

  /* --------------------------- style ops -------------------------- */

  setFill(color: string) {
    const ok = this.modifySelection((obj) => {
      if (obj instanceof FabricImage) return;
      (obj as any).set({ fill: color });
    });
    if (!ok) return false;
    this.onStatus(color ? 'Fill color changed.' : 'Fill removed.');
    return true;
  }

  setStroke(color: string) {
    const ok = this.modifySelection((obj) => {
      (obj as any).set({ stroke: color || null, strokeWidth: color ? Math.max(1, obj.strokeWidth || 1) : 0 });
    });
    if (!ok) return false;
    this.onStatus(color ? 'Stroke color changed.' : 'Stroke removed.');
    return true;
  }

  setStrokeWidth(width: number) {
    const w = clamp(width, 0, 80);
    this.setDefaultsInternal({ strokeWidth: w });
    this.modifySelection((obj) => {
      (obj as any).set({ strokeWidth: w });
    });
    return true;
  }

  setOpacity(value: number) {
    const opacity = clamp(value, 0, 1);
    return this.modifySelection((obj) => {
      obj.set({ opacity });
    });
  }

  setCornerRadius(radius: number) {
    const r = clamp(radius, 0, 200);
    return this.modifySelection((obj) => {
      if (obj instanceof Rect) {
        const max = Math.min((obj.width ?? 0) / 2, (obj.height ?? 0) / 2);
        obj.set({ rx: Math.min(r, max), ry: Math.min(r, max) });
      }
    });
  }

  hasRectSelected() {
    return this.getSelection().some((o) => o instanceof Rect);
  }

  applyGradient(from: string, to: string, radial = false) {
    const ok = this.modifySelection((obj) => {
      if (obj instanceof FabricImage) return;
      const gradient = radial
        ? new Gradient({
            type: 'radial',
            gradientUnits: 'percentage',
            coords: { x1: 0.5, y1: 0.5, r1: 0, x2: 0.5, y2: 0.5, r2: 0.7 },
            colorStops: [
              { offset: 0, color: from },
              { offset: 1, color: to },
            ],
          })
        : new Gradient({
            type: 'linear',
            gradientUnits: 'percentage',
            coords: { x1: 0, y1: 0, x2: 1, y2: 1 },
            colorStops: [
              { offset: 0, color: from },
              { offset: 1, color: to },
            ],
          });
      (obj as any).set({ fill: gradient });
    });
    if (!ok) return false;
    this.onStatus('Gradient fill applied.');
    return true;
  }

  applyShadow(preset: ShadowPreset) {
    const configs: Record<ShadowPreset, Record<string, unknown> | null> = {
      none: null,
      soft: { color: 'rgba(0,0,0,0.35)', blur: 14, offsetX: 0, offsetY: 6 },
      medium: { color: 'rgba(0,0,0,0.45)', blur: 20, offsetX: 6, offsetY: 8 },
      hard: { color: 'rgba(0,0,0,0.55)', blur: 0, offsetX: 8, offsetY: 8 },
      glow: { color: 'rgba(91,140,255,0.9)', blur: 26, offsetX: 0, offsetY: 0 },
    };
    const cfg = configs[preset];
    this.modifySelection((obj) => {
      (obj as any).set({ shadow: cfg ? new Shadow(cfg as any) : null });
    });
    this.onStatus(preset === 'none' ? 'Shadow removed.' : 'Shadow added.');
  }

  /* --------------------------- transform -------------------------- */

  rotate(delta: number) {
    this.modifySelection((obj) => {
      obj.rotate((obj.angle ?? 0) + delta);
      obj.setCoords();
    });
  }

  flip(axis: 'x' | 'y') {
    this.modifySelection((obj) => {
      if (axis === 'x') obj.set({ flipX: !obj.flipX });
      else obj.set({ flipY: !obj.flipY });
      obj.setCoords();
    });
  }

  async duplicate() {
    const objs = this.getSelection();
    if (!objs.length) return;
    const ordered = this.canvas.getObjects().filter((o) => objs.includes(o));
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    const clones: FabricObject[] = [];
    for (const obj of ordered) {
      const clone = await obj.clone();
      clone.set({ left: (clone.left ?? 0) + 24, top: (clone.top ?? 0) + 24 });
      (clone as any).locked = false;
      delete (clone as any).__temp;
      this.canvas.add(clone);
      clones.push(clone);
    }
    this.historyPaused = false;
    if (clones.length === 1) this.canvas.setActiveObject(clones[0]);
    else if (clones.length > 1)
      this.canvas.setActiveObject(new ActiveSelection(clones, { canvas: this.canvas } as any));
    clones.forEach((c) => c.setCoords());
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus('Object duplicated.');
  }

  deleteSelection() {
    const objs = this.getSelection();
    if (!objs.length) return;
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    this.canvas.remove(...objs);
    this.historyPaused = false;
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus('Object deleted.');
  }

  nudge(dx: number, dy: number) {
    this.modifySelection((obj) => {
      obj.set({ left: (obj.left ?? 0) + dx, top: (obj.top ?? 0) + dy });
      obj.setCoords();
    });
  }

  arrange(cmd: 'front' | 'back' | 'forward' | 'backward') {
    const obj = this.single();
    if (obj) this.arrangeObject(obj, cmd);
  }

  arrangeObject(obj: FabricObject, cmd: 'front' | 'back' | 'forward' | 'backward') {
    const c = this.canvas;
    if (cmd === 'front') c.bringObjectToFront(obj);
    else if (cmd === 'back') c.sendObjectToBack(obj);
    else if (cmd === 'forward') c.bringObjectForward(obj);
    else c.sendObjectBackwards(obj);
    c.requestRenderAll();
    this.pushHistory();
    this.onChange();
  }

  group() {
    const objs = this.getSelection();
    if (objs.length < 2) return;
    const ordered = this.canvas.getObjects().filter((o) => objs.includes(o));
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    this.canvas.remove(...ordered);
    const group = new Group(ordered);
    this.historyPaused = false;
    (group as any).layerName = `Group ${++this.counters.shape}`;
    (group as any).locked = false;
    this.canvas.add(group);
    this.canvas.setActiveObject(group);
    group.setCoords();
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus('Objects grouped.');
  }

  ungroup() {
    const active = this.canvas.getActiveObject() as FabricObject | undefined;
    if (!(active instanceof Group) || active instanceof ActiveSelection) return;
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    const children = active.removeAll();
    this.canvas.remove(active);
    this.historyPaused = false;
    children.forEach((child) => {
      (child as any).locked = false;
      this.canvas.add(child);
      this.applyInteraction(child, true);
      child.setCoords();
    });
    if (children.length === 1) this.canvas.setActiveObject(children[0]);
    else if (children.length > 1)
      this.canvas.setActiveObject(new ActiveSelection(children, { canvas: this.canvas } as any));
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus('Group split into separate objects.');
  }

  lockSelection() {
    const objs = this.getSelection();
    if (!objs.length) return;
    const next = !objs.every((o) => (o as any).locked);
    objs.forEach((o) => {
      (o as any).locked = next;
    });
    this.canvas.discardActiveObject();
    objs.forEach((o) => this.applyInteraction(o, true));
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus(next ? 'Object locked. Unlock it in the Layers panel.' : 'Object unlocked.');
  }

  toggleLocked(obj: FabricObject) {
    (obj as any).locked = !(obj as any).locked;
    if ((obj as any).locked) {
      const active = this.canvas.getActiveObjects();
      if (active.includes(obj)) this.canvas.discardActiveObject();
    }
    this.applyInteraction(obj, true);
    this.applyFlags(obj);
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
  }

  toggleVisible(obj: FabricObject) {
    const visible = obj.visible === false;
    obj.set({ visible });
    if (!visible) {
      const active = this.canvas.getActiveObjects();
      if (active.includes(obj)) this.canvas.discardActiveObject();
    }
    this.applyFlags(obj);
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
  }

  align(mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') {
    const objs = this.getSelection();
    if (!objs.length) return;
    const multi = objs.length > 1;
    let frame = { left: 0, top: 0, right: this.canvas.width, bottom: this.canvas.height };
    if (multi) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      objs.forEach((o) => {
        const r = o.getBoundingRect();
        minX = Math.min(minX, r.left);
        minY = Math.min(minY, r.top);
        maxX = Math.max(maxX, r.left + r.width);
        maxY = Math.max(maxY, r.top + r.height);
      });
      frame = { left: minX, top: minY, right: maxX, bottom: maxY };
    }
    this.modifySelection((obj) => {
      const r = obj.getBoundingRect();
      let dx = 0;
      let dy = 0;
      switch (mode) {
        case 'left':
          dx = frame.left - r.left;
          break;
        case 'hcenter':
          dx = frame.left + (frame.right - frame.left - r.width) / 2 - r.left;
          break;
        case 'right':
          dx = frame.right - (r.left + r.width);
          break;
        case 'top':
          dy = frame.top - r.top;
          break;
        case 'vcenter':
          dy = frame.top + (frame.bottom - frame.top - r.height) / 2 - r.top;
          break;
        case 'bottom':
          dy = frame.bottom - (r.top + r.height);
          break;
      }
      obj.set({ left: (obj.left ?? 0) + dx, top: (obj.top ?? 0) + dy });
      obj.setCoords();
    });
    this.onStatus('Object aligned.');
  }

  private snapMove(target: FabricObject | undefined) {
    if (!this.snap || !target || (this.tool !== 'select' && this.tool !== 'text')) return;
    if ((target as any).__temp) return;
    const th = 8 / Math.max(0.1, this.baseScale * this.zoom);
    const r = target.getBoundingRect();
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    let dx = 0;
    let dy = 0;
    const xTargets = [0, cw / 2, cw];
    const xEdges = [r.left, r.left + r.width / 2, r.left + r.width];
    for (let i = 0; i < xTargets.length; i += 1) {
      if (Math.abs(xEdges[i] - xTargets[i]) <= th) {
        dx = xTargets[i] - xEdges[i];
        break;
      }
    }
    const yTargets = [0, ch / 2, ch];
    const yEdges = [r.top, r.top + r.height / 2, r.top + r.height];
    for (let i = 0; i < yTargets.length; i += 1) {
      if (Math.abs(yEdges[i] - yTargets[i]) <= th) {
        dy = yTargets[i] - yEdges[i];
        break;
      }
    }
    if (dx || dy) {
      target.set({ left: (target.left ?? 0) + dx, top: (target.top ?? 0) + dy });
      target.setCoords();
    }
  }

  /* ----------------------------- crop ----------------------------- */

  private startCrop(p: XY) {
    this.clearCrop();
    const start = { x: clamp(p.x, 0, this.canvas.width), y: clamp(p.y, 0, this.canvas.height) };
    this.cropStart = start;
    const rect = new Rect({
      left: start.x,
      top: start.y,
      width: 1,
      height: 1,
      fill: 'rgba(91,140,255,0.12)',
      stroke: '#5b8cff',
      strokeWidth: 2,
      strokeDashArray: [6, 6],
      selectable: false,
      evented: false,
      excludeFromExport: true,
    });
    (rect as any).__temp = true;
    this.cropRect = rect;
    this.historyPaused = true;
    this.canvas.add(rect);
    this.historyPaused = false;
    this.canvas.requestRenderAll();
  }

  private clearCrop() {
    this.historyPaused = true;
    if (this.cropRect) this.canvas.remove(this.cropRect);
    this.historyPaused = false;
    this.cropRect = null;
    this.cropStart = null;
    this.canvas.requestRenderAll();
  }

  applyCrop() {
    if (!this.cropRect || !this.cropStart) {
      this.onStatus('Crop: drag a box first.');
      return;
    }
    const x = Math.max(0, Math.round(this.cropRect.left ?? 0));
    const y = Math.max(0, Math.round(this.cropRect.top ?? 0));
    const w = Math.round((this.cropRect.width ?? 0) * (this.cropRect.scaleX ?? 1));
    const h = Math.round((this.cropRect.height ?? 0) * (this.cropRect.scaleY ?? 1));
    if (w < 10 || h < 10) {
      this.onStatus('Crop box is too small. Drag a larger box.');
      return;
    }
    this.historyPaused = true;
    this.canvas.remove(this.cropRect);
    this.cropRect = null;
    this.cropStart = null;
    const objs = this.canvas.getObjects().filter((o) => !(o as any).__temp);
    objs.forEach((obj) => {
      obj.set({ left: (obj.left ?? 0) - x, top: (obj.top ?? 0) - y });
      obj.setCoords();
    });
    this.canvas.setDimensions({ width: w, height: h });
    this.historyPaused = false;
    this.fit();
    this.setTool('select');
    this.pushHistory();
    this.onChange();
    this.onStatus(`Canvas cropped to ${w} × ${h} px.`);
  }

  /* ---------------------------- filters --------------------------- */

  getImageFilters(img: FabricImage): FilterState {
    return getFilterState(img);
  }

  private applyFilters(img: FabricImage) {
    const s = getFilterState(img);
    const list: any[] = [];
    if (s.brightness) list.push(new filters.Brightness({ brightness: s.brightness / 100 }));
    if (s.contrast) list.push(new filters.Contrast({ contrast: s.contrast / 100 }));
    if (s.saturation) list.push(new filters.Saturation({ saturation: s.saturation / 100 }));
    if (s.vibrance) list.push(new filters.Vibrance({ vibrance: s.vibrance / 100 }));
    if (s.hue) list.push(new filters.HueRotation({ rotation: (s.hue * Math.PI) / 180 }));
    if (s.blur > 0) list.push(new filters.Blur({ blur: Math.min(1, s.blur / 100) }));
    if (s.pixelate > 0) list.push(new filters.Pixelate({ blocksize: s.pixelate }));

    switch (s.preset) {
      case 'grayscale':
        list.push(new filters.Grayscale());
        break;
      case 'sepia':
        list.push(new filters.Sepia());
        break;
      case 'vintage':
        list.push(new filters.Vintage());
        break;
      case 'invert':
        list.push(new filters.Invert());
        break;
      case 'brownie':
        list.push(new filters.Brownie());
        break;
      case 'vivid':
        list.push(new filters.Vibrance({ vibrance: 0.5 }), new filters.Saturation({ saturation: 0.2 }));
        break;
      case 'fade':
        list.push(
          new filters.Contrast({ contrast: -0.2 }),
          new filters.Brightness({ brightness: 0.08 }),
          new filters.Saturation({ saturation: -0.35 }),
        );
        break;
      case 'drama':
        list.push(
          new filters.Contrast({ contrast: 0.3 }),
          new filters.Brightness({ brightness: -0.06 }),
          new filters.Saturation({ saturation: -0.15 }),
        );
        break;
    }
    img.filters = list;
    img.applyFilters();
    this.canvas.requestRenderAll();
  }

  setFilter(patch: Partial<FilterState>, history = true) {
    const img = this.singleImage();
    if (!img) {
      this.onStatus('Select one image to use filters.');
      return;
    }
    (img as any).filterState = { ...getFilterState(img), ...patch };
    this.applyFilters(img);
    if (history) this.queueHistory();
    this.onChange();
  }

  resetFilters() {
    this.setFilter({ ...DEFAULT_FILTERS });
  }

  /* --------------------------- import/img ------------------------- */

  async addImage(url: string, name = 'Image') {
    const img = await FabricImage.fromURL(url);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const scale = Math.min(1, (cw * 0.82) / (img.width || 1), (ch * 0.82) / (img.height || 1));
    const offset = (this.counters.image % 4) * 24;
    img.set({
      originX: 'left',
      originY: 'top',
      left: clamp((cw - (img.width || 0) * scale) / 2 + offset, 0, cw),
      top: clamp((ch - (img.height || 0) * scale) / 2 + offset, 0, ch),
      scaleX: scale,
      scaleY: scale,
      selectable: false,
      evented: false,
    });
    (img as any).layerName = name || `Image ${this.counters.image + 1}`;
    (img as any).locked = false;
    this.counters.image += 1;
    if (this.tool !== 'select') this.setTool('select');
    this.canvas.add(img);
    this.applyFlags(img);
    this.canvas.setActiveObject(img);
    img.setCoords();
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus(`Imported ${name} · ${img.width} × ${img.height} px.`);
  }

  async importFiles(files: File[]) {
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        this.onStatus(`${file.name} is not an image file.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('read')));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      await this.addImage(dataUrl, file.name);
    }
  }

  /* -------------------------- advanced tools ---------------------- */

  /** Blend two selected objects with a number of interpolated steps, grouped into one object. */
  async blend(stepsInput = 8): Promise<boolean> {
    this.finishNodeEditIfNeeded();
    const objs = this.getSelection();
    if (objs.length !== 2) {
      this.onStatus('Blend needs exactly two selected objects.');
      return false;
    }
    const steps = clamp(Math.round(stepsInput) || 8, 1, 50);
    const ordered = this.canvas.getObjects().filter((o) => objs.includes(o));
    const a = ordered[0];
    const b = ordered[1];
    const labelA = this.layerName(a);
    const labelB = this.layerName(b);
    const fillA = typeof (a as any).fill === 'string' ? (a as any).fill : null;
    const fillB = typeof (b as any).fill === 'string' ? (b as any).fill : null;
    const strokeA = typeof a.stroke === 'string' ? a.stroke : null;
    const strokeB = typeof b.stroke === 'string' ? b.stroke : null;
    const twist = ((b.angle ?? 0) - (a.angle ?? 0) + 540) % 360 - 180;
    const made: FabricObject[] = [];
    this.historyPaused = true;
    this.canvas.discardActiveObject();
    try {
      for (let i = 1; i <= steps; i += 1) {
        const t = i / (steps + 1);
        const clone = await a.clone();
        clone.set({
          left: lerp(a.left ?? 0, b.left ?? 0, t),
          top: lerp(a.top ?? 0, b.top ?? 0, t),
          angle: (a.angle ?? 0) + twist * t,
          scaleX: lerp(a.scaleX ?? 1, b.scaleX ?? 1, t),
          scaleY: lerp(a.scaleY ?? 1, b.scaleY ?? 1, t),
          skewX: lerp(a.skewX ?? 0, b.skewX ?? 0, t),
          skewY: lerp(a.skewY ?? 0, b.skewY ?? 0, t),
          opacity: lerp(a.opacity ?? 1, b.opacity ?? 1, t),
        });
        if (a instanceof Rect && b instanceof Rect) {
          clone.set({
            width: lerp(a.width ?? 0, b.width ?? 0, t),
            height: lerp(a.height ?? 0, b.height ?? 0, t),
            rx: lerp(a.rx ?? 0, b.rx ?? 0, t),
            ry: lerp(a.ry ?? 0, b.ry ?? 0, t),
          });
        } else if (a instanceof Ellipse && b instanceof Ellipse) {
          clone.set({ rx: lerp(a.rx ?? 0, b.rx ?? 0, t), ry: lerp(a.ry ?? 0, b.ry ?? 0, t) });
        } else if (a instanceof Circle && b instanceof Circle) {
          clone.set({ radius: lerp(a.radius ?? 0, b.radius ?? 0, t) });
        } else if (a instanceof Triangle && b instanceof Triangle) {
          clone.set({
            width: lerp(a.width ?? 0, b.width ?? 0, t),
            height: lerp(a.height ?? 0, b.height ?? 0, t),
          });
        }
        if (fillA && fillB) {
          (clone as any).set({ fill: mixColor(fillA, fillB, t) });
        }
        if (strokeA && strokeB) {
          clone.set({
            stroke: mixColor(strokeA, strokeB, t),
            strokeWidth: lerp(a.strokeWidth ?? 0, b.strokeWidth ?? 0, t),
          });
        }
        (clone as any).layerName = `Blend step ${i}`;
        (clone as any).locked = false;
        (clone as any).shadow = null;
        clone.setCoords();
        this.canvas.add(clone);
        made.push(clone);
      }
      this.canvas.remove(...made);
      const group = new Group(made);
      (group as any).layerName = `Blend — ${steps} steps`;
      (group as any).locked = false;
      (group as any).blendInfo = { steps, from: labelA, to: labelB } as BlendInfo;
      this.canvas.add(group);
      this.applyInteraction(group, true);
      this.canvas.setActiveObject(group);
      group.setCoords();
    } catch (error) {
      console.error(error);
      this.historyPaused = false;
      this.onStatus('Blend failed for these two objects.');
      return false;
    }
    this.historyPaused = false;
    this.canvas.requestRenderAll();
    this.pushHistory();
    this.onChange();
    this.onStatus(`Blend created: ${steps} steps between ${labelA} and ${labelB}.`);
    return true;
  }

  /** Render one object to a canvas, then warp that canvas with an envelope. */
  async applyEnvelope(preset: EnvelopePreset, strength = 0.5): Promise<boolean> {
    this.finishNodeEditIfNeeded();
    const obj = this.single();
    if (!obj) {
      this.onStatus('Select one object to apply an envelope.');
      return false;
    }
    const bounds = obj.getBoundingRect();
    if (bounds.width < 2 || bounds.height < 2) {
      this.onStatus('That object is too small to bend.');
      return false;
    }
    const maxSide = Math.max(bounds.width, bounds.height);
    const renderScale = Math.min(1, 760 / maxSide);
    const sw = Math.max(12, Math.round(bounds.width * renderScale));
    const sh = Math.max(12, Math.round(bounds.height * renderScale));
    const tempEl = document.createElement('canvas');
    tempEl.width = sw;
    tempEl.height = sh;
    const temp = new StaticCanvas(tempEl, {
      width: sw,
      height: sh,
      renderOnAddRemove: false,
      enableRetinaScaling: false,
    });
    try {
      const label = this.layerName(obj);
      const clone = await obj.clone();
      clone.set({
        left: (obj.left ?? 0) - bounds.left,
        top: (obj.top ?? 0) - bounds.top,
        selectable: false,
        evented: false,
      });
      temp.add(clone);
      temp.renderAll();
      const warpedCanvas = warpCanvas(temp.lowerCanvasEl, preset, clamp(strength, 0, 1));
      const url = warpedCanvas.toDataURL('image/png');
      const img = await FabricImage.fromURL(url);
      img.set({
        left: bounds.left,
        top: bounds.top,
        originX: 'left',
        originY: 'top',
        scaleX: bounds.width / (img.width || 1),
        scaleY: bounds.height / (img.height || 1),
        selectable: false,
        evented: false,
      });
      (img as any).layerName = `Envelope ${preset} — ${label}`;
      (img as any).locked = false;
      (img as any).envelopeInfo = { preset, strength, source: label };
      const index = this.canvas.getObjects().indexOf(obj);
      this.historyPaused = true;
      this.canvas.discardActiveObject();
      this.canvas.remove(obj);
      if (index >= 0) this.canvas.insertAt(index, img);
      else this.canvas.add(img);
      this.historyPaused = false;
      this.applyFlags(img);
      this.canvas.setActiveObject(img);
      img.setCoords();
      this.canvas.requestRenderAll();
      this.pushHistory();
      this.onChange();
      this.onStatus(`Envelope (${preset}) applied. Undo brings the original back.`);
      return true;
    } catch (error) {
      console.error(error);
      this.historyPaused = false;
      this.onStatus('Envelope failed for this object.');
      return false;
    } finally {
      void temp.dispose();
    }
  }

  /** Fill the selected shape or text with a smooth multi-color mesh. */
  applyMeshFill(rowsInput: number, colsInput: number, colorsInput: string[]): boolean {
    this.finishNodeEditIfNeeded();
    const obj = this.single();
    if (!obj || obj instanceof FabricImage) {
      this.onStatus('Select a shape, curve or text object for a mesh fill.');
      return false;
    }
    const rows = clamp(Math.round(rowsInput) || 2, 2, 4);
    const cols = clamp(Math.round(colsInput) || 2, 2, 4);
    const colors: string[] = [];
    for (let i = 0; i < rows * cols; i += 1) colors.push(colorsInput[i] || '#5b8cff');
    const source = createMeshCanvas(rows, cols, colors);
    const w = Math.max(1, obj.width || 1);
    const h = Math.max(1, obj.height || 1);
    const pattern = new Pattern({
      source: source as any,
      repeat: 'no-repeat',
      patternTransform: [w / source.width, 0, 0, h / source.height, 0, 0] as any,
    });
    (obj as any).set({ fill: pattern, meshFill: { rows, cols, colors } as MeshFillState });
    obj.setCoords();
    this.canvas.requestRenderAll();
    this.queueHistory();
    this.onChange();
    this.onStatus(`Mesh fill applied (${rows} × ${cols} points).`);
    return true;
  }

  getMeshFill(): MeshFillState | null {
    const obj = this.single();
    if (!obj) return null;
    const mesh = (obj as any).meshFill as MeshFillState | undefined;
    if (mesh && Array.isArray(mesh.colors) && mesh.rows >= 2 && mesh.cols >= 2) {
      return { rows: mesh.rows, cols: mesh.cols, colors: [...mesh.colors] };
    }
    return null;
  }

  meshPreview(rows: number, cols: number, colors: string[]): string {
    return createMeshCanvas(rows, cols, colors, 96).toDataURL('image/png');
  }

  /** Trace the selected photo into editable vector shapes. */
  async traceSelectedImage(options: TraceOptions): Promise<boolean> {
    this.finishNodeEditIfNeeded();
    const img = this.singleImage();
    if (!img) {
      this.onStatus('Select one photo on the canvas to trace it.');
      return false;
    }
    try {
      const label = this.layerName(img);
      const bounds = img.getBoundingRect();
      const el = img.getElement() as HTMLImageElement | HTMLCanvasElement;
      const naturalW =
        (el as HTMLImageElement).naturalWidth || (el as HTMLCanvasElement).width || img.width || 1;
      const naturalH =
        (el as HTMLImageElement).naturalHeight || (el as HTMLCanvasElement).height || img.height || 1;
      const detail = clamp(Number(options.detail ?? 60), 10, 100);
      const maxDim = clamp(Math.round(44 + detail * 1.15), 48, 190);
      const ratio = maxDim / Math.max(naturalW, naturalH);
      const gw = Math.max(12, Math.round(naturalW * ratio));
      const gh = Math.max(12, Math.round(naturalH * ratio));
      const work = document.createElement('canvas');
      work.width = gw;
      work.height = gh;
      const wctx = work.getContext('2d', { willReadFrequently: true })!;
      wctx.drawImage(el, 0, 0, gw, gh);
      const imageData = wctx.getImageData(0, 0, gw, gh);
      const result = traceImageData(imageData, {
        mode: options.mode,
        colors: options.colors,
        foreground: options.foreground,
        background: options.background,
      });
      const paths: FabricObject[] = [];
      for (const layer of result.layers) {
        let d = '';
        for (const loop of layer.loops) {
          if (loop.length < 3) continue;
          loop.forEach((pt, i) => {
            const x = bounds.left + (pt.x / gw) * bounds.width;
            const y = bounds.top + (pt.y / gh) * bounds.height;
            d += `${i === 0 ? 'M' : 'L'} ${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100} `;
          });
          d += 'Z ';
        }
        if (!d) continue;
        const p = new Path(d, {
          fill: layer.color,
          stroke: layer.color,
          strokeWidth: 0.6,
          strokeLineJoin: 'round',
          selectable: false,
          evented: false,
          objectCaching: false,
        });
        (p as any).locked = false;
        paths.push(p);
      }
      if (!paths.length) {
        this.onStatus('No shapes found. Try another trace mode or more detail.');
        return false;
      }
      const index = this.canvas.getObjects().indexOf(img);
      this.historyPaused = true;
      this.canvas.discardActiveObject();
      this.canvas.remove(img);
      paths.forEach((p) => this.canvas.add(p));
      this.canvas.remove(...paths);
      const group = new Group(paths);
      (group as any).layerName = `Trace — ${label}`;
      (group as any).locked = false;
      (group as any).traceInfo = { mode: options.mode, detail, colors: options.colors, layers: paths.length };
      if (index >= 0) this.canvas.insertAt(index, group);
      else this.canvas.add(group);
      this.historyPaused = false;
      this.applyInteraction(group, true);
      this.canvas.setActiveObject(group);
      group.setCoords();
      this.canvas.requestRenderAll();
      this.pushHistory();
      this.onChange();
      const count = paths.reduce((sum, p) => sum + ((p as Path).path?.length ?? 0), 0);
      this.onStatus(`Photo traced into ${paths.length} vector layer${paths.length === 1 ? '' : 's'} with ${count} path commands.`);
      return true;
    } catch (error) {
      console.error(error);
      this.historyPaused = false;
      this.onStatus('Bitmap trace failed. Try a smaller detail value.');
      return false;
    }
  }

  /** The color that the Color panel should show and edit. */
  activeColor(): ColorTarget {
    const obj = this.single();
    if (obj && !(obj instanceof FabricImage)) {
      const fill = (obj as any).fill;
      if (typeof fill === 'string' && fill) {
        const rgb = parseColor(fill);
        if (rgb) return { hex: rgbToHex(rgb), target: 'fill', label: `${this.layerName(obj)} fill` };
      }
      const stroke = (obj as any).stroke;
      if (typeof stroke === 'string' && stroke) {
        const rgb = parseColor(stroke);
        if (rgb) return { hex: rgbToHex(rgb), target: 'stroke', label: `${this.layerName(obj)} stroke` };
      }
      return {
        hex: (this.defaults.fill || '#3B82F6').toUpperCase(),
        target: 'default',
        label: typeof fill === 'object' && fill ? 'Gradient or mesh fill' : 'Next shape or text fill',
      };
    }
    return {
      hex: (this.defaults.fill || '#3B82F6').toUpperCase(),
      target: 'default',
      label: obj instanceof FabricImage ? 'Photo selected' : 'Next shape or text fill',
    };
  }

  private finishNodeEditIfNeeded() {
    if (this.tool === 'node' || this.nodeEdit) {
      const target = this.nodeEdit?.path ?? null;
      this.clearNodeEdit();
      this.setTool('select');
      if (target && this.canvas.getObjects().includes(target)) this.canvas.setActiveObject(target);
    }
  }

  /* ----------------------------- canvas --------------------------- */

  resizeCanvas(w: number, h: number) {
    const width = clamp(Math.round(w) || 1080, 64, 4096);
    const height = clamp(Math.round(h) || 1080, 64, 4096);
    this.finishNodeEditIfNeeded();
    this.canvas.setDimensions({ width, height });
    this.canvas.requestRenderAll();
    this.fit();
    this.pushHistory();
    this.onChange();
    this.onStatus(`Canvas size set to ${width} × ${height} px.`);
  }

  setBackground(color: string | null) {
    this.canvas.backgroundColor = color ?? '';
    this.canvas.requestRenderAll();
    this.queueHistory();
    this.onChange();
    this.onStatus(color ? `Background color: ${color}.` : 'Background is transparent.');
  }

  newDocument() {
    this.historyPaused = true;
    this.clearNodeEdit();
    this.cancelPen();
    this.clearCrop();
    this.drawing = null;
    this.canvas.discardActiveObject();
    this.canvas.remove(...this.canvas.getObjects());
    this.historyPaused = false;
    this.canvas.setDimensions({ width: 1080, height: 1080 });
    this.canvas.backgroundColor = '#ffffff';
    this.counters = { shape: 0, text: 0, image: 0, path: 0 };
    this.zoom = 1;
    this.history = [];
    this.historyIndex = -1;
    this.setTool('select', { quiet: true });
    this.fit();
    this.pushHistory();
    this.onChange();
    this.onStatus('New 1080 × 1080 document.');
  }

  /* ------------------------- zoom and fit ------------------------- */

  fit() {
    const pad = this.wrap.clientWidth < 560 ? 12 : 22;
    const availW = Math.max(80, this.wrap.clientWidth - pad * 2);
    const availH = Math.max(80, this.wrap.clientHeight - pad * 2);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    this.baseScale = Math.min(availW / cw, availH / ch, 1);
    const scale = Math.max(0.02, this.baseScale * this.zoom);
    this.canvas.setDimensions(
      { width: Math.round(cw * scale), height: Math.round(ch * scale) },
      { cssOnly: true },
    );
    this.canvas.requestRenderAll();
    this.onZoom(this.zoom);
    if (this.nodeEdit) this.renderNodeControls();
  }

  setZoom(zoom: number) {
    this.zoom = clamp(zoom, 0.25, 6);
    this.fit();
    requestAnimationFrame(() => {
      const w = this.wrap;
      w.scrollLeft = Math.max(0, (w.scrollWidth - w.clientWidth) / 2);
      w.scrollTop = Math.max(0, (w.scrollHeight - w.clientHeight) / 2);
    });
  }

  zoomIn() {
    this.setZoom(this.zoom * 1.25);
  }

  zoomOut() {
    this.setZoom(this.zoom / 1.25);
  }

  zoomFit() {
    this.setZoom(1);
  }

  /* --------------------------- export/save ------------------------ */

  exportRaster(format: 'png' | 'jpeg', multiplier = 1): string {
    return this.withoutTemps(() => {
      const hadBackground = !!this.canvas.backgroundColor;
      if (format === 'jpeg' && !hadBackground) this.canvas.backgroundColor = '#ffffff';
      try {
        return this.canvas.toDataURL({
          format,
          quality: 0.92,
          multiplier: clamp(multiplier, 1, 4),
          enableRetinaScaling: false,
        });
      } finally {
        if (format === 'jpeg' && !hadBackground) {
          this.canvas.backgroundColor = '';
          this.canvas.requestRenderAll();
        }
      }
    });
  }

  exportSVG(): string {
    return this.withoutTemps(() => this.canvas.toSVG());
  }

  toProjectString(): string {
    return this.withoutTemps(() =>
      JSON.stringify({
        app: 'PhotoEdit',
        appVersion: APP_VERSION,
        version: 3,
        width: this.canvas.width,
        height: this.canvas.height,
        canvas: this.canvas.toJSON(),
      }),
    );
  }

  async loadProject(text: string): Promise<boolean> {
    try {
      const data = JSON.parse(text);
      if (!data || typeof data !== 'object' || !data.canvas) throw new Error('Invalid project file');
      this.historyPaused = true;
      this.restoring = true;
      this.clearNodeEdit();
      this.cancelPen();
      this.clearCrop();
      this.drawing = null;
      this.canvas.discardActiveObject();
      this.canvas.setDimensions({
        width: clamp(Number(data.width) || 1080, 64, 4096),
        height: clamp(Number(data.height) || 1080, 64, 4096),
      });
      await this.canvas.loadFromJSON(data.canvas);
      this.canvas.getObjects().forEach((obj) => {
        if (obj instanceof FabricImage && (obj as any).filterState) this.applyFilters(obj);
      });
      this.counters = { shape: this.counters.shape + 1, text: 0, image: 0, path: 0 };
      this.history = [];
      this.historyIndex = -1;
      this.zoom = 1;
      this.restoring = false;
      this.historyPaused = false;
      this.setTool('select', { quiet: true });
      this.fit();
      this.pushHistory();
      this.onChange();
      this.onStatus('Project opened.');
      return true;
    } catch (error) {
      this.restoring = false;
      this.historyPaused = false;
      console.error(error);
      this.onStatus('Could not open that project file.');
      return false;
    }
  }

  /* ----------------------------- layers --------------------------- */

  layerName(obj: FabricObject): string {
    if (obj instanceof IText) {
      const txt = (obj.text || '').replace(/\s+/g, ' ').trim();
      return txt ? `Text: ${txt.slice(0, 18)}${txt.length > 18 ? '…' : ''}` : 'Text';
    }
    if (obj instanceof FabricImage) return (obj as any).layerName || 'Image';
    if (obj instanceof Group && !(obj instanceof ActiveSelection)) return (obj as any).layerName || 'Group';
    return (obj as any).layerName || obj.type || 'Object';
  }

  layerBadge(obj: FabricObject): string {
    if (obj instanceof IText) return 'T';
    if (obj instanceof FabricImage) return (obj as any).envelopeInfo ? 'ENV' : 'IMG';
    if (obj instanceof Group && !(obj instanceof ActiveSelection)) {
      if ((obj as any).blendInfo) return 'BLEND';
      if ((obj as any).traceInfo) return 'TRACE';
      return 'GRP';
    }
    if (obj instanceof Rect) return 'RECT';
    if (obj instanceof Ellipse) return 'ELL';
    if (obj instanceof Triangle) return 'TRI';
    if (obj instanceof Line) return 'LINE';
    if (obj instanceof Polygon) return 'STAR';
    if (obj instanceof Path) return Array.isArray((obj as any).curveNodes) ? 'CURVE' : 'PATH';
    return 'OBJ';
  }

  topObjects(): FabricObject[] {
    return this.canvas
      .getObjects()
      .filter((o) => !(o as any).__temp)
      .slice()
      .reverse();
  }
}
