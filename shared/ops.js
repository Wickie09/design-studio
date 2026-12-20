// Shared design-document model. Used by the server (bundled by esbuild) and by the
// browser editor (loaded as an ES module), so both sides apply edits the same way.
//
// A document looks like:
// {
//   id, name, width, height, rev,
//   background: { type: 'solid', color } | { type: 'linear' | 'radial', angle, stops: [{ offset, color }] },
//   layers: [ ...bottom to top... ],
//   groups: [{ id, name, collapsed, visible, locked }]   (a layer joins one with layer.group = id)
// }
// Every layer has: id, type ('text' | 'image' | 'shape'), name, visible, locked,
// x, y (top-left of the un-rotated box), width, height, rotation (degrees, around the centre),
// opacity (0-1), blendMode, shadow ({ color, blur, offsetX, offsetY } or null).

export const PRESETS = {
  'portrait-4x5': { width: 1080, height: 1350, label: 'Portrait post 4:5 (1080×1350)' },
  square: { width: 1080, height: 1080, label: 'Square post (1080×1080)' },
  story: { width: 1080, height: 1920, label: 'Story / Reel (1080×1920)' },
  landscape: { width: 1920, height: 1080, label: 'Landscape HD (1920×1080)' },
  'facebook-cover': { width: 1640, height: 624, label: 'Facebook cover (1640×624)' },
  'youtube-thumb': { width: 1280, height: 720, label: 'YouTube thumbnail (1280×720)' },
  'a4-portrait': { width: 2480, height: 3508, label: 'A4 print 300dpi (2480×3508)' },
  'a3-portrait': { width: 3508, height: 4961, label: 'A3 print 300dpi (3508×4961)' },
};

export const BLEND_MODES = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
];

export const SHAPES = ['rect', 'ellipse', 'triangle', 'star', 'polygon', 'line', 'path'];

