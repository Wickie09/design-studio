import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

// Headless Edge/Chrome renderer. Loads /render.html (Fabric.js + the shared renderer)
// once, then renders documents on request through the Chrome DevTools Protocol.
// No Chromium download needed: it uses the browser already installed on the PC.

const CANDIDATES = [
  process.env.CDS_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export function findBrowser(): string | null {
  for (const c of CANDIDATES) if (c && fs.existsSync(c)) return c;
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Renderer {
  private proc: ChildProcess | null = null;
  private ws: WebSocket | null = null;
  private profile = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private starting: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private pageUrl: string) {}

  private async start() {
    const exe = findBrowser();
    if (!exe) throw new Error('No Edge or Chrome found for rendering. Install Microsoft Edge or set CDS_BROWSER to a Chromium-based browser.');
    this.profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-render-'));
    this.proc = spawn(exe, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--mute-audio', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--remote-debugging-port=0', `--user-data-dir=${this.profile}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    this.proc.on('exit', () => this.reset());

    const portFile = path.join(this.profile, 'DevToolsActivePort');
    let port = 0;
    for (let i = 0; i < 150 && !port; i++) {
      await sleep(100);
      if (fs.existsSync(portFile)) port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]) || 0;
    }
    if (!port) throw new Error('Headless browser did not start');
    const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(this.pageUrl)}`, { method: 'PUT' });
    const target = (await res.json()) as { webSocketDebuggerUrl: string };
    this.ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
    await new Promise<void>((resolve, reject) => {
      this.ws!.once('open', () => resolve());
      this.ws!.once('error', reject);
    });
    this.ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
    this.ws.on('close', () => this.reset());
    for (let i = 0; i < 100; i++) {
      if (await this.evaluate('window.rendererReady === true').catch(() => false)) return;
      await sleep(100);
    }
    throw new Error('Renderer page did not load');
  }

  private reset() {
    for (const p of this.pending.values()) p.reject(new Error('Renderer closed'));
    this.pending.clear();
    this.ws = null;
    this.starting = null;
    if (this.proc && this.proc.exitCode === null) this.proc.kill();
    this.proc = null;
  }

  private send(method: string, params: object): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws!.send(JSON.stringify({ id, method, params }));
    });
  }

  private async evaluate(expression: string): Promise<any> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && (d.exception.description || d.exception.value)) || d.text || 'Render error');
    }
    return r.result.value;
  }

  private async ready() {
    if (this.ws) return;
    if (!this.starting) this.starting = this.start().catch((e) => { this.reset(); throw e; });
    await this.starting;
  }

  // Calls a function defined in render.html with JSON arguments. Calls run one at a time.
  call<T = any>(fn: string, ...args: unknown[]): Promise<T> {
    const run = async () => {
      await this.ready();
      return this.evaluate(`${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p as Promise<T>;
  }

  close() {
    this.reset();
    try {
      if (this.profile) fs.rmSync(this.profile, { recursive: true, force: true });
    } catch { /* browser may still hold files */ }
  }
}
