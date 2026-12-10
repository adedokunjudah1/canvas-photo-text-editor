import './style.css';
import {
  Canvas,
  FabricImage,
  FabricText,
  Rect,
  filters,
  FabricObject,
  setFilterBackend,
  Canvas2dFilterBackend,
} from 'fabric';

type Preset = 'none' | 'grayscale' | 'sepia' | 'vintage' | 'invert' | 'brownie';

interface FilterState {
  preset: Preset;
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
}

const DEFAULT_FILTERS: FilterState = {
  preset: 'none',
  brightness: 0,
  contrast: 0,
  saturation: 0,
  blur: 0,
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

/* ------------------------------------------------------------------ */
/* Canvas                                                              */
/* ------------------------------------------------------------------ */

const canvas = new Canvas('editor-canvas', {
  width: 1000,
  height: 720,
  backgroundColor: '#ffffff',
  preserveObjectStacking: true,
  selectionColor: 'rgba(91,140,255,0.12)',
  selectionBorderColor: '#5b8cff',
  selectionLineWidth: 1,
});

const wrap = $('#canvas-wrap');
const statusEl = $('#status');

// The CPU filter path is reliable for any image size in every browser.
setFilterBackend(new Canvas2dFilterBackend());

// Keep filter settings in the saved JSON so undo/redo restores them.
FabricObject.customProperties = ['filterState'];

let tool: 'select' | 'text' | 'crop' = 'select';
let restoring = false;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function setStatus(text: string) {
  statusEl.textContent = text;
}

function activeObject(): FabricObject | null {
  return (canvas.getActiveObject() as FabricObject | undefined) ?? null;
}

function activeText(): FabricText | null {
  const obj = activeObject();
  return obj instanceof FabricText ? obj : null;
}

function activeImage(): FabricImage | null {
  const obj = activeObject();
  return obj instanceof FabricImage ? obj : null;
}

function fitCanvas() {
  const cw = canvas.width;
  const ch = canvas.height;
  const availW = Math.max(120, wrap.clientWidth - 52);
  const availH = Math.max(120, wrap.clientHeight - 52);
  const scale = Math.min(1, availW / cw, availH / ch);
  canvas.setDimensions(
    { width: Math.round(cw * scale), height: Math.round(ch * scale) },
    { cssOnly: true },
  );
  canvas.requestRenderAll();
}

function objectLabel(obj: FabricObject): string {
  if (obj instanceof FabricImage) return 'image';
  if (obj instanceof FabricText) return 'text';
  return obj.type?.toString().toLowerCase() || 'object';
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

interface HistoryEntry {
  json: string;
  width: number;
  height: number;
}

let history: HistoryEntry[] = [];
let historyIndex = -1;
let historyTimer: number | undefined;

function pushHistory() {
  if (restoring) return;
  const json = JSON.stringify(canvas.toJSON());
  const current = history[historyIndex];
  // A canvas resize changes the width and height only, not the JSON.
  if (current && current.json === json && current.width === canvas.width && current.height === canvas.height)
    return;
  history = history.slice(0, historyIndex + 1);
  history.push({ json, width: canvas.width, height: canvas.height });
  if (history.length > 25) history.shift();
  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function queueHistory() {
  window.clearTimeout(historyTimer);
  historyTimer = window.setTimeout(pushHistory, 250);
}

async function restore(entry: HistoryEntry) {
  restoring = true;
  try {
    canvas.setDimensions({ width: entry.width, height: entry.height });
    await canvas.loadFromJSON(entry.json);
    canvas.getObjects().forEach((obj) => {
      if (obj instanceof FabricImage && (obj as any).filterState) {
        applyFilters(obj);
      }
    });
    canvas.requestRenderAll();
    fitCanvas();
    syncUI();
  } finally {
    restoring = false;
  }
}

async function undo() {
  if (historyIndex <= 0) return;
  historyIndex -= 1;
  await restore(history[historyIndex]);
  updateHistoryButtons();
  setStatus('Undo');
}

async function redo() {
  if (historyIndex >= history.length - 1) return;
  historyIndex += 1;
  await restore(history[historyIndex]);
  updateHistoryButtons();
  setStatus('Redo');
}

function updateHistoryButtons() {
  ($('#undo') as HTMLButtonElement).disabled = historyIndex <= 0;
  ($('#redo') as HTMLButtonElement).disabled = historyIndex >= history.length - 1;
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

function getFilterState(img: FabricImage): FilterState {
  return (img as any).filterState ?? { ...DEFAULT_FILTERS };
}

function applyFilters(img: FabricImage) {
  const s = getFilterState(img);
  const list: any[] = [];

  if (s.brightness) list.push(new filters.Brightness({ brightness: s.brightness / 100 }));
  if (s.contrast) list.push(new filters.Contrast({ contrast: s.contrast / 100 }));
  if (s.saturation) list.push(new filters.Saturation({ saturation: s.saturation / 100 }));
  if (s.blur > 0) list.push(new filters.Blur({ blur: Math.min(1, s.blur / 100) }));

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
  }

  img.filters = list;
  img.applyFilters();
  canvas.requestRenderAll();
}

function updateFilterState(patch: Partial<FilterState>) {
  const img = activeImage();
  if (!img) {
    setStatus('Select an image to use filters.');
    return;
  }
  (img as any).filterState = { ...getFilterState(img), ...patch };
  applyFilters(img);
  queueHistory();
}

/* ------------------------------------------------------------------ */
/* UI sync                                                             */
/* ------------------------------------------------------------------ */

const fillColor = $('#fill-color') as HTMLInputElement;
const strokeColor = $('#stroke-color') as HTMLInputElement;
const strokeWidth = $('#stroke-width') as HTMLInputElement;
const opacitySlider = $('#opacity') as HTMLInputElement;
const opacityValue = $('#opacity-value');
const fontFamily = $('#font-family') as HTMLSelectElement;
const fontSize = $('#font-size') as HTMLInputElement;
const charSpacing = $('#char-spacing') as HTMLInputElement;
const filterGroup = $('#filter-group');
const textGroup = $('#text-group');

function setToggle(sel: string, on: boolean) {
  $(sel).classList.toggle('active', on);
}

function syncUI() {
  const obj = activeObject();
  const text = activeText();
  const image = activeImage();

  // Opacity
  const opacity = obj ? Math.round(obj.opacity * 100) : 100;
  opacitySlider.value = String(opacity);
  opacityValue.textContent = `${opacity}%`;

  // Colors
  if (obj) {
    const fill = typeof obj.fill === 'string' ? obj.fill : '#111827';
    if (fill.startsWith('#')) fillColor.value = fill;
    const stroke = typeof obj.stroke === 'string' ? obj.stroke : '#000000';
    if (stroke.startsWith('#')) strokeColor.value = stroke;
    strokeWidth.value = String(obj.strokeWidth ?? 0);
  }

  // Text controls
  const textControls: (HTMLInputElement | HTMLSelectElement | HTMLButtonElement)[] = [
    fontFamily,
    fontSize,
    charSpacing,
    $('#bold') as HTMLButtonElement,
    $('#italic') as HTMLButtonElement,
    $('#underline') as HTMLButtonElement,
  ];
  textControls.forEach((el) => (el.disabled = !text));
  textGroup.style.opacity = text ? '1' : '0.55';

  if (text) {
    fontFamily.value = text.fontFamily || fontFamily.value;
    fontSize.value = String(text.fontSize);
    charSpacing.value = String(text.charSpacing ?? 0);
    setToggle('#bold', text.fontWeight === 'bold');
    setToggle('#italic', !!text.fontStyle && text.fontStyle.includes('italic'));
    setToggle('#underline', !!text.underline);
    fillColor.value = typeof text.fill === 'string' ? text.fill : fillColor.value;
  } else {
    setToggle('#bold', false);
    setToggle('#italic', false);
    setToggle('#underline', false);
  }

  // Filters
  if (image) {
    const s = getFilterState(image);
    ($('#brightness') as HTMLInputElement).value = String(s.brightness);
    ($('#contrast') as HTMLInputElement).value = String(s.contrast);
    ($('#saturation') as HTMLInputElement).value = String(s.saturation);
    ($('#blur') as HTMLInputElement).value = String(s.blur);
    document.querySelectorAll<HTMLElement>('.chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.filter === s.preset);
    });
    filterGroup.style.opacity = '1';
  } else {
    document.querySelectorAll<HTMLElement>('.chip').forEach((c) => c.classList.remove('active'));
    filterGroup.style.opacity = activeObject() ? '0.55' : '1';
  }

  // Status
  if (obj) {
    setStatus(
      `Selected ${objectLabel(obj)} · ${Math.round(obj.getScaledWidth())}×${Math.round(
        obj.getScaledHeight(),
      )} px · canvas ${canvas.width}×${canvas.height}`,
    );
  } else {
    setStatus(`Canvas ${canvas.width}×${canvas.height} px · drag an image here to add it`);
  }
}

/* ------------------------------------------------------------------ */
/* Alignment                                                           */
/* ------------------------------------------------------------------ */

function alignObject(mode: string) {
  const obj = activeObject();
  if (!obj) return;
  const cw = canvas.width;
  const ch = canvas.height;
  const bounds = obj.getBoundingRect();
  const w = obj.getScaledWidth();
  const h = obj.getScaledHeight();
  const offsetX = bounds.left - (obj.left ?? 0);
  const offsetY = bounds.top - (obj.top ?? 0);

  let left = obj.left ?? 0;
  let top = obj.top ?? 0;

  switch (mode) {
    case 'left':
      left = 0 - offsetX;
      break;
    case 'hcenter':
      left = (cw - w) / 2 - offsetX;
      break;
    case 'right':
      left = cw - w - offsetX;
      break;
    case 'top':
      top = 0 - offsetY;
      break;
    case 'vcenter':
      top = (ch - h) / 2 - offsetY;
      break;
    case 'bottom':
      top = ch - h - offsetY;
      break;
  }

  obj.set({ left, top });
  obj.setCoords();
  canvas.requestRenderAll();
  queueHistory();
}

/* ------------------------------------------------------------------ */
/* Import / export                                                     */
/* ------------------------------------------------------------------ */

async function addImageFromURL(url: string, name = 'image') {
  const img = await FabricImage.fromURL(url);
  const maxW = canvas.width * 0.86;
  const maxH = canvas.height * 0.86;
  const scale = Math.min(1, maxW / (img.width || 1), maxH / (img.height || 1));
  img.set({
    originX: 'left',
    originY: 'top',
    left: (canvas.width - (img.width || 0) * scale) / 2,
    top: (canvas.height - (img.height || 0) * scale) / 2,
    scaleX: scale,
    scaleY: scale,
  });
  img.setControlsVisibility({ mt: true, mb: true, ml: true, mr: true });
  canvas.add(img);
  canvas.setActiveObject(img);
  canvas.requestRenderAll();
  syncUI();
  pushHistory();
  setStatus(`Imported ${name} · ${img.width}×${img.height} px`);
}

function importFile(file: File) {
  if (!file.type.startsWith('image/')) {
    setStatus('That file is not an image.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      addImageFromURL(reader.result, file.name).catch((err) => {
        console.error(err);
        setStatus('Could not load that image.');
      });
    }
  };
  reader.readAsDataURL(file);
}

