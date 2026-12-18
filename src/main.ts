import './style.css';
import { Capacitor } from '@capacitor/core';
import { ActiveSelection, FabricImage, Group, IText, Rect, type FabricObject } from 'fabric';
import {
  Editor,
  type ActionBarState,
  type FilterPreset,
  type FilterState,
  type ShadowPreset,
  type ToolId,
} from './editor';

/* ------------------------------------------------------------------ */
/* DOM helpers                                                         */
/* ------------------------------------------------------------------ */

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};
const $$ = <T extends HTMLElement = HTMLElement>(sel: string): T[] =>
  Array.from(document.querySelectorAll<T>(sel));

type PanelName = 'style' | 'text' | 'layers' | 'filters' | 'canvas';
const PANEL_TITLES: Record<PanelName, string> = {
  style: 'Style',
  text: 'Text',
  layers: 'Layers',
  filters: 'Filters',
  canvas: 'Canvas',
};

const PALETTE = [
  '#111827', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
  '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7',
  '#d946ef', '#ec4899', '#f43f5e', '#78716c', '#a8a29e', '#d6d3d1', '#1e293b', '#000000',
];

const GRADIENTS = [
  { name: 'Ocean', from: '#2563eb', to: '#22d3ee' },
  { name: 'Sunset', from: '#f97316', to: '#db2777' },
  { name: 'Violet', from: '#7c3aed', to: '#ec4899' },
  { name: 'Mint', from: '#10b981', to: '#a3e635' },
  { name: 'Gold', from: '#f59e0b', to: '#fde68a' },
  { name: 'Fire', from: '#dc2626', to: '#f59e0b' },
  { name: 'Steel', from: '#0f172a', to: '#64748b' },
  { name: 'Candy', from: '#ec4899', to: '#f9a8d4' },
];

const FILTER_PRESETS: { id: FilterPreset; label: string }[] = [
  { id: 'none', label: 'Original' },
  { id: 'grayscale', label: 'B & W' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'vintage', label: 'Vintage' },
  { id: 'invert', label: 'Invert' },
  { id: 'brownie', label: 'Brownie' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'fade', label: 'Fade' },
  { id: 'drama', label: 'Drama' },
];

type NumericFilterKey = Exclude<keyof FilterState, 'preset'>;
const FILTER_KEYS: { key: NumericFilterKey; unit: string }[] = [
  { key: 'brightness', unit: '' },
  { key: 'contrast', unit: '' },
  { key: 'saturation', unit: '' },
  { key: 'vibrance', unit: '' },
  { key: 'hue', unit: '°' },
  { key: 'blur', unit: '' },
  { key: 'pixelate', unit: '' },
];

const CANVAS_PRESETS: Record<string, [number, number]> = {
  '1080x1080': [1080, 1080],
  '1080x1350': [1080, 1350],
  '1080x1920': [1080, 1920],
  '1920x1080': [1920, 1080],
  '1600x900': [1600, 900],
  '2480x3508': [2480, 3508],
  '1050x600': [1050, 600],
};

const EYE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const EYE_OFF_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16M9.6 5.8A10.6 10.6 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a17 17 0 0 1-3.2 4M6.1 8.2A16.5 16.5 0 0 0 2 12s3.5 6.5 10 6.5c1.3 0 2.5-.2 3.6-.6"/></svg>';
const LOCK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const UNLOCK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

const wrap = $('#canvas-wrap');
const editor = new Editor($('#editor-canvas') as unknown as HTMLCanvasElement, wrap);

let currentPanel: PanelName = 'style';
let activeAction: ActionBarState | null = null;

const isMobile = () => window.matchMedia('(max-width: 760px)').matches;

function setStatus(text: string) {
  $('#status').textContent = text;
}

