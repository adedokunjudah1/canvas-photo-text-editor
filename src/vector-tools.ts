/* Geometry, tracing, envelope and mesh helpers for PhotoEdit. These functions do not touch the Fabric canvas. */

import { hexToRgb, parseColor, rgbToHex, type RGB } from './color';

export interface XY {
  x: number;
  y: number;
}

/** A curve node. Handle positions are absolute, in the same space as the anchor. */
export interface CurveNode {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
}

type Matrix = [number, number, number, number, number, number];

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/* ----------------------------- curves ----------------------------- */

export function nodesFromPoints(points: XY[], closed = false): CurveNode[] {
  const n = points.length;
  if (!n) return [];
  const tangent = (i: number): XY => {
    if (n === 1) return { x: 0, y: 0 };
    if (closed) {
      const prev = points[(i - 1 + n) % n];
      const next = points[(i + 1) % n];
      return { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
    }
    if (i === 0) {
      return { x: (points[1].x - points[0].x) / 3, y: (points[1].y - points[0].y) / 3 };
    }
    if (i === n - 1) {
      return {
        x: (points[n - 1].x - points[n - 2].x) / 3,
        y: (points[n - 1].y - points[n - 2].y) / 3,
      };
    }
    return {
      x: (points[i + 1].x - points[i - 1].x) / 6,
      y: (points[i + 1].y - points[i - 1].y) / 6,
    };
  };
  return points.map((p, i) => {
    const t = tangent(i);
    return { x: p.x, y: p.y, inX: p.x - t.x, inY: p.y - t.y, outX: p.x + t.x, outY: p.y + t.y };
  });
}

export function curvePathData(nodes: CurveNode[], closed: boolean): string {
  if (!nodes.length) return '';
  let d = `M ${round2(nodes[0].x)} ${round2(nodes[0].y)}`;
  const segments = closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < segments; i += 1) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    d += ` C ${round2(a.outX)} ${round2(a.outY)} ${round2(b.inX)} ${round2(b.inY)} ${round2(b.x)} ${round2(b.y)}`;
  }
  if (closed) d += ' Z';
  return d;
}

