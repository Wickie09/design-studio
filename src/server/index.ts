import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { createDoc, PRESETS } from '../../shared/ops.js';
import { saveAsset } from './assets';
import { DATA_DIR, DIRS, HOST, maskedSettings, PORT, ROOT, saveSettings, VERSION } from './config';
import { PROVIDERS } from './providers/images';
import { Incoming } from './incoming';
import { Renderer } from './renderer';
import { defaultBrowser, openInDefaultBrowserExe, showFolder } from './browser';
import { Doc, Store } from './store';
import { EDITOR_URL, openInBrowser, Tools } from './tools';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const STATIC_ROOTS: Record<string, string> = {
  '/shared/': path.join(ROOT, 'shared'),
  '/assets/': DIRS.assets,
  '/exports/': DIRS.exports,
  '/thumbs/': DIRS.thumbs,
  '/': path.join(ROOT, 'editor'),
};

async function alreadyRunning(): Promise<boolean> {
  try {
    const r = await fetch(`http://${HOST}:${PORT}/api/ping`);
    const j = (await r.json()) as { app?: string };
    return j.app === 'claude-design-studio';
  } catch {
    return false;
  }
}

function readBody(req: http.IncomingMessage, limit = 60 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { reject(new Error('Upload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function serveStatic(urlPath: string, res: http.ServerResponse) {
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/vendor/fabric.min.js') {
    const vendored = path.join(ROOT, 'editor', 'vendor', 'fabric.min.js');
    const file = fs.existsSync(vendored) ? vendored : path.join(ROOT, 'node_modules', 'fabric', 'dist', 'index.min.js');
    return streamFile(file, res);
  }
  for (const [prefix, dir] of Object.entries(STATIC_ROOTS)) {
    if (!urlPath.startsWith(prefix)) continue;
    const rel = decodeURIComponent(urlPath.slice(prefix.length));
    const file = path.resolve(dir, rel);
    if (!file.startsWith(path.resolve(dir))) break;
    return streamFile(file, res);
  }
  res.writeHead(404).end('Not found');
}

function streamFile(file: string, res: http.ServerResponse) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('Not found'); return; }
    const immutable = file.startsWith(DIRS.assets);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Access-Control-Allow-Origin': '*',
    });
    fs.createReadStream(file).pipe(res);
  });
}