editor.onStatus = setStatus;
editor.onChange = () => syncUI();
editor.onToolChange = (tool) => {
  $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
};
editor.onActionBar = (state) => {
  activeAction = state;
  const bar = $('#action-bar');
  if (!state) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $('#action-text').textContent = state.text;
  $('#action-apply').textContent = state.applyLabel;
};
editor.onZoom = (zoom) => {
  $('#zoom-label').textContent = zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`;
};

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

const fillColor = $('#fill-color') as HTMLInputElement;
const strokeColor = $('#stroke-color') as HTMLInputElement;
const strokeWidth = $('#stroke-width') as HTMLInputElement;
const opacity = $('#opacity') as HTMLInputElement;
const radius = $('#radius') as HTMLInputElement;
const fontFamily = $('#font-family') as HTMLSelectElement;
const fontSize = $('#font-size') as HTMLInputElement;
const fontSizeRange = $('#font-size-range') as HTMLInputElement;
const lineHeight = $('#line-height') as HTMLInputElement;
const charSpacing = $('#char-spacing') as HTMLInputElement;
const canvasW = $('#canvas-w') as HTMLInputElement;
const canvasH = $('#canvas-h') as HTMLInputElement;
const canvasPreset = $('#canvas-preset') as HTMLSelectElement;
const bgColor = $('#bg-color') as HTMLInputElement;
const bgTransparent = $('#bg-transparent') as HTMLInputElement;
const exportScaleSel = $('#export-scale') as HTMLSelectElement;
const snapInput = $('#snap') as HTMLInputElement;
const inspector = $('#inspector');

const filterRanges: Record<NumericFilterKey, HTMLInputElement> = {} as any;
const filterOutputs: Record<NumericFilterKey, HTMLOutputElement> = {} as any;
FILTER_KEYS.forEach(({ key }) => {
  filterRanges[key] = $(`#f-${key}`) as HTMLInputElement;
  filterOutputs[key] = $(`#f-${key}-val`) as HTMLOutputElement;
});

/* ------------------------------------------------------------------ */
/* Build dynamic controls                                              */
/* ------------------------------------------------------------------ */

function buildSwatches() {
  const host = $('#swatches');
  PALETTE.forEach((color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = color;
    b.title = color;
    b.setAttribute('aria-label', `Fill color ${color}`);
    b.addEventListener('click', () => pickFill(color));
    host.appendChild(b);
  });
}

function buildGradients() {
  const host = $('#gradients');
  GRADIENTS.forEach((g) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'grad-chip';
    b.title = `${g.name} gradient`;
    b.setAttribute('aria-label', `${g.name} gradient`);
    b.style.background = `linear-gradient(135deg, ${g.from}, ${g.to})`;
    b.addEventListener('click', () => {
      fillColor.value = g.from;
      editor.defaults.fill = g.from;
      if (!editor.getSelection().length) {
        setStatus('Select text or a shape to apply a gradient.');
        return;
      }
      const radial = ($('#gradient-radial') as HTMLInputElement).checked;
      editor.applyGradient(g.from, g.to, radial);
    });
    host.appendChild(b);
  });
}

const filterChips: HTMLButtonElement[] = [];
function buildFilterPresets() {
  const host = $('#filter-presets');
  FILTER_PRESETS.forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.filter = p.id;
    b.textContent = p.label;
    b.addEventListener('click', () => {
      if (!editor.singleImage()) {
        setStatus('Select one photo on the canvas to use filters.');
        return;
      }
      editor.setFilter({ preset: p.id });
    });
    filterChips.push(b);
    host.appendChild(b);
  });
}

function pickFill(color: string) {
  fillColor.value = color;
  editor.defaults.fill = color;
  const sel = editor.getSelection();
  if (sel.length) {
    const paintable = sel.some((o) => !(o instanceof FabricImage));
    if (paintable) editor.setFill(color);
    else setStatus('An image has no fill. Select text or a shape to color it.');
  } else {
    setStatus('Fill color ready for the next object.');
    syncUI();
  }
}

/* ------------------------------------------------------------------ */
/* Panels (desktop tabs + mobile bottom sheet)                         */
/* ------------------------------------------------------------------ */

function syncDock() {
  const open = isMobile() && inspector.classList.contains('open');
  $$('#mobile-dock button').forEach((b) => {
    b.classList.toggle('active', open && b.dataset.tab === currentPanel);
  });
}

function showPanel(name: PanelName, allowToggle = true) {
  if (!PANEL_TITLES[name]) return;
  if (isMobile() && allowToggle && inspector.classList.contains('open') && currentPanel === name) {
    inspector.classList.remove('open');
    syncDock();
    return;
  }
  currentPanel = name;
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === name));
  $('#sheet-title').textContent = PANEL_TITLES[name];
  if (isMobile()) inspector.classList.add('open');
  syncDock();
}

