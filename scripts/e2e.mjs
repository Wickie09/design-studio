// End-to-end check: talks to the MCP server exactly like Claude Code does (stdio),
// builds a sample 1080×1350 poster with an AI image, takes a snapshot and exports a PNG.
// Run: npm run test:e2e   (set CDS_SKIP_AI=1 to skip the AI image)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const client = new Client({ name: 'e2e', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist/mcp.cjs')], env: process.env }));

const { tools } = await client.listTools();
console.log(`MCP tools (${tools.length}):`, tools.map((t) => t.name).join(', '));

async function call(name, args = {}) {
  const t0 = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const txt = r.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ');
  console.log(`${r.isError ? '✗' : '✓'} ${name} (${Date.now() - t0}ms) ${txt.slice(0, 220)}`);
  if (r.isError) throw new Error(txt);
  return r;
}
const idOf = (r) => r.content[0].text.match(/\b([tis]_[a-z0-9]+)/)[1];

await call('create_canvas', { name: 'E2E Christmas promo', preset: 'portrait-4x5', background: { type: 'linear', angle: 160, stops: [{ offset: 0, color: '#071436' }, { offset: 1, color: '#1d5fd1' }] } });
if (!process.env.CDS_SKIP_AI) {
  await call('generate_image', {
    prompt: 'smiling young African family of three in festive red sweaters on a sofa, one holding a smartphone, warm Christmas lights bokeh, photorealistic, isolated on a plain white background',
    removeBackground: true, x: 90, y: 560, width: 900, height: 640, fit: 'contain', name: 'Family cut-out',
  });
}
await call('add_shape', { shape: 'ellipse', x: -200, y: 380, width: 1480, height: 1200, gradient: { type: 'radial', stops: [{ offset: 0, color: 'rgba(255,212,0,0.35)' }, { offset: 1, color: 'rgba(255,212,0,0)' }] }, at: 'bottom', name: 'Glow' });
await call('add_text', { text: 'Merry Christmas', fontFamily: 'Great Vibes', fontSize: 96, fontWeight: 400, color: '#FFD400', align: 'center', y: 70 });
await call('add_text', { text: 'STAY CONNECTED\nTHIS FESTIVE SEASON', fontFamily: 'Anton', fontSize: 104, fontWeight: 400, lineHeight: 1.0, letterSpacing: 2, align: 'center', y: 190,
  gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#bfe0ff' }] }, shadow: { color: 'rgba(0,0,0,0.45)', blur: 24, offsetY: 8 } });
const badge = await call('add_shape', { shape: 'star', points: 14, innerRadius: 0.82, x: 800, y: 420, width: 230, height: 230, color: '#FF3D3D', rotation: 12, name: 'Offer badge', shadow: { color: 'rgba(0,0,0,0.4)', blur: 20, offsetY: 8 } });
await call('add_text', { text: '20%\nOFF', fontFamily: 'Archivo Black', fontSize: 54, lineHeight: 0.95, color: '#ffffff', align: 'center', x: 815, y: 472, width: 200, rotation: 12, name: 'Offer text' });
await call('add_shape', { shape: 'rect', x: 0, y: 1190, width: 1080, height: 160, color: '#FFD400', name: 'Contact strip' });
await call('add_text', { text: 'Call 0700 000 000  ·  skylinefibre.example', fontFamily: 'Montserrat', fontSize: 38, fontWeight: 800, color: '#071436', align: 'center', y: 1245, name: 'Contact' });
await call('update_layer', { id: idOf(badge), props: { color: '#E8112D' } });
await call('list_layers');
const snap = await call('get_canvas_snapshot', { scale: 0.5 });
const img = snap.content.find((c) => c.type === 'image');
const out = path.join(root, 'examples');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'e2e-snapshot.png'), Buffer.from(img.data, 'base64'));
await call('export', { format: 'png', path: path.join(out, 'sample-poster.png') });
await client.close();
console.log('Done. See examples/sample-poster.png');