function download(dataUrl: string, name: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function exportCanvas(format: 'png' | 'jpeg') {
  canvas.discardActiveObject();
  canvas.requestRenderAll();
  const url = canvas.toDataURL({
    format,
    quality: 0.92,
    multiplier: 1,
    enableRetinaScaling: false,
  });
  download(url, `canvas-${Date.now()}.${format === 'png' ? 'png' : 'jpg'}`);
  setStatus(`Exported ${format.toUpperCase()} · ${canvas.width}×${canvas.height} px`);
}

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

function addText() {
  const text = new FabricText('Double-click to edit', {
    left: canvas.width / 2,
    top: canvas.height / 2,
    originX: 'center',
    originY: 'center',
    fontFamily: 'Inter, Helvetica, Arial, sans-serif',
    fontSize: 56,
    fill: '#111827',
    fontWeight: 'bold',
  });
  canvas.add(text);
  canvas.setActiveObject(text);
  setTool('select');
  canvas.requestRenderAll();
  pushHistory();
  syncUI();
  setStatus('Text added · double-click it to edit');
}

/* ------------------------------------------------------------------ */
/* Crop                                                                */
/* ------------------------------------------------------------------ */

let cropRect: Rect | null = null;
let cropStart: { x: number; y: number } | null = null;
const cropBar = $('#crop-bar');

function setTool(next: 'select' | 'text' | 'crop') {
  tool = next;
  document.querySelectorAll<HTMLElement>('.tool').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === next);
  });
  const hint = $('#tool-hint');

  if (next === 'crop') {
    hint.textContent = 'Drag a box on the canvas. Then click “Apply crop”.';
    canvas.selection = false;
    canvas.discardActiveObject();
    canvas.getObjects().forEach((o) => {
      o.selectable = false;
      o.evented = false;
    });
    cropBar.hidden = false;
  } else {
    hint.textContent =
      next === 'text'
        ? 'Click “Add text”, or use the button in the top bar.'
        : 'Drag an object to move it. Use the handles to resize.';
    canvas.selection = true;
    canvas.getObjects().forEach((o) => {
      o.selectable = true;
      o.evented = true;
    });
    cropBar.hidden = true;
    clearCropRect();
    if (next === 'text') addText();
  }
  canvas.requestRenderAll();
  syncUI();
}