export function transformNodes(nodes: CurveNode[], matrix: Matrix): CurveNode[] {
  const [a, b, c, d, e, f] = matrix;
  const tx = (x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
  return nodes.map((n) => {
    const p = tx(n.x, n.y);
    const pin = tx(n.inX, n.inY);
    const pout = tx(n.outX, n.outY);
    return { x: p.x, y: p.y, inX: pin.x, inY: pin.y, outX: pout.x, outY: pout.y };
  });
}

export function smoothNodes(nodes: CurveNode[], closed: boolean): CurveNode[] {
  return nodesFromPoints(nodes.map((n) => ({ x: n.x, y: n.y })), closed);
}

export function cornerNodes(nodes: CurveNode[]): CurveNode[] {
  return nodes.map((n) => ({ x: n.x, y: n.y, inX: n.x, inY: n.y, outX: n.x, outY: n.y }));
}

/** Split the cubic segment after node `index` at its midpoint. Returns the new node list and its index. */
export function splitCurveSegment(
  nodes: CurveNode[],
  closed: boolean,
  index: number,
): { nodes: CurveNode[]; index: number } {
  const n = nodes.length;
  const a = nodes[index];
  const b = nodes[(index + 1) % n];
  const lerp = (p: XY, q: XY): XY => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const p0 = { x: a.x, y: a.y };
  const p1 = { x: a.outX, y: a.outY };
  const p2 = { x: b.inX, y: b.inY };
  const p3 = { x: b.x, y: b.y };
  const q0 = lerp(p0, p1);
  const q1 = lerp(p1, p2);
  const q2 = lerp(p2, p3);
  const r0 = lerp(q0, q1);
  const r1 = lerp(q1, q2);
  const s = lerp(r0, r1);
  const next = nodes.map((node) => ({ ...node }));
  next[index] = { ...a, outX: q0.x, outY: q0.y };
  const bIndex = (index + 1) % n;
  next[bIndex] = { ...b, inX: q2.x, inY: q2.y };
  const inserted: CurveNode = { x: s.x, y: s.y, inX: r0.x, inY: r0.y, outX: r1.x, outY: r1.y };
  const insertAt = index === n - 1 ? n : index + 1;
  next.splice(insertAt, 0, inserted);
  return { nodes: next, index: insertAt };
}

export function curveMidpoint(nodes: CurveNode[], closed: boolean, index: number): XY {
  const n = nodes.length;
  const a = nodes[index];
  const b = nodes[(index + 1) % n];
  const lerp = (p: XY, q: XY): XY => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const q0 = lerp({ x: a.x, y: a.y }, { x: a.outX, y: a.outY });
  const q1 = lerp({ x: a.outX, y: a.outY }, { x: b.inX, y: b.inY });
  const q2 = lerp({ x: b.inX, y: b.inY }, { x: b.x, y: b.y });
  const r0 = lerp(q0, q1);
  const r1 = lerp(q1, q2);
  return lerp(r0, r1);
}

/* ----------------------------- tracing ---------------------------- */

export interface TraceOptions {
  mode: 'silhouette' | 'outline' | 'colors';
  colors: number;
  /** Higher detail uses a larger work grid. */
  detail?: number;
  threshold?: number;
  foreground?: string;
  background?: string;
}

export interface TraceLayer {
  color: string;
  /** Closed loops in grid cell units (0..width, 0..height). */
  loops: XY[][];
}

export interface TraceResult {
  width: number;
  height: number;
  layers: TraceLayer[];
}

function distanceToSegment(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdp(points: XY[], eps: number): XY[] {
  if (points.length < 3) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  let index = -1;
  let maxDist = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const dist = distanceToSegment(points[i], first, last);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist <= eps || index < 0) return [first, last];
  const left = rdp(points.slice(0, index + 1), eps);
  const right = rdp(points.slice(index), eps);
  return [...left.slice(0, -1), ...right];
}

function simplifyLoop(points: XY[], eps: number): XY[] {
  const n = points.length;
  if (n <= 4) return points;
  let far = 0;
  let maxDist = -1;
  for (let i = 1; i < n; i += 1) {
    const d = (points[i].x - points[0].x) ** 2 + (points[i].y - points[0].y) ** 2;
    if (d > maxDist) {
      maxDist = d;
      far = i;
    }
  }
  if (far === 0) return points;
  const a = rdp(points.slice(0, far + 1), eps);
  const b = rdp([...points.slice(far), points[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Turn a binary grid mask into closed outline loops along cell edges. */
export function maskToLoops(mask: Uint8Array, width: number, height: number, eps = 0.65): XY[][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  const edges = new Map<string, XY[]>();
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const key = `${x1},${y1}`;
    const list = edges.get(key);
    if (list) list.push({ x: x2, y: y2 });
    else edges.set(key, [{ x: x2, y: y2 }]);
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) add(x, y, x + 1, y);
      if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!on(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops: XY[][] = [];
  for (const key of Array.from(edges.keys())) {
    while ((edges.get(key)?.length ?? 0) > 0) {
      const startList = edges.get(key)!;
      const first = startList.shift()!;
      const [sx, sy] = key.split(',').map(Number);
      const loop: XY[] = [{ x: sx, y: sy }];
      let cur = first;
      let guard = 0;
      while (!(cur.x === sx && cur.y === sy) && guard < width * height * 8) {
        loop.push(cur);
        const outs = edges.get(`${cur.x},${cur.y}`);
        if (!outs || outs.length === 0) break;
        cur = outs.shift()!;
        guard += 1;
      }
      if (loop.length >= 3) loops.push(simplifyLoop(loop, eps));
    }
  }
  return loops;
}

function otsuThreshold(lum: Float32Array, alpha: Uint8ClampedArray): number {
  const hist = new Array<number>(256).fill(0);
  let total = 0;
  for (let i = 0; i < lum.length; i += 1) {
    if (alpha[i] > 24) {
      hist[clamp(Math.round(lum[i]), 0, 255)] += 1;
      total += 1;
    }
  }
  if (!total) return 128;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const variance = wB * wF * (mB - mF) * (mB - mF);
    if (variance > bestVar) {
      bestVar = variance;
      best = t;
    }
  }
  return best;
}

function kmeans(work: ImageData, k: number, lum: Float32Array): RGB[] {
  const { width, height, data } = work;
  const n = width * height;
  const opaque: number[] = [];
  for (let i = 0; i < n; i += 1) if (data[i * 4 + 3] > 24) opaque.push(i);
  if (!opaque.length) return [];
  opaque.sort((a, b) => lum[a] - lum[b]);
  const kk = Math.max(1, Math.min(k, opaque.length));
  const centers: RGB[] = [];
  for (let c = 0; c < kk; c += 1) {
    const i = opaque[Math.min(opaque.length - 1, Math.floor(((c + 0.5) / kk) * opaque.length))];
    centers.push({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] });
  }
  const assign = new Uint8Array(n);
  for (let iter = 0; iter < 8; iter += 1) {
    const sums = centers.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (const i of opaque) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < kk; c += 1) {
        const dr = r - centers[c].r;
        const dg = g - centers[c].g;
        const db = b - centers[c].b;
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
      sums[best].r += r;
      sums[best].g += g;
      sums[best].b += b;
      sums[best].n += 1;
    }
    for (let c = 0; c < kk; c += 1) {
      if (sums[c].n) {
        centers[c] = {
          r: Math.round(sums[c].r / sums[c].n),
          g: Math.round(sums[c].g / sums[c].n),
          b: Math.round(sums[c].b / sums[c].n),
        };
      }
    }
  }
  // Final assignment, then sort clusters from dark to light.
  for (const i of opaque) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < kk; c += 1) {
      const d = (r - centers[c].r) ** 2 + (g - centers[c].g) ** 2 + (b - centers[c].b) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    assign[i] = best;
  }
  return centers;
}

export function traceImageData(work: ImageData, options: TraceOptions): TraceResult {
  const { width, height, data } = work;
  const n = width * height;
  const lum = new Float32Array(n);
  const alpha = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    alpha[i] = data[i * 4 + 3];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  const result: TraceResult = { width, height, layers: [] };
  if (options.mode === 'silhouette' || options.mode === 'outline') {
    const threshold = options.threshold ?? otsuThreshold(lum, alpha);
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) mask[i] = alpha[i] > 24 && lum[i] <= threshold ? 1 : 0;
    const loops = maskToLoops(mask, width, height, 0.75);
    if (options.mode === 'outline') {
      result.layers.push({
        color: options.background ?? '#FFFFFF',
        loops: [[{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]],
      });
    }
    if (loops.length) result.layers.push({ color: options.foreground ?? '#111827', loops });
    return result;
  }

  const k = clamp(Math.round(options.colors) || 8, 2, 16);
  const centers = kmeans(work, k, lum);
  if (!centers.length) return result;
  const order = centers
    .map((rgb, i) => ({ rgb, i, lum: 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b }))
    .sort((a, b) => a.lum - b.lum);
  const rankOfCenter = new Uint8Array(centers.length);
  order.forEach((item, rank) => {
    rankOfCenter[item.i] = rank;
  });
  const rank = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (alpha[i] <= 24) continue;
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < centers.length; c += 1) {
      const d = (r - centers[c].r) ** 2 + (g - centers[c].g) ** 2 + (b - centers[c].b) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    rank[i] = rankOfCenter[best];
  }
  const mask = new Uint8Array(n);
  for (let layer = 0; layer < order.length; layer += 1) {
    for (let i = 0; i < n; i += 1) {
      mask[i] = alpha[i] > 24 && rank[i] <= layer ? 1 : 0;
    }
    const loops = maskToLoops(mask, width, height, 0.65);
    result.layers.push({ color: rgbToHex(order[layer].rgb), loops });
  }
  return result;
}

