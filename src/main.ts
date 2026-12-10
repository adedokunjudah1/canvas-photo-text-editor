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