function closeSheet() {
  inspector.classList.remove('open');
  syncDock();
}

/* ------------------------------------------------------------------ */
/* Sync UI with the editor                                             */
/* ------------------------------------------------------------------ */

const textControlIds = [
  'font-family', 'font-size', 'font-size-range', 'bold', 'italic', 'underline', 'uppercase',
  'text-case', 'line-height', 'char-spacing',
];
const textControls = [
  ...textControlIds.map((id) => $('#' + id) as HTMLInputElement | HTMLSelectElement),
  ...$$('[data-talign]'),
] as (HTMLInputElement | HTMLSelectElement | HTMLButtonElement)[];

function syncUI() {
  const selected = editor.getSelection();
  const obj = selected.length === 1 ? selected[0] : null;
  const text = editor.singleText();
  const image = editor.singleImage();

  ($('#undo') as HTMLButtonElement).disabled = !editor.canUndo;
  ($('#redo') as HTMLButtonElement).disabled = !editor.canRedo;

  /* Style controls */
  
  if (obj) {
    const fill = (obj as any).fill;
    if (!(obj instanceof FabricImage) && typeof fill === 'string' && /^#[0-9a-f]{6}$/i.test(fill)) {
      fillColor.value = fill;
    }
    const stroke = (obj as any).stroke;
    if (typeof stroke === 'string' && /^#[0-9a-f]{6}$/i.test(stroke)) strokeColor.value = stroke;
    strokeWidth.value = String(Math.round(obj.strokeWidth ?? 0));
    opacity.value = String(Math.round((obj.opacity ?? 1) * 100));
    const rad = obj instanceof Rect ? Math.round((obj as any).rx || 0) : 0;
    radius.value = String(rad);
    radius.disabled = !(obj instanceof Rect);
    $('#lock').textContent = (obj as any).locked ? 'Unlock' : 'Lock';
    $('#lock').classList.toggle('active', !!(obj as any).locked);
  } else {
    fillColor.value = editor.defaults.fill || '#3b82f6';
    strokeColor.value = editor.defaults.stroke || '#111827';
    strokeWidth.value = String(editor.defaults.strokeWidth);
    opacity.value = '100';
    radius.value = '0';
    radius.disabled = true;
    $('#lock').textContent = 'Lock';
    $('#lock').classList.remove('active');
  }
  $('#stroke-width-val').textContent = strokeWidth.value;
  $('#opacity-value').textContent = `${opacity.value}%`;
  $('#radius-value').textContent = radius.value;
  ($('#lock') as HTMLButtonElement).disabled = selected.length === 0;
  ($('#fill-none') as HTMLButtonElement).disabled = selected.length === 0;
  ($('#stroke-none') as HTMLButtonElement).disabled = selected.length === 0;

  /* Text controls */
  const hasText = !!text;
  textControls.forEach((el) => {
    el.disabled = !hasText;
  });
  $$('[data-talign]').forEach((b) => b.classList.remove('active'));
  if (text) {
    const options = Array.from(fontFamily.options).map((o) => o.value);
    if (text.fontFamily && options.includes(text.fontFamily)) fontFamily.value = text.fontFamily;
    fontSize.value = String(Math.round(text.fontSize));
    fontSizeRange.value = String(Math.min(240, Math.round(text.fontSize)));
    $('#bold').classList.toggle('active', text.fontWeight === 'bold' || Number(text.fontWeight) >= 600);
    $('#italic').classList.toggle('active', !!text.fontStyle && text.fontStyle.includes('italic'));
    $('#underline').classList.toggle('active', !!text.underline);
    const upper = text.text === text.text.toUpperCase() && text.text !== text.text.toLowerCase();
    $('#uppercase').classList.toggle('active', upper);
    $('#text-case').classList.toggle('active', false);
    lineHeight.value = String(text.lineHeight ?? 1.16);
    $('#line-height-val').textContent = Number(text.lineHeight ?? 1.16).toFixed(2);
    charSpacing.value = String(text.charSpacing ?? 0);
    $('#char-spacing-val').textContent = charSpacing.value;
    $$('[data-talign]').forEach((b) => b.classList.toggle('active', b.dataset.talign === (text.textAlign || 'left')));
    $('#text-hint').textContent = 'Double-tap the text on the canvas to edit its words.';
  } else {
    fontSize.value = String(editor.defaults.fontSize);
    fontSizeRange.value = String(Math.min(240, editor.defaults.fontSize));
    const options = Array.from(fontFamily.options).map((o) => o.value);
    if (options.includes(editor.defaults.fontFamily)) fontFamily.value = editor.defaults.fontFamily;
    ['bold', 'italic', 'underline', 'uppercase', 'text-case'].forEach((id) =>
      $('#' + id).classList.remove('active'),
    );
    lineHeight.value = '1.16';
    $('#line-height-val').textContent = '1.16';
    charSpacing.value = '0';
    $('#char-spacing-val').textContent = '0';
    $('#text-hint').textContent = 'Select a text object to change its font and style.';
  }
  ($('#text-props') as HTMLElement).style.opacity = hasText ? '1' : '0.6';

  /* Filter controls */
  const filterEnabled = !!image;
  filterChips.forEach((chip) => {
    chip.disabled = !filterEnabled;
  });
  Object.values(filterRanges).forEach((r) => (r.disabled = !filterEnabled));
  ($('#reset-filters') as HTMLButtonElement).disabled = !filterEnabled;
  if (image) {
    $('#filter-hint').textContent = `Filters apply to ${editor.layerName(image)}.`;
    const s = editor.getImageFilters(image);
    filterChips.forEach((chip) => chip.classList.toggle('active', chip.dataset.filter === s.preset));
    FILTER_KEYS.forEach(({ key, unit }) => {
      filterRanges[key].value = String(s[key]);
      filterOutputs[key].textContent = `${s[key]}${unit}`;
    });
  } else {
    $('#filter-hint').textContent = 'Select one photo on the canvas to use filters.';
    filterChips.forEach((chip) => chip.classList.remove('active'));
    FILTER_KEYS.forEach(({ key, unit }) => {
      filterRanges[key].value = '0';
      filterOutputs[key].textContent = `0${unit}`;
    });
  }

  /* Canvas controls */
  if (document.activeElement !== canvasW) canvasW.value = String(editor.canvas.width);
  if (document.activeElement !== canvasH) canvasH.value = String(editor.canvas.height);
  const presetKey = `${editor.canvas.width}x${editor.canvas.height}`;
  canvasPreset.value = CANVAS_PRESETS[presetKey] ? presetKey : 'custom';
  const bg = editor.canvas.backgroundColor;
  const transparent = !bg;
  bgTransparent.checked = transparent;
  bgColor.disabled = transparent;
  if (!transparent && typeof bg === 'string' && /^#[0-9a-f]{6}$/i.test(bg)) bgColor.value = bg;
  exportScaleSel.value = String(editor.exportScale);
  snapInput.checked = editor.snap;

  /* Layer list */
  renderLayers(selected);
}

/* ------------------------------------------------------------------ */
/* Layers                                                              */
/* ------------------------------------------------------------------ */

function layerButton(html: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'layer-btn';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = html;
  b.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return b;
}

function textLayerButton(glyph: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = layerButton('', title, onClick);
  b.textContent = glyph;
  return b;
}

function renderLayers(selected: FabricObject[]) {
  const host = $('#layers');
  host.textContent = '';
  const objs = editor.topObjects();
  $('#layers-count').textContent = objs.length ? `(${objs.length})` : '';
  if (!objs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No objects yet. Import a photo, add text or draw a shape.';
    host.appendChild(empty);
    return;
  }
  objs.forEach((object) => {
    const row = document.createElement('div');
    row.className = 'layer-row';
    row.classList.toggle('selected', selected.includes(object));
    row.classList.toggle('hidden', object.visible === false);

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'layer-main';
    main.title = 'Select this object';
    const badge = document.createElement('span');
    badge.className = 'layer-badge';
    badge.textContent = editor.layerBadge(object);
    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = editor.layerName(object);
    main.append(badge, name);
    main.addEventListener('click', () => editor.selectObject(object));

    const up = textLayerButton('↑', 'Bring forward', () => editor.arrangeObject(object, 'forward'));
    const down = textLayerButton('↓', 'Send backward', () => editor.arrangeObject(object, 'backward'));

    const visible = object.visible !== false;
    const eye = layerButton(
      visible ? EYE_SVG : EYE_OFF_SVG,
      visible ? 'Hide object' : 'Show object',
      () => editor.toggleVisible(object),
    );
    if (visible) eye.classList.add('on');

    const locked = !!(object as any).locked;
    const lock = layerButton(
      locked ? LOCK_SVG : UNLOCK_SVG,
      locked ? 'Unlock object' : 'Lock object',
      () => editor.toggleLocked(object),
    );
    if (locked) lock.classList.add('on');

    row.append(main, up, down, eye, lock);
    host.appendChild(row);
  });
}

/* ------------------------------------------------------------------ */
/* Save / export                                                       */
/* ------------------------------------------------------------------ */

function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function saveFile(dataUrl: string | null, text: string | null, filename: string, mime: string) {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const { Share } = await import('@capacitor/share');
      const data = dataUrl ? dataUrl.slice(dataUrl.indexOf(',') + 1) : utf8ToBase64(text ?? '');
      const written = await Filesystem.writeFile({
        path: filename,
        data,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        text: 'PhotoEdit export',
        files: [written.uri],
      });
      setStatus('File ready. Pick Files, Photos or Google Drive to save it.');
    } catch (error) {
      console.error(error);
      setStatus('Could not open the share sheet to save the file.');
    }
    return;
  }
  let href = '';
  let revoke = false;
  if (dataUrl) {
    href = dataUrl;
  } else {
    href = URL.createObjectURL(new Blob([text ?? ''], { type: mime }));
    revoke = true;
  }
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 5000);
}