export function newId(prefix = 'l') {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36).slice(-4)}${rnd}`;
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export function defaultBackground() {
  return { type: 'solid', color: '#ffffff' };
}

export function createDoc(opts = {}) {
  const preset = opts.preset && PRESETS[opts.preset];
  return {
    id: opts.id || newId('d'),
    name: opts.name || 'Untitled design',
    width: Math.round(opts.width || (preset && preset.width) || 1080),
    height: Math.round(opts.height || (preset && preset.height) || 1350),
    background: normalizeBackground(opts.background) || defaultBackground(),
    layers: [],
    rev: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeBackground(bg) {
  if (!bg) return null;
  if (typeof bg === 'string') return { type: 'solid', color: bg };
  if (bg.type === 'solid' || (!bg.type && bg.color)) return { type: 'solid', color: bg.color || '#ffffff' };
  const g = normalizeGradient(bg);
  return g || null;
}

export function normalizeGradient(g) {
  if (!g) return null;
  if (!Array.isArray(g.stops) || g.stops.length < 2) {
    if (Array.isArray(g.colors) && g.colors.length >= 2) {
      g = { ...g, stops: g.colors.map((c, i) => ({ offset: i / (g.colors.length - 1), color: c })) };
    } else return null;
  }
  return {
    type: g.type === 'radial' ? 'radial' : 'linear',
    angle: typeof g.angle === 'number' ? g.angle : 180,
    stops: g.stops.map((s) => ({ offset: Math.max(0, Math.min(1, Number(s.offset))), color: String(s.color) })),
  };
}

const COMMON_DEFAULTS = {
  visible: true,
  locked: false,
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  rotation: 0,
  opacity: 1,
  blendMode: 'normal',
  shadow: null,
};

const TYPE_DEFAULTS = {
  text: {
    text: 'Your text',
    fontFamily: 'Montserrat',
    fontSize: 64,
    fontWeight: 700,
    fontStyle: 'normal',
    fill: '#111111',
    gradient: null,
    letterSpacing: 0,
    lineHeight: 1.15,
    align: 'left',
    stroke: null,
    strokeWidth: 0,
    underline: false,
    width: 600,
    height: null,
  },
  image: {
    src: '',
    naturalWidth: 0,
    naturalHeight: 0,
    crop: null,
    filters: { blur: 0, brightness: 0, contrast: 0, saturation: 0, grayscale: false },
    cornerRadius: 0,
    mask: 'none',
    flipX: false,
    flipY: false,
  },
  shape: {
    shape: 'rect',
    fill: '#ff5a1f',
    gradient: null,
    stroke: null,
    strokeWidth: 0,
    cornerRadius: 0,
    points: 5,
    innerRadius: 0.5,
    sides: 6,
    dash: null,
    path: null, // SVG path data for shape 'path' (brush strokes)
    softness: 0, // brush strokes: blur of the edge in px (0 = hard)
  },
};

export function normalizeLayer(layer) {
  if (!layer || !TYPE_DEFAULTS[layer.type]) throw new Error(`Unknown layer type: ${layer && layer.type}`);
  const out = { ...clone(COMMON_DEFAULTS), ...clone(TYPE_DEFAULTS[layer.type]), ...clone(layer) };
  out.id = out.id || newId(layer.type === 'text' ? 't' : layer.type === 'image' ? 'i' : 's');
  out.name = out.name || defaultName(out);
  if (out.gradient) out.gradient = normalizeGradient(out.gradient);
  if (out.type === 'image') out.filters = { ...TYPE_DEFAULTS.image.filters, ...(out.filters || {}) };
  if (!BLEND_MODES.includes(out.blendMode)) out.blendMode = 'normal';
  if (out.type === 'shape' && !SHAPES.includes(out.shape)) throw new Error(`Unknown shape: ${out.shape}. Use one of ${SHAPES.join(', ')}`);
  return out;
}

function defaultName(l) {
  if (l.type === 'text') return String(l.text || 'Text').replace(/\s+/g, ' ').slice(0, 28);
  if (l.type === 'image') return 'Image';
  return (l.shape || 'shape').replace(/^./, (c) => c.toUpperCase());
}

export function findLayer(doc, id) {
  return doc.layers.find((l) => l.id === id) || null;
}

function indexOfLayer(doc, id) {
  const i = doc.layers.findIndex((l) => l.id === id);
  if (i < 0) throw new Error(`No layer with id "${id}". Call list_layers to see ids.`);
  return i;
}

const MERGE_KEYS = new Set(['filters']);

// Apply a list of edit operations to a document (mutates and returns it).
export function applyOps(doc, ops) {
  for (const op of ops) applyOp(doc, op);
  tidyGroups(doc);
  doc.updatedAt = new Date().toISOString();
  return doc;
}

// Groups (folders) in the layers panel. Members stay in doc.layers; a group is drawn
// hidden/locked when its folder is.
export function groupOf(doc, layer) {
  return (layer && layer.group && (doc.groups || []).find((g) => g.id === layer.group)) || null;
}
function tidyGroups(doc) {
  if (!Array.isArray(doc.groups)) doc.groups = [];
  const used = new Set(doc.layers.map((l) => l.group).filter(Boolean));
  doc.groups = doc.groups.filter((g) => used.has(g.id));
  const ids = new Set(doc.groups.map((g) => g.id));
  for (const l of doc.layers) if (l.group && !ids.has(l.group)) l.group = null;
}

export function applyOp(doc, op) {
  switch (op.op) {
    case 'add': {
      const layer = normalizeLayer(op.layer);
      if (findLayer(doc, layer.id)) layer.id = newId(layer.id.split('_')[0]);
      const idx = typeof op.index === 'number' ? Math.max(0, Math.min(doc.layers.length, op.index)) : doc.layers.length;
      doc.layers.splice(idx, 0, layer);
      op.layer.id = layer.id; // report the final id back to the caller
      return;
    }
    case 'update': {
      const l = doc.layers[indexOfLayer(doc, op.id)];
      for (const [k, v] of Object.entries(op.props || {})) {
        if (k === 'id' || k === 'type') continue;
        if (MERGE_KEYS.has(k) && v && typeof v === 'object') l[k] = { ...(l[k] || {}), ...v };
        else if (k === 'gradient') l[k] = normalizeGradient(v);
        else l[k] = clone(v);
      }
      if (l.type === 'shape' && !SHAPES.includes(l.shape)) throw new Error(`Unknown shape: ${l.shape}`);
      return;
    }
    case 'delete': {
      doc.layers.splice(indexOfLayer(doc, op.id), 1);
      return;
    }
    case 'move': {
      const i = indexOfLayer(doc, op.id);
      const [l] = doc.layers.splice(i, 1);
      let to;
      if (op.to === 'top' || op.to === 'front') to = doc.layers.length;
      else if (op.to === 'bottom' || op.to === 'back') to = 0;
      else if (op.to === 'up' || op.to === 'forward') to = Math.min(doc.layers.length, i + 1);
      else if (op.to === 'down' || op.to === 'backward') to = Math.max(0, i - 1);
      else if (typeof op.to === 'number') to = Math.max(0, Math.min(doc.layers.length, op.to));
      else if (op.above || op.below) {
        const ref = indexOfLayer(doc, op.above || op.below);
        to = op.above ? ref + 1 : ref;
      } else throw new Error('move needs "to": top | bottom | up | down | <index>');
      doc.layers.splice(to, 0, l);
      return;
    }
    case 'order': {
      const byId = new Map(doc.layers.map((l) => [l.id, l]));
      const next = [];
      for (const id of op.ids) if (byId.has(id)) { next.push(byId.get(id)); byId.delete(id); }
      for (const l of byId.values()) next.push(l);
      doc.layers = next;
      return;
    }
    case 'group': {
      // put layers (ids) into a new group, gathered together where the top-most one is
      const ids = (op.ids || []).filter((id) => findLayer(doc, id));
      if (!ids.length) throw new Error('group needs ids of existing layers');
      if (!Array.isArray(doc.groups)) doc.groups = [];
      const g = { id: op.id && !doc.groups.some((x) => x.id === op.id) ? op.id : newId('g'), name: op.name || 'Group ' + (doc.groups.length + 1), collapsed: false, visible: true, locked: false };
      doc.groups.push(g);
      const members = doc.layers.filter((l) => ids.includes(l.id));
      const top = Math.max(...members.map((l) => doc.layers.indexOf(l)));
      const above = doc.layers.slice(top + 1);
      const rest = doc.layers.slice(0, top + 1).filter((l) => !ids.includes(l.id));
      members.forEach((l) => { l.group = g.id; });
      doc.layers = [...rest, ...members, ...above];
      op.id = g.id;
      return;
    }
    case 'ungroup': {
      for (const l of doc.layers) if (l.group === op.id) l.group = null;
      doc.groups = (doc.groups || []).filter((g) => g.id !== op.id);
      return;
    }
    case 'group_update': {
      const g = (doc.groups || []).find((x) => x.id === op.id);
      if (!g) throw new Error(`No group with id "${op.id}"`);
      for (const k of ['name', 'collapsed', 'visible', 'locked']) if (op.props && op.props[k] !== undefined) g[k] = op.props[k];
      return;
    }
    case 'group_move': {
      // move a whole group up/down/top/bottom in the stack, keeping its members together
      const members = doc.layers.filter((l) => l.group === op.id);
      if (!members.length) return;
      const rest = doc.layers.filter((l) => l.group !== op.id);
      const first = doc.layers.indexOf(members[0]);
      let at = rest.filter((l) => doc.layers.indexOf(l) < first).length;
      if (op.to === 'top') at = rest.length; else if (op.to === 'bottom') at = 0;
      else if (op.to === 'up') at = Math.min(rest.length, at + 1); else if (op.to === 'down') at = Math.max(0, at - 1);
      else if (op.above || op.below) { const r = rest.findIndex((l) => l.id === (op.above || op.below)); if (r >= 0) at = op.above ? r + 1 : r; }
      rest.splice(at, 0, ...members);
      doc.layers = rest;
      return;
    }
    case 'canvas': {
      const p = op.props || {};
      if (p.name != null) doc.name = String(p.name);
      if (p.width) doc.width = Math.round(p.width);
      if (p.height) doc.height = Math.round(p.height);
      if (p.background !== undefined) doc.background = normalizeBackground(p.background) || defaultBackground();
      if (p.guides !== undefined) doc.guides = (Array.isArray(p.guides) ? p.guides : []).filter((g) => g && (g.axis === 'x' || g.axis === 'y') && Number.isFinite(g.pos)).map((g) => ({ axis: g.axis, pos: Math.round(g.pos * 10) / 10 }));
      return;
    }
    case 'replace': {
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

// Fit an image of natural size (nw, nh) into a box. Returns { width, height, crop }.
// fit: 'cover' fills the box and crops the overflow; 'contain' keeps the whole image;
// 'stretch' distorts to the box.
export function fitImage(nw, nh, box, fit = 'cover') {
  const bw = box.width, bh = box.height;
  if (!bw && !bh) return { width: nw, height: nh, crop: null };
  if (!bh) return { width: bw, height: Math.round((bw * nh) / nw), crop: null };
  if (!bw) return { width: Math.round((bh * nw) / nh), height: bh, crop: null };
  if (fit === 'stretch') return { width: bw, height: bh, crop: null };
  if (fit === 'contain') {
    const s = Math.min(bw / nw, bh / nh);
    return { width: Math.round(nw * s), height: Math.round(nh * s), crop: null, offsetX: Math.round((bw - nw * s) / 2), offsetY: Math.round((bh - nh * s) / 2) };
  }
  const s = Math.max(bw / nw, bh / nh);
  const cw = bw / s, ch = bh / s;
  return { width: bw, height: bh, crop: { x: Math.round((nw - cw) / 2), y: Math.round((nh - ch) / 2), width: Math.round(cw), height: Math.round(ch) } };
}
