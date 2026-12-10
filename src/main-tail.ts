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