function exportAs(kind: 'png' | 'jpg' | 'svg') {
  const scale = Math.max(1, Math.min(3, parseInt(exportScaleSel.value, 10) || 1));
  const base = `photoedit-${stamp()}`;
  try {
    if (kind === 'svg') {
      const svg = editor.exportSVG();
      void saveFile(null, svg, `${base}.svg`, 'image/svg+xml');
      setStatus('SVG export is ready.');
      return;
    }
    const format = kind === 'png' ? 'png' : 'jpeg';
    const url = editor.exportRaster(format, scale);
    void saveFile(url, null, `${base}.${kind === 'png' ? 'png' : 'jpg'}`, kind === 'png' ? 'image/png' : 'image/jpeg');
    setStatus(`${kind.toUpperCase()} export is ready at ${scale}×.`);
  } catch (error) {
    console.error(error);
    setStatus('Export failed. Try a smaller resolution.');
  }
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */

const fileInput = $('#file-input') as HTMLInputElement;
const projectInput = $('#project-input') as HTMLInputElement;

buildSwatches();
buildGradients();
buildFilterPresets();

/* Top bar */
$('#import-image').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const files = Array.from(fileInput.files ?? []);
  fileInput.value = '';
  if (files.length) {
    editor.importFiles(files).catch((error) => {
      console.error(error);
      setStatus('Could not load that image.');
    });
  }
});
$('#add-text').addEventListener('click', () => editor.addTextAt());
$('#undo').addEventListener('click', () => void editor.undo());
$('#redo').addEventListener('click', () => void editor.redo());
$$('[data-export]').forEach((btn) => {
  btn.addEventListener('click', () => {
    exportAs(btn.dataset.export as 'png' | 'jpg' | 'svg');
    ($('#export-menu') as HTMLDetailsElement).open = false;
  });
});
document.addEventListener('click', (event) => {
  const menu = $('#export-menu') as HTMLDetailsElement;
  if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
});

