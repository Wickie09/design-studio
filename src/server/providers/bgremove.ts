import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings } from '../config';
import type { Renderer } from '../renderer';

// Background removal ("cut-outs").
//  - removebg : remove.bg API (free key gives a small number of images a month, best quality)
//  - rembg    : free and offline, needs Python: pip install "rembg[cpu,cli]"
//  - simple   : built in, free. Removes a plain/solid background by flood-filling from the
//               edges. Works well for AI images prompted "on a plain white background".
//  - auto     : remove.bg if a key is set, else rembg if installed, else simple.

let rembgAvailable: boolean | null = null;

function run(cmd: string, args: string[]): Promise<{ code: number; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ code: -1, err: e.message }));
    p.on('exit', (code) => resolve({ code: code ?? -1, err }));
  });
}

const PY = process.platform === 'win32' ? 'python' : 'python3';
const REMBG_PY = 'import sys; from rembg.cli import main; sys.argv=["rembg"]+sys.argv[1:]; main()';

async function hasRembg() {
  if (rembgAvailable === null) rembgAvailable = (await run(PY, ['-c', 'import rembg'])).code === 0;
  return rembgAvailable;
}

async function rembg(buf: Buffer): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-rembg-'));
  const inp = path.join(dir, 'in.png'), out = path.join(dir, 'out.png');
  fs.writeFileSync(inp, buf);
  try {
    const r = await run(PY, ['-c', REMBG_PY, 'i', inp, out]);
    if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`rembg failed: ${r.err.slice(-400)}`);
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function removebg(buf: Buffer, key: string): Promise<Buffer> {
  const form = new FormData();
  form.append('image_file', new Blob([new Uint8Array(buf)]), 'image.png');
  form.append('size', 'auto');
  const res = await fetch('https://api.remove.bg/v1.0/removebg', { method: 'POST', headers: { 'X-Api-Key': key }, body: form });
  if (!res.ok) throw new Error(`remove.bg error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function removeBackground(buf: Buffer, method: string, s: Settings, renderer: Renderer): Promise<{ buf: Buffer; method: string }> {
  let m = (method || s.bgRemoval || 'auto').toLowerCase();
  if (m === 'auto') m = s.removeBgApiKey ? 'removebg' : (await hasRembg()) ? 'rembg' : 'simple';
  if (m === 'removebg') {
    if (!s.removeBgApiKey) throw new Error('remove.bg needs an API key (free tier available at https://www.remove.bg/api). Add it in Settings or REMOVEBG_API_KEY.');
    return { buf: await removebg(buf, s.removeBgApiKey), method: m };
  }
  if (m === 'rembg') {
    if (!(await hasRembg())) throw new Error('rembg is not installed. Run: pip install "rembg[cpu,cli]"  (or use method "simple").');
    return { buf: await rembg(buf), method: m };
  }
  if (m === 'simple') {
    const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
    const out = await renderer.call<string>('keyOutBackground', dataUrl, 38);
    return { buf: Buffer.from(out.split(',')[1], 'base64'), method: m };
  }
  throw new Error(`Unknown background removal method "${method}". Use auto, removebg, rembg or simple.`);
}