/* ----------------------------- envelope --------------------------- */

export type EnvelopePreset = 'bulge' | 'pinch' | 'arc' | 'wave' | 'flag' | 'perspective';

export const ENVELOPE_PRESETS: { id: EnvelopePreset; label: string }[] = [
  { id: 'bulge', label: 'Bulge' },
  { id: 'pinch', label: 'Pinch' },
  { id: 'arc', label: 'Arc' },
  { id: 'wave', label: 'Wave' },
  { id: 'flag', label: 'Flag' },
  { id: 'perspective', label: 'Perspective' },
];

function sampleBilinear(src: ImageData, fx: number, fy: number, out: Uint8ClampedArray): void {
  const { width: w, height: h, data } = src;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  for (let c = 0; c < 4; c += 1) {
    out[c] = Math.round(data[i00 + c] * w00 + data[i10 + c] * w10 + data[i01 + c] * w01 + data[i11 + c] * w11);
  }
}

/** Warp a rendered object canvas with a smooth envelope. Alpha outside the envelope stays transparent. */
export function warpCanvas(source: HTMLCanvasElement, preset: EnvelopePreset, strength: number): HTMLCanvasElement {
  const w = source.width;
  const h = source.height;
  const s = clamp(strength, 0, 1);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const out = outCtx.createImageData(w, h);
  const srcCtx = source.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h);
  const pixel = new Uint8ClampedArray(4);
  for (let y = 0; y < h; y += 1) {
    const v = h > 1 ? (y / (h - 1)) * 2 - 1 : 0;
    for (let x = 0; x < w; x += 1) {
      const u = w > 1 ? (x / (w - 1)) * 2 - 1 : 0;
      let sx = u;
      let sy = v;
      switch (preset) {
        case 'bulge': {
          const r2 = u * u + v * v;
          if (r2 < 1) {
            const f = 1 - s * 0.62 * (1 - r2);
            sx = u * f;
            sy = v * f;
          }
          break;
        }
        case 'pinch': {
          const r2 = u * u + v * v;
          if (r2 < 1) {
            const f = 1 + s * 0.68 * (1 - r2);
            sx = u * f;
            sy = v * f;
          }
          break;
        }
        case 'arc': {
          sy = v - s * 0.55 * (1 - u * u);
          sx = u * (1 - 0.06 * s * Math.abs(v));
          break;
        }
        case 'wave': {
          sx = u + s * 0.32 * Math.sin(v * Math.PI);
          sy = v + s * 0.1 * Math.sin(u * Math.PI * 2);
          break;
        }
        case 'flag': {
          sx = u + s * 0.28 * Math.sin(v * Math.PI * 1.5) * (0.55 + 0.45 * ((u + 1) / 2));
          sy = v + s * 0.14 * Math.sin(u * Math.PI * 2);
          break;
        }
        case 'perspective': {
          sx = u / (1 + s * 0.55 * v);
          sy = v;
          break;
        }
      }
      if (sx < -1 || sx > 1 || sy < -1 || sy > 1) continue;
      const fx = ((sx + 1) / 2) * (w - 1);
      const fy = ((sy + 1) / 2) * (h - 1);
      sampleBilinear(src, fx, fy, pixel);
      const o = (y * w + x) * 4;
      out.data[o] = pixel[0];
      out.data[o + 1] = pixel[1];
      out.data[o + 2] = pixel[2];
      out.data[o + 3] = pixel[3];
    }
  }
  outCtx.putImageData(out, 0, 0);
  return outCanvas;
}

