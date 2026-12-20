// Design Studio web version: everything the desktop server does, running inside the browser.
// The editor (editor/app.js) is the same file as in the desktop app. It talks to "/api/..." and
// to a websocket; here those are answered locally (fetch shim + an in-page socket), and designs
// and images are kept in IndexedDB. Claude connects through the relay (relay/), which forwards
// MCP tool calls to this page over a websocket.
import { createDoc, PRESETS } from '../../shared/ops.js';
import * as kit from '../../shared/renderkit.js';
import { Tools } from '../server/tools';
import { assetsIn, loadAsset, resolveSrc, saveAsset, srcNow, toBytes } from './assets';
import { getSettings, maskedSettings, saveSettings, VERSION } from './config';
import { idb } from './idb';
import { Emitter, Store, type Doc } from './store';

declare const window: any;
const PROVIDERS = ['pollinations', 'huggingface', 'openai', 'sdwebui', 'comfyui'];
window.DS_EDITOR_URL = location.href.split('#')[0];
window.DS_RESOLVE = resolveSrc;

// ---------- pieces the tool code needs ----------
const renderer = {
  async call(name: string, ...args: any[]) {
    const fn = (kit as any)[name];
    if (typeof fn !== 'function') throw new Error(`Renderer has no ${name}`);
    return fn(...args);
  },
};

class Incoming extends Emitter {
  folder: string | null = null;
  items: any[] = [];
  add(item: any) { this.items = [item, ...this.items.filter((i) => i.url !== item.url)].slice(0, 40); this.emit('change', this.items); }
  markPlaced(url: string, layerId: string) { const i = this.items.find((x) => x.url === url); if (i) { i.placedIn = layerId; this.emit('change', this.items); } }
  remove(url: string) { this.items = this.items.filter((i) => i.url !== url); this.emit('change', this.items); }
  clear() { this.items = []; this.emit('change', this.items); }
}

const store = new Store();
const incoming = new Incoming();

function download(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}