function clearCropRect() {
  if (cropRect) {
    canvas.remove(cropRect);
    cropRect = null;
  }
  cropStart = null;
  canvas.requestRenderAll();
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

canvas.on('mouse:down', (opt) => {
  if (tool !== 'crop') return;
  const p = canvas.getScenePoint(opt.e);
  clearCropRect();
  cropStart = { x: clamp(p.x, 0, canvas.width), y: clamp(p.y, 0, canvas.height) };
  cropRect = new Rect({
    left: cropStart.x,
    top: cropStart.y,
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
  canvas.add(cropRect);
  canvas.requestRenderAll();
});

canvas.on('mouse:move', (opt) => {
  if (tool !== 'crop' || !cropStart || !cropRect) return;
  const p = canvas.getScenePoint(opt.e);
  const x = clamp(p.x, 0, canvas.width);
  const y = clamp(p.y, 0, canvas.height);
  cropRect.set({
    left: Math.min(x, cropStart.x),
    top: Math.min(y, cropStart.y),
    width: Math.abs(x - cropStart.x),
    height: Math.abs(y - cropStart.y),
  });
  cropRect.setCoords();
  canvas.requestRenderAll();
});

function applyCrop() {
  if (!cropRect) {
    setStatus('Crop: drag a box first.');
    return;
  }
  const x = Math.max(0, Math.round(cropRect.left ?? 0));
  const y = Math.max(0, Math.round(cropRect.top ?? 0));
  const w = Math.round((cropRect.width ?? 0) * (cropRect.scaleX ?? 1));
  const h = Math.round((cropRect.height ?? 0) * (cropRect.scaleY ?? 1));
  if (w < 10 || h < 10) {
    setStatus('Crop box is too small. Drag a larger box.');
    return;
  }

  canvas.remove(cropRect);
  cropRect = null;
  cropStart = null;

  canvas.getObjects().forEach((obj) => {
    obj.set({ left: (obj.left ?? 0) - x, top: (obj.top ?? 0) - y });
    obj.setCoords();
  });

  canvas.setDimensions({ width: w, height: h });
  canvas.requestRenderAll();
  fitCanvas();
  setTool('select');
  pushHistory();
  syncUI();
  setStatus(`Cropped canvas to ${w}×${h} px`);
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

/* Top bar */
$('#import-image').addEventListener('click', () => ($('#file-input') as HTMLInputElement).click());
$('#file-input').addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) importFile(file);
  input.value = '';
});
$('#add-text').addEventListener('click', addText);
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#export-png').addEventListener('click', () => exportCanvas('png'));
$('#export-jpg').addEventListener('click', () => exportCanvas('jpeg'));

/* Tools */
document.querySelectorAll<HTMLElement>('.tool').forEach((btn) => {
  btn.addEventListener('click', () => setTool((btn.dataset.tool as 'select' | 'text' | 'crop') ?? 'select'));
});

/* Canvas */
($('#bg-color') as HTMLInputElement).addEventListener('input', (event) => {
  canvas.backgroundColor = (event.target as HTMLInputElement).value;
  canvas.requestRenderAll();
  queueHistory();
});
$('#resize-canvas').addEventListener('click', () => {
  const w = clamp(parseInt(($('#canvas-w') as HTMLInputElement).value, 10) || 1000, 100, 4000);
  const h = clamp(parseInt(($('#canvas-h') as HTMLInputElement).value, 10) || 720, 100, 4000);
  canvas.setDimensions({ width: w, height: h });
  canvas.requestRenderAll();
  fitCanvas();
  pushHistory();
  syncUI();
  setStatus(`Canvas resized to ${w}×${h} px`);
});

/* Align */
document.querySelectorAll<HTMLElement>('[data-align]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!activeObject()) {
      setStatus('Select an object first.');
      return;
    }
    alignObject(btn.dataset.align ?? 'hcenter');
  });
});
$('#bring-front').addEventListener('click', () => {
  const obj = activeObject();
  if (!obj) return;
  canvas.bringObjectToFront(obj);
  canvas.requestRenderAll();
  pushHistory();
});
$('#send-back').addEventListener('click', () => {
  const obj = activeObject();
  if (!obj) return;
  canvas.sendObjectToBack(obj);
  canvas.requestRenderAll();
  pushHistory();
});
$('#delete-obj').addEventListener('click', () => {
  const obj = activeObject();
  if (!obj) return;
  canvas.remove(obj);
  canvas.discardActiveObject();
  canvas.requestRenderAll();
  pushHistory();
  syncUI();
});