/* ------------------------------ mesh ------------------------------ */

const MESH_CORNERS = ['#2563eb', '#8b5cf6', '#ec4899', '#f59e0b'];

/** Build a default row-major color grid for a mesh fill. */
export function defaultMeshColors(rows: number, cols: number): string[] {
  const result: string[] = [];
  const c00 = hexToRgb(MESH_CORNERS[0])!;
  const c10 = hexToRgb(MESH_CORNERS[1])!;
  const c01 = hexToRgb(MESH_CORNERS[2])!;
  const c11 = hexToRgb(MESH_CORNERS[3])!;
  for (let r = 0; r < rows; r += 1) {
    const ty = rows > 1 ? r / (rows - 1) : 0;
    for (let c = 0; c < cols; c += 1) {
      const tx = cols > 1 ? c / (cols - 1) : 0;
      const mix = (a: number, b: number) => a + (b - a) * tx;
      const top = { r: mix(c00.r, c10.r), g: mix(c00.g, c10.g), b: mix(c00.b, c10.b) };
      const bottom = { r: mix(c01.r, c11.r), g: mix(c01.g, c11.g), b: mix(c01.b, c11.b) };
      result.push(
        rgbToHex({
          r: top.r + (bottom.r - top.r) * ty,
          g: top.g + (bottom.g - top.g) * ty,
          b: top.b + (bottom.b - top.b) * ty,
        }),
      );
    }
  }
  return result;
}

/** Draw a smooth bilinear mesh gradient as a square canvas. The colors array is row-major. */
export function createMeshCanvas(rows: number, cols: number, colors: string[], size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const rgb: RGB[] = [];
  for (let i = 0; i < rows * cols; i += 1) {
    rgb.push(parseColor(colors[i]) ?? { r: 91, g: 140, b: 255 });
  }
  const at = (r: number, c: number) => rgb[clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)];
  for (let y = 0; y < size; y += 1) {
    const gy = rows > 1 ? (y / (size - 1)) * (rows - 1) : 0;
    const r0 = Math.min(rows - 1, Math.floor(gy));
    const r1 = Math.min(rows - 1, r0 + 1);
    const ty = gy - r0;
    for (let x = 0; x < size; x += 1) {
      const gx = cols > 1 ? (x / (size - 1)) * (cols - 1) : 0;
      const c0 = Math.min(cols - 1, Math.floor(gx));
      const c1 = Math.min(cols - 1, c0 + 1);
      const tx = gx - c0;
      const p00 = at(r0, c0);
      const p10 = at(r0, c1);
      const p01 = at(r1, c0);
      const p11 = at(r1, c1);
      const mix = (a: number, b: number, c: number, d: number) =>
        (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
      const o = (y * size + x) * 4;
      img.data[o] = Math.round(mix(p00.r, p10.r, p01.r, p11.r));
      img.data[o + 1] = Math.round(mix(p00.g, p10.g, p01.g, p11.g));
      img.data[o + 2] = Math.round(mix(p00.b, p10.b, p01.b, p11.b));
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