class WebTools extends Tools {
  async t_export(a: any) {
    const doc = store.doc;
    const format = String(a.format || 'png').toLowerCase().startsWith('jp') ? 'jpg' : 'png';
    const scale = a.scale || 1;
    const { dataUrl } = await kit.renderDoc(doc, { scale, format: format === 'jpg' ? 'jpeg' : 'png', quality: a.quality ?? 0.92 });
    const base = String(a.filename || doc.name || 'design').replace(/[<>:"/\\|?*]+/g, '-').replace(/\.(png|jpe?g)$/i, '');
    download(dataUrl, `${base}.${format}`);
    const kb = Math.round((dataUrl.length * 3) / 4 / 1024);
    return { content: [{ type: 'text' as const, text: `Exported ${format.toUpperCase()} ${Math.round(doc.width * scale)}×${Math.round(doc.height * scale)}px (${kb} KB). The browser saved it to the user's Downloads folder as ${base}.${format}.` }] };
  }
  t_open_editor() {
    return { content: [{ type: 'text' as const, text: `The editor is already open in the user's browser (${window.DS_EDITOR_URL}).` }] };
  }
  t_get_editor_info() {
    return { content: [{ type: 'text' as const, text: JSON.stringify({ editor: window.DS_EDITOR_URL, version: 'web ' + VERSION, storage: 'Designs and images are kept in the user\'s browser (IndexedDB).', exports: 'Downloaded by the browser', imageProvider: getSettings().imageProvider }) }] };
  }
}
const tools = new WebTools(store as any, renderer as any);
tools.incoming = incoming as any;

// ---------- thumbnails for the home screen ----------
const thumbs = new Map<string, string>();
const thumbTimers = new Map<string, any>();
let thumbChain: Promise<void> = Promise.resolve();
function queueThumb(id: string, delay = 4000) {
  clearTimeout(thumbTimers.get(id));
  thumbTimers.set(id, setTimeout(() => {
    thumbTimers.delete(id);
    thumbChain = thumbChain.then(async () => {
      const d = id === store.doc.id ? store.doc : store.designs.get(id);
      if (!d) return;
      try {
        const scale = Math.min(1, 360 / Math.max(d.width, d.height));
        const r = await kit.renderDoc(d, { scale, format: 'jpeg', quality: 0.8 });
        thumbs.set(id, r.dataUrl);
        await idb.put('thumbs', id, r.dataUrl);
        broadcast({ type: 'thumb', id });
      } catch { /* skip */ }
    });
  }, delay));
}

// ---------- the editor's websocket, answered in the page ----------
const sockets = new Set<PageSocket>();
const docMessage = (origin: string) => ({ type: 'doc', doc: store.doc, origin, canUndo: store.canUndo, canRedo: store.canRedo });
function broadcast(msg: object) { for (const s of sockets) s.deliver(msg); }

class PageSocket {
  readyState = 0;
  onopen: any = null; onclose: any = null; onmessage: any = null; onerror: any = null;
  clientId = Math.random().toString(36).slice(2, 10);
  constructor() {
    ready.then(() => {
      this.readyState = 1;
      sockets.add(this);
      this.onopen && this.onopen({});
      this.deliver({ type: 'hello', clientId: this.clientId });
      this.deliver(docMessage('load'));
      this.deliver({ type: 'incoming', items: incoming.items, folder: null });
    });
  }
  deliver(msg: object) {
    const data = JSON.stringify(msg);
    setTimeout(() => this.onmessage && this.onmessage({ data }), 0);
  }
  send(raw: string) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    try {
      if (msg.type === 'ops') store.apply(msg.ops, this.clientId, msg.coalesce);
      else if (msg.type === 'undo') store.undo(this.clientId);
      else if (msg.type === 'redo') store.redo(this.clientId);
    } catch (e: any) {
      this.deliver({ type: 'error', message: e.message });
      this.deliver(docMessage('resync'));
    }
  }
  close() { sockets.delete(this); this.readyState = 3; }
}

store.on('doc', (_d: Doc, origin: string) => {
  broadcast(docMessage(origin));
  queueThumb(store.doc.id);
  for (const u of assetsIn(store.doc)) loadAsset(u).catch(() => undefined);
});
store.on('deleted', (id: string) => thumbs.delete(id));
store.on('error', (m: string) => broadcast({ type: 'error', message: m }));
store.on('chatgpt-request', (r: any) => broadcast({ type: 'chatgpt-request', ...r }));
incoming.on('change', (items: any[]) => broadcast({ type: 'incoming', items, folder: null }));

// ---------- "/api/..." answered in the page ----------
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
async function bodyJson(init?: RequestInit) {
  const b: any = init?.body;
  if (!b) return {};
  return JSON.parse(typeof b === 'string' ? b : await new Response(b).text() || '{}');
}
async function bodyBytes(init?: RequestInit) {
  return toBytes(await new Response(init?.body as BodyInit).arrayBuffer());
}

async function api(href: string, init?: RequestInit): Promise<Response> {
  await ready;
  const url = new URL(href, location.origin);
  const p = url.pathname;
  const method = (init?.method || 'GET').toUpperCase();
  try {
    if (p === '/api/ping') return json(200, { app: 'claude-design-studio', version: VERSION, web: true });
    if (p === '/api/doc') return json(200, store.doc);
    if (p === '/api/presets') return json(200, PRESETS);
    if (p.startsWith('/api/tools/') && method === 'POST') return json(200, await tools.call(p.slice('/api/tools/'.length), await bodyJson(init)));
    if (p === '/api/upload' && method === 'POST') {
      const a = saveAsset(await bodyBytes(init), url.searchParams.get('name') || 'upload');
      return json(200, a);
    }
    if (p === '/api/incoming' && method === 'GET') return json(200, { folder: null, items: incoming.items });
    if (p === '/api/incoming/add' && method === 'POST') {
      return json(200, await tools.importIncoming(await bodyBytes(init) as any, url.searchParams.get('name') || 'chatgpt', url.searchParams.get('source') || 'upload', url.searchParams.get('layerId') || undefined));
    }
    if (p === '/api/incoming/place' && method === 'POST') return json(200, await tools.call('place_incoming_asset', await bodyJson(init)));
    if (p === '/api/incoming/remove' && method === 'POST') {
      const { url: u } = await bodyJson(init);
      if (u) incoming.remove(u); else incoming.clear();
      return json(200, { ok: true });
    }
    if (p === '/api/designs' && method === 'GET') {
      const designs = store.list().map((d: any) => {
        if (!thumbs.has(d.id)) queueThumb(d.id, 300);
        return { ...d, thumb: thumbs.get(d.id) || null };
      });
      return json(200, { open: store.doc.id, designs });
    }
    if (p === '/api/designs/open' && method === 'POST') { store.open((await bodyJson(init)).id, 'editor'); return json(200, { ok: true }); }
    if (p === '/api/designs/new' && method === 'POST') { store.setDoc(createDoc(await bodyJson(init)) as Doc, 'editor'); return json(200, { ok: true, id: store.doc.id }); }
    if (p === '/api/designs/duplicate' && method === 'POST') {
      const copy = { ...JSON.parse(JSON.stringify(store.doc)), id: (createDoc() as Doc).id, name: store.doc.name + ' copy', rev: 0, updatedAt: new Date().toISOString() };
      store.setDoc(copy, 'editor');
      return json(200, { ok: true, id: copy.id });
    }
    if (p === '/api/designs/delete' && method === 'POST') { store.delete((await bodyJson(init)).id); return json(200, { ok: true }); }
    if (p === '/api/settings' && method === 'GET') return json(200, { ...maskedSettings(), providers: PROVIDERS });
    if (p === '/api/settings' && method === 'POST') { saveSettings(await bodyJson(init)); return json(200, maskedSettings()); }
    if (p === '/api/browser/info') return json(200, { browser: null, web: true, helperConnected: false });
    if (p === '/api/browser/open' && method === 'POST') {
      const { what } = await bodyJson(init);
      if (what === 'chatgpt') { window.open('https://chatgpt.com/', '_blank', 'noopener'); return json(200, { ok: true }); }
      return json(200, { ok: false });
    }
    return json(404, { error: 'Unknown API' });
  } catch (e: any) {
    return json(500, { error: e.message || String(e) });
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = (input: any, init?: RequestInit) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (typeof href === 'string' && (href.startsWith('/api/') || href.startsWith(location.origin + '/api/'))) return api(href, init);
  return realFetch(input, init);
};

// ---------- Claude link (through the relay) ----------
type RelayState = 'off' | 'connecting' | 'connected' | 'error';
const RELAY_KEY = 'ds.relay';
const DEFAULT_RELAY = window.DS_DEFAULT_RELAY || '';
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const relayCfg: { server: string; token: string; on: boolean } = (() => {
  let c: any = {};
  try { c = JSON.parse(localStorage.getItem(RELAY_KEY) || '{}'); } catch { /* fresh */ }
  return { server: c.server || DEFAULT_RELAY, token: c.token || newToken(), on: !!c.on };
})();
const saveRelay = () => localStorage.setItem(RELAY_KEY, JSON.stringify(relayCfg));
saveRelay();

let relayWs: WebSocket | null = null;
let relayState: RelayState = 'off';
let relayError = '';
let relayRetry: any = null;
let relayPing: any = null;
let relayBackoff = 1000;
let lastCall = '';
const relayListeners = new Set<(s: any) => void>();
const relayInfo = () => ({ state: relayState, error: relayError, on: relayCfg.on, server: relayCfg.server, mcpUrl: mcpUrl(), lastCall });
function setRelay(s: RelayState, err = '') { relayState = s; relayError = err; for (const f of relayListeners) f(relayInfo()); }
function mcpUrl() { return relayCfg.server ? `${relayCfg.server.replace(/\/+$/, '')}/mcp/${relayCfg.token}` : ''; }

function relayConnect() {
  clearTimeout(relayRetry);
  if (!relayCfg.on || !relayCfg.server) { setRelay('off'); return; }
  const wsUrl = relayCfg.server.replace(/\/+$/, '').replace(/^http/, 'ws') + `/editor/${relayCfg.token}`;
  setRelay('connecting');
  let ws: WebSocket;
  try { ws = new WebSocket(wsUrl); } catch (e: any) { setRelay('error', e.message); return; }
  relayWs = ws;
  ws.onopen = () => {
    relayBackoff = 1000;
    setRelay('connected');
    clearInterval(relayPing);
    relayPing = setInterval(() => ws.readyState === 1 && ws.send('ping'), 25000);
  };
  ws.onmessage = async (ev) => {
    if (ev.data === 'pong') return;
    let m: any;
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.type !== 'call') return;
    lastCall = `${m.name} · ${new Date().toLocaleTimeString()}`;
    for (const f of relayListeners) f(relayInfo());
    await ready;
    const result = await tools.call(m.name, m.args || {});
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'result', id: m.id, result }));
  };
  ws.onclose = (ev) => {
    clearInterval(relayPing);
    if (relayWs !== ws) return;
    relayWs = null;
    if (!relayCfg.on) { setRelay('off'); return; }
    if (ev.code === 4001) { relayCfg.on = false; saveRelay(); setRelay('off', 'Claude was connected from another tab or browser, so this one stopped.'); return; }
    setRelay('error', 'Lost the connection to the relay. Retrying…');
    relayRetry = setTimeout(relayConnect, relayBackoff);
    relayBackoff = Math.min(relayBackoff * 2, 30000);
  };
}
function relayStop() { clearTimeout(relayRetry); const ws = relayWs; relayWs = null; ws?.close(); setRelay('off'); }