/* Colors */
const PALETTE = [
  '#111827', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308',
  '#84cc16', '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9',
  '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
  '#f43f5e', '#78716c', '#a8a29e', '#d6d3d1', '#1e293b', '#000000',
];
const swatchWrap = $('#swatches');
PALETTE.forEach((color) => {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.style.background = color;
  b.title = color;
  b.addEventListener('click', () => {
    fillColor.value = color;
    applyFill(color);
  });
  swatchWrap.appendChild(b);
});

function applyFill(color: string) {
  const obj = activeObject();
  if (!obj) {
    setStatus('Select text or a shape to color it.');
    return;
  }
  if (obj instanceof FabricImage) {
    setStatus('An image has no fill. Select text to change its color.');
    return;
  }
  obj.set({ fill: color });
  canvas.requestRenderAll();
  queueHistory();
}

fillColor.addEventListener('input', () => applyFill(fillColor.value));
strokeColor.addEventListener('input', () => {
  const obj = activeObject();
  if (!obj) return;
  obj.set({ stroke: strokeColor.value });
  canvas.requestRenderAll();
  queueHistory();
});
strokeWidth.addEventListener('input', () => {
  const obj = activeObject();
  if (!obj) return;
  obj.set({ strokeWidth: parseInt(strokeWidth.value, 10) });
  canvas.requestRenderAll();
  queueHistory();
});

