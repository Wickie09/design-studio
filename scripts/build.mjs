// Bundles the server and MCP server into dist/ (no node_modules needed at runtime)
// and copies Fabric.js into editor/vendor/.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'editor', 'vendor'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/fabric/dist/index.min.js'), path.join(root, 'editor/vendor/fabric.min.js'));

const common = { bundle: true, platform: 'node', target: 'node18', format: 'cjs', logLevel: 'warning', legalComments: 'none' };
await build({ ...common, entryPoints: [path.join(root, 'src/server/index.ts')], outfile: path.join(root, 'dist/server.cjs'), external: ['bufferutil', 'utf-8-validate'] });
await build({ ...common, entryPoints: [path.join(root, 'src/mcp/index.ts')], outfile: path.join(root, 'dist/mcp.cjs') });
console.log('Built dist/server.cjs and dist/mcp.cjs');

// ---------- web version (docs/app/, served by GitHub Pages) ----------
const web = path.join(root, 'docs', 'app');
fs.mkdirSync(path.join(web, 'shared'), { recursive: true });
fs.mkdirSync(path.join(web, 'vendor'), { recursive: true });
const swap = { './assets': 'src/web/assets.ts', './config': 'src/web/config.ts', '../config': 'src/web/config.ts', './providers/bgremove': 'src/web/bgremove.ts' };
const webAlias = {
  name: 'web-alias',
  setup(b) {
    // the tool code in src/server/ is reused as is; its disk/OS pieces are swapped for browser ones
    b.onResolve({ filter: /^(\.\/assets|\.\/config|\.\.\/config|\.\/providers\/bgremove)$/ }, (a) =>
      a.importer.includes(path.join('src', 'server')) ? { path: path.join(root, swap[a.path]) } : undefined);
    b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, namespace: 'nodestub' }));
    b.onLoad({ filter: /.*/, namespace: 'nodestub' }, () => ({ contents: 'export const spawn = () => { throw new Error("Not available in the web version"); }; export default {};', loader: 'js' }));
  },
};
const bufferShim = `var Buffer = { from(x, enc) {
  if (typeof x === 'string') { if (enc === 'base64') return Uint8Array.from(atob(x), (c) => c.charCodeAt(0)); return new TextEncoder().encode(x); }
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  return new Uint8Array(x);
} };`;
await build({
  entryPoints: [path.join(root, 'src/web/backend.ts')], outfile: path.join(web, 'backend.js'), bundle: true, platform: 'browser',
  format: 'iife', target: 'es2020', logLevel: 'warning', legalComments: 'none', plugins: [webAlias], banner: { js: bufferShim },
});
const rewrite = (s) => s.replace(/(["'(])\/(shared|vendor)\//g, '$1./$2/').replace(/(["'])\/(icon\.png|style\.css|app\.js)/g, '$1./$2');
let html = rewrite(fs.readFileSync(path.join(root, 'editor/index.html'), 'utf8'));
html = html.replace('<script src="./vendor/fabric.min.js"></script>', '<script src="./vendor/fabric.min.js"></script>\n<script src="./config.js"></script>\n<script src="./backend.js"></script>');
html = html.replace('<title>Design Studio</title>', '<title>Design Studio (web)</title>\n<meta name="description" content="Free poster editor in your browser that Claude can design with.">\n<link rel="icon" href="./icon.png">');
fs.writeFileSync(path.join(web, 'index.html'), html);
fs.writeFileSync(path.join(web, 'app.js'), rewrite(fs.readFileSync(path.join(root, 'editor/app.js'), 'utf8')));
fs.copyFileSync(path.join(root, 'editor/style.css'), path.join(web, 'style.css'));
fs.copyFileSync(path.join(root, 'editor/vendor/fabric.min.js'), path.join(web, 'vendor/fabric.min.js'));
for (const f of fs.readdirSync(path.join(root, 'shared'))) fs.copyFileSync(path.join(root, 'shared', f), path.join(web, 'shared', f));
const icon = ['editor/icon.png', 'build/icon.png', 'docs/icon.png'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
if (icon) fs.copyFileSync(icon, path.join(web, 'icon.png'));
// relay address baked into the page: DS_RELAY_URL=https://... npm run build (kept from last time otherwise)
const cfgFile = path.join(web, 'config.js');
const relayUrl = process.env.DS_RELAY_URL ?? (fs.existsSync(cfgFile) ? (fs.readFileSync(cfgFile, 'utf8').match(/DS_DEFAULT_RELAY = '([^']*)'/) || [])[1] : '') ?? '';
fs.writeFileSync(cfgFile, `// Where Claude's connector link points (the relay in relay/). Set at build time with DS_RELAY_URL.\nwindow.DS_DEFAULT_RELAY = '${relayUrl || ''}';\n`);

// ---------- tool list for the relay ----------
const tmp = path.join(root, 'dist', 'schema-export.tmp.cjs');
await build({ ...common, entryPoints: [path.join(root, 'src/mcp/schema-export.ts')], outfile: tmp });
const { createRequire } = await import('node:module');
const req = createRequire(import.meta.url);
fs.mkdirSync(path.join(root, 'relay', 'src'), { recursive: true });
fs.writeFileSync(path.join(root, 'relay/src/tools.json'), JSON.stringify(req(tmp).toolsJson(), null, 1));
fs.rmSync(tmp);
console.log('Built the web version (docs/app/) and relay/src/tools.json');