/* Tools */
$$('.tool').forEach((btn) => {
  btn.addEventListener('click', () => editor.setTool((btn.dataset.tool as ToolId) ?? 'select'));
});

/* Zoom */
$('#zoom-in').addEventListener('click', () => editor.zoomIn());
$('#zoom-out').addEventListener('click', () => editor.zoomOut());
$('#zoom-label').addEventListener('click', () => editor.zoomFit());

/* Panels */
$$('.tab-btn').forEach((b) => b.addEventListener('click', () => showPanel(b.dataset.tab as PanelName, false)));
$$('#mobile-dock button').forEach((b) =>
  b.addEventListener('click', () => showPanel(b.dataset.tab as PanelName, true)),
);
$('#sheet-close').addEventListener('click', closeSheet);

/* Action bar (crop / pen) */
$('#action-apply').addEventListener('click', () => {
  if (activeAction?.mode === 'crop') editor.applyCrop();
  else if (activeAction?.mode === 'pen') editor.finishPen();
});
$('#action-cancel').addEventListener('click', () => editor.cancelToolAction());

/* Style panel */
fillColor.addEventListener('input', () => pickFill(fillColor.value));
$('#fill-none').addEventListener('click', () => {
  if (!editor.getSelection().length) {
    setStatus('Select text or a shape first.');
    return;
  }
  editor.setFill('');
});
strokeColor.addEventListener('input', () => {
  editor.defaults.stroke = strokeColor.value;
  if (!editor.getSelection().length) {
    setStatus('Stroke color ready for the next object.');
    return;
  }
  editor.setStroke(strokeColor.value);
});
$('#stroke-none').addEventListener('click', () => {
  if (!editor.getSelection().length) {
    setStatus('Select an object first.');
    return;
  }
  editor.setStroke('');
});
strokeWidth.addEventListener('input', () => {
  $('#stroke-width-val').textContent = strokeWidth.value;
  editor.setStrokeWidth(parseInt(strokeWidth.value, 10) || 0);
});
opacity.addEventListener('input', () => {
  $('#opacity-value').textContent = `${opacity.value}%`;
  if (!editor.getSelection().length) {
    setStatus('Select an object to change its opacity.');
    return;
  }
  editor.setOpacity((parseInt(opacity.value, 10) || 0) / 100);
});
radius.addEventListener('input', () => {
  $('#radius-value').textContent = radius.value;
  if (!editor.getSelection().length) return;
  editor.setCornerRadius(parseInt(radius.value, 10) || 0);
});
$$('[data-shadow]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!editor.getSelection().length) {
      setStatus('Select an object first.');
      return;
    }
    editor.applyShadow((btn.dataset.shadow as ShadowPreset) ?? 'none');
  });
});
$$('[data-transform]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.transform;
    if (!editor.getSelection().length) {
      setStatus('Select an object first.');
      return;
    }
    if (action === 'rotate-l') editor.rotate(-90);
    else if (action === 'rotate-r') editor.rotate(90);
    else if (action === 'flip-h') editor.flip('x');
    else if (action === 'flip-v') editor.flip('y');
    else if (action === 'duplicate') void editor.duplicate();
    else if (action === 'delete') editor.deleteSelection();
  });
});
$$('[data-arrange]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!editor.single()) {
      setStatus('Select one object to change its order.');
      return;
    }
    editor.arrange((btn.dataset.arrange as 'front' | 'back' | 'forward' | 'backward') ?? 'front');
  });
});
$('#group').addEventListener('click', () => {
  if (editor.getSelection().length < 2) {
    setStatus('Select two or more objects to group them.');
    return;
  }
  editor.group();
});
$('#ungroup').addEventListener('click', () => {
  const active = editor.canvas.getActiveObject();
  if (!(active instanceof Group) || active instanceof ActiveSelection) {
    setStatus('Select a group to ungroup it.');
    return;
  }
  editor.ungroup();
});
$('#lock').addEventListener('click', () => editor.lockSelection());
$('#select-all').addEventListener('click', () => editor.selectAll());
$$('[data-align]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!editor.getSelection().length) {
      setStatus('Select an object first.');
      return;
    }
    editor.align((btn.dataset.align as 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') ?? 'left');
  });
});
snapInput.addEventListener('change', () => {
  editor.snap = snapInput.checked;
  setStatus(editor.snap ? 'Snapping is on.' : 'Snapping is off.');
});