/* Text */
fontFamily.addEventListener('change', () => {
  const t = activeText();
  if (!t) return;
  t.set({ fontFamily: fontFamily.value });
  canvas.requestRenderAll();
  queueHistory();
});
fontSize.addEventListener('input', () => {
  const t = activeText();
  if (!t) return;
  t.set({ fontSize: clamp(parseInt(fontSize.value, 10) || 12, 8, 400) });
  t.setCoords();
  canvas.requestRenderAll();
  queueHistory();
});
charSpacing.addEventListener('input', () => {
  const t = activeText();
  if (!t) return;
  t.set({ charSpacing: parseInt(charSpacing.value, 10) });
  t.setCoords();
  canvas.requestRenderAll();
  queueHistory();
});
$('#bold').addEventListener('click', () => {
  const t = activeText();
  if (!t) return;
  t.set({ fontWeight: t.fontWeight === 'bold' ? 'normal' : 'bold' });
  canvas.requestRenderAll();
  syncUI();
  queueHistory();
});
$('#italic').addEventListener('click', () => {
  const t = activeText();
  if (!t) return;
  t.set({ fontStyle: t.fontStyle === 'italic' ? 'normal' : 'italic' });
  canvas.requestRenderAll();
  syncUI();
  queueHistory();
});
$('#underline').addEventListener('click', () => {
  const t = activeText();
  if (!t) return;
  t.set({ underline: !t.underline });
  canvas.requestRenderAll();
  syncUI();
  queueHistory();
});
$('#text-align').addEventListener('click', () => {
  const t = activeText();
  if (!t) return;
  const order: ('left' | 'center' | 'right')[] = ['left', 'center', 'right'];
  const next = order[(order.indexOf(t.textAlign as 'left' | 'center' | 'right') + 1) % 3];
  t.set({ textAlign: next });
  canvas.requestRenderAll();
  setStatus(`Text align: ${next}`);
  queueHistory();
});

