// MCP server (stdio) for Claude Code. It is a thin bridge: every tool call is forwarded to
// the Design Studio server (http://127.0.0.1:5178), which owns the design document and
// pushes changes live to the open editor. The studio server is started automatically.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { INSTRUCTIONS, TOOLS } from './tools';

const PORT = Number(process.env.CDS_PORT || 5178);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ping() {
  try {
    const r = await fetch(`${BASE}/api/ping`);
    return ((await r.json()) as any).app === 'claude-design-studio';
  } catch {
    return false;
  }
}

let starting: Promise<void> | null = null;
async function ensureServer() {
  if (await ping()) return;
  if (!starting) {
    starting = (async () => {
      const script = path.join(__dirname, 'server.cjs');
      if (!fs.existsSync(script)) throw new Error(`Studio server not found at ${script}`);
      const child = spawn(process.execPath, [script], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
      child.unref();
      for (let i = 0; i < 60; i++) {
        await sleep(250);
        if (await ping()) return;
      }
      throw new Error('Design Studio server did not start. Run "npm start" in the claude-design-studio folder to see the error.');
    })().finally(() => { starting = null; });
  }
  await starting;
}

async function callStudio(name: string, args: unknown) {
  await ensureServer();
  const res = await fetch(`${BASE}/api/tools/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args ?? {}),
  });
  if (!res.ok) return { content: [{ type: 'text' as const, text: `Studio error ${res.status}: ${await res.text()}` }], isError: true };
  return (await res.json()) as any;
}

const server = new McpServer({ name: 'design-studio', version: '0.1.0' }, { instructions: INSTRUCTIONS });

for (const t of TOOLS) {
  server.registerTool(t.name, { description: t.description, inputSchema: t.schema }, async (args: unknown) => callStudio(t.name, args));
}

async function main() {
  await server.connect(new StdioServerTransport());
  ensureServer().catch(() => undefined); // warm up in the background
}

main();