/* Text panel */
$('#text-heading').addEventListener('click', () => {
  editor.addTextAt(undefined, undefined, { text: 'Heading', fontSize: 72, fontWeight: 'bold' });
});
$('#text-body').addEventListener('click', () => {
  editor.addTextAt(undefined, undefined, { text: 'Add a short description here', fontSize: 30, fontWeight: 'normal' });
});

fontFamily.addEventListener('change', () => {
  editor.defaults.fontFamily = fontFamily.value;
  if (editor.singleText()) editor.setTextProp({ fontFamily: fontFamily.value });
  else setStatus('Font ready for new text.');
});
function applyFontSize(value: number) {
  const size = Math.max(8, Math.min(600, Math.round(value) || 48));
  fontSize.value = String(size);
  fontSizeRange.value = String(Math.min(240, size));
  editor.defaults.fontSize = size;
  if (editor.singleText()) editor.setTextProp({ fontSize: size });
}
fontSizeRange.addEventListener('input', () => applyFontSize(parseInt(fontSizeRange.value, 10)));
fontSize.addEventListener('change', () => applyFontSize(parseInt(fontSize.value, 10)));
$('#bold').addEventListener('click', () => {
  const t = editor.singleText();
  if (!t) return;
  editor.setTextProp({ fontWeight: t.fontWeight === 'bold' ? 'normal' : 'bold' });
  syncUI();
});
$('#italic').addEventListener('click', () => {
  const t = editor.singleText();
  if (!t) return;
  editor.setTextProp({ fontStyle: t.fontStyle === 'italic' ? 'normal' : 'italic' });
  syncUI();
});
$('#underline').addEventListener('click', () => {
  const t = editor.singleText();
  if (!t) return;
  editor.setTextProp({ underline: !t.underline });
  syncUI();
});
$('#uppercase').addEventListener('click', () => {
  const t = editor.singleText();
  if (!t) return;
  const isUpper = t.text === t.text.toUpperCase();
  applyTextValue(t, isUpper ? t.text.toLowerCase() : t.text.toUpperCase());
});
$('#text-case').addEventListener('click', () => {
  const t = editor.singleText();
  if (!t) return;
  const title = t.text
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  applyTextValue(t, title);
});
function applyTextValue(t: IText, value: string) {
  t.set({ text: value });
  (t as any).initDimensions?.();
  t.setCoords();
  editor.canvas.requestRenderAll();
  editor.pushHistory();
  syncUI();
}
$$('[data-talign]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!editor.singleText()) return;
    editor.setTextProp({ textAlign: btn.dataset.talign ?? 'left' });
    syncUI();
  });
});
lineHeight.addEventListener('input', () => {
  const v = parseFloat(lineHeight.value) || 1.16;
  $('#line-height-val').textContent = v.toFixed(2);
  if (!editor.singleText()) return;
  editor.setTextProp({ lineHeight: v });
});
charSpacing.addEventListener('input', () => {
  const v = parseInt(charSpacing.value, 10) || 0;
  $('#char-spacing-val').textContent = String(v);
  if (!editor.singleText()) return;
  editor.setTextProp({ charSpacing: v });
});

