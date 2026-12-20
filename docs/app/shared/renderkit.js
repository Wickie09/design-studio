// Rendering helpers that run in a browser: draw a design to an image, cut out a flat
// background, measure and trim images. Used by the headless renderer (render.html, for the
// desktop server) and directly by the web version.
import { syncCanvas, measure, resolveSrc } from './docrender.js';
const fabric = window.fabric;


// Render a document to an image. Used by the server (headless browser) for snapshots and export.
export const renderDoc = async (doc, opts = {}) => {
  const scale = opts.scale || 1;
  const el = document.createElement('canvas');
  const c = new fabric.StaticCanvas(el, {
    width: Math.round(doc.width * scale), height: Math.round(doc.height * scale),
    enableRetinaScaling: false, renderOnAddRemove: false,
  });
  c.setZoom(scale);
  await syncCanvas(c, doc, { interactive: false });
  c.renderAll();
  const bounds = measure(c);
  const format = opts.format === 'jpg' || opts.format === 'jpeg' ? 'jpeg' : 'png';
  const dataUrl = c.toDataURL({ format, quality: opts.quality ?? 0.92, multiplier: 1 });
  c.dispose();
  return { dataUrl, bounds };
};

// Free, simple background removal: flood-fill from the image edges, removing pixels
// close to the edge colour, then soften the cut line.
export const keyOutBackground = async (src, tolerance = 38) => {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; resolveSrc(src).then((u) => { i.src = u; }, rej); });
  const w = img.naturalWidth, h = img.naturalHeight;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, w, h); const d = id.data;
  // reference colour = median of border pixels
  const border = [];
  for (let x = 0; x < w; x += 4) { border.push((x) * 4, ((h - 1) * w + x) * 4); }
  for (let y = 0; y < h; y += 4) { border.push((y * w) * 4, (y * w + w - 1) * 4); }
  const med = (k) => { const a = border.map((i) => d[i + k]).sort((p, q) => p - q); return a[a.length >> 1]; };
  const ref = [med(0), med(1), med(2)];
  const dist = (i) => Math.hypot(d[i] - ref[0], d[i + 1] - ref[1], d[i + 2] - ref[2]);
  const removed = new Uint8Array(w * h);
  const stack = [];
  const push = (p) => { if (!removed[p] && dist(p * 4) <= tolerance) { removed[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const p = stack.pop(); const x = p % w, y = (p / w) | 0;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
  }
  for (let p = 0; p < w * h; p++) {
    if (removed[p]) { d[p * 4 + 3] = 0; continue; }
    const x = p % w, y = (p / w) | 0;
    const edge = (x > 0 && removed[p - 1]) || (x < w - 1 && removed[p + 1]) || (y > 0 && removed[p - w]) || (y < h - 1 && removed[p + w]);
    if (edge) { const t = Math.min(1, dist(p * 4) / (tolerance * 2.2)); d[p * 4 + 3] = Math.round(d[p * 4 + 3] * t); }
  }
  ctx.putImageData(id, 0, 0);
  return cv.toDataURL('image/png');
};

async function loadPixels(src) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Cannot load ' + src)); resolveSrc(src).then((u) => { i.src = u; }, rej); });
  const w = img.naturalWidth, h = img.naturalHeight;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
  return { cv, ctx, w, h, d: ctx.getImageData(0, 0, w, h).data };
}

// Does the image already have a transparent background? (checks the border pixels)
export const imageInfo = async (src) => {
  const { w, h, d } = await loadPixels(src);
  let clear = 0, total = 0;
  const at = (x, y) => d[(y * w + x) * 4 + 3];
  for (let x = 0; x < w; x += 3) { total += 2; if (at(x, 0) < 200) clear++; if (at(x, h - 1) < 200) clear++; }
  for (let y = 0; y < h; y += 3) { total += 2; if (at(0, y) < 200) clear++; if (at(w - 1, y) < 200) clear++; }
  return { width: w, height: h, hasAlpha: clear / total > 0.5 };
};

// Crop empty borders: transparent pixels, or a flat border colour. Returns null if nothing to trim.
export const trimImage = async (src, tolerance = 24) => {
  const { cv, w, h, d } = await loadPixels(src);
  const alphaAt = (i) => d[i + 3];
  const transparentBorder = alphaAt(0) < 10 && alphaAt((w - 1) * 4) < 10 && alphaAt(((h - 1) * w) * 4) < 10;
  const ref = [d[0], d[1], d[2]];
  const empty = (i) => transparentBorder ? d[i + 3] < 10 : Math.abs(d[i] - ref[0]) + Math.abs(d[i + 1] - ref[1]) + Math.abs(d[i + 2] - ref[2]) <= tolerance;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!empty((y * w + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return { dataUrl: null };
  const pad = Math.round(Math.max(w, h) * 0.01);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  if (cw * ch > w * h * 0.96) return { dataUrl: null };
  const out = document.createElement('canvas'); out.width = cw; out.height = ch;
  out.getContext('2d').drawImage(cv, x0, y0, cw, ch, 0, 0, cw, ch);
  return { dataUrl: out.toDataURL('image/png'), box: { x: x0, y: y0, width: cw, height: ch } };
};