const relay = {
  info: relayInfo,
  onChange(fn: (s: any) => void) { relayListeners.add(fn); return () => relayListeners.delete(fn); },
  enable(on: boolean) { relayCfg.on = on; saveRelay(); if (on) relayConnect(); else relayStop(); },
  setServer(server: string) { relayCfg.server = server.trim().replace(/\/+$/, ''); saveRelay(); relayStop(); if (relayCfg.on) relayConnect(); },
  newLink() { relayCfg.token = newToken(); saveRelay(); relayStop(); if (relayCfg.on) relayConnect(); return mcpUrl(); },
};

// ---------- one editor tab at a time (two tabs would overwrite each other's saves) ----------
async function takeTabLock(): Promise<boolean> {
  const locks = (navigator as any).locks;
  if (!locks) return true;
  return new Promise((resolve) => {
    locks.request('design-studio-editor', { ifAvailable: true }, (lock: any) => {
      resolve(!!lock);
      return lock ? new Promise(() => undefined) : undefined; // hold it while the page is open
    });
  });
}

const ready: Promise<void> = (async () => {
  if (!(await takeTabLock())) {
    document.documentElement.innerHTML = '<body style="font:16px system-ui;background:#1e1e1e;color:#ddd;display:grid;place-items:center;height:100vh;margin:0"><div style="max-width:420px;text-align:center"><h2>Design Studio is open in another tab</h2><p>Use that tab, or close it and reload this one.</p><button onclick="location.reload()" style="padding:8px 18px">Reload</button></div></body>';
    await new Promise(() => undefined);
  }
  try { await (navigator as any).storage?.persist?.(); } catch { /* optional */ }
  await store.load();
  for (const [id, t] of await idb.entries<string>('thumbs')) thumbs.set(id, t);
  await Promise.all(assetsIn(store.doc).map((u) => loadAsset(u).catch(() => null)));
  if (relayCfg.on) relayConnect();
})();

window.addEventListener('pagehide', () => store.flush());
window.DS_BACKEND = { web: true, ready, socket: () => new PageSocket(), src: srcNow, thumb: (id: string) => thumbs.get(id) || '', relay, version: VERSION };