/* Opacity */
opacitySlider.addEventListener('input', () => {
  const obj = activeObject();
  opacityValue.textContent = `${opacitySlider.value}%`;
  if (!obj) {
    setStatus('Select an object to change its opacity.');
    return;
  }
  obj.set({ opacity: parseInt(opacitySlider.value, 10) / 100 });
  canvas.requestRenderAll();
  queueHistory();
});

/* Filters */
document.querySelectorAll<HTMLElement>('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    updateFilterState({ preset: (chip.dataset.filter as Preset) ?? 'none' });
    syncUI();
  });
});
const filterSliders: [string, keyof FilterState][] = [
  ['#brightness', 'brightness'],
  ['#contrast', 'contrast'],
  ['#saturation', 'saturation'],
  ['#blur', 'blur'],
];
filterSliders.forEach(([sel, key]) => {
  ($(sel) as HTMLInputElement).addEventListener('input', (event) => {
    const value = parseInt((event.target as HTMLInputElement).value, 10);
    updateFilterState({ [key]: value } as Partial<FilterState>);
  });
});
$('#reset-filters').addEventListener('click', () => {
  updateFilterState({ ...DEFAULT_FILTERS });
  syncUI();
});

/* Crop */
$('#apply-crop').addEventListener('click', applyCrop);
$('#cancel-crop').addEventListener('click', () => setTool('select'));

/* Selection & history events */
canvas.on('selection:created', syncUI);
canvas.on('selection:updated', syncUI);
canvas.on('selection:cleared', syncUI);
canvas.on('object:added', queueHistory);
canvas.on('object:modified', queueHistory);
canvas.on('object:removed', queueHistory);
canvas.on('text:changed', queueHistory);

/* Keyboard */
window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
  if (typing) return;

  const text = activeText();
  const editing = text && (text as any).isEditing;

  if ((event.key === 'Delete' || event.key === 'Backspace') && !editing) {
    const obj = activeObject();
    if (obj) {
      event.preventDefault();
      canvas.remove(obj);
      canvas.discardActiveObject();
      canvas.requestRenderAll();
      pushHistory();
      syncUI();
    }
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redo();
  }
});

/* Drag and drop images */
['dragover', 'drop'].forEach((type) => {
  wrap.addEventListener(type, (event) => {
    event.preventDefault();
    if (type === 'drop') {
      const file = (event as DragEvent).dataTransfer?.files?.[0];
      if (file) importFile(file);
    }
  });
});

/* Resize fit */
let fitTimer: number | undefined;
window.addEventListener('resize', () => {
  window.clearTimeout(fitTimer);
  fitTimer = window.setTimeout(fitCanvas, 120);
});

/* Start */
fitCanvas();
pushHistory();
syncUI();
setStatus('Import an image or add text to start.');

/* Type check helper so FabricObject import is used */
export type { FabricObject };