async function main() {
  const open = process.argv.includes('--open');
  if (await alreadyRunning()) {
    console.log(`Design Studio is already running at ${EDITOR_URL}`);
    if (open) openInBrowser(EDITOR_URL);
    return;
  }

  const store = new Store();
  store.load();
  const renderer = new Renderer(`http://${HOST}:${PORT}/render.html`);
  const tools = new Tools(store, renderer);
  const incoming = new Incoming((buf, name, source) => tools.importIncoming(buf, name, source).then(() => undefined));
  tools.incoming = incoming;
  incoming.restart();

  let helperSeen = 0; // last time the browser helper extension checked in
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;
    try {
      if (!p.startsWith('/api/')) return serveStatic(p, res);
      // Only accept API calls from this machine's pages (blocks other websites from driving it)
      const origin = req.headers.origin;
      const local = !origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      // The ChatGPT helper browser extension may only read waiting prompts and hand back images.
      const extension = !!origin && /^(chrome|extension|moz)-extension:\/\//.test(origin) && ['/api/ping', '/api/chatgpt/pending', '/api/incoming/add'].includes(p);
      if (!local && !extension) return sendJson(res, 403, { error: 'Forbidden origin' });
      if (p === '/api/chatgpt/pending') {
        if (extension || url.searchParams.get('from') === 'helper') helperSeen = Date.now();
        const waiting = store.doc.layers.filter((l) => l.placeholder).map((l) => ({ layerId: l.id, name: l.name, prompt: l.placeholder.prompt, requestedAt: l.placeholder.requestedAt }));
        return sendJson(res, 200, { design: store.doc.name, waiting });
      }

      // Default-browser route for ChatGPT (Google sign-in is blocked inside apps, not in real browsers)
      if (p === '/api/browser/info') {
        return sendJson(res, 200, { browser: defaultBrowser(), extensionPath: path.join(ROOT, 'extension'), helperConnected: Date.now() - helperSeen < 10000 });
      }
      if (p === '/api/browser/open' && req.method === 'POST') {
        const { what } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (what === 'chatgpt') { openInBrowser('https://chatgpt.com/'); return sendJson(res, 200, { ok: true }); }
        if (what === 'extensions') {
          const b = defaultBrowser();
          const ok = !!b.extensionsUrl && openInDefaultBrowserExe(b.extensionsUrl);
          return sendJson(res, 200, { ok, url: b.extensionsUrl });
        }
        if (what === 'extension-folder') { showFolder(path.join(ROOT, 'extension')); return sendJson(res, 200, { ok: true }); }
        return sendJson(res, 400, { error: 'unknown' });
      }

      if (p === '/api/ping') return sendJson(res, 200, { app: 'claude-design-studio', version: VERSION, dataDir: DATA_DIR, pid: process.pid });
      if (p === '/api/doc' && req.method === 'GET') return sendJson(res, 200, store.doc);
      if (p === '/api/presets') return sendJson(res, 200, PRESETS);
      if (p.startsWith('/api/tools/') && req.method === 'POST') {
        const args = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        return sendJson(res, 200, await tools.call(p.slice('/api/tools/'.length), args));
      }
      if (p === '/api/upload' && req.method === 'POST') {
        const asset = saveAsset(await readBody(req), url.searchParams.get('name') || 'upload');
        return sendJson(res, 200, asset);
      }
      if (p === '/api/incoming' && req.method === 'GET') return sendJson(res, 200, { folder: incoming.folder, items: incoming.items });
      if (p === '/api/incoming/add' && req.method === 'POST') {
        // raw image bytes from the desktop app's ChatGPT panel, or from paste/drop in the editor
        const r = await tools.importIncoming(await readBody(req), url.searchParams.get('name') || 'chatgpt', url.searchParams.get('source') || 'upload', url.searchParams.get('layerId') || undefined);
        return sendJson(res, 200, r);
      }
      if (p === '/api/incoming/place' && req.method === 'POST') {
        const a = JSON.parse((await readBody(req)).toString('utf8'));
        return sendJson(res, 200, await tools.call('place_incoming_asset', a));
      }
      if (p === '/api/incoming/remove' && req.method === 'POST') {
        const { url: u } = JSON.parse((await readBody(req)).toString('utf8'));
        if (u) incoming.remove(u); else incoming.clear();
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/designs' && req.method === 'GET') {
        const designs = store.list().map((d: any) => {
          const f = path.join(DIRS.thumbs, `${d.id}.jpg`);
          const t = fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0;
          if (!t || t < Date.parse(d.updatedAt || '') - 1000) queueThumb(d.id);
          return { ...d, thumb: t ? `/thumbs/${d.id}.jpg?v=${Math.round(t)}` : null };
        });
        return sendJson(res, 200, { open: store.doc.id, designs });
      }
      if (p === '/api/designs/open' && req.method === 'POST') {
        const { id } = JSON.parse((await readBody(req)).toString('utf8'));
        store.open(id, 'editor');
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/designs/new' && req.method === 'POST') {
        const opts = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        store.setDoc(createDoc(opts) as Doc, 'editor');
        return sendJson(res, 200, { ok: true, id: store.doc.id });
      }
      if (p === '/api/designs/duplicate' && req.method === 'POST') {
        const copy = { ...JSON.parse(JSON.stringify(store.doc)), id: createDoc().id, name: store.doc.name + ' copy', rev: 0 };
        store.setDoc(copy, 'editor');
        return sendJson(res, 200, { ok: true, id: copy.id });
      }
      if (p === '/api/designs/delete' && req.method === 'POST') {
        const { id } = JSON.parse((await readBody(req)).toString('utf8'));
        store.delete(id);
        return sendJson(res, 200, { ok: true });
      }
      if (p === '/api/settings' && req.method === 'GET') return sendJson(res, 200, { ...maskedSettings(), providers: PROVIDERS });
      if (p === '/api/settings' && req.method === 'POST') {
        saveSettings(JSON.parse((await readBody(req)).toString('utf8')));
        incoming.restart();
        return sendJson(res, 200, maskedSettings());
      }
      return sendJson(res, 404, { error: 'Unknown API' });
    } catch (e: any) {
      return sendJson(res, 500, { error: e.message || String(e) });
    }
  });

  // ---------- live sync over websocket ----------
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 50 * 1024 * 1024 });
  const clients = new Map<WebSocket, string>();
  const docMessage = (origin: string) => JSON.stringify({ type: 'doc', doc: store.doc, origin, canUndo: store.canUndo, canRedo: store.canRedo });

  // ---------- thumbnails for the home screen (rendered in the background) ----------
  const thumbQueue = new Set<string>();
  let thumbBusy = false;
  const thumbTimers = new Map<string, NodeJS.Timeout>();
  async function drainThumbs() {
    if (thumbBusy) return;
    thumbBusy = true;
    try {
      for (const id of [...thumbQueue]) {
        thumbQueue.delete(id);
        try {
          const file = path.join(DIRS.designs, `${id}.json`);
          const d = id === store.doc.id ? store.doc : fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
          if (!d) continue;
          const scale = Math.min(1, 360 / Math.max(d.width, d.height));
          const r = await renderer.call<{ dataUrl: string }>('renderDoc', d, { scale, format: 'jpeg', quality: 0.8 });
          fs.writeFileSync(path.join(DIRS.thumbs, `${id}.jpg`), Buffer.from(r.dataUrl.split(',')[1], 'base64'));
          broadcast({ type: 'thumb', id });
        } catch { /* skip this one */ }
      }
    } finally {
      thumbBusy = false;
      if (thumbQueue.size) drainThumbs();
    }
  }
  function queueThumb(id: string, delay = 0) {
    clearTimeout(thumbTimers.get(id));
    thumbTimers.set(id, setTimeout(() => { thumbTimers.delete(id); thumbQueue.add(id); drainThumbs(); }, delay));
  }
  store.on('doc', () => queueThumb(store.doc.id, 4000));

  store.on('doc', (_doc, origin: string) => {
    const msg = docMessage(origin);
    for (const ws of clients.keys()) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  });

  const broadcast = (msg: object) => {
    const s = JSON.stringify(msg);
    for (const ws of clients.keys()) if (ws.readyState === WebSocket.OPEN) ws.send(s);
  };
  incoming.on('change', (items) => broadcast({ type: 'incoming', items, folder: incoming.folder }));
  store.on('chatgpt-request', (r) => broadcast({ type: 'chatgpt-request', ...r }));

  wss.on('connection', (ws, req) => {
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { ws.close(); return; }
    const clientId = Math.random().toString(36).slice(2, 10);
    clients.set(ws, clientId);
    ws.send(JSON.stringify({ type: 'hello', clientId }));
    ws.send(docMessage('load'));
    ws.send(JSON.stringify({ type: 'incoming', items: incoming.items, folder: incoming.folder }));
    ws.on('message', (raw) => {
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      try {
        if (msg.type === 'ops') store.apply(msg.ops, clientId, msg.coalesce);
        else if (msg.type === 'undo') store.undo(clientId);
        else if (msg.type === 'redo') store.redo(clientId);
      } catch (e: any) {
        ws.send(JSON.stringify({ type: 'error', message: e.message }));
        ws.send(docMessage('resync'));
      }
    });
    ws.on('close', () => clients.delete(ws));
  });

  server.on('error', (e: any) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use by another program. Set CDS_PORT to use a different port.` : e);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`Design Studio ${VERSION} running at ${EDITOR_URL}`);
    console.log(`Designs, images and exports are kept in ${DATA_DIR}`);
    if (open) openInBrowser(EDITOR_URL);
  });

  const shutdown = () => {
    store.flush();
    renderer.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => { store.flush(); renderer.close(); incoming.close(); });
}

main();
