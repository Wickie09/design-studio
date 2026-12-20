var Buffer = { from(x, enc) {
  if (typeof x === 'string') { if (enc === 'base64') return Uint8Array.from(atob(x), (c) => c.charCodeAt(0)); return new TextEncoder().encode(x); }
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  return new Uint8Array(x);
} };
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // shared/ops.js
  var PRESETS = {
    "portrait-4x5": { width: 1080, height: 1350, label: "Portrait post 4:5 (1080\xD71350)" },
    square: { width: 1080, height: 1080, label: "Square post (1080\xD71080)" },
    story: { width: 1080, height: 1920, label: "Story / Reel (1080\xD71920)" },
    landscape: { width: 1920, height: 1080, label: "Landscape HD (1920\xD71080)" },
    "facebook-cover": { width: 1640, height: 624, label: "Facebook cover (1640\xD7624)" },
    "youtube-thumb": { width: 1280, height: 720, label: "YouTube thumbnail (1280\xD7720)" },
    "a4-portrait": { width: 2480, height: 3508, label: "A4 print 300dpi (2480\xD73508)" },
    "a3-portrait": { width: 3508, height: 4961, label: "A3 print 300dpi (3508\xD74961)" }
  };
  var BLEND_MODES = [
    "normal",
    "multiply",
    "screen",
    "overlay",
    "darken",
    "lighten",
    "color-dodge",
    "color-burn",
    "hard-light",
    "soft-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity"
  ];
  var SHAPES = ["rect", "ellipse", "triangle", "star", "polygon", "line", "path"];
  function newId(prefix = "l") {
    const rnd = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36).slice(-4)}${rnd}`;
  }
  var clone = (v) => v === void 0 ? void 0 : JSON.parse(JSON.stringify(v));
  function defaultBackground() {
    return { type: "solid", color: "#ffffff" };
  }
  function createDoc(opts = {}) {
    const preset = opts.preset && PRESETS[opts.preset];
    return {
      id: opts.id || newId("d"),
      name: opts.name || "Untitled design",
      width: Math.round(opts.width || preset && preset.width || 1080),
      height: Math.round(opts.height || preset && preset.height || 1350),
      background: normalizeBackground(opts.background) || defaultBackground(),
      layers: [],
      rev: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  function normalizeBackground(bg) {
    if (!bg) return null;
    if (typeof bg === "string") return { type: "solid", color: bg };
    if (bg.type === "solid" || !bg.type && bg.color) return { type: "solid", color: bg.color || "#ffffff" };
    const g = normalizeGradient(bg);
    return g || null;
  }
  function normalizeGradient(g) {
    if (!g) return null;
    if (!Array.isArray(g.stops) || g.stops.length < 2) {
      if (Array.isArray(g.colors) && g.colors.length >= 2) {
        g = { ...g, stops: g.colors.map((c, i) => ({ offset: i / (g.colors.length - 1), color: c })) };
      } else return null;
    }
    return {
      type: g.type === "radial" ? "radial" : "linear",
      angle: typeof g.angle === "number" ? g.angle : 180,
      stops: g.stops.map((s) => ({ offset: Math.max(0, Math.min(1, Number(s.offset))), color: String(s.color) }))
    };
  }
  var COMMON_DEFAULTS = {
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    rotation: 0,
    opacity: 1,
    blendMode: "normal",
    shadow: null
  };
  var TYPE_DEFAULTS = {
    text: {
      text: "Your text",
      fontFamily: "Montserrat",
      fontSize: 64,
      fontWeight: 700,
      fontStyle: "normal",
      fill: "#111111",
      gradient: null,
      letterSpacing: 0,
      lineHeight: 1.15,
      align: "left",
      stroke: null,
      strokeWidth: 0,
      underline: false,
      width: 600,
      height: null
    },
    image: {
      src: "",
      naturalWidth: 0,
      naturalHeight: 0,
      crop: null,
      filters: { blur: 0, brightness: 0, contrast: 0, saturation: 0, grayscale: false },
      cornerRadius: 0,
      mask: "none",
      flipX: false,
      flipY: false
    },
    shape: {
      shape: "rect",
      fill: "#ff5a1f",
      gradient: null,
      stroke: null,
      strokeWidth: 0,
      cornerRadius: 0,
      points: 5,
      innerRadius: 0.5,
      sides: 6,
      dash: null,
      path: null,
      // SVG path data for shape 'path' (brush strokes)
      softness: 0
      // brush strokes: blur of the edge in px (0 = hard)
    }
  };
  function normalizeLayer(layer) {
    if (!layer || !TYPE_DEFAULTS[layer.type]) throw new Error(`Unknown layer type: ${layer && layer.type}`);
    const out = { ...clone(COMMON_DEFAULTS), ...clone(TYPE_DEFAULTS[layer.type]), ...clone(layer) };
    out.id = out.id || newId(layer.type === "text" ? "t" : layer.type === "image" ? "i" : "s");
    out.name = out.name || defaultName(out);
    if (out.gradient) out.gradient = normalizeGradient(out.gradient);
    if (out.type === "image") out.filters = { ...TYPE_DEFAULTS.image.filters, ...out.filters || {} };
    if (!BLEND_MODES.includes(out.blendMode)) out.blendMode = "normal";
    if (out.type === "shape" && !SHAPES.includes(out.shape)) throw new Error(`Unknown shape: ${out.shape}. Use one of ${SHAPES.join(", ")}`);
    return out;
  }
  function defaultName(l) {
    if (l.type === "text") return String(l.text || "Text").replace(/\s+/g, " ").slice(0, 28);
    if (l.type === "image") return "Image";
    return (l.shape || "shape").replace(/^./, (c) => c.toUpperCase());
  }
  function findLayer(doc, id) {
    return doc.layers.find((l) => l.id === id) || null;
  }
  function indexOfLayer(doc, id) {
    const i = doc.layers.findIndex((l) => l.id === id);
    if (i < 0) throw new Error(`No layer with id "${id}". Call list_layers to see ids.`);
    return i;
  }
  var MERGE_KEYS = /* @__PURE__ */ new Set(["filters"]);
  function applyOps(doc, ops) {
    for (const op of ops) applyOp(doc, op);
    tidyGroups(doc);
    doc.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    return doc;
  }
  function tidyGroups(doc) {
    if (!Array.isArray(doc.groups)) doc.groups = [];
    const used = new Set(doc.layers.map((l) => l.group).filter(Boolean));
    doc.groups = doc.groups.filter((g) => used.has(g.id));
    const ids = new Set(doc.groups.map((g) => g.id));
    for (const l of doc.layers) if (l.group && !ids.has(l.group)) l.group = null;
  }
  function applyOp(doc, op) {
    switch (op.op) {
      case "add": {
        const layer = normalizeLayer(op.layer);
        if (findLayer(doc, layer.id)) layer.id = newId(layer.id.split("_")[0]);
        const idx = typeof op.index === "number" ? Math.max(0, Math.min(doc.layers.length, op.index)) : doc.layers.length;
        doc.layers.splice(idx, 0, layer);
        op.layer.id = layer.id;
        return;
      }
      case "update": {
        const l = doc.layers[indexOfLayer(doc, op.id)];
        for (const [k, v] of Object.entries(op.props || {})) {
          if (k === "id" || k === "type") continue;
          if (MERGE_KEYS.has(k) && v && typeof v === "object") l[k] = { ...l[k] || {}, ...v };
          else if (k === "gradient") l[k] = normalizeGradient(v);
          else l[k] = clone(v);
        }
        if (l.type === "shape" && !SHAPES.includes(l.shape)) throw new Error(`Unknown shape: ${l.shape}`);
        return;
      }
      case "delete": {
        doc.layers.splice(indexOfLayer(doc, op.id), 1);
        return;
      }
      case "move": {
        const i = indexOfLayer(doc, op.id);
        const [l] = doc.layers.splice(i, 1);
        let to;
        if (op.to === "top" || op.to === "front") to = doc.layers.length;
        else if (op.to === "bottom" || op.to === "back") to = 0;
        else if (op.to === "up" || op.to === "forward") to = Math.min(doc.layers.length, i + 1);
        else if (op.to === "down" || op.to === "backward") to = Math.max(0, i - 1);
        else if (typeof op.to === "number") to = Math.max(0, Math.min(doc.layers.length, op.to));
        else if (op.above || op.below) {
          const ref = indexOfLayer(doc, op.above || op.below);
          to = op.above ? ref + 1 : ref;
        } else throw new Error('move needs "to": top | bottom | up | down | <index>');
        doc.layers.splice(to, 0, l);
        return;
      }
      case "order": {
        const byId = new Map(doc.layers.map((l) => [l.id, l]));
        const next = [];
        for (const id of op.ids) if (byId.has(id)) {
          next.push(byId.get(id));
          byId.delete(id);
        }
        for (const l of byId.values()) next.push(l);
        doc.layers = next;
        return;
      }
      case "group": {
        const ids = (op.ids || []).filter((id) => findLayer(doc, id));
        if (!ids.length) throw new Error("group needs ids of existing layers");
        if (!Array.isArray(doc.groups)) doc.groups = [];
        const g = { id: op.id && !doc.groups.some((x) => x.id === op.id) ? op.id : newId("g"), name: op.name || "Group " + (doc.groups.length + 1), collapsed: false, visible: true, locked: false };
        doc.groups.push(g);
        const members = doc.layers.filter((l) => ids.includes(l.id));
        const top = Math.max(...members.map((l) => doc.layers.indexOf(l)));
        const above = doc.layers.slice(top + 1);
        const rest = doc.layers.slice(0, top + 1).filter((l) => !ids.includes(l.id));
        members.forEach((l) => {
          l.group = g.id;
        });
        doc.layers = [...rest, ...members, ...above];
        op.id = g.id;
        return;
      }
      case "ungroup": {
        for (const l of doc.layers) if (l.group === op.id) l.group = null;
        doc.groups = (doc.groups || []).filter((g) => g.id !== op.id);
        return;
      }
      case "group_update": {
        const g = (doc.groups || []).find((x) => x.id === op.id);
        if (!g) throw new Error(`No group with id "${op.id}"`);
        for (const k of ["name", "collapsed", "visible", "locked"]) if (op.props && op.props[k] !== void 0) g[k] = op.props[k];
        return;
      }
      case "group_move": {
        const members = doc.layers.filter((l) => l.group === op.id);
        if (!members.length) return;
        const rest = doc.layers.filter((l) => l.group !== op.id);
        const first = doc.layers.indexOf(members[0]);
        let at = rest.filter((l) => doc.layers.indexOf(l) < first).length;
        if (op.to === "top") at = rest.length;
        else if (op.to === "bottom") at = 0;
        else if (op.to === "up") at = Math.min(rest.length, at + 1);
        else if (op.to === "down") at = Math.max(0, at - 1);
        else if (op.above || op.below) {
          const r = rest.findIndex((l) => l.id === (op.above || op.below));
          if (r >= 0) at = op.above ? r + 1 : r;
        }
        rest.splice(at, 0, ...members);
        doc.layers = rest;
        return;
      }
      case "canvas": {
        const p = op.props || {};
        if (p.name != null) doc.name = String(p.name);
        if (p.width) doc.width = Math.round(p.width);
        if (p.height) doc.height = Math.round(p.height);
        if (p.background !== void 0) doc.background = normalizeBackground(p.background) || defaultBackground();
        if (p.guides !== void 0) doc.guides = (Array.isArray(p.guides) ? p.guides : []).filter((g) => g && (g.axis === "x" || g.axis === "y") && Number.isFinite(g.pos)).map((g) => ({ axis: g.axis, pos: Math.round(g.pos * 10) / 10 }));
        return;
      }
      case "replace": {
        const d = clone(op.doc);
        for (const k of Object.keys(doc)) delete doc[k];
        Object.assign(doc, d);
        doc.layers = (doc.layers || []).map(normalizeLayer);
        return;
      }
      default:
        throw new Error(`Unknown op: ${op.op}`);
    }
  }
  function fitImage(nw, nh, box, fit = "cover") {
    const bw = box.width, bh = box.height;
    if (!bw && !bh) return { width: nw, height: nh, crop: null };
    if (!bh) return { width: bw, height: Math.round(bw * nh / nw), crop: null };
    if (!bw) return { width: Math.round(bh * nw / nh), height: bh, crop: null };
    if (fit === "stretch") return { width: bw, height: bh, crop: null };
    if (fit === "contain") {
      const s2 = Math.min(bw / nw, bh / nh);
      return { width: Math.round(nw * s2), height: Math.round(nh * s2), crop: null, offsetX: Math.round((bw - nw * s2) / 2), offsetY: Math.round((bh - nh * s2) / 2) };
    }
    const s = Math.max(bw / nw, bh / nh);
    const cw = bw / s, ch = bh / s;
    return { width: bw, height: bh, crop: { x: Math.round((nw - cw) / 2), y: Math.round((nh - ch) / 2), width: Math.round(cw), height: Math.round(ch) } };
  }

  // shared/renderkit.js
  var renderkit_exports = {};
  __export(renderkit_exports, {
    imageInfo: () => imageInfo,
    keyOutBackground: () => keyOutBackground,
    renderDoc: () => renderDoc,
    trimImage: () => trimImage
  });

  // shared/docrender.js
  var F = globalThis.fabric;
  F.config.configure({ enableGLFiltering: false });
  var BLEND = {
    normal: "source-over",
    multiply: "multiply",
    screen: "screen",
    overlay: "overlay",
    darken: "darken",
    lighten: "lighten",
    "color-dodge": "color-dodge",
    "color-burn": "color-burn",
    "hard-light": "hard-light",
    "soft-light": "soft-light",
    difference: "difference",
    exclusion: "exclusion",
    hue: "hue",
    saturation: "saturation",
    color: "color",
    luminosity: "luminosity"
  };
  var SYSTEM_FONTS = /* @__PURE__ */ new Set([
    "arial",
    "helvetica",
    "impact",
    "georgia",
    "times new roman",
    "verdana",
    "tahoma",
    "trebuchet ms",
    "courier new",
    "segoe ui",
    "sans-serif",
    "serif",
    "monospace",
    "system-ui",
    "arial black"
  ]);
  var fontCss = /* @__PURE__ */ new Map();
  var fontFaces = /* @__PURE__ */ new Map();
  function loadFontCss(family) {
    if (fontCss.has(family)) return fontCss.get(family);
    const w = "100,200,300,400,500,600,700,800,900";
    const wi = w.split(",").map((x) => x + "italic").join(",");
    const href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(family)}:${w},${wi}&display=block`;
    const p = new Promise((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = () => resolve(true);
      link.onerror = () => resolve(false);
      document.head.appendChild(link);
      setTimeout(() => resolve(false), 8e3);
    });
    fontCss.set(family, p);
    return p;
  }
  async function ensureFont(family, weight = 400, style = "normal") {
    if (!family || SYSTEM_FONTS.has(family.toLowerCase())) return true;
    const key = `${family}|${weight}|${style}`;
    if (fontFaces.has(key)) return fontFaces.get(key);
    const p = (async () => {
      const ok = await loadFontCss(family);
      if (!ok) return false;
      try {
        await Promise.race([
          document.fonts.load(`${style} ${weight} 48px "${family}"`, "AaBb"),
          new Promise((r) => setTimeout(r, 8e3))
        ]);
      } catch {
      }
      F.cache.clearFontCache(family);
      return document.fonts.check(`${style} ${weight} 48px "${family}"`);
    })();
    fontFaces.set(key, p);
    return p;
  }
  async function ensureDocFonts(doc) {
    await Promise.all(doc.layers.filter((l) => l.type === "text").map((l) => ensureFont(l.fontFamily, l.fontWeight, l.fontStyle)));
  }
  var imgCache = /* @__PURE__ */ new Map();
  var resolveSrc = async (src) => globalThis.DS_RESOLVE ? globalThis.DS_RESOLVE(src) : src;
  function loadImg(src) {
    if (imgCache.has(src)) return imgCache.get(src);
    const p = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => {
        imgCache.delete(src);
        reject(new Error("Could not load image " + src));
      };
      resolveSrc(src).then((u) => {
        img.src = u;
      }, (e) => {
        imgCache.delete(src);
        reject(e);
      });
    });
    imgCache.set(src, p);
    return p;
  }
  function makeGradient(g, w, h) {
    if (!g || !g.stops) return null;
    const colorStops = g.stops.map((s) => ({ offset: s.offset, color: s.color }));
    if (g.type === "radial") {
      const r = Math.max(w, h) / 2;
      return new F.Gradient({ type: "radial", gradientUnits: "pixels", coords: { x1: w / 2, y1: h / 2, r1: 0, x2: w / 2, y2: h / 2, r2: r }, colorStops });
    }
    const a = (g.angle ?? 180) * Math.PI / 180;
    const sin = Math.sin(a), cos = Math.cos(a);
    const L = (Math.abs(w * sin) + Math.abs(h * cos)) / 2;
    return new F.Gradient({
      type: "linear",
      gradientUnits: "pixels",
      coords: { x1: w / 2 - sin * L, y1: h / 2 + cos * L, x2: w / 2 + sin * L, y2: h / 2 - cos * L },
      colorStops
    });
  }
  function makeShadow(s) {
    if (!s) return null;
    return new F.Shadow({ color: s.color || "rgba(0,0,0,0.5)", blur: s.blur ?? 20, offsetX: s.offsetX ?? 0, offsetY: s.offsetY ?? 8, nonScaling: true });
  }
  function starPoints(n, inner, w, h) {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 === 0 ? 1 : inner;
      const a = Math.PI * i / n - Math.PI / 2;
      pts.push({ x: w / 2 * (1 + r * Math.cos(a)), y: h / 2 * (1 + r * Math.sin(a)) });
    }
    return pts;
  }
  function polygonPoints(n, w, h) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n - Math.PI / 2;
      pts.push({ x: w / 2 * (1 + Math.cos(a)), y: h / 2 * (1 + Math.sin(a)) });
    }
    return pts;
  }
  function backgroundFill(doc) {
    const bg = doc.background || { type: "solid", color: "#ffffff" };
    if (bg.type === "solid") return bg.color;
    return makeGradient(bg, doc.width, doc.height);
  }
  function kindOf(layer) {
    return layer.type === "shape" ? `shape:${layer.shape}` : layer.type;
  }
  async function createObject(layer) {
    let obj;
    switch (kindOf(layer)) {
      case "text":
        obj = new F.Textbox(layer.text || " ", { splitByGrapheme: false });
        break;
      case "image": {
        const el = await loadImg(layer.src);
        obj = new F.FabricImage(el);
        obj._dsSrc = layer.src;
        break;
      }
      case "shape:rect":
        obj = new F.Rect();
        break;
      case "shape:ellipse":
        obj = new F.Ellipse();
        break;
      case "shape:triangle":
        obj = new F.Triangle();
        break;
      case "shape:line":
        obj = new F.Line([0, 0, 100, 0]);
        break;
      case "shape:star":
      case "shape:polygon":
        obj = new F.Polygon([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
        break;
      case "shape:path":
        obj = new F.Path(layer.path || "M 0 0 L 1 1");
        obj._dsPath = layer.path;
        break;
      default:
        throw new Error("Unknown layer kind " + kindOf(layer));
    }
    obj.layerId = layer.id;
    obj.layerKind = kindOf(layer);
    obj.set({ originX: "center", originY: "center", strokeUniform: true, objectCaching: true });
    return obj;
  }
  async function applyLayer(obj, layer, opts) {
    const common = {
      visible: layer.visible !== false,
      opacity: layer.opacity ?? 1,
      globalCompositeOperation: BLEND[layer.blendMode] || "source-over",
      angle: layer.rotation || 0,
      shadow: makeShadow(layer.shadow),
      selectable: !!opts.interactive && !layer.locked,
      evented: !!opts.interactive && !layer.locked,
      flipX: !!layer.flipX,
      flipY: !!layer.flipY
    };
    let w = Math.max(1, layer.width || 1), h = Math.max(1, layer.height || 1);
    let sx = 1, sy = 1;
    switch (obj.layerKind) {
      case "text": {
        if (!obj.isEditing) obj.set({ text: layer.text ?? "" });
        obj.set({
          fontFamily: layer.fontFamily,
          fontSize: layer.fontSize,
          fontWeight: layer.fontWeight,
          fontStyle: layer.fontStyle || "normal",
          lineHeight: layer.lineHeight ?? 1.15,
          charSpacing: (layer.letterSpacing || 0) / (layer.fontSize || 1) * 1e3,
          textAlign: layer.align || "left",
          underline: !!layer.underline,
          stroke: layer.stroke && layer.strokeWidth ? layer.stroke : null,
          strokeWidth: layer.strokeWidth || 0,
          paintFirst: "stroke",
          width: w,
          scaleX: 1,
          scaleY: 1
        });
        obj.initDimensions();
        h = obj.height;
        obj.set({ fill: layer.gradient ? makeGradient(layer.gradient, obj.width, obj.height) : layer.fill || "#000" });
        break;
      }
      case "image": {
        if (obj._dsSrc !== layer.src) {
          const el2 = await loadImg(layer.src);
          obj.setElement(el2);
          obj._dsSrc = layer.src;
          obj._dsFilterKey = null;
        }
        const el = obj._originalElement || obj.getElement();
        const nw = el.naturalWidth || el.width, nh = el.naturalHeight || el.height;
        const c = layer.crop || { x: 0, y: 0, width: nw, height: nh };
        const cw = Math.max(1, Math.min(c.width, nw - c.x)), ch = Math.max(1, Math.min(c.height, nh - c.y));
        sx = w / cw;
        sy = h / ch;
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
        if (layer.mask === "ellipse") {
          obj.clipPath = new F.Ellipse({ rx: cw / 2, ry: ch / 2, originX: "center", originY: "center", left: 0, top: 0 });
        } else if (layer.cornerRadius) {
          obj.clipPath = new F.Rect({ width: cw, height: ch, rx: layer.cornerRadius / sx, ry: layer.cornerRadius / sy, originX: "center", originY: "center", left: 0, top: 0 });
        } else obj.clipPath = void 0;
        break;
      }
      default: {
        const stroke = layer.stroke && layer.strokeWidth ? layer.stroke : null;
        const paint = { stroke, strokeWidth: stroke ? layer.strokeWidth : 0, strokeDashArray: layer.dash || null, strokeLineJoin: "round" };
        if (obj.layerKind === "shape:rect") {
          obj.set({ ...paint, width: w, height: h, rx: layer.cornerRadius || 0, ry: layer.cornerRadius || 0, scaleX: 1, scaleY: 1 });
        } else if (obj.layerKind === "shape:ellipse") {
          obj.set({ ...paint, rx: w / 2, ry: h / 2, scaleX: 1, scaleY: 1 });
        } else if (obj.layerKind === "shape:triangle") {
          obj.set({ ...paint, width: w, height: h, scaleX: 1, scaleY: 1 });
        } else if (obj.layerKind === "shape:line") {
          const sw = Math.max(1, layer.strokeWidth || 4);
          h = sw;
          obj.set({ x1: -w / 2, y1: 0, x2: w / 2, y2: 0, stroke: layer.stroke || layer.fill || "#000", strokeWidth: sw, strokeLineCap: "round", strokeDashArray: layer.dash || null, scaleX: 1, scaleY: 1 });
          obj.setCoords();
        } else if (obj.layerKind === "shape:path") {
          if (obj._dsPath !== layer.path) {
            obj._setPath(layer.path || "M 0 0 L 1 1");
            obj._dsPath = layer.path;
          }
          sx = w / Math.max(1, obj.width);
          sy = h / Math.max(1, obj.height);
          obj.set({
            fill: null,
            strokeDashArray: layer.dash || null,
            strokeLineCap: "round",
            strokeLineJoin: "round",
            strokeWidth: Math.max(0.5, layer.strokeWidth || 8),
            objectCaching: !layer.softness,
            stroke: layer.gradient ? makeGradient(layer.gradient, Math.max(1, obj.width), Math.max(1, obj.height)) : layer.fill || layer.stroke || "#000",
            scaleX: sx,
            scaleY: sy
          });
          softEdge(obj, layer.softness || 0);
        } else {
          const key = `${obj.layerKind}|${layer.points}|${layer.innerRadius}|${layer.sides}`;
          if (obj._dsPolyKey !== key) {
            const pts = obj.layerKind === "shape:star" ? starPoints(Math.max(3, layer.points || 5), layer.innerRadius ?? 0.5, 100, 100) : polygonPoints(Math.max(3, layer.sides || 6), 100, 100);
            obj.set({ points: pts });
            obj.setDimensions();
            obj._dsPolyKey = key;
          }
          obj.set({ ...paint });
          sx = w / obj.width;
          sy = h / obj.height;
          obj.set({ scaleX: sx, scaleY: sy });
        }
        if (obj.layerKind !== "shape:line" && obj.layerKind !== "shape:path") {
          obj.set({ fill: layer.gradient ? makeGradient(layer.gradient, obj.width, obj.height) : layer.fill || "transparent" });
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
  function softEdge(obj, soft) {
    obj._dsSoft = soft;
    if (obj._dsSoftPatched) return;
    obj._dsSoftPatched = true;
    const base = obj._render;
    obj._render = function(ctx) {
      if (this._dsSoft > 0) {
        const m = ctx.getTransform();
        ctx.filter = `blur(${(this._dsSoft * Math.hypot(m.a, m.b)).toFixed(2)}px)`;
      }
      base.call(this, ctx);
      ctx.filter = "none";
    };
  }
  async function syncCanvas(canvas, doc, opts = {}) {
    await ensureDocFonts(doc);
    canvas.backgroundColor = backgroundFill(doc);
    const existing = /* @__PURE__ */ new Map();
    for (const o of canvas.getObjects()) if (o.layerId) existing.set(o.layerId, o);
    const wanted = [];
    const groups = new Map((doc.groups || []).map((g) => [g.id, g]));
    for (const raw of doc.layers) {
      const g = raw.group && groups.get(raw.group);
      const layer = g && (g.visible === false || g.locked) ? { ...raw, visible: raw.visible !== false && g.visible !== false, locked: raw.locked || !!g.locked } : raw;
      let obj = existing.get(layer.id);
      if (obj && obj.layerKind !== kindOf(layer)) {
        canvas.remove(obj);
        obj = null;
      }
      try {
        if (!obj) {
          obj = await createObject(layer);
          canvas.add(obj);
        }
        await applyLayer(obj, layer, opts);
      } catch (err) {
        console.warn("Layer failed to render", layer.id, err);
        if (obj && !canvas.getObjects().includes(obj)) obj = null;
      }
      existing.delete(layer.id);
      if (obj) wanted.push(obj);
    }
    for (const o of existing.values()) canvas.remove(o);
    wanted.forEach((o, i) => {
      if (canvas.getObjects().indexOf(o) !== i) canvas.moveObjectTo(o, i);
    });
    canvas.requestRenderAll();
  }
  function measure(canvas) {
    const out = {};
    for (const o of canvas.getObjects()) {
      if (!o.layerId) continue;
      const r = o.getBoundingRect();
      out[o.layerId] = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      if (o.layerKind === "text") out[o.layerId].lines = o._textLines ? o._textLines.length : void 0;
    }
    return out;
  }

  // shared/renderkit.js
  var fabric = window.fabric;
  var renderDoc = async (doc, opts = {}) => {
    const scale = opts.scale || 1;
    const el = document.createElement("canvas");
    const c = new fabric.StaticCanvas(el, {
      width: Math.round(doc.width * scale),
      height: Math.round(doc.height * scale),
      enableRetinaScaling: false,
      renderOnAddRemove: false
    });
    c.setZoom(scale);
    await syncCanvas(c, doc, { interactive: false });
    c.renderAll();
    const bounds = measure(c);
    const format = opts.format === "jpg" || opts.format === "jpeg" ? "jpeg" : "png";
    const dataUrl = c.toDataURL({ format, quality: opts.quality ?? 0.92, multiplier: 1 });
    c.dispose();
    return { dataUrl, bounds };
  };
  var keyOutBackground = async (src, tolerance = 38) => {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      resolveSrc(src).then((u) => {
        i.src = u;
      }, rej);
    });
    const w = img.naturalWidth, h = img.naturalHeight;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const id = ctx.getImageData(0, 0, w, h);
    const d = id.data;
    const border = [];
    for (let x = 0; x < w; x += 4) {
      border.push(x * 4, ((h - 1) * w + x) * 4);
    }
    for (let y = 0; y < h; y += 4) {
      border.push(y * w * 4, (y * w + w - 1) * 4);
    }
    const med = (k) => {
      const a = border.map((i) => d[i + k]).sort((p, q) => p - q);
      return a[a.length >> 1];
    };
    const ref = [med(0), med(1), med(2)];
    const dist = (i) => Math.hypot(d[i] - ref[0], d[i + 1] - ref[1], d[i + 2] - ref[2]);
    const removed = new Uint8Array(w * h);
    const stack = [];
    const push = (p) => {
      if (!removed[p] && dist(p * 4) <= tolerance) {
        removed[p] = 1;
        stack.push(p);
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = p / w | 0;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (y > 0) push(p - w);
      if (y < h - 1) push(p + w);
    }
    for (let p = 0; p < w * h; p++) {
      if (removed[p]) {
        d[p * 4 + 3] = 0;
        continue;
      }
      const x = p % w, y = p / w | 0;
      const edge = x > 0 && removed[p - 1] || x < w - 1 && removed[p + 1] || y > 0 && removed[p - w] || y < h - 1 && removed[p + w];
      if (edge) {
        const t = Math.min(1, dist(p * 4) / (tolerance * 2.2));
        d[p * 4 + 3] = Math.round(d[p * 4 + 3] * t);
      }
    }
    ctx.putImageData(id, 0, 0);
    return cv.toDataURL("image/png");
  };
  async function loadPixels(src) {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Cannot load " + src));
      resolveSrc(src).then((u) => {
        i.src = u;
      }, rej);
    });
    const w = img.naturalWidth, h = img.naturalHeight;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { cv, ctx, w, h, d: ctx.getImageData(0, 0, w, h).data };
  }
  var imageInfo = async (src) => {
    const { w, h, d } = await loadPixels(src);
    let clear = 0, total = 0;
    const at = (x, y) => d[(y * w + x) * 4 + 3];
    for (let x = 0; x < w; x += 3) {
      total += 2;
      if (at(x, 0) < 200) clear++;
      if (at(x, h - 1) < 200) clear++;
    }
    for (let y = 0; y < h; y += 3) {
      total += 2;
      if (at(0, y) < 200) clear++;
      if (at(w - 1, y) < 200) clear++;
    }
    return { width: w, height: h, hasAlpha: clear / total > 0.5 };
  };
  var trimImage = async (src, tolerance = 24) => {
    const { cv, w, h, d } = await loadPixels(src);
    const alphaAt = (i) => d[i + 3];
    const transparentBorder = alphaAt(0) < 10 && alphaAt((w - 1) * 4) < 10 && alphaAt((h - 1) * w * 4) < 10;
    const ref = [d[0], d[1], d[2]];
    const empty = (i) => transparentBorder ? d[i + 3] < 10 : Math.abs(d[i] - ref[0]) + Math.abs(d[i + 1] - ref[1]) + Math.abs(d[i + 2] - ref[2]) <= tolerance;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!empty((y * w + x) * 4)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return { dataUrl: null };
    const pad = Math.round(Math.max(w, h) * 0.01);
    x0 = Math.max(0, x0 - pad);
    y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w - 1, x1 + pad);
    y1 = Math.min(h - 1, y1 + pad);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    if (cw * ch > w * h * 0.96) return { dataUrl: null };
    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    out.getContext("2d").drawImage(cv, x0, y0, cw, ch, 0, 0, cw, ch);
    return { dataUrl: out.toDataURL("image/png"), box: { x: x0, y: y0, width: cw, height: ch } };
  };

  // nodestub:node:child_process
  var spawn = () => {
    throw new Error("Not available in the web version");
  };

  // nodestub:node:fs
  var node_fs_default = {};

  // nodestub:node:path
  var node_path_default = {};

  // src/web/idb.ts
  var DB_NAME = "design-studio";
  var STORES = ["designs", "assets", "thumbs"];
  var dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }
  function run(store2, mode, fn) {
    return db().then((d) => new Promise((resolve, reject) => {
      const tx = d.transaction(store2, mode);
      const req = fn(tx.objectStore(store2));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Storage was refused (is the disk full?)"));
    }));
  }
  var idb = {
    get: (store2, key) => run(store2, "readonly", (s) => s.get(key)),
    put: (store2, key, value) => run(store2, "readwrite", (s) => s.put(value, key)),
    del: (store2, key) => run(store2, "readwrite", (s) => s.delete(key)),
    async entries(store2) {
      const [keys, values] = await Promise.all([
        run(store2, "readonly", (s) => s.getAllKeys()),
        run(store2, "readonly", (s) => s.getAll())
      ]);
      return keys.map((k, i) => [String(k), values[i]]);
    }
  };

  // src/web/assets.ts
  var bytes = /* @__PURE__ */ new Map();
  var blobUrls = /* @__PURE__ */ new Map();
  var ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));
  function toBytes(x) {
    if (x instanceof Uint8Array) return x;
    if (x instanceof ArrayBuffer) return new Uint8Array(x);
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    throw new Error("Expected image bytes");
  }
  function sniffType(b) {
    if (b.length < 12) return null;
    if (b[0] === 137 && ascii(b, 1, 4) === "PNG") return { ext: "png", mime: "image/png" };
    if (b[0] === 255 && b[1] === 216) return { ext: "jpg", mime: "image/jpeg" };
    if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
    if (ascii(b, 0, 3) === "GIF") return { ext: "gif", mime: "image/gif" };
    const head = new TextDecoder().decode(b.subarray(0, 400)).trim();
    if (head.startsWith("<svg") || head.startsWith("<?xml") && head.includes("<svg")) return { ext: "svg", mime: "image/svg+xml" };
    return null;
  }
  function imageSize(b, ext) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    try {
      if (ext === "png") return { width: v.getUint32(16), height: v.getUint32(20) };
      if (ext === "gif") return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
      if (ext === "webp") {
        const chunk = ascii(b, 12, 16);
        const u24 = (o) => b[o] | b[o + 1] << 8 | b[o + 2] << 16;
        if (chunk === "VP8X") return { width: 1 + u24(24), height: 1 + u24(27) };
        if (chunk === "VP8L") {
          const x = v.getUint32(21, true);
          return { width: (x & 16383) + 1, height: (x >> 14 & 16383) + 1 };
        }
        return { width: v.getUint16(26, true) & 16383, height: v.getUint16(28, true) & 16383 };
      }
      if (ext === "jpg") {
        let i = 2;
        while (i < b.length - 8) {
          if (b[i] !== 255) {
            i++;
            continue;
          }
          const marker = b[i + 1];
          if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
          i += 2 + v.getUint16(i + 2);
        }
      }
      if (ext === "svg") {
        const s = new TextDecoder().decode(b.subarray(0, 2e3));
        const w = s.match(/\bwidth="([\d.]+)/), h = s.match(/\bheight="([\d.]+)/);
        const vb = s.match(/viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/);
        if (w && h) return { width: +w[1], height: +h[1] };
        if (vb) return { width: +vb[1], height: +vb[2] };
      }
    } catch {
    }
    return { width: 1e3, height: 1e3 };
  }
  function hash(b) {
    let h1 = 3735928559, h2 = 1103547991;
    for (let i = 0; i < b.length; i++) {
      h1 = Math.imul(h1 ^ b[i], 2654435761);
      h2 = Math.imul(h2 ^ b[i], 1597334677);
    }
    h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
    h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0") + b.length.toString(16);
  }
  function info(url, b) {
    const t = sniffType(b);
    return { url, file: url, mime: t.mime, ...imageSize(b, t.ext) };
  }
  function saveAsset(buf, hint = "") {
    const b = toBytes(buf);
    const t = sniffType(b);
    if (!t) throw new Error("That file is not a supported image (PNG, JPG, WebP, GIF or SVG).");
    const base = hint ? hint.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) + "-" : "";
    const url = `/assets/${base}${hash(b).slice(0, 16)}.${t.ext}`;
    if (!bytes.has(url)) {
      bytes.set(url, b);
      idb.put("assets", url, new Blob([b], { type: t.mime })).catch((e) => console.warn("Could not store image", e));
    }
    return info(url, b);
  }
  async function loadAsset(url) {
    const have = bytes.get(url);
    if (have) return have;
    const blob = await idb.get("assets", url);
    if (!blob) return null;
    const b = new Uint8Array(await blob.arrayBuffer());
    bytes.set(url, b);
    return b;
  }
  async function importImage(source, hint = "") {
    source = String(source || "").trim();
    const local = source.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, "");
    if (local.startsWith("/assets/")) {
      const b = await loadAsset(local.split(/[?#]/)[0]);
      if (b) return info(local.split(/[?#]/)[0], b);
      throw new Error(`Unknown image ${local}`);
    }
    if (source.startsWith("data:")) {
      const m = source.match(/^data:[^;,]*(;base64)?,(.*)$/s);
      if (!m) throw new Error("Bad data URL");
      const b = m[1] ? Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[2]));
      return saveAsset(b, hint);
    }
    if (/^https?:\/\//i.test(source)) {
      let res;
      try {
        res = await fetch(source);
      } catch {
        throw new Error(`Could not download ${source}. That website does not allow other sites to load its images; download the image and drag it onto the canvas instead.`);
      }
      if (!res.ok) throw new Error(`Download failed (${res.status}) for ${source}`);
      return saveAsset(new Uint8Array(await res.arrayBuffer()), hint);
    }
    throw new Error("The web version cannot read files from your computer by path. Give an image URL or a data: URL, or ask the user to drag the image onto the canvas.");
  }
  function readAsset(url) {
    const b = bytes.get(url.split(/[?#]/)[0]);
    if (!b) throw new Error(`Image ${url} is still loading, try again in a moment.`);
    return b;
  }
  async function resolveSrc2(src) {
    if (!src || !src.startsWith("/assets/")) return src;
    const key = src.split(/[?#]/)[0];
    const known = blobUrls.get(key);
    if (known) return known;
    const b = await loadAsset(key);
    if (!b) return src;
    return srcNow(key);
  }
  function srcNow(src) {
    if (!src || !src.startsWith("/assets/")) return src;
    const key = src.split(/[?#]/)[0];
    let u = blobUrls.get(key);
    const b = bytes.get(key);
    if (!u && b) {
      u = URL.createObjectURL(new Blob([b], { type: sniffType(b)?.mime || "image/png" }));
      blobUrls.set(key, u);
    }
    return u || src;
  }
  function assetsIn(doc) {
    return (doc?.layers || []).map((l) => l.src).filter((s) => typeof s === "string" && s.startsWith("/assets/"));
  }

  // src/web/config.ts
  globalThis.DS_EDITOR_URL = location.href.split("#")[0];
  var VERSION = "0.3.0";
  var PORT = 0;
  var HOST = "web";
  var DATA_DIR = "this browser";
  var DIRS = { designs: "browser storage", assets: "browser storage", exports: "your Downloads folder", thumbs: "browser storage" };
  var KEY = "ds.settings";
  var DEFAULTS = {
    imageProvider: "pollinations",
    bgRemoval: "auto",
    openaiApiKey: "",
    openaiModel: "gpt-image-1",
    openaiQuality: "medium",
    hfToken: "",
    hfModel: "black-forest-labs/FLUX.1-schnell",
    pollinationsToken: "",
    pollinationsModel: "flux",
    removeBgApiKey: "",
    sdWebuiUrl: "http://127.0.0.1:7860",
    comfyUrl: "http://127.0.0.1:8188",
    comfyCheckpoint: "",
    incomingFolder: "",
    watchIncoming: "false",
    autoPlaceIncoming: "true",
    trimIncoming: "true"
  };
  var SECRET_KEYS = ["openaiApiKey", "hfToken", "pollinationsToken", "removeBgApiKey"];
  function readSaved() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "{}");
    } catch {
      return {};
    }
  }
  function getSettings() {
    const saved = readSaved();
    const out = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) {
      if (saved[k] !== void 0 && saved[k] !== null && saved[k] !== "") out[k] = String(saved[k]);
    }
    return out;
  }
  function saveSettings(patch) {
    const saved = readSaved();
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULTS)) continue;
      if (SECRET_KEYS.includes(k) && typeof v === "string" && v.includes("\u2022")) continue;
      saved[k] = v;
    }
    localStorage.setItem(KEY, JSON.stringify(saved));
  }
  function maskedSettings() {
    const s = getSettings();
    const out = { ...s };
    for (const k of SECRET_KEYS) out[k] = s[k] ? s[k].slice(0, 3) + "\u2022\u2022\u2022\u2022" + s[k].slice(-4) : "";
    out.dataDir = DATA_DIR;
    out.web = true;
    return out;
  }

  // src/web/bgremove.ts
  var b64 = (b) => {
    let s = "";
    for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return btoa(s);
  };
  var unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function removeBackground(buf, method, s, renderer2) {
    const b = toBytes(buf);
    let m = (method || s.bgRemoval || "auto").toLowerCase();
    if (m === "auto" || m === "rembg") m = s.removeBgApiKey ? "removebg" : "simple";
    if (m === "removebg") {
      if (!s.removeBgApiKey) throw new Error("remove.bg needs an API key (free tier at https://www.remove.bg/api). Add it in Settings.");
      const form = new FormData();
      form.append("image_file", new Blob([b]), "image.png");
      form.append("size", "auto");
      const res = await fetch("https://api.remove.bg/v1.0/removebg", { method: "POST", headers: { "X-Api-Key": s.removeBgApiKey }, body: form });
      if (!res.ok) throw new Error(`remove.bg error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return { buf: new Uint8Array(await res.arrayBuffer()), method: m };
    }
    if (m === "simple") {
      const out = await renderer2.call("keyOutBackground", `data:image/png;base64,${b64(b)}`, 38);
      return { buf: unb64(out.split(",")[1]), method: m };
    }
    throw new Error(`Unknown background removal method "${method}". Use auto, removebg or simple.`);
  }

  // src/server/providers/images.ts
  var PROVIDERS = ["pollinations", "huggingface", "openai", "sdwebui", "comfyui"];
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function scaleTo(w, h, maxSide, multiple) {
    const s = Math.min(1, maxSide / Math.max(w, h));
    const r = (v) => Math.max(multiple, Math.round(v * s / multiple) * multiple);
    return { width: r(w), height: r(h) };
  }
  async function fetchWithTimeout(url, init = {}, ms = 18e4) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } catch (e) {
      if (e.name === "AbortError") throw new Error(`Timed out after ${ms / 1e3}s waiting for ${new URL(url).host}`);
      throw e;
    } finally {
      clearTimeout(t);
    }
  }
  async function errorText(res) {
    const t = await res.text().catch(() => "");
    return `${res.status} ${res.statusText}${t ? ": " + t.slice(0, 400) : ""}`;
  }
  async function pollinations(o, s) {
    const model = o.model || s.pollinationsModel || "flux";
    const size = scaleTo(o.width, o.height, 2048, 8);
    const params = new URLSearchParams({
      width: String(size.width),
      height: String(size.height),
      model,
      nologo: "true",
      private: "true",
      seed: String(o.seed ?? Math.floor(Math.random() * 1e9))
    });
    if (o.negativePrompt) params.set("negative_prompt", o.negativePrompt);
    const headers = typeof globalThis.window === "undefined" ? { "User-Agent": "claude-design-studio" } : {};
    if (s.pollinationsToken) headers.Authorization = `Bearer ${s.pollinationsToken}`;
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(o.prompt)}?${params}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchWithTimeout(url, { headers });
      if (res.ok && (res.headers.get("content-type") || "").startsWith("image/")) {
        return { buf: Buffer.from(await res.arrayBuffer()), provider: "pollinations", model };
      }
      if (res.status === 429 || res.status >= 500) {
        await sleep(8e3 * (attempt + 1));
        continue;
      }
      throw new Error(`Pollinations error ${await errorText(res)}`);
    }
    throw new Error("Pollinations is busy (rate limited). Wait a minute and try again, or add a free token in Settings.");
  }
  async function huggingface(o, s) {
    if (!s.hfToken) throw new Error('Hugging Face needs a free access token. Create one at https://huggingface.co/settings/tokens (type "Read" with Inference permission) and paste it in Settings, or set HF_TOKEN.');
    const model = o.model || s.hfModel;
    const size = scaleTo(o.width, o.height, 1440, 16);
    const body = { inputs: o.prompt, parameters: { width: size.width, height: size.height, negative_prompt: o.negativePrompt || void 0, seed: o.seed } };
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetchWithTimeout(`https://router.huggingface.co/hf-inference/models/${model}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${s.hfToken}`, "Content-Type": "application/json", Accept: "image/png" },
        body: JSON.stringify(body)
      });
      if (res.ok) return { buf: Buffer.from(await res.arrayBuffer()), provider: "huggingface", model };
      if (res.status === 503) {
        await sleep(1e4);
        continue;
      }
      throw new Error(`Hugging Face error ${await errorText(res)}`);
    }
    throw new Error("Hugging Face model is still loading, try again in a minute.");
  }
  async function openai(o, s) {
    if (!s.openaiApiKey) throw new Error("OpenAI needs your own API key (paid per image; a ChatGPT subscription does not include it). Get one at https://platform.openai.com/api-keys and paste it in Settings, or set OPENAI_API_KEY.");
    const model = o.model || s.openaiModel || "gpt-image-1";
    const ratio = o.width / o.height;
    const size = ratio > 1.2 ? "1536x1024" : ratio < 0.83 ? "1024x1536" : "1024x1024";
    const body = { model, prompt: o.prompt, size, n: 1, quality: o.quality || s.openaiQuality || "medium" };
    if (model.startsWith("gpt-image")) {
      body.output_format = "png";
      if (o.transparent) body.background = "transparent";
    } else {
      body.response_format = "b64_json";
      delete body.quality;
    }
    const res = await fetchWithTimeout("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${s.openaiApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }, 3e5);
    if (!res.ok) throw new Error(`OpenAI error ${await errorText(res)}`);
    const json2 = await res.json();
    const item = json2.data[0];
    const buf = item.b64_json ? Buffer.from(item.b64_json, "base64") : Buffer.from(await (await fetch(item.url)).arrayBuffer());
    return { buf, provider: "openai", model, transparentDone: !!o.transparent && model.startsWith("gpt-image"), note: `size ${size}` };
  }
  async function sdwebui(o, s) {
    const size = scaleTo(o.width, o.height, 1024, 64);
    const base = s.sdWebuiUrl.replace(/\/$/, "");
    const res = await fetchWithTimeout(`${base}/sdapi/v1/txt2img`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: o.prompt, negative_prompt: o.negativePrompt || "", width: size.width, height: size.height, steps: 28, cfg_scale: 6, seed: o.seed ?? -1 })
    }, 6e5).catch((e) => {
      throw new Error(`Could not reach Stable Diffusion WebUI at ${base} (start it with --api). ${e.message}`);
    });
    if (!res.ok) throw new Error(`SD WebUI error ${await errorText(res)}`);
    const json2 = await res.json();
    return { buf: Buffer.from(json2.images[0], "base64"), provider: "sdwebui", model: "current checkpoint" };
  }
  async function comfyui(o, s) {
    const base = s.comfyUrl.replace(/\/$/, "");
    if (!s.comfyCheckpoint) throw new Error("Set the ComfyUI checkpoint file name (e.g. sd_xl_base_1.0.safetensors) in Settings or COMFYUI_CHECKPOINT.");
    const size = scaleTo(o.width, o.height, 1024, 64);
    const wf = {
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: s.comfyCheckpoint } },
      "5": { class_type: "EmptyLatentImage", inputs: { width: size.width, height: size.height, batch_size: 1 } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["4", 1] } },
      "7": { class_type: "CLIPTextEncode", inputs: { text: o.negativePrompt || "blurry, low quality, watermark, text", clip: ["4", 1] } },
      "3": { class_type: "KSampler", inputs: { seed: o.seed ?? Math.floor(Math.random() * 1e9), steps: 25, cfg: 6, sampler_name: "euler", scheduler: "normal", denoise: 1, model: ["4", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["5", 0] } },
      "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
      "9": { class_type: "SaveImage", inputs: { filename_prefix: "design-studio", images: ["8", 0] } }
    };
    const res = await fetchWithTimeout(`${base}/prompt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: wf }) }).catch((e) => {
      throw new Error(`Could not reach ComfyUI at ${base}. ${e.message}`);
    });
    if (!res.ok) throw new Error(`ComfyUI error ${await errorText(res)}`);
    const { prompt_id } = await res.json();
    for (let i = 0; i < 600; i++) {
      await sleep(1e3);
      const h = await (await fetch(`${base}/history/${prompt_id}`)).json();
      const outputs = h[prompt_id]?.outputs;
      if (!outputs) continue;
      for (const out of Object.values(outputs)) {
        const img = out.images?.[0];
        if (img) {
          const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || "", type: img.type || "output" });
          const r = await fetch(`${base}/view?${q}`);
          return { buf: Buffer.from(await r.arrayBuffer()), provider: "comfyui", model: s.comfyCheckpoint };
        }
      }
    }
    throw new Error("ComfyUI did not finish within 10 minutes");
  }
  async function generateImage(o, s) {
    const provider = (o.provider || s.imageProvider || "pollinations").toLowerCase();
    switch (provider) {
      case "pollinations":
        return pollinations(o, s);
      case "huggingface":
      case "hf":
        return huggingface(o, s);
      case "openai":
        return openai(o, s);
      case "sdwebui":
      case "automatic1111":
      case "forge":
        return sdwebui(o, s);
      case "comfyui":
        return comfyui(o, s);
      default:
        throw new Error(`Unknown image provider "${provider}". Use one of: ${PROVIDERS.join(", ")}`);
    }
  }

  // src/server/tools.ts
  var text = (t, extra = []) => ({ content: [{ type: "text", text: t }, ...extra] });
  var EDITOR_URL = globalThis.DS_EDITOR_URL || `http://localhost:${PORT}/`;
  function openInBrowser(url) {
    const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", '""', url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
  var COMMON = ["name", "x", "y", "width", "height", "rotation", "opacity", "blendMode", "shadow", "visible", "locked", "flipX", "flipY"];
  var TEXT = ["text", "fontFamily", "fontSize", "fontWeight", "fontStyle", "fill", "gradient", "letterSpacing", "lineHeight", "align", "stroke", "strokeWidth", "underline"];
  var SHAPE = ["shape", "fill", "gradient", "stroke", "strokeWidth", "cornerRadius", "points", "innerRadius", "sides", "dash", "path", "softness"];
  var IMAGE = ["crop", "filters", "cornerRadius", "mask"];
  function pick(args, keys) {
    const out = {};
    for (const k of keys) if (args[k] !== void 0 && args[k] !== null) out[k] = args[k];
    if (args.color !== void 0 && out.fill === void 0 && keys.includes("fill")) out.fill = args.color;
    return out;
  }
  function placement(doc, args) {
    const at = args.at ?? args.index;
    if (at === void 0 || at === "top") return void 0;
    if (at === "bottom") return 0;
    if (typeof at === "number") return at;
    const m = String(at).match(/^(above|below):(.+)$/);
    if (m) {
      const i = doc.layers.findIndex((l) => l.id === m[2]);
      if (i >= 0) return m[1] === "above" ? i + 1 : i;
    }
    return void 0;
  }
  function summarize(l, index) {
    const skip = /* @__PURE__ */ new Set(["naturalWidth", "naturalHeight"]);
    const out = index === void 0 ? {} : { index };
    for (const [k, v] of Object.entries(l)) {
      if (skip.has(k) || v === null || v === "" || v === false) continue;
      if (k === "visible" && v === true) continue;
      if ((k === "rotation" || k === "letterSpacing" || k === "strokeWidth" || k === "cornerRadius") && v === 0) continue;
      if (k === "opacity" && v === 1) continue;
      if (k === "blendMode" && v === "normal") continue;
      if (k === "mask" && v === "none") continue;
      if (k === "filters" && v && !Object.values(v).some(Boolean)) continue;
      if (l.type === "shape" && !["star"].includes(l.shape) && (k === "points" || k === "innerRadius")) continue;
      if (l.type === "shape" && l.shape !== "polygon" && k === "sides") continue;
      out[k] = typeof v === "number" ? Math.round(v * 100) / 100 : v;
    }
    return out;
  }
  function ratioLabel(w, h) {
    const known = [[1, 1], [4, 5], [5, 4], [3, 4], [4, 3], [2, 3], [3, 2], [9, 16], [16, 9], [1, 2], [2, 1]];
    const r = w / h;
    const best = known.reduce((a, b) => Math.abs(b[0] / b[1] - r) < Math.abs(a[0] / a[1] - r) ? b : a);
    const br = best[0] / best[1];
    const shape = br > 1 ? "landscape" : br < 1 ? "portrait" : "square";
    return `${best[0]}:${best[1]} ${shape}`;
  }
  function chatgptPrompt(description, w, h, cutout) {
    const parts = [`Create an image: ${description.trim().replace(/\.$/, "")}.`];
    if (cutout) parts.push("Show the subject alone, whole and centred, on a fully transparent background (PNG cut-out). No floor, no shadow, nothing cut off at the edges.");
    parts.push(`Aspect ratio ${ratioLabel(w, h)}.`);
    parts.push("Do not add any text, letters, logos or watermarks.");
    return parts.join(" ");
  }
  var Tools = class {
    constructor(store2, renderer2) {
      __publicField(this, "store", store2);
      __publicField(this, "renderer", renderer2);
      __publicField(this, "incoming", null);
    }
    apply(ops, origin = "claude") {
      return this.store.apply(ops, origin);
    }
    async call(name, args = {}) {
      const fn = this[`t_${name}`];
      if (typeof fn !== "function") return { content: [{ type: "text", text: `Unknown tool ${name}` }], isError: true };
      try {
        return await fn.call(this, args || {});
      } catch (e) {
        return { content: [{ type: "text", text: `Error: ${e.message || e}` }], isError: true };
      }
    }
    // ---------- canvas ----------
    t_create_canvas(a) {
      let { width, height } = a;
      if (a.preset && !(a.preset in PRESETS)) throw new Error(`Unknown preset. Use one of: ${Object.keys(PRESETS).join(", ")}`);
      const doc = createDoc({ name: a.name, width, height, preset: a.preset || (!width && !height ? "portrait-4x5" : void 0), background: a.background });
      this.store.setDoc(doc, "claude");
      return text(`Created "${doc.name}" (${doc.width}\xD7${doc.height}px, id ${doc.id}). It is open in the editor at ${EDITOR_URL} (use open_editor to show it to the user).`);
    }
    t_set_background(a) {
      const bg = a.gradient ? normalizeGradient(a.gradient) : { type: "solid", color: a.color || "#ffffff" };
      if (!bg) throw new Error('gradient needs at least 2 stops, e.g. {"type":"linear","angle":180,"stops":[{"offset":0,"color":"#0b1f4d"},{"offset":1,"color":"#1d5fd1"}]}');
      const props = { background: bg };
      if (a.width) props.width = a.width;
      if (a.height) props.height = a.height;
      if (a.name) props.name = a.name;
      this.apply([{ op: "canvas", props }]);
      return text("Background updated.");
    }
    t_list_layers() {
      const d = this.store.doc;
      const layers = d.layers.map((l, i) => summarize(l, i));
      const head = JSON.stringify({ id: d.id, name: d.name, width: d.width, height: d.height, background: d.background });
      const groups = d.groups && d.groups.length ? `
Groups (layers join one via "group"): ${JSON.stringify(d.groups)}` : "";
      return text(`Design: ${head}
Layers (index 0 = bottom, last = top):
${layers.map((l) => JSON.stringify(l)).join("\n")}${groups}`);
    }
    // ---------- add layers ----------
    t_add_text(a) {
      const d = this.store.doc;
      const props = { ...pick(a, [...COMMON, ...TEXT]), type: "text" };
      if (props.width === void 0) props.width = Math.round(d.width - 2 * (props.x ?? 80));
      if (props.x === void 0) props.x = Math.round((d.width - props.width) / 2);
      if (props.y === void 0) props.y = 80;
      const op = { op: "add", layer: props, index: placement(d, a) };
      this.apply([op]);
      return text(`Added text layer ${op.layer.id}. Call get_canvas_snapshot to check how it looks.`);
    }
    t_add_shape(a) {
      const d = this.store.doc;
      const props = { ...pick(a, [...COMMON, ...SHAPE]), type: "shape" };
      props.shape = props.shape || "rect";
      if (props.shape === "circle") {
        props.shape = "ellipse";
        if (props.height === void 0) props.height = props.width;
      }
      if (props.shape === "line" && props.height === void 0) props.height = props.strokeWidth || 4;
      const op = { op: "add", layer: props, index: placement(d, a) };
      this.apply([op]);
      return text(`Added ${props.shape} layer ${op.layer.id}.`);
    }
    async imageLayerProps(asset, a) {
      const d = this.store.doc;
      const fit = a.fit || "cover";
      let box = { width: a.width, height: a.height };
      if (!box.width && !box.height) box = fit === "contain" || a.removeBackground ? { width: Math.round(d.width * 0.8), height: Math.round(d.height * 0.8) } : { width: d.width, height: d.height };
      const f = fitImage(asset.width, asset.height, box, fit === "contain" && a.width && a.height ? "contain" : fit);
      const props = { ...pick(a, [...COMMON, ...IMAGE]), type: "image", src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height, width: f.width, height: f.height };
      if (f.crop && !a.crop) props.crop = f.crop;
      const bw = box.width || f.width, bh = box.height || f.height;
      if (a.x === void 0) props.x = Math.round((d.width - bw) / 2);
      if (a.y === void 0) props.y = Math.round((d.height - bh) / 2);
      if (f.offsetX) props.x += f.offsetX;
      if (f.offsetY) props.y += f.offsetY;
      return props;
    }
    async t_add_image(a) {
      if (!a.source) throw new Error("source is required: a file path, http(s) URL, data URL or /assets/... URL");
      let asset = await importImage(a.source, a.name || "image");
      let note = "";
      if (a.removeBackground) {
        const r = await removeBackground(readAsset(asset.url), a.removeBackground === true ? "auto" : a.removeBackground, getSettings(), this.renderer);
        asset = saveAsset(r.buf, (a.name || "image") + "-cutout");
        note = ` Background removed (${r.method}).`;
      }
      const props = await this.imageLayerProps(asset, a);
      const op = { op: "add", layer: props, index: placement(this.store.doc, a) };
      this.apply([op]);
      return text(`Added image layer ${op.layer.id} (${asset.width}\xD7${asset.height}px source, shown at ${Math.round(props.width)}\xD7${Math.round(props.height)}).${note}`);
    }
    async t_generate_image(a) {
      if (!a.prompt) throw new Error("prompt is required");
      const prov = String(a.provider || getSettings().imageProvider || "").toLowerCase();
      if (prov === "chatgpt" || prov === "chatgpt-assist") return this.t_request_chatgpt_asset({ ...a, description: a.prompt, cutout: !!a.removeBackground });
      const d = this.store.doc;
      const settings = getSettings();
      const w = a.imageWidth || a.width || d.width, h = a.imageHeight || a.height || d.height;
      const gen = await generateImage({ prompt: a.prompt, negativePrompt: a.negativePrompt, width: w, height: h, seed: a.seed, provider: a.provider, model: a.model, transparent: !!a.removeBackground, quality: a.quality }, settings);
      let asset = saveAsset(gen.buf, a.name || a.prompt.slice(0, 24));
      const parts = [`Generated with ${gen.provider} (${gen.model}${gen.note ? ", " + gen.note : ""}): ${asset.url} (${asset.width}\xD7${asset.height}px), saved at ${asset.file}.`];
      if (a.removeBackground && !gen.transparentDone) {
        const r = await removeBackground(gen.buf, a.removeBackground === true ? "auto" : a.removeBackground, settings, this.renderer);
        asset = saveAsset(r.buf, (a.name || "ai") + "-cutout");
        parts.push(`Background removed (${r.method}): ${asset.url}.`);
      }
      if (a.addToCanvas !== false) {
        const props = await this.imageLayerProps(asset, { ...a, name: a.name || "AI image" });
        const op = { op: "add", layer: props, index: placement(d, a) };
        this.apply([op]);
        parts.push(`Added as layer ${op.layer.id} at x=${props.x} y=${props.y} ${Math.round(props.width)}\xD7${Math.round(props.height)}.`);
      } else parts.push("Not added to the canvas; use add_image with this /assets/ URL.");
      return text(parts.join(" "));
    }
    async t_remove_background(a) {
      const settings = getSettings();
      if (a.layerId) {
        const l = findLayer(this.store.doc, a.layerId);
        if (!l || l.type !== "image") throw new Error("layerId must be an image layer");
        const r2 = await removeBackground(readAsset(l.src), a.method, settings, this.renderer);
        const asset2 = saveAsset(r2.buf, (l.name || "image") + "-cutout");
        this.apply([{ op: "update", id: l.id, props: { src: asset2.url, naturalWidth: asset2.width, naturalHeight: asset2.height } }]);
        return text(`Background removed from ${l.id} using ${r2.method}.`);
      }
      if (!a.source) throw new Error("Give layerId or source");
      const src = await importImage(a.source);
      const r = await removeBackground(readAsset(src.url), a.method, settings, this.renderer);
      const asset = saveAsset(r.buf, "cutout");
      return text(`Cut-out saved as ${asset.url} (${asset.file}) using ${r.method}. Use add_image to place it.`);
    }
    // ---------- edit layers ----------
    async t_update_layer(a) {
      const l = findLayer(this.store.doc, a.id);
      if (!l) throw new Error(`No layer with id "${a.id}". Call list_layers to see ids.`);
      const props = { ...a.props || {} };
      for (const k of Object.keys(a)) if (!["id", "props"].includes(k)) props[k] = a[k];
      if (props.color !== void 0 && props.fill === void 0) {
        props.fill = props.color;
        delete props.color;
      }
      if (props.source) {
        const asset = await importImage(props.source);
        delete props.source;
        Object.assign(props, { src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height });
        if (props.crop === void 0) {
          const f = fitImage(asset.width, asset.height, { width: props.width ?? l.width, height: props.height ?? l.height }, "cover");
          props.crop = f.crop;
        }
      }
      if (props.shape === "circle") props.shape = "ellipse";
      this.apply([{ op: "update", id: a.id, props }]);
      return text(`Updated ${a.id}: ${Object.keys(props).join(", ")}.`);
    }
    t_delete_layer(a) {
      const ids = Array.isArray(a.ids) ? a.ids : [a.id];
      this.apply(ids.map((id) => ({ op: "delete", id })));
      return text(`Deleted ${ids.join(", ")}.`);
    }
    t_reorder_layer(a) {
      const op = { op: "move", id: a.id, to: a.to };
      if (typeof a.to === "string") {
        const m = a.to.match(/^(above|below):(.+)$/);
        if (m) {
          delete op.to;
          op[m[1]] = m[2];
        }
      }
      this.apply([op]);
      const i = this.store.doc.layers.findIndex((l) => l.id === a.id);
      return text(`Moved ${a.id} to index ${i} of ${this.store.doc.layers.length - 1} (0 = bottom).`);
    }
    t_group_layers(a) {
      const op = { op: "group", ids: a.ids, name: a.name };
      this.apply([op]);
      return text(`Grouped ${a.ids.length} layers as group ${op.id} ("${a.name || "Group"}").`);
    }
    t_ungroup_layers(a) {
      this.apply([{ op: "ungroup", id: a.id }]);
      return text(`Ungrouped ${a.id}; its layers stay where they are.`);
    }
    t_update_group(a) {
      const props = { ...a.props || {} };
      for (const k of ["name", "visible", "locked", "collapsed"]) if (a[k] !== void 0) props[k] = a[k];
      this.apply([{ op: "group_update", id: a.id, props }]);
      return text(`Updated group ${a.id}.`);
    }
    t_duplicate_layer(a) {
      const l = findLayer(this.store.doc, a.id);
      if (!l) throw new Error(`No layer ${a.id}`);
      const copy = { ...JSON.parse(JSON.stringify(l)), id: void 0, name: (l.name || "") + " copy", x: l.x + (a.dx ?? 20), y: l.y + (a.dy ?? 20) };
      const op = { op: "add", layer: copy, index: this.store.doc.layers.indexOf(l) + 1 };
      this.apply([op]);
      return text(`Duplicated as ${op.layer.id}.`);
    }
    t_undo() {
      return text(this.store.undo("claude") ? "Undone." : "Nothing to undo.");
    }
    t_redo() {
      return text(this.store.redo("claude") ? "Redone." : "Nothing to redo.");
    }
    // ---------- look & export ----------
    async render(scale, format = "png", quality = 0.92) {
      const doc = this.store.doc;
      return this.renderer.call("renderDoc", doc, { scale, format, quality });
    }
    async t_get_canvas_snapshot(a) {
      const doc = this.store.doc;
      const scale = Math.max(0.1, Math.min(1, a.scale ?? (Math.max(doc.width, doc.height) > 1500 ? 700 / Math.max(doc.width, doc.height) : 0.5)));
      const { dataUrl, bounds } = await this.render(scale, "png");
      const warnings = [];
      for (const l of doc.layers) {
        const b = bounds[l.id];
        if (!b || l.visible === false) continue;
        if (b.x < -2 || b.y < -2 || b.x + b.width > doc.width + 2 || b.y + b.height > doc.height + 2) {
          const fullBleed = b.x <= 0 && b.y <= 0 && b.x + b.width >= doc.width && b.y + b.height >= doc.height;
          if (!fullBleed && l.type === "text") warnings.push(`${l.id} ("${l.name}") goes past the canvas edge`);
        }
        if (l.type === "text" && l.fontSize < 22) warnings.push(`${l.id} text is small (${l.fontSize}px), may be hard to read on a phone`);
      }
      const info2 = {
        canvas: `${doc.width}\xD7${doc.height}`,
        snapshotScale: Math.round(scale * 100) / 100,
        bounds: Object.fromEntries(doc.layers.map((l) => [l.id, { name: l.name, ...bounds[l.id] }])),
        warnings
      };
      return text(JSON.stringify(info2), [{ type: "image", data: dataUrl.split(",")[1], mimeType: "image/png" }]);
    }
    async t_export(a) {
      const doc = this.store.doc;
      const format = (a.format || "png").toLowerCase() === "jpg" || a.format === "jpeg" ? "jpg" : "png";
      const { dataUrl } = await this.render(a.scale || 1, format === "jpg" ? "jpeg" : "png", a.quality ?? 0.92);
      const buf = Buffer.from(dataUrl.split(",")[1], "base64");
      let file;
      const base = (a.filename || doc.name || "design").replace(/[<>:"/\\|?*]+/g, "-").replace(/\.(png|jpe?g)$/i, "");
      if (a.path) {
        const p = node_path_default.resolve(a.path);
        file = /\.(png|jpe?g)$/i.test(p) ? p : node_path_default.join(p, `${base}.${format}`);
      } else {
        const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:T]/g, "-").slice(0, 19);
        file = node_path_default.join(DIRS.exports, `${base}-${stamp}.${format}`);
      }
      node_fs_default.mkdirSync(node_path_default.dirname(file), { recursive: true });
      node_fs_default.writeFileSync(file, buf);
      const w = Math.round(doc.width * (a.scale || 1)), h = Math.round(doc.height * (a.scale || 1));
      return text(`Exported ${format.toUpperCase()} ${w}\xD7${h}px to ${file} (${Math.round(buf.length / 1024)} KB).`);
    }
    // ---------- ChatGPT Assist (the user's own ChatGPT, used by hand) ----------
    t_request_chatgpt_asset(a) {
      const d = this.store.doc;
      const description = a.description || a.prompt;
      if (!description) throw new Error("description is required (what the image should show)");
      const cutout = !!(a.cutout ?? a.removeBackground);
      const width = Math.round(a.width || d.width * (cutout ? 0.7 : 1));
      const height = Math.round(a.height || (a.width ? width * d.height / d.width : d.height * (cutout ? 0.6 : 1)));
      const x = a.x ?? Math.round((d.width - width) / 2), y = a.y ?? Math.round((d.height - height) / 2);
      const prompt = chatgptPrompt(description, width, height, cutout);
      const op = {
        op: "add",
        index: placement(d, a),
        layer: {
          type: "shape",
          shape: "rect",
          x,
          y,
          width,
          height,
          fill: "rgba(124,92,255,0.10)",
          stroke: "#7c5cff",
          strokeWidth: 4,
          dash: [18, 12],
          cornerRadius: 16,
          name: `\u23F3 ChatGPT: ${(a.name || description).slice(0, 30)}`,
          placeholder: { prompt, description, cutout, fit: a.fit || (cutout ? "contain" : "cover"), requestedAt: (/* @__PURE__ */ new Date()).toISOString(), label: a.name || "" }
        }
      };
      this.apply([op]);
      this.store.emit("chatgpt-request", { layerId: op.layer.id, prompt });
      return text([
        `Placeholder ${op.layer.id} added (${width}\xD7${height} at x=${x} y=${y}). Prompt for ChatGPT:`,
        "",
        prompt,
        "",
        "Tell the user: in the Design Studio desktop app the prompt is already typed into the ChatGPT panel, they just press Send.",
        'In the browser editor they click "Copy & open ChatGPT", paste, send, then save/download the image (or paste it into the editor with Ctrl+V).',
        "The image lands in this placeholder automatically. Check with list_incoming_assets or get_canvas_snapshot; you can also place it with place_incoming_asset."
      ].join("\n"));
    }
    t_list_incoming_assets() {
      const items = this.incoming?.items || [];
      const waiting = this.store.doc.layers.filter((l) => l.placeholder).map((l) => ({ id: l.id, name: l.name, prompt: l.placeholder.prompt }));
      return text(JSON.stringify({ watchedFolder: this.incoming?.folder || null, waitingPlaceholders: waiting, incoming: items.slice(0, 15) }));
    }
    // Clean up an incoming image (background removal for cut-outs, trim empty borders) and save it.
    async prepare(buf, name, cutout, trim) {
      let asset = saveAsset(buf, name);
      const notes = [];
      if (cutout) {
        const info2 = await this.renderer.call("imageInfo", asset.url);
        if (!info2.hasAlpha) {
          const r = await removeBackground(readAsset(asset.url), "auto", getSettings(), this.renderer);
          asset = saveAsset(r.buf, name + "-cutout");
          notes.push(`background removed (${r.method})`);
        }
      }
      if (trim) {
        const t = await this.renderer.call("trimImage", asset.url, 24);
        if (t.dataUrl) {
          asset = saveAsset(Buffer.from(t.dataUrl.split(",")[1], "base64"), name + "-trim");
          notes.push("trimmed");
        }
      }
      return { asset, notes };
    }
    // Put an image into a placeholder (replacing it with an image layer of the same box and stack position).
    async fillPlaceholder(layerId, buf, name, opts = {}) {
      const ph = findLayer(this.store.doc, layerId);
      if (!ph || !ph.placeholder) throw new Error(`${layerId} is not a waiting placeholder`);
      const { cutout, fit } = ph.placeholder;
      const { asset, notes } = await this.prepare(buf, name, cutout, opts.trim ?? getSettings().trimIncoming === "true");
      const box = { width: ph.width, height: ph.height };
      const f = fitImage(asset.width, asset.height, box, fit);
      const layer = {
        type: "image",
        src: asset.url,
        naturalWidth: asset.width,
        naturalHeight: asset.height,
        width: f.width,
        height: f.height,
        x: Math.round(ph.x + (f.offsetX || 0)),
        y: Math.round(ph.y + (f.offsetY || 0)),
        rotation: ph.rotation || 0,
        name: ph.placeholder.label || ph.placeholder.description?.slice(0, 30) || "ChatGPT image"
      };
      if (f.crop) layer.crop = f.crop;
      const index = this.store.doc.layers.indexOf(ph);
      const add = { op: "add", layer, index };
      this.apply([{ op: "delete", id: ph.id }, add]);
      this.incoming?.markPlaced(asset.url, add.layer.id);
      return { layerId: add.layer.id, asset, notes };
    }
    // Called for every new incoming image (watched folder, ChatGPT panel, paste).
    async importIncoming(buf, name, source, targetLayerId) {
      const s = getSettings();
      const waiting = this.store.doc.layers.filter((l) => l.placeholder);
      const target = targetLayerId ? findLayer(this.store.doc, targetLayerId) : s.autoPlaceIncoming === "true" ? waiting[0] : null;
      if (target && target.placeholder) {
        const r = await this.fillPlaceholder(target.id, buf, name);
        this.incoming?.add({ url: r.asset.url, width: r.asset.width, height: r.asset.height, name, source, at: (/* @__PURE__ */ new Date()).toISOString(), placedIn: r.layerId });
        return { placed: r.layerId, url: r.asset.url, notes: r.notes };
      }
      const asset = saveAsset(buf, name);
      this.incoming?.add({ url: asset.url, width: asset.width, height: asset.height, name, source, at: (/* @__PURE__ */ new Date()).toISOString() });
      return { placed: null, url: asset.url, notes: [] };
    }
    async t_place_incoming_asset(a) {
      const src = a.source || a.url || this.incoming?.items.find((i) => !i.placedIn)?.url;
      if (!src) throw new Error("Nothing in the Incoming tray yet. Give source (an /assets/ URL or file path).");
      const asset = await importImage(src, a.name || "incoming");
      const buf = readAsset(asset.url);
      if (a.layerId) {
        const r = await this.fillPlaceholder(a.layerId, buf, a.name || "chatgpt", { trim: a.trim });
        return text(`Placed into ${a.layerId}'s box as image layer ${r.layerId}${r.notes.length ? " (" + r.notes.join(", ") + ")" : ""}.`);
      }
      let use = asset;
      if (a.cutout || a.trim) use = (await this.prepare(buf, a.name || "incoming", !!a.cutout, !!a.trim)).asset;
      const props = await this.imageLayerProps(use, { ...a, fit: a.fit || "contain" });
      const op = { op: "add", layer: props, index: placement(this.store.doc, a) };
      this.apply([op]);
      this.incoming?.markPlaced(asset.url, op.layer.id);
      return text(`Added image layer ${op.layer.id}.`);
    }
    // ---------- designs ----------
    t_list_designs() {
      return text(JSON.stringify({ open: this.store.doc.id, designs: this.store.list() }, null, 1));
    }
    t_open_design(a) {
      const d = this.store.open(a.id, "claude");
      return text(`Opened "${d.name}" (${d.width}\xD7${d.height}, ${d.layers.length} layers).`);
    }
    t_open_editor() {
      openInBrowser(EDITOR_URL);
      return text(`Opened ${EDITOR_URL} in the default browser.`);
    }
    t_get_editor_info() {
      return text(JSON.stringify({ editor: EDITOR_URL, host: HOST, designFile: this.store.docPath(), exportsFolder: DIRS.exports, assetsFolder: DIRS.assets, imageProvider: getSettings().imageProvider }));
    }
  };

  // src/web/store.ts
  var MAX_HISTORY = 150;
  var CURRENT = "ds.current";
  var Emitter = class {
    constructor() {
      __publicField(this, "handlers", /* @__PURE__ */ new Map());
    }
    on(ev, fn) {
      this.handlers.set(ev, [...this.handlers.get(ev) || [], fn]);
      return this;
    }
    off(ev, fn) {
      this.handlers.set(ev, (this.handlers.get(ev) || []).filter((f) => f !== fn));
    }
    emit(ev, ...a) {
      for (const f of this.handlers.get(ev) || []) f(...a);
      return true;
    }
  };
  var Store = class extends Emitter {
    constructor() {
      super(...arguments);
      __publicField(this, "doc");
      __publicField(this, "designs", /* @__PURE__ */ new Map());
      __publicField(this, "past", []);
      __publicField(this, "future", []);
      __publicField(this, "lastCoalesce", null);
      __publicField(this, "saveTimer", null);
    }
    async load() {
      for (const [id2, d] of await idb.entries("designs")) if (d && d.id) this.designs.set(id2, d);
      const id = localStorage.getItem(CURRENT);
      const doc = id && this.designs.get(id) || this.list()[0] && this.designs.get(this.list()[0].id);
      this.doc = doc ? clone2(doc) : createDoc({ name: "Untitled design", preset: "portrait-4x5" });
      if (!doc) this.saveNow();
    }
    get canUndo() {
      return this.past.length > 0;
    }
    get canRedo() {
      return this.future.length > 0;
    }
    apply(ops, origin, coalesce) {
      const before = JSON.stringify(this.doc);
      const next = JSON.parse(before);
      applyOps(next, ops);
      const now = Date.now();
      const merge = coalesce && this.lastCoalesce && this.lastCoalesce.key === coalesce && now - this.lastCoalesce.at < 1500;
      if (!merge) {
        this.past.push(before);
        if (this.past.length > MAX_HISTORY) this.past.shift();
      }
      this.lastCoalesce = coalesce ? { key: coalesce, at: now } : null;
      this.future = [];
      next.rev = (this.doc.rev || 0) + 1;
      this.doc = next;
      this.changed(origin);
      return this.doc;
    }
    undo(origin = "undo") {
      const prev = this.past.pop();
      if (!prev) return false;
      this.future.push(JSON.stringify(this.doc));
      const rev = this.doc.rev + 1;
      this.doc = JSON.parse(prev);
      this.doc.rev = rev;
      this.lastCoalesce = null;
      this.changed(origin);
      return true;
    }
    redo(origin = "redo") {
      const next = this.future.pop();
      if (!next) return false;
      this.past.push(JSON.stringify(this.doc));
      const rev = this.doc.rev + 1;
      this.doc = JSON.parse(next);
      this.doc.rev = rev;
      this.lastCoalesce = null;
      this.changed(origin);
      return true;
    }
    setDoc(doc, origin) {
      this.flush();
      this.doc = doc;
      this.past = [];
      this.future = [];
      this.lastCoalesce = null;
      this.changed(origin);
    }
    open(id, origin) {
      const d = this.designs.get(id);
      if (!d) throw new Error(`No design with id "${id}"`);
      this.setDoc(clone2(d), origin);
      return this.doc;
    }
    list() {
      return [...this.designs.values()].map((d) => ({ id: d.id, name: d.name, width: d.width, height: d.height, layers: d.layers.length, updatedAt: d.updatedAt })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    }
    delete(id) {
      const isOpen = id === this.doc.id;
      if (isOpen && this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.designs.delete(id);
      idb.del("designs", id).catch(() => void 0);
      idb.del("thumbs", id).catch(() => void 0);
      this.emit("deleted", id);
      if (isOpen) {
        const next = this.list().find((d) => d.id !== id);
        const doc = next ? clone2(this.designs.get(next.id)) : createDoc({ name: "Untitled design", preset: "portrait-4x5" });
        this.setDoc(doc, "delete");
      }
    }
    changed(origin) {
      this.designs.set(this.doc.id, clone2(this.doc));
      this.scheduleSave();
      this.emit("doc", this.doc, origin);
    }
    scheduleSave() {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.saveNow(), 250);
    }
    flush() {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveNow();
      }
    }
    saveNow() {
      this.saveTimer = null;
      if (!this.doc.updatedAt) this.doc.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.designs.set(this.doc.id, clone2(this.doc));
      idb.put("designs", this.doc.id, clone2(this.doc)).catch((e) => this.emit("error", "Could not save: " + e.message));
      localStorage.setItem(CURRENT, this.doc.id);
    }
    docPath() {
      return `browser storage (design ${this.doc.id})`;
    }
  };
  function clone2(x) {
    return JSON.parse(JSON.stringify(x));
  }

  // src/web/backend.ts
  var PROVIDERS2 = ["pollinations", "huggingface", "openai", "sdwebui", "comfyui"];
  window.DS_EDITOR_URL = location.href.split("#")[0];
  window.DS_RESOLVE = resolveSrc2;
  var renderer = {
    async call(name, ...args) {
      const fn = renderkit_exports[name];
      if (typeof fn !== "function") throw new Error(`Renderer has no ${name}`);
      return fn(...args);
    }
  };
  var Incoming = class extends Emitter {
    constructor() {
      super(...arguments);
      __publicField(this, "folder", null);
      __publicField(this, "items", []);
    }
    add(item) {
      this.items = [item, ...this.items.filter((i) => i.url !== item.url)].slice(0, 40);
      this.emit("change", this.items);
    }
    markPlaced(url, layerId) {
      const i = this.items.find((x) => x.url === url);
      if (i) {
        i.placedIn = layerId;
        this.emit("change", this.items);
      }
    }
    remove(url) {
      this.items = this.items.filter((i) => i.url !== url);
      this.emit("change", this.items);
    }
    clear() {
      this.items = [];
      this.emit("change", this.items);
    }
  };
  var store = new Store();
  var incoming = new Incoming();
  function download(dataUrl, filename) {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
  }
  var WebTools = class extends Tools {
    async t_export(a) {
      const doc = store.doc;
      const format = String(a.format || "png").toLowerCase().startsWith("jp") ? "jpg" : "png";
      const scale = a.scale || 1;
      const { dataUrl } = await renderDoc(doc, { scale, format: format === "jpg" ? "jpeg" : "png", quality: a.quality ?? 0.92 });
      const base = String(a.filename || doc.name || "design").replace(/[<>:"/\\|?*]+/g, "-").replace(/\.(png|jpe?g)$/i, "");
      download(dataUrl, `${base}.${format}`);
      const kb = Math.round(dataUrl.length * 3 / 4 / 1024);
      return { content: [{ type: "text", text: `Exported ${format.toUpperCase()} ${Math.round(doc.width * scale)}\xD7${Math.round(doc.height * scale)}px (${kb} KB). The browser saved it to the user's Downloads folder as ${base}.${format}.` }] };
    }
    t_open_editor() {
      return { content: [{ type: "text", text: `The editor is already open in the user's browser (${window.DS_EDITOR_URL}).` }] };
    }
    t_get_editor_info() {
      return { content: [{ type: "text", text: JSON.stringify({ editor: window.DS_EDITOR_URL, version: "web " + VERSION, storage: "Designs and images are kept in the user's browser (IndexedDB).", exports: "Downloaded by the browser", imageProvider: getSettings().imageProvider }) }] };
    }
  };
  var tools = new WebTools(store, renderer);
  tools.incoming = incoming;
  var thumbs = /* @__PURE__ */ new Map();
  var thumbTimers = /* @__PURE__ */ new Map();
  var thumbChain = Promise.resolve();
  function queueThumb(id, delay = 4e3) {
    clearTimeout(thumbTimers.get(id));
    thumbTimers.set(id, setTimeout(() => {
      thumbTimers.delete(id);
      thumbChain = thumbChain.then(async () => {
        const d = id === store.doc.id ? store.doc : store.designs.get(id);
        if (!d) return;
        try {
          const scale = Math.min(1, 360 / Math.max(d.width, d.height));
          const r = await renderDoc(d, { scale, format: "jpeg", quality: 0.8 });
          thumbs.set(id, r.dataUrl);
          await idb.put("thumbs", id, r.dataUrl);
          broadcast({ type: "thumb", id });
        } catch {
        }
      });
    }, delay));
  }
  var sockets = /* @__PURE__ */ new Set();
  var docMessage = (origin) => ({ type: "doc", doc: store.doc, origin, canUndo: store.canUndo, canRedo: store.canRedo });
  function broadcast(msg) {
    for (const s of sockets) s.deliver(msg);
  }
  var PageSocket = class {
    constructor() {
      __publicField(this, "readyState", 0);
      __publicField(this, "onopen", null);
      __publicField(this, "onclose", null);
      __publicField(this, "onmessage", null);
      __publicField(this, "onerror", null);
      __publicField(this, "clientId", Math.random().toString(36).slice(2, 10));
      ready.then(() => {
        this.readyState = 1;
        sockets.add(this);
        this.onopen && this.onopen({});
        this.deliver({ type: "hello", clientId: this.clientId });
        this.deliver(docMessage("load"));
        this.deliver({ type: "incoming", items: incoming.items, folder: null });
      });
    }
    deliver(msg) {
      const data = JSON.stringify(msg);
      setTimeout(() => this.onmessage && this.onmessage({ data }), 0);
    }
    send(raw) {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      try {
        if (msg.type === "ops") store.apply(msg.ops, this.clientId, msg.coalesce);
        else if (msg.type === "undo") store.undo(this.clientId);
        else if (msg.type === "redo") store.redo(this.clientId);
      } catch (e) {
        this.deliver({ type: "error", message: e.message });
        this.deliver(docMessage("resync"));
      }
    }
    close() {
      sockets.delete(this);
      this.readyState = 3;
    }
  };
  store.on("doc", (_d, origin) => {
    broadcast(docMessage(origin));
    queueThumb(store.doc.id);
    for (const u of assetsIn(store.doc)) loadAsset(u).catch(() => void 0);
  });
  store.on("deleted", (id) => thumbs.delete(id));
  store.on("error", (m) => broadcast({ type: "error", message: m }));
  store.on("chatgpt-request", (r) => broadcast({ type: "chatgpt-request", ...r }));
  incoming.on("change", (items) => broadcast({ type: "incoming", items, folder: null }));
  var json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  async function bodyJson(init) {
    const b = init?.body;
    if (!b) return {};
    return JSON.parse(typeof b === "string" ? b : await new Response(b).text() || "{}");
  }
  async function bodyBytes(init) {
    return toBytes(await new Response(init?.body).arrayBuffer());
  }
  async function api(href, init) {
    await ready;
    const url = new URL(href, location.origin);
    const p = url.pathname;
    const method = (init?.method || "GET").toUpperCase();
    try {
      if (p === "/api/ping") return json(200, { app: "claude-design-studio", version: VERSION, web: true });
      if (p === "/api/doc") return json(200, store.doc);
      if (p === "/api/presets") return json(200, PRESETS);
      if (p.startsWith("/api/tools/") && method === "POST") return json(200, await tools.call(p.slice("/api/tools/".length), await bodyJson(init)));
      if (p === "/api/upload" && method === "POST") {
        const a = saveAsset(await bodyBytes(init), url.searchParams.get("name") || "upload");
        return json(200, a);
      }
      if (p === "/api/incoming" && method === "GET") return json(200, { folder: null, items: incoming.items });
      if (p === "/api/incoming/add" && method === "POST") {
        return json(200, await tools.importIncoming(await bodyBytes(init), url.searchParams.get("name") || "chatgpt", url.searchParams.get("source") || "upload", url.searchParams.get("layerId") || void 0));
      }
      if (p === "/api/incoming/place" && method === "POST") return json(200, await tools.call("place_incoming_asset", await bodyJson(init)));
      if (p === "/api/incoming/remove" && method === "POST") {
        const { url: u } = await bodyJson(init);
        if (u) incoming.remove(u);
        else incoming.clear();
        return json(200, { ok: true });
      }
      if (p === "/api/designs" && method === "GET") {
        const designs = store.list().map((d) => {
          if (!thumbs.has(d.id)) queueThumb(d.id, 300);
          return { ...d, thumb: thumbs.get(d.id) || null };
        });
        return json(200, { open: store.doc.id, designs });
      }
      if (p === "/api/designs/open" && method === "POST") {
        store.open((await bodyJson(init)).id, "editor");
        return json(200, { ok: true });
      }
      if (p === "/api/designs/new" && method === "POST") {
        store.setDoc(createDoc(await bodyJson(init)), "editor");
        return json(200, { ok: true, id: store.doc.id });
      }
      if (p === "/api/designs/duplicate" && method === "POST") {
        const copy = { ...JSON.parse(JSON.stringify(store.doc)), id: createDoc().id, name: store.doc.name + " copy", rev: 0, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
        store.setDoc(copy, "editor");
        return json(200, { ok: true, id: copy.id });
      }
      if (p === "/api/designs/delete" && method === "POST") {
        store.delete((await bodyJson(init)).id);
        return json(200, { ok: true });
      }
      if (p === "/api/settings" && method === "GET") return json(200, { ...maskedSettings(), providers: PROVIDERS2 });
      if (p === "/api/settings" && method === "POST") {
        saveSettings(await bodyJson(init));
        return json(200, maskedSettings());
      }
      if (p === "/api/browser/info") return json(200, { browser: null, web: true, helperConnected: false });
      if (p === "/api/browser/open" && method === "POST") {
        const { what } = await bodyJson(init);
        if (what === "chatgpt") {
          window.open("https://chatgpt.com/", "_blank", "noopener");
          return json(200, { ok: true });
        }
        return json(200, { ok: false });
      }
      return json(404, { error: "Unknown API" });
    } catch (e) {
      return json(500, { error: e.message || String(e) });
    }
  }
  var realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (typeof href === "string" && (href.startsWith("/api/") || href.startsWith(location.origin + "/api/"))) return api(href, init);
    return realFetch(input, init);
  };
  var RELAY_KEY = "ds.relay";
  var DEFAULT_RELAY = window.DS_DEFAULT_RELAY || "";
  function newToken() {
    const b = crypto.getRandomValues(new Uint8Array(24));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  var relayCfg = (() => {
    let c = {};
    try {
      c = JSON.parse(localStorage.getItem(RELAY_KEY) || "{}");
    } catch {
    }
    return { server: c.server || DEFAULT_RELAY, token: c.token || newToken(), on: !!c.on };
  })();
  var saveRelay = () => localStorage.setItem(RELAY_KEY, JSON.stringify(relayCfg));
  saveRelay();
  var relayWs = null;
  var relayState = "off";
  var relayError = "";
  var relayRetry = null;
  var relayPing = null;
  var relayBackoff = 1e3;
  var lastCall = "";
  var relayListeners = /* @__PURE__ */ new Set();
  var relayInfo = () => ({ state: relayState, error: relayError, on: relayCfg.on, server: relayCfg.server, mcpUrl: mcpUrl(), lastCall });
  function setRelay(s, err = "") {
    relayState = s;
    relayError = err;
    for (const f of relayListeners) f(relayInfo());
  }
  function mcpUrl() {
    return relayCfg.server ? `${relayCfg.server.replace(/\/+$/, "")}/mcp/${relayCfg.token}` : "";
  }
  function relayConnect() {
    clearTimeout(relayRetry);
    if (!relayCfg.on || !relayCfg.server) {
      setRelay("off");
      return;
    }
    const wsUrl = relayCfg.server.replace(/\/+$/, "").replace(/^http/, "ws") + `/editor/${relayCfg.token}`;
    setRelay("connecting");
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      setRelay("error", e.message);
      return;
    }
    relayWs = ws;
    ws.onopen = () => {
      relayBackoff = 1e3;
      setRelay("connected");
      clearInterval(relayPing);
      relayPing = setInterval(() => ws.readyState === 1 && ws.send("ping"), 25e3);
    };
    ws.onmessage = async (ev) => {
      if (ev.data === "pong") return;
      let m;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.type !== "call") return;
      lastCall = `${m.name} \xB7 ${(/* @__PURE__ */ new Date()).toLocaleTimeString()}`;
      for (const f of relayListeners) f(relayInfo());
      await ready;
      const result = await tools.call(m.name, m.args || {});
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "result", id: m.id, result }));
    };
    ws.onclose = (ev) => {
      clearInterval(relayPing);
      if (relayWs !== ws) return;
      relayWs = null;
      if (!relayCfg.on) {
        setRelay("off");
        return;
      }
      if (ev.code === 4001) {
        relayCfg.on = false;
        saveRelay();
        setRelay("off", "Claude was connected from another tab or browser, so this one stopped.");
        return;
      }
      setRelay("error", "Lost the connection to the relay. Retrying\u2026");
      relayRetry = setTimeout(relayConnect, relayBackoff);
      relayBackoff = Math.min(relayBackoff * 2, 3e4);
    };
  }
  function relayStop() {
    clearTimeout(relayRetry);
    const ws = relayWs;
    relayWs = null;
    ws?.close();
    setRelay("off");
  }
  var relay = {
    info: relayInfo,
    onChange(fn) {
      relayListeners.add(fn);
      return () => relayListeners.delete(fn);
    },
    enable(on) {
      relayCfg.on = on;
      saveRelay();
      if (on) relayConnect();
      else relayStop();
    },
    setServer(server) {
      relayCfg.server = server.trim().replace(/\/+$/, "");
      saveRelay();
      relayStop();
      if (relayCfg.on) relayConnect();
    },
    newLink() {
      relayCfg.token = newToken();
      saveRelay();
      relayStop();
      if (relayCfg.on) relayConnect();
      return mcpUrl();
    }
  };
  async function takeTabLock() {
    const locks = navigator.locks;
    if (!locks) return true;
    return new Promise((resolve) => {
      locks.request("design-studio-editor", { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise(() => void 0) : void 0;
      });
    });
  }
  var ready = (async () => {
    if (!await takeTabLock()) {
      document.documentElement.innerHTML = '<body style="font:16px system-ui;background:#1e1e1e;color:#ddd;display:grid;place-items:center;height:100vh;margin:0"><div style="max-width:420px;text-align:center"><h2>Design Studio is open in another tab</h2><p>Use that tab, or close it and reload this one.</p><button onclick="location.reload()" style="padding:8px 18px">Reload</button></div></body>';
      await new Promise(() => void 0);
    }
    try {
      await navigator.storage?.persist?.();
    } catch {
    }
    await store.load();
    for (const [id, t] of await idb.entries("thumbs")) thumbs.set(id, t);
    await Promise.all(assetsIn(store.doc).map((u) => loadAsset(u).catch(() => null)));
    if (relayCfg.on) relayConnect();
  })();
  window.addEventListener("pagehide", () => store.flush());
  window.DS_BACKEND = { web: true, ready, socket: () => new PageSocket(), src: srcNow, thumb: (id) => thumbs.get(id) || "", relay, version: VERSION };
})();
