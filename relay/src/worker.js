// Design Studio relay: lets Claude (as a remote MCP "custom connector") drive the Design Studio
// web editor that is open in someone's browser.
//
//   Claude  --MCP over HTTP-->  /mcp/<code>     ┐
//                                               ├─ one Durable Object per <code>
//   Browser --websocket------>  /editor/<code>  ┘
//
// The relay keeps nothing: no designs, no images, no accounts. It only passes each tool call to
// the browser page and the answer back. <code> is a long random secret made by the page.
import { DurableObject } from 'cloudflare:workers';
import TOOLSET from './tools.json';

const VERSION = '0.3.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const CALL_TIMEOUT_MS = 5 * 60 * 1000; // image generation can be slow
const TOOL_NAMES = new Set(TOOLSET.tools.map((t) => t.name));
const INSTRUCTIONS = TOOLSET.instructions + ' This is the Design Studio web version: the editor runs in the user\'s browser tab, designs are saved there, and export downloads the file in the browser.';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(`Design Studio relay ${VERSION} is running. Open the Design Studio web editor and click "Claude" to get your connector link.\n`, { headers: { 'Content-Type': 'text/plain', ...CORS } });
    }
    const m = url.pathname.match(/^\/(mcp|editor)\/([A-Za-z0-9_-]{24,64})\/?$/);
    if (!m) return json({ error: 'Not found' }, 404);
    const room = env.ROOMS.get(env.ROOMS.idFromName(m[2]));
    return room.fetch(new Request(`https://room/${m[1]}`, req));
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiting = new Map(); // call id -> resolve
    // the page sends "ping" every 25 s; answered without waking the object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const kind = new URL(req.url).pathname.slice(1);
    if (kind === 'editor') return this.acceptEditor(req);
    return this.mcp(req);
  }

  // ---------- the browser page ----------
  acceptEditor(req) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a websocket', { status: 426, headers: CORS });
    for (const old of this.ctx.getWebSockets()) {
      try { old.close(4001, 'Connected from another tab'); } catch { /* already gone */ }
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, data) {
    if (typeof data !== 'string') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'result' && this.waiting.has(m.id)) {
      const resolve = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      resolve(m.result && Array.isArray(m.result.content) ? m.result : toolError('The editor sent back an empty answer.'));
    }
  }

  webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch { /* already closed */ }
    if (this.editor()) return;
    for (const [id, resolve] of this.waiting) { this.waiting.delete(id); resolve(toolError('The Design Studio tab was closed before it finished. Ask the user to open it again.')); }
  }

  webSocketError(ws) { this.webSocketClose(ws, 1011, 'error'); }

  editor() {
    return this.ctx.getWebSockets().find((ws) => ws.readyState === WebSocket.OPEN) || null;
  }

  callEditor(name, args) {
    const ws = this.editor();
    if (!ws) return Promise.resolve(toolError('Design Studio is not open. Ask the user to open the Design Studio web editor in their browser, click "Claude" in the top bar and make sure it says Connected, then try again.'));
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.waiting.delete(id); resolve(toolError(`The editor did not answer within ${CALL_TIMEOUT_MS / 60000} minutes.`)); }, CALL_TIMEOUT_MS);
      this.waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      try {
        ws.send(JSON.stringify({ type: 'call', id, name, args }));
      } catch {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(toolError('Could not reach the Design Studio tab. Ask the user to reload it.'));
      }
    });
  }

  // ---------- Claude (MCP, Streamable HTTP, without sessions) ----------
  async mcp(req) {
    if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST', ...CORS } });
    let body;
    try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    const batch = Array.isArray(body);
    const out = [];
    for (const msg of batch ? body : [body]) {
      if (!msg || msg.id === undefined || msg.id === null) continue; // notifications need no answer
      out.push(await this.handle(msg));
    }
    if (!out.length) return new Response(null, { status: 202, headers: CORS });
    return json(batch ? out : out[0]);
  }

  async handle(msg) {
    const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params && msg.params.protocolVersion;
        return ok({
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'design-studio', title: 'Design Studio', version: VERSION },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLSET.tools });
      case 'tools/call': {
        const name = msg.params && msg.params.name;
        if (!TOOL_NAMES.has(name)) return ok(toolError(`Unknown tool ${name}`));
        return ok(await this.callEditor(name, (msg.params && msg.params.arguments) || {}));
      }
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      default: return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
    }
  }
}