/* Filters */
FILTER_KEYS.forEach(({ key }) => {
  filterRanges[key].addEventListener('input', () => {
    const value = parseInt(filterRanges[key].value, 10) || 0;
    if (!editor.singleImage()) return;
    editor.setFilter({ [key]: value } as Partial<FilterState>);
  });
});
$('#reset-filters').addEventListener('click', () => editor.resetFilters());

/* Canvas panel */
canvasPreset.addEventListener('change', () => {
  const preset = CANVAS_PRESETS[canvasPreset.value];
  if (!preset) return;
  canvasW.value = String(preset[0]);
  canvasH.value = String(preset[1]);
  editor.resizeCanvas(preset[0], preset[1]);
});
$('#resize-canvas').addEventListener('click', () => {
  editor.resizeCanvas(parseInt(canvasW.value, 10) || 1080, parseInt(canvasH.value, 10) || 1080);
});
bgColor.addEventListener('input', () => {
  if (bgTransparent.checked) bgTransparent.checked = false;
  editor.setBackground(bgColor.value);
});
bgTransparent.addEventListener('change', () => {
  if (bgTransparent.checked) editor.setBackground(null);
  else editor.setBackground(bgColor.value || '#ffffff');
});
$('#save-project').addEventListener('click', () => {
  void saveFile(null, editor.toProjectString(), `photoedit-project-${stamp()}.json`, 'application/json');
  setStatus('Project file is ready.');
});
$('#open-project').addEventListener('click', () => projectInput.click());
projectInput.addEventListener('change', async () => {
  const file = projectInput.files?.[0];
  projectInput.value = '';
  if (!file) return;
  try {
    await editor.loadProject(await file.text());
  } catch (error) {
    console.error(error);
    setStatus('Could not read that project file.');
  }
});
$('#new-document').addEventListener('click', () => {
  if (window.confirm('Start a new empty document? Unsaved work will be lost.')) editor.newDocument();
});
exportScaleSel.addEventListener('change', () => {
  editor.exportScale = parseInt(exportScaleSel.value, 10) || 1;
});
$('#export-png').addEventListener('click', () => exportAs('png'));
$('#export-jpg').addEventListener('click', () => exportAs('jpg'));
$('#export-svg').addEventListener('click', () => exportAs('svg'));

