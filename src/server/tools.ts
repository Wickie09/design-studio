import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createDoc, fitImage, findLayer, normalizeGradient, PRESETS } from '../../shared/ops.js';
import { importImage, readAsset, saveAsset } from './assets';
import { DIRS, getSettings, HOST, PORT } from './config';
import { removeBackground } from './providers/bgremove';
import { generateImage } from './providers/images';
import type { Incoming } from './incoming';
import type { Renderer } from './renderer';
import type { Doc, Op, Store } from './store';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export interface ToolResult { content: Content[]; isError?: boolean; }

const text = (t: string, extra: Content[] = []): ToolResult => ({ content: [{ type: 'text', text: t }, ...extra] });
export const EDITOR_URL: string = (globalThis as any).DS_EDITOR_URL || `http://localhost:${PORT}/`;

export function openInBrowser(url: string) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

const COMMON = ['name', 'x', 'y', 'width', 'height', 'rotation', 'opacity', 'blendMode', 'shadow', 'visible', 'locked', 'flipX', 'flipY'];
const TEXT = ['text', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fill', 'gradient', 'letterSpacing', 'lineHeight', 'align', 'stroke', 'strokeWidth', 'underline'];
const SHAPE = ['shape', 'fill', 'gradient', 'stroke', 'strokeWidth', 'cornerRadius', 'points', 'innerRadius', 'sides', 'dash', 'path', 'softness'];
const IMAGE = ['crop', 'filters', 'cornerRadius', 'mask'];

function pick(args: Record<string, any>, keys: string[]) {
  const out: Record<string, any> = {};
  for (const k of keys) if (args[k] !== undefined && args[k] !== null) out[k] = args[k];
  if (args.color !== undefined && out.fill === undefined && keys.includes('fill')) out.fill = args.color;
  return out;
}

function placement(doc: Doc, args: Record<string, any>): number | undefined {
  const at = args.at ?? args.index;
  if (at === undefined || at === 'top') return undefined;
  if (at === 'bottom') return 0;
  if (typeof at === 'number') return at;
  const m = String(at).match(/^(above|below):(.+)$/);
  if (m) {
    const i = doc.layers.findIndex((l) => l.id === m[2]);
    if (i >= 0) return m[1] === 'above' ? i + 1 : i;
  }
  return undefined;
}

// Compact description of a layer (drops empty / default values)
export function summarize(l: any, index?: number) {
  const skip = new Set(['naturalWidth', 'naturalHeight']);
  const out: Record<string, any> = index === undefined ? {} : { index };
  for (const [k, v] of Object.entries(l)) {
    if (skip.has(k) || v === null || v === '' || v === false) continue;
    if (k === 'visible' && v === true) continue;
    if ((k === 'rotation' || k === 'letterSpacing' || k === 'strokeWidth' || k === 'cornerRadius') && v === 0) continue;
    if (k === 'opacity' && v === 1) continue;
    if (k === 'blendMode' && v === 'normal') continue;
    if (k === 'mask' && v === 'none') continue;
    if (k === 'filters' && v && !Object.values(v as object).some(Boolean)) continue;
    if (l.type === 'shape' && !['star'].includes(l.shape) && (k === 'points' || k === 'innerRadius')) continue;
    if (l.type === 'shape' && l.shape !== 'polygon' && k === 'sides') continue;
    out[k] = typeof v === 'number' ? Math.round(v * 100) / 100 : v;
  }
  return out;
}

function ratioLabel(w: number, h: number) {
  const known: [number, number][] = [[1, 1], [4, 5], [5, 4], [3, 4], [4, 3], [2, 3], [3, 2], [9, 16], [16, 9], [1, 2], [2, 1]];
  const r = w / h;
  const best = known.reduce((a, b) => (Math.abs(b[0] / b[1] - r) < Math.abs(a[0] / a[1] - r) ? b : a));
  const br = best[0] / best[1];
  const shape = br > 1 ? 'landscape' : br < 1 ? 'portrait' : 'square';
  return `${best[0]}:${best[1]} ${shape}`;
}

// Prompt text for ChatGPT (or any image tool used by hand)
export function chatgptPrompt(description: string, w: number, h: number, cutout: boolean) {
  const parts = [`Create an image: ${description.trim().replace(/\.$/, '')}.`];
  if (cutout) parts.push('Show the subject alone, whole and centred, on a fully transparent background (PNG cut-out). No floor, no shadow, nothing cut off at the edges.');
  parts.push(`Aspect ratio ${ratioLabel(w, h)}.`);
  parts.push('Do not add any text, letters, logos or watermarks.');
  return parts.join(' ');
}

export class Tools {
  incoming: Incoming | null = null;
  constructor(private store: Store, private renderer: Renderer) {}

  private apply(ops: Op[], origin = 'claude') {
    return this.store.apply(ops, origin);
  }

  async call(name: string, args: Record<string, any> = {}): Promise<ToolResult> {
    const fn = (this as any)[`t_${name}`];
    if (typeof fn !== 'function') return { content: [{ type: 'text', text: `Unknown tool ${name}` }], isError: true };
    try {
      return await fn.call(this, args || {});
    } catch (e: any) {
      return { content: [{ type: 'text', text: `Error: ${e.message || e}` }], isError: true };
    }
  }

  // ---------- canvas ----------
  t_create_canvas(a: any) {
    let { width, height } = a;
    if (a.preset && !(a.preset in PRESETS)) throw new Error(`Unknown preset. Use one of: ${Object.keys(PRESETS).join(', ')}`);
    const doc = createDoc({ name: a.name, width, height, preset: a.preset || (!width && !height ? 'portrait-4x5' : undefined), background: a.background });
    this.store.setDoc(doc as Doc, 'claude');
    return text(`Created "${doc.name}" (${doc.width}×${doc.height}px, id ${doc.id}). It is open in the editor at ${EDITOR_URL} (use open_editor to show it to the user).`);
  }

  t_set_background(a: any) {
    const bg = a.gradient ? normalizeGradient(a.gradient) : { type: 'solid', color: a.color || '#ffffff' };
    if (!bg) throw new Error('gradient needs at least 2 stops, e.g. {"type":"linear","angle":180,"stops":[{"offset":0,"color":"#0b1f4d"},{"offset":1,"color":"#1d5fd1"}]}');
    const props: Record<string, any> = { background: bg };
    if (a.width) props.width = a.width;
    if (a.height) props.height = a.height;
    if (a.name) props.name = a.name;
    this.apply([{ op: 'canvas', props }]);
    return text('Background updated.');
  }

  t_list_layers() {
    const d = this.store.doc;
    const layers = d.layers.map((l, i) => summarize(l, i));
    const head = JSON.stringify({ id: d.id, name: d.name, width: d.width, height: d.height, background: d.background });
    const groups = (d as any).groups && (d as any).groups.length ? `\nGroups (layers join one via "group"): ${JSON.stringify((d as any).groups)}` : '';
    return text(`Design: ${head}\nLayers (index 0 = bottom, last = top):\n${layers.map((l) => JSON.stringify(l)).join('\n')}${groups}`);
  }

  // ---------- add layers ----------
  t_add_text(a: any) {
    const d = this.store.doc;
    const props: Record<string, any> = { ...pick(a, [...COMMON, ...TEXT]), type: 'text' };
    if (props.width === undefined) props.width = Math.round(d.width - 2 * (props.x ?? 80));
    if (props.x === undefined) props.x = Math.round((d.width - props.width) / 2);
    if (props.y === undefined) props.y = 80;
    const op: Op = { op: 'add', layer: props, index: placement(d, a) };
    this.apply([op]);
    return text(`Added text layer ${op.layer.id}. Call get_canvas_snapshot to check how it looks.`);
  }

  t_add_shape(a: any) {
    const d = this.store.doc;
    const props: Record<string, any> = { ...pick(a, [...COMMON, ...SHAPE]), type: 'shape' };
    props.shape = props.shape || 'rect';
    if (props.shape === 'circle') { props.shape = 'ellipse'; if (props.height === undefined) props.height = props.width; }
    if (props.shape === 'line' && props.height === undefined) props.height = props.strokeWidth || 4;
    const op: Op = { op: 'add', layer: props, index: placement(d, a) };
    this.apply([op]);
    return text(`Added ${props.shape} layer ${op.layer.id}.`);
  }

  private async imageLayerProps(asset: { url: string; width: number; height: number }, a: any) {
    const d = this.store.doc;
    const fit = a.fit || 'cover';
    let box = { width: a.width, height: a.height };
    if (!box.width && !box.height) box = fit === 'contain' || a.removeBackground ? { width: Math.round(d.width * 0.8), height: Math.round(d.height * 0.8) } : { width: d.width, height: d.height };
    const f = fitImage(asset.width, asset.height, box, fit === 'contain' && a.width && a.height ? 'contain' : fit);
    const props: Record<string, any> = { ...pick(a, [...COMMON, ...IMAGE]), type: 'image', src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height, width: f.width, height: f.height };
    if (f.crop && !a.crop) props.crop = f.crop;
    const bw = box.width || f.width, bh = box.height || f.height;
    if (a.x === undefined) props.x = Math.round((d.width - bw) / 2);
    if (a.y === undefined) props.y = Math.round((d.height - bh) / 2);
    if (f.offsetX) props.x += f.offsetX;
    if (f.offsetY) props.y += f.offsetY;
    return props;
  }

  async t_add_image(a: any) {
    if (!a.source) throw new Error('source is required: a file path, http(s) URL, data URL or /assets/... URL');
    let asset = await importImage(a.source, a.name || 'image');
    let note = '';
    if (a.removeBackground) {
      const r = await removeBackground(readAsset(asset.url), a.removeBackground === true ? 'auto' : a.removeBackground, getSettings(), this.renderer);
      asset = saveAsset(r.buf, (a.name || 'image') + '-cutout');
      note = ` Background removed (${r.method}).`;
    }
    const props = await this.imageLayerProps(asset, a);
    const op: Op = { op: 'add', layer: props, index: placement(this.store.doc, a) };
    this.apply([op]);
    return text(`Added image layer ${op.layer.id} (${asset.width}×${asset.height}px source, shown at ${Math.round(props.width)}×${Math.round(props.height)}).${note}`);
  }

  async t_generate_image(a: any) {
    if (!a.prompt) throw new Error('prompt is required');
    const prov = String(a.provider || getSettings().imageProvider || '').toLowerCase();
    if (prov === 'chatgpt' || prov === 'chatgpt-assist') return this.t_request_chatgpt_asset({ ...a, description: a.prompt, cutout: !!a.removeBackground });
    const d = this.store.doc;
    const settings = getSettings();
    const w = a.imageWidth || a.width || d.width, h = a.imageHeight || a.height || d.height;
    const gen = await generateImage({ prompt: a.prompt, negativePrompt: a.negativePrompt, width: w, height: h, seed: a.seed, provider: a.provider, model: a.model, transparent: !!a.removeBackground, quality: a.quality }, settings);
    let asset = saveAsset(gen.buf, a.name || a.prompt.slice(0, 24));
    const parts = [`Generated with ${gen.provider} (${gen.model}${gen.note ? ', ' + gen.note : ''}): ${asset.url} (${asset.width}×${asset.height}px), saved at ${asset.file}.`];
    if (a.removeBackground && !gen.transparentDone) {
      const r = await removeBackground(gen.buf, a.removeBackground === true ? 'auto' : a.removeBackground, settings, this.renderer);
      asset = saveAsset(r.buf, (a.name || 'ai') + '-cutout');
      parts.push(`Background removed (${r.method}): ${asset.url}.`);
    }
    if (a.addToCanvas !== false) {
      const props = await this.imageLayerProps(asset, { ...a, name: a.name || 'AI image' });
      const op: Op = { op: 'add', layer: props, index: placement(d, a) };
      this.apply([op]);
      parts.push(`Added as layer ${op.layer.id} at x=${props.x} y=${props.y} ${Math.round(props.width)}×${Math.round(props.height)}.`);
    } else parts.push('Not added to the canvas; use add_image with this /assets/ URL.');
    return text(parts.join(' '));
  }

  async t_remove_background(a: any) {
    const settings = getSettings();
    if (a.layerId) {
      const l = findLayer(this.store.doc, a.layerId);
      if (!l || l.type !== 'image') throw new Error('layerId must be an image layer');
      const r = await removeBackground(readAsset(l.src), a.method, settings, this.renderer);
      const asset = saveAsset(r.buf, (l.name || 'image') + '-cutout');
      this.apply([{ op: 'update', id: l.id, props: { src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height } }]);
      return text(`Background removed from ${l.id} using ${r.method}.`);
    }
    if (!a.source) throw new Error('Give layerId or source');
    const src = await importImage(a.source);
    const r = await removeBackground(readAsset(src.url), a.method, settings, this.renderer);
    const asset = saveAsset(r.buf, 'cutout');
    return text(`Cut-out saved as ${asset.url} (${asset.file}) using ${r.method}. Use add_image to place it.`);
  }

  // ---------- edit layers ----------
  async t_update_layer(a: any) {
    const l = findLayer(this.store.doc, a.id);
    if (!l) throw new Error(`No layer with id "${a.id}". Call list_layers to see ids.`);
    const props = { ...(a.props || {}) };
    for (const k of Object.keys(a)) if (!['id', 'props'].includes(k)) props[k] = a[k];
    if (props.color !== undefined && props.fill === undefined) { props.fill = props.color; delete props.color; }
    if (props.source) {
      const asset = await importImage(props.source);
      delete props.source;
      Object.assign(props, { src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height });
      if (props.crop === undefined) {
        const f = fitImage(asset.width, asset.height, { width: props.width ?? l.width, height: props.height ?? l.height }, 'cover');
        props.crop = f.crop;
      }
    }
    if (props.shape === 'circle') props.shape = 'ellipse';
    this.apply([{ op: 'update', id: a.id, props }]);
    return text(`Updated ${a.id}: ${Object.keys(props).join(', ')}.`);
  }

  t_delete_layer(a: any) {
    const ids: string[] = Array.isArray(a.ids) ? a.ids : [a.id];
    this.apply(ids.map((id) => ({ op: 'delete', id })));
    return text(`Deleted ${ids.join(', ')}.`);
  }

  t_reorder_layer(a: any) {
    const op: Op = { op: 'move', id: a.id, to: a.to };
    if (typeof a.to === 'string') {
      const m = a.to.match(/^(above|below):(.+)$/);
      if (m) { delete op.to; op[m[1]] = m[2]; }
    }
    this.apply([op]);
    const i = this.store.doc.layers.findIndex((l) => l.id === a.id);
    return text(`Moved ${a.id} to index ${i} of ${this.store.doc.layers.length - 1} (0 = bottom).`);
  }

  t_group_layers(a: any) {
    const op: Op = { op: 'group', ids: a.ids, name: a.name };
    this.apply([op]);
    return text(`Grouped ${a.ids.length} layers as group ${op.id} ("${a.name || 'Group'}").`);
  }

  t_ungroup_layers(a: any) {
    this.apply([{ op: 'ungroup', id: a.id }]);
    return text(`Ungrouped ${a.id}; its layers stay where they are.`);
  }

  t_update_group(a: any) {
    const props = { ...(a.props || {}) };
    for (const k of ['name', 'visible', 'locked', 'collapsed']) if (a[k] !== undefined) props[k] = a[k];
    this.apply([{ op: 'group_update', id: a.id, props }]);
    return text(`Updated group ${a.id}.`);
  }

  t_duplicate_layer(a: any) {
    const l = findLayer(this.store.doc, a.id);
    if (!l) throw new Error(`No layer ${a.id}`);
    const copy = { ...JSON.parse(JSON.stringify(l)), id: undefined, name: (l.name || '') + ' copy', x: l.x + (a.dx ?? 20), y: l.y + (a.dy ?? 20) };
    const op: Op = { op: 'add', layer: copy, index: this.store.doc.layers.indexOf(l) + 1 };
    this.apply([op]);
    return text(`Duplicated as ${op.layer.id}.`);
  }

  t_undo() { return text(this.store.undo('claude') ? 'Undone.' : 'Nothing to undo.'); }
  t_redo() { return text(this.store.redo('claude') ? 'Redone.' : 'Nothing to redo.'); }

  // ---------- look & export ----------
  private async render(scale: number, format = 'png', quality = 0.92) {
    const doc = this.store.doc;
    return this.renderer.call<{ dataUrl: string; bounds: Record<string, any> }>('renderDoc', doc, { scale, format, quality });
  }

  async t_get_canvas_snapshot(a: any) {
    const doc = this.store.doc;
    const scale = Math.max(0.1, Math.min(1, a.scale ?? (Math.max(doc.width, doc.height) > 1500 ? 700 / Math.max(doc.width, doc.height) : 0.5)));
    const { dataUrl, bounds } = await this.render(scale, 'png');
    const warnings: string[] = [];
    for (const l of doc.layers) {
      const b = bounds[l.id];
      if (!b || l.visible === false) continue;
      if (b.x < -2 || b.y < -2 || b.x + b.width > doc.width + 2 || b.y + b.height > doc.height + 2) {
        const fullBleed = b.x <= 0 && b.y <= 0 && b.x + b.width >= doc.width && b.y + b.height >= doc.height;
        if (!fullBleed && l.type === 'text') warnings.push(`${l.id} ("${l.name}") goes past the canvas edge`);
      }
      if (l.type === 'text' && l.fontSize < 22) warnings.push(`${l.id} text is small (${l.fontSize}px), may be hard to read on a phone`);
    }
    const info = {
      canvas: `${doc.width}×${doc.height}`, snapshotScale: Math.round(scale * 100) / 100,
      bounds: Object.fromEntries(doc.layers.map((l) => [l.id, { name: l.name, ...bounds[l.id] }])),
      warnings,
    };
    return text(JSON.stringify(info), [{ type: 'image', data: dataUrl.split(',')[1], mimeType: 'image/png' }]);
  }

  async t_export(a: any) {
    const doc = this.store.doc;
    const format = (a.format || 'png').toLowerCase() === 'jpg' || a.format === 'jpeg' ? 'jpg' : 'png';
    const { dataUrl } = await this.render(a.scale || 1, format === 'jpg' ? 'jpeg' : 'png', a.quality ?? 0.92);
    const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
    let file: string;
    const base = (a.filename || doc.name || 'design').replace(/[<>:"/\\|?*]+/g, '-').replace(/\.(png|jpe?g)$/i, '');
    if (a.path) {
      const p = path.resolve(a.path);
      file = /\.(png|jpe?g)$/i.test(p) ? p : path.join(p, `${base}.${format}`);
    } else {
      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      file = path.join(DIRS.exports, `${base}-${stamp}.${format}`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    const w = Math.round(doc.width * (a.scale || 1)), h = Math.round(doc.height * (a.scale || 1));
    return text(`Exported ${format.toUpperCase()} ${w}×${h}px to ${file} (${Math.round(buf.length / 1024)} KB).`);
  }

  // ---------- ChatGPT Assist (the user's own ChatGPT, used by hand) ----------
  t_request_chatgpt_asset(a: any) {
    const d = this.store.doc;
    const description = a.description || a.prompt;
    if (!description) throw new Error('description is required (what the image should show)');
    const cutout = !!(a.cutout ?? a.removeBackground);
    const width = Math.round(a.width || d.width * (cutout ? 0.7 : 1));
    const height = Math.round(a.height || (a.width ? (width * d.height) / d.width : d.height * (cutout ? 0.6 : 1)));
    const x = a.x ?? Math.round((d.width - width) / 2), y = a.y ?? Math.round((d.height - height) / 2);
    const prompt = chatgptPrompt(description, width, height, cutout);
    const op: Op = {
      op: 'add', index: placement(d, a),
      layer: {
        type: 'shape', shape: 'rect', x, y, width, height, fill: 'rgba(124,92,255,0.10)', stroke: '#7c5cff', strokeWidth: 4, dash: [18, 12], cornerRadius: 16,
        name: `⏳ ChatGPT: ${(a.name || description).slice(0, 30)}`,
        placeholder: { prompt, description, cutout, fit: a.fit || (cutout ? 'contain' : 'cover'), requestedAt: new Date().toISOString(), label: a.name || '' },
      },
    };
    this.apply([op]);
    this.store.emit('chatgpt-request', { layerId: op.layer.id, prompt });
    return text([
      `Placeholder ${op.layer.id} added (${width}×${height} at x=${x} y=${y}). Prompt for ChatGPT:`,
      '',
      prompt,
      '',
      'Tell the user: in the Design Studio desktop app the prompt is already typed into the ChatGPT panel, they just press Send.',
      'In the browser editor they click "Copy & open ChatGPT", paste, send, then save/download the image (or paste it into the editor with Ctrl+V).',
      'The image lands in this placeholder automatically. Check with list_incoming_assets or get_canvas_snapshot; you can also place it with place_incoming_asset.',
    ].join('\n'));
  }

  t_list_incoming_assets() {
    const items = this.incoming?.items || [];
    const waiting = this.store.doc.layers.filter((l) => l.placeholder).map((l) => ({ id: l.id, name: l.name, prompt: l.placeholder.prompt }));
    return text(JSON.stringify({ watchedFolder: this.incoming?.folder || null, waitingPlaceholders: waiting, incoming: items.slice(0, 15) }));
  }

  // Clean up an incoming image (background removal for cut-outs, trim empty borders) and save it.
  private async prepare(buf: Buffer, name: string, cutout: boolean, trim: boolean) {
    let asset = saveAsset(buf, name);
    const notes: string[] = [];
    if (cutout) {
      const info = await this.renderer.call<{ hasAlpha: boolean }>('imageInfo', asset.url);
      if (!info.hasAlpha) {
        const r = await removeBackground(readAsset(asset.url), 'auto', getSettings(), this.renderer);
        asset = saveAsset(r.buf, name + '-cutout');
        notes.push(`background removed (${r.method})`);
      }
    }
    if (trim) {
      const t = await this.renderer.call<{ dataUrl: string | null }>('trimImage', asset.url, 24);
      if (t.dataUrl) { asset = saveAsset(Buffer.from(t.dataUrl.split(',')[1], 'base64'), name + '-trim'); notes.push('trimmed'); }
    }
    return { asset, notes };
  }

  // Put an image into a placeholder (replacing it with an image layer of the same box and stack position).
  async fillPlaceholder(layerId: string, buf: Buffer, name: string, opts: { trim?: boolean } = {}) {
    const ph = findLayer(this.store.doc, layerId);
    if (!ph || !ph.placeholder) throw new Error(`${layerId} is not a waiting placeholder`);
    const { cutout, fit } = ph.placeholder;
    const { asset, notes } = await this.prepare(buf, name, cutout, opts.trim ?? getSettings().trimIncoming === 'true');
    const box = { width: ph.width, height: ph.height };
    const f = fitImage(asset.width, asset.height, box, fit);
    const layer: Record<string, any> = {
      type: 'image', src: asset.url, naturalWidth: asset.width, naturalHeight: asset.height, width: f.width, height: f.height,
      x: Math.round(ph.x + (f.offsetX || 0)), y: Math.round(ph.y + (f.offsetY || 0)), rotation: ph.rotation || 0,
      name: ph.placeholder.label || ph.placeholder.description?.slice(0, 30) || 'ChatGPT image',
    };
    if (f.crop) layer.crop = f.crop;
    const index = this.store.doc.layers.indexOf(ph);
    const add: Op = { op: 'add', layer, index };
    this.apply([{ op: 'delete', id: ph.id }, add]);
    this.incoming?.markPlaced(asset.url, add.layer.id);
    return { layerId: add.layer.id, asset, notes };
  }

  // Called for every new incoming image (watched folder, ChatGPT panel, paste).
  async importIncoming(buf: Buffer, name: string, source: string, targetLayerId?: string) {
    const s = getSettings();
    const waiting = this.store.doc.layers.filter((l) => l.placeholder);
    const target = targetLayerId ? findLayer(this.store.doc, targetLayerId) : s.autoPlaceIncoming === 'true' ? waiting[0] : null;
    if (target && target.placeholder) {
      const r = await this.fillPlaceholder(target.id, buf, name);
      this.incoming?.add({ url: r.asset.url, width: r.asset.width, height: r.asset.height, name, source, at: new Date().toISOString(), placedIn: r.layerId });
      return { placed: r.layerId, url: r.asset.url, notes: r.notes };
    }
    const asset = saveAsset(buf, name);
    this.incoming?.add({ url: asset.url, width: asset.width, height: asset.height, name, source, at: new Date().toISOString() });
    return { placed: null, url: asset.url, notes: [] as string[] };
  }

  async t_place_incoming_asset(a: any) {
    const src = a.source || a.url || this.incoming?.items.find((i) => !i.placedIn)?.url;
    if (!src) throw new Error('Nothing in the Incoming tray yet. Give source (an /assets/ URL or file path).');
    const asset = await importImage(src, a.name || 'incoming');
    const buf = readAsset(asset.url);
    if (a.layerId) {
      const r = await this.fillPlaceholder(a.layerId, buf, a.name || 'chatgpt', { trim: a.trim });
      return text(`Placed into ${a.layerId}'s box as image layer ${r.layerId}${r.notes.length ? ' (' + r.notes.join(', ') + ')' : ''}.`);
    }
    let use = asset;
    if (a.cutout || a.trim) use = (await this.prepare(buf, a.name || 'incoming', !!a.cutout, !!a.trim)).asset;
    const props = await this.imageLayerProps(use, { ...a, fit: a.fit || 'contain' });
    const op: Op = { op: 'add', layer: props, index: placement(this.store.doc, a) };
    this.apply([op]);
    this.incoming?.markPlaced(asset.url, op.layer.id);
    return text(`Added image layer ${op.layer.id}.`);
  }

  // ---------- designs ----------
  t_list_designs() {
    return text(JSON.stringify({ open: this.store.doc.id, designs: this.store.list() }, null, 1));
  }

  t_open_design(a: any) {
    const d = this.store.open(a.id, 'claude');
    return text(`Opened "${d.name}" (${d.width}×${d.height}, ${d.layers.length} layers).`);
  }

  t_open_editor() {
    openInBrowser(EDITOR_URL);
    return text(`Opened ${EDITOR_URL} in the default browser.`);
  }

  t_get_editor_info() {
    return text(JSON.stringify({ editor: EDITOR_URL, host: HOST, designFile: this.store.docPath(), exportsFolder: DIRS.exports, assetsFolder: DIRS.assets, imageProvider: getSettings().imageProvider }));
  }
}
