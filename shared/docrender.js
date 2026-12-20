// Turns a design document (see ops.js) into Fabric.js objects. Shared by the editor
// (interactive canvas) and the headless renderer (snapshots / export), so what Claude
// sees is what the user sees. Needs the global `fabric` (Fabric.js v6 UMD build).

const F = globalThis.fabric;
// Canvas2D filters: slower than WebGL but no texture-size limit and identical everywhere.
F.config.configure({ enableGLFiltering: false });

export const BLEND = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken',
  lighten: 'lighten', 'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light',
  'soft-light': 'soft-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue',
  saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};

// ---------- fonts ----------
const SYSTEM_FONTS = new Set(['arial', 'helvetica', 'impact', 'georgia', 'times new roman', 'verdana', 'tahoma',
  'trebuchet ms', 'courier new', 'segoe ui', 'sans-serif', 'serif', 'monospace', 'system-ui', 'arial black']);
const fontCss = new Map();
const fontFaces = new Map();

function loadFontCss(family) {
  if (fontCss.has(family)) return fontCss.get(family);
  const w = '100,200,300,400,500,600,700,800,900';
  const wi = w.split(',').map((x) => x + 'italic').join(',');
  const href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(family)}:${w},${wi}&display=block`;
  const p = new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve(true);
    link.onerror = () => resolve(false);
    document.head.appendChild(link);
    setTimeout(() => resolve(false), 8000);
  });
  fontCss.set(family, p);
  return p;
}

export async function ensureFont(family, weight = 400, style = 'normal') {
  if (!family || SYSTEM_FONTS.has(family.toLowerCase())) return true;
  const key = `${family}|${weight}|${style}`;
  if (fontFaces.has(key)) return fontFaces.get(key);
  const p = (async () => {
    const ok = await loadFontCss(family);
    if (!ok) return false;
    try {
      await Promise.race([
        document.fonts.load(`${style} ${weight} 48px "${family}"`, 'AaBb'),
        new Promise((r) => setTimeout(r, 8000)),
      ]);
    } catch { /* ignore */ }
    F.cache.clearFontCache(family);
    return document.fonts.check(`${style} ${weight} 48px "${family}"`);
  })();
  fontFaces.set(key, p);
  return p;
}

export async function ensureDocFonts(doc) {
  await Promise.all(doc.layers.filter((l) => l.type === 'text').map((l) => ensureFont(l.fontFamily, l.fontWeight, l.fontStyle)));
}

// ---------- images ----------
const imgCache = new Map();
// The web version keeps images in browser storage: it sets globalThis.DS_RESOLVE to turn
// an /assets/... address into something an <img> can load.
export const resolveSrc = async (src) => (globalThis.DS_RESOLVE ? globalThis.DS_RESOLVE(src) : src);
export function loadImg(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => { imgCache.delete(src); reject(new Error('Could not load image ' + src)); };
    resolveSrc(src).then((u) => { img.src = u; }, (e) => { imgCache.delete(src); reject(e); });
  });
  imgCache.set(src, p);
  return p;
}

// ---------- paint helpers ----------
export function makeGradient(g, w, h) {
  if (!g || !g.stops) return null;
  const colorStops = g.stops.map((s) => ({ offset: s.offset, color: s.color }));
  if (g.type === 'radial') {
    const r = Math.max(w, h) / 2;
    return new F.Gradient({ type: 'radial', gradientUnits: 'pixels', coords: { x1: w / 2, y1: h / 2, r1: 0, x2: w / 2, y2: h / 2, r2: r }, colorStops });
  }
  const a = ((g.angle ?? 180) * Math.PI) / 180;
  const sin = Math.sin(a), cos = Math.cos(a);
  const L = (Math.abs(w * sin) + Math.abs(h * cos)) / 2;
  return new F.Gradient({
    type: 'linear', gradientUnits: 'pixels',
    coords: { x1: w / 2 - sin * L, y1: h / 2 + cos * L, x2: w / 2 + sin * L, y2: h / 2 - cos * L },
    colorStops,
  });
}

export function cssGradient(g) {
  if (!g) return '';
  const stops = g.stops.map((s) => `${s.color} ${Math.round(s.offset * 100)}%`).join(', ');
  return g.type === 'radial' ? `radial-gradient(circle, ${stops})` : `linear-gradient(${g.angle ?? 180}deg, ${stops})`;
}

function makeShadow(s) {
  if (!s) return null;
  return new F.Shadow({ color: s.color || 'rgba(0,0,0,0.5)', blur: s.blur ?? 20, offsetX: s.offsetX ?? 0, offsetY: s.offsetY ?? 8, nonScaling: true });
}

export function starPoints(n, inner, w, h) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? 1 : inner;
    const a = (Math.PI * i) / n - Math.PI / 2;
    pts.push({ x: (w / 2) * (1 + r * Math.cos(a)), y: (h / 2) * (1 + r * Math.sin(a)) });
  }
  return pts;
}

export function polygonPoints(n, w, h) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n - Math.PI / 2;
    pts.push({ x: (w / 2) * (1 + Math.cos(a)), y: (h / 2) * (1 + Math.sin(a)) });
  }
  return pts;
}

export function backgroundFill(doc) {
  const bg = doc.background || { type: 'solid', color: '#ffffff' };
  if (bg.type === 'solid') return bg.color;
  return makeGradient(bg, doc.width, doc.height);
}

function kindOf(layer) {
  return layer.type === 'shape' ? `shape:${layer.shape}` : layer.type;
}

// ---------- create / update ----------
async function createObject(layer) {
  let obj;
  switch (kindOf(layer)) {
    case 'text':
      obj = new F.Textbox(layer.text || ' ', { splitByGrapheme: false });
      break;
    case 'image': {
      const el = await loadImg(layer.src);
      obj = new F.FabricImage(el);
      obj._dsSrc = layer.src;
      break;
    }
    case 'shape:rect': obj = new F.Rect(); break;
    case 'shape:ellipse': obj = new F.Ellipse(); break;
    case 'shape:triangle': obj = new F.Triangle(); break;
    case 'shape:line': obj = new F.Line([0, 0, 100, 0]); break;
    case 'shape:star':
    case 'shape:polygon': obj = new F.Polygon([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]); break;
    case 'shape:path': obj = new F.Path(layer.path || 'M 0 0 L 1 1'); obj._dsPath = layer.path; break;
    default: throw new Error('Unknown layer kind ' + kindOf(layer));
  }
  obj.layerId = layer.id;
  obj.layerKind = kindOf(layer);
  obj.set({ originX: 'center', originY: 'center', strokeUniform: true, objectCaching: true });
  return obj;
}

async function applyLayer(obj, layer, opts) {
  const common = {
    visible: layer.visible !== false,
    opacity: layer.opacity ?? 1,
    globalCompositeOperation: BLEND[layer.blendMode] || 'source-over',
    angle: layer.rotation || 0,
    shadow: makeShadow(layer.shadow),
    selectable: !!opts.interactive && !layer.locked,
    evented: !!opts.interactive && !layer.locked,
    flipX: !!layer.flipX,
    flipY: !!layer.flipY,
  };
  let w = Math.max(1, layer.width || 1), h = Math.max(1, layer.height || 1);
  let sx = 1, sy = 1;

  switch (obj.layerKind) {
    case 'text': {
      if (!obj.isEditing) obj.set({ text: layer.text ?? '' });
      obj.set({
        fontFamily: layer.fontFamily, fontSize: layer.fontSize, fontWeight: layer.fontWeight,
        fontStyle: layer.fontStyle || 'normal', lineHeight: layer.lineHeight ?? 1.15,
        charSpacing: ((layer.letterSpacing || 0) / (layer.fontSize || 1)) * 1000,
        textAlign: layer.align || 'left', underline: !!layer.underline,
        stroke: layer.stroke && layer.strokeWidth ? layer.stroke : null, strokeWidth: layer.strokeWidth || 0,
        paintFirst: 'stroke', width: w, scaleX: 1, scaleY: 1,
      });
      obj.initDimensions();
      h = obj.height;
      obj.set({ fill: layer.gradient ? makeGradient(layer.gradient, obj.width, obj.height) : layer.fill || '#000' });
      break;
    }
    case 'image': {
      if (obj._dsSrc !== layer.src) {
        const el = await loadImg(layer.src);
        obj.setElement(el);
        obj._dsSrc = layer.src;
        obj._dsFilterKey = null;
      }
      const el = obj._originalElement || obj.getElement();
      const nw = el.naturalWidth || el.width, nh = el.naturalHeight || el.height;
      const c = layer.crop || { x: 0, y: 0, width: nw, height: nh };
      const cw = Math.max(1, Math.min(c.width, nw - c.x)), ch = Math.max(1, Math.min(c.height, nh - c.y));
      sx = w / cw; sy = h / ch;
      const fkey = JSON.stringify(layer.filters || {});
      if (obj._dsFilterKey !== fkey) {
        const f = layer.filters || {};
        const list = [];
        if (f.brightness) list.push(new F.filters.Brightness({ brightness: f.brightness }));
        if (f.contrast) list.push(new F.filters.Contrast({ contrast: f.contrast }));
        if (f.saturation) list.push(new F.filters.Saturation({ saturation: f.saturation }));
        if (f.grayscale) list.push(new F.filters.Grayscale());
        if (f.blur) list.push(new F.filters.Blur({ blur: f.blur }));
        obj.filters = list;
        obj.applyFilters();
        obj._dsFilterKey = fkey;
      }
      obj.set({ cropX: c.x, cropY: c.y, width: cw, height: ch, scaleX: sx, scaleY: sy });
      if (layer.mask === 'ellipse') {
        obj.clipPath = new F.Ellipse({ rx: cw / 2, ry: ch / 2, originX: 'center', originY: 'center', left: 0, top: 0 });
      } else if (layer.cornerRadius) {
        obj.clipPath = new F.Rect({ width: cw, height: ch, rx: layer.cornerRadius / sx, ry: layer.cornerRadius / sy, originX: 'center', originY: 'center', left: 0, top: 0 });
      } else obj.clipPath = undefined;
      break;
    }
    default: {
      // shapes
      const stroke = layer.stroke && layer.strokeWidth ? layer.stroke : null;
      const paint = { stroke, strokeWidth: stroke ? layer.strokeWidth : 0, strokeDashArray: layer.dash || null, strokeLineJoin: 'round' };
      if (obj.layerKind === 'shape:rect') {
        obj.set({ ...paint, width: w, height: h, rx: layer.cornerRadius || 0, ry: layer.cornerRadius || 0, scaleX: 1, scaleY: 1 });
      } else if (obj.layerKind === 'shape:ellipse') {
        obj.set({ ...paint, rx: w / 2, ry: h / 2, scaleX: 1, scaleY: 1 });
      } else if (obj.layerKind === 'shape:triangle') {
        obj.set({ ...paint, width: w, height: h, scaleX: 1, scaleY: 1 });
      } else if (obj.layerKind === 'shape:line') {
        const sw = Math.max(1, layer.strokeWidth || 4);
        h = sw;
        obj.set({ x1: -w / 2, y1: 0, x2: w / 2, y2: 0, stroke: layer.stroke || layer.fill || '#000', strokeWidth: sw, strokeLineCap: 'round', strokeDashArray: layer.dash || null, scaleX: 1, scaleY: 1 });
        // Line keeps its own geometry; normalise to our centre-origin model
        obj.setCoords();
      } else if (obj.layerKind === 'shape:path') {
        // Brush stroke: the colour (or gradient) paints the line itself
        if (obj._dsPath !== layer.path) { obj._setPath(layer.path || 'M 0 0 L 1 1'); obj._dsPath = layer.path; }
        sx = w / Math.max(1, obj.width); sy = h / Math.max(1, obj.height);
        obj.set({
          fill: null, strokeDashArray: layer.dash || null, strokeLineCap: 'round', strokeLineJoin: 'round',
          strokeWidth: Math.max(0.5, layer.strokeWidth || 8), objectCaching: !layer.softness,
          stroke: layer.gradient ? makeGradient(layer.gradient, Math.max(1, obj.width), Math.max(1, obj.height)) : layer.fill || layer.stroke || '#000',
          scaleX: sx, scaleY: sy,
        });
        softEdge(obj, layer.softness || 0);
      } else {
        const key = `${obj.layerKind}|${layer.points}|${layer.innerRadius}|${layer.sides}`;
        if (obj._dsPolyKey !== key) {
          const pts = obj.layerKind === 'shape:star'
            ? starPoints(Math.max(3, layer.points || 5), layer.innerRadius ?? 0.5, 100, 100)
            : polygonPoints(Math.max(3, layer.sides || 6), 100, 100);
          obj.set({ points: pts });
          obj.setDimensions();
          obj._dsPolyKey = key;
        }
        obj.set({ ...paint });
        sx = w / obj.width; sy = h / obj.height;
        obj.set({ scaleX: sx, scaleY: sy });
      }
      if (obj.layerKind !== 'shape:line' && obj.layerKind !== 'shape:path') {
        obj.set({ fill: layer.gradient ? makeGradient(layer.gradient, obj.width, obj.height) : layer.fill || 'transparent' });
      }
    }
  }
  obj.set(common);
  obj.set({ left: (layer.x || 0) + w / 2, top: (layer.y || 0) + h / 2 });
  obj._dsBaseScaleX = sx;
  obj._dsBaseScaleY = sy;
  obj._dsLayer = layer;
  obj.dirty = true;
  obj.setCoords();
  return obj;
}

// Soft brush: blur the stroke's edge. The blur is in design pixels, so it is scaled with the view.
function softEdge(obj, soft) {
  obj._dsSoft = soft;
  if (obj._dsSoftPatched) return;
  obj._dsSoftPatched = true;
  const base = obj._render;
  obj._render = function (ctx) {
    if (this._dsSoft > 0) {
      const m = ctx.getTransform();
      ctx.filter = `blur(${(this._dsSoft * Math.hypot(m.a, m.b)).toFixed(2)}px)`;
    }
    base.call(this, ctx);
    ctx.filter = 'none';
  };
}

// Bring a Fabric canvas in line with a document. Reuses existing objects by layer id.
export async function syncCanvas(canvas, doc, opts = {}) {
  await ensureDocFonts(doc);
  canvas.backgroundColor = backgroundFill(doc);
  const existing = new Map();
  for (const o of canvas.getObjects()) if (o.layerId) existing.set(o.layerId, o);
  const wanted = [];
  const groups = new Map((doc.groups || []).map((g) => [g.id, g]));
  for (const raw of doc.layers) {
    // a hidden or locked group hides / locks everything in it
    const g = raw.group && groups.get(raw.group);
    const layer = g && (g.visible === false || g.locked) ? { ...raw, visible: raw.visible !== false && g.visible !== false, locked: raw.locked || !!g.locked } : raw;
    let obj = existing.get(layer.id);
    if (obj && obj.layerKind !== kindOf(layer)) { canvas.remove(obj); obj = null; }
    try {
      if (!obj) { obj = await createObject(layer); canvas.add(obj); }
      await applyLayer(obj, layer, opts);
    } catch (err) {
      console.warn('Layer failed to render', layer.id, err);
      if (obj && !canvas.getObjects().includes(obj)) obj = null;
    }
    existing.delete(layer.id);
    if (obj) wanted.push(obj);
  }
  for (const o of existing.values()) canvas.remove(o);
  // stacking order: helper objects (guides, crop UI) stay on top
  wanted.forEach((o, i) => { if (canvas.getObjects().indexOf(o) !== i) canvas.moveObjectTo(o, i); });
  canvas.requestRenderAll();
}

// Read an object's on-canvas geometry back into layer fields (after the user moved/resized it).
export function readGeometry(obj, layer) {
  const m = F.util.qrDecompose(obj.calcTransformMatrix());
  const out = { rotation: Math.round(((m.angle % 360) + 360) % 360 * 100) / 100 };
  const rsx = Math.abs(m.scaleX) / (obj._dsBaseScaleX || 1);
  const rsy = Math.abs(m.scaleY) / (obj._dsBaseScaleY || 1);
  let w, h;
  if (obj.layerKind === 'text') {
    if (Math.abs(rsx - 1) > 0.001 || Math.abs(rsy - 1) > 0.001) {
      out.fontSize = Math.max(4, Math.round(layer.fontSize * rsy * 10) / 10);
      if (layer.strokeWidth) out.strokeWidth = Math.round(layer.strokeWidth * rsy * 10) / 10;
      if (layer.letterSpacing) out.letterSpacing = Math.round(layer.letterSpacing * rsy * 10) / 10;
    }
    w = obj.width * rsx;
    h = obj.height * rsy;
    out.text = obj.text;
  } else if (obj.layerKind === 'shape:line') {
    w = layer.width * rsx;
    h = Math.max(1, layer.strokeWidth || 4);
  } else {
    w = layer.width * rsx;
    h = layer.height * rsy;
  }
  out.width = Math.round(w * 10) / 10;
  out.height = Math.round(h * 10) / 10;
  out.x = Math.round((m.translateX - w / 2) * 10) / 10;
  out.y = Math.round((m.translateY - h / 2) * 10) / 10;
  return out;
}

// Bounds of every layer as drawn (text height is only known after layout).
export function measure(canvas) {
  const out = {};
  for (const o of canvas.getObjects()) {
    if (!o.layerId) continue;
    const r = o.getBoundingRect();
    out[o.layerId] = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    if (o.layerKind === 'text') out[o.layerId].lines = o._textLines ? o._textLines.length : undefined;
  }
  return out;
}