/* ------------------------------------------------------------------ */
/* Keyboard shortcuts                                                  */
/* ------------------------------------------------------------------ */

window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName ?? '';
  const typing =
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || target?.isContentEditable === true;
  const text = editor.singleText();
  const editing = !!(text && (text as any).isEditing);
  if (typing || editing) return;

  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();

  if (mod && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) void editor.redo();
    else void editor.undo();
    return;
  }
  if (mod && key === 'y') {
    event.preventDefault();
    void editor.redo();
    return;
  }
  if (mod && key === 'd') {
    event.preventDefault();
    void editor.duplicate();
    return;
  }
  if (mod && key === 'g') {
    event.preventDefault();
    if (event.shiftKey) editor.ungroup();
    else editor.group();
    return;
  }
  if (mod && key === 'a') {
    event.preventDefault();
    editor.selectAll();
    return;
  }
  if (mod && key === 's') {
    event.preventDefault();
    void saveFile(null, editor.toProjectString(), `photoedit-project-${stamp()}.json`, 'application/json');
    setStatus('Project file is ready.');
    return;
  }
  if (mod || event.altKey) return;

  if (key === 'delete' || key === 'backspace') {
    event.preventDefault();
    editor.deleteSelection();
    return;
  }
  if (key === 'escape') {
    if (editor.tool === 'pen' || editor.tool === 'crop') editor.cancelToolAction();
    else editor.deselect();
    return;
  }
  if (key === 'enter' && editor.tool === 'pen') {
    event.preventDefault();
    editor.finishPen();
    return;
  }
  if (key.startsWith('arrow')) {
    if (!editor.getSelection().length) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
    const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
    editor.nudge(dx, dy);
    return;
  }
  const toolKeys: Record<string, ToolId> = {
    v: 'select', t: 'text', p: 'pen', b: 'brush', r: 'rect', e: 'ellipse', l: 'line', s: 'star', c: 'crop',
  };
  if (toolKeys[key]) {
    editor.setTool(toolKeys[key]);
    return;
  }
  if (key === '+' || key === '=') {
    editor.zoomIn();
    return;
  }
  if (key === '-') {
    editor.zoomOut();
    return;
  }
  if (key === '0') editor.zoomFit();
});

/* ------------------------------------------------------------------ */
/* Drag and drop                                                       */
/* ------------------------------------------------------------------ */

['dragover', 'drop'].forEach((type) => {
  wrap.addEventListener(type, (event) => {
    event.preventDefault();
    if (type === 'drop') {
      const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
      if (files.length) {
        editor.importFiles(files).catch((error) => {
          console.error(error);
          setStatus('Could not load that image.');
        });
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* Resize & orientation                                                */
/* ------------------------------------------------------------------ */

let fitTimer: number | undefined;
function handleResize() {
  window.clearTimeout(fitTimer);
  fitTimer = window.setTimeout(() => {
    if (!isMobile()) inspector.classList.remove('open');
    editor.fit();
    syncDock();
  }, 100);
}
window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', handleResize);
if (window.matchMedia) {
  const mq = window.matchMedia('(max-width: 760px)');
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handleResize);
  else if (typeof (mq as any).addListener === 'function') (mq as any).addListener(handleResize);
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

editor.setTool('select', { quiet: true });
requestAnimationFrame(() => {
  editor.fit();
  syncUI();
  setStatus('Import a photo, add text, or pick a shape to start.');
});
