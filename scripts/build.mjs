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
