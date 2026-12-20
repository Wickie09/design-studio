// MCP server (stdio) for Claude Code. It is a thin bridge: every tool call is forwarded to
// the Design Studio server (http://127.0.0.1:5178), which owns the design document and
// pushes changes live to the open editor. The studio server is started automatically.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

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

// ---------- shared schema pieces ----------
const num = z.number();
const color = z.string().describe('CSS colour, e.g. "#ffcc00", "rgba(0,0,0,0.5)", "white"');
const gradient = z.object({
  type: z.enum(['linear', 'radial']).default('linear'),
  angle: num.optional().describe('Linear gradient direction in degrees like CSS: 180 = top→bottom, 90 = left→right, 135 = top-left→bottom-right'),
  stops: z.array(z.object({ offset: num.min(0).max(1), color })).min(2),
});
const shadow = z.object({
  color: color.optional(), blur: num.optional(), offsetX: num.optional(), offsetY: num.optional(),
}).describe('Drop shadow, e.g. {"color":"rgba(0,0,0,0.45)","blur":24,"offsetX":0,"offsetY":10}');
const blendMode = z.enum(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']);
const filters = z.object({
  blur: num.min(0).max(1).optional().describe('0–1 (0.05 soft, 0.3 very blurry)'),
  brightness: num.min(-1).max(1).optional(), contrast: num.min(-1).max(1).optional(), saturation: num.min(-1).max(1).optional(),
  grayscale: z.boolean().optional(),
});
const at = z.union([z.enum(['top', 'bottom']), num, z.string()]).optional()
  .describe('Where to insert in the layer stack: "top" (default), "bottom", an index (0 = bottom), or "above:<layerId>" / "below:<layerId>"');
const box = {
  x: num.optional().describe('Left edge in px (canvas coordinates, 0 = left)'),
  y: num.optional().describe('Top edge in px (0 = top)'),
  width: num.optional(),
  height: num.optional(),
  rotation: num.optional().describe('Degrees clockwise around the centre'),
  opacity: num.min(0).max(1).optional(),
  blendMode: blendMode.optional(),
  shadow: shadow.optional(),
  name: z.string().optional().describe('Layer name shown in the layers panel'),
  locked: z.boolean().optional(),
};

const server = new McpServer({ name: 'design-studio', version: '0.1.0' }, {
  instructions: 'Design Studio: a live poster/graphic editor. For images the user wants from their own ChatGPT account use request_chatgpt_asset (the user presses Send themselves). Start with create_canvas, add layers, look at your work with get_canvas_snapshot, then export. The user sees every change live in the editor (open_editor) and can edit by hand; always call list_layers before editing a design you did not just make, because the user may have changed it.',
});

type ToolDef = { name: string; description: string; schema: Record<string, z.ZodTypeAny> };
const TOOLS: ToolDef[] = [
  {
    name: 'create_canvas',
    description: 'Start a new design (it becomes the open document in the editor). Presets: portrait-4x5 (1080×1350, default), square (1080×1080), story (1080×1920), landscape (1920×1080), facebook-cover, youtube-thumb, a4-portrait, a3-portrait. Or give width/height.',
    schema: {
      name: z.string().optional(),
      preset: z.string().optional(),
      width: num.optional(), height: num.optional(),
      background: z.union([color, gradient]).optional().describe('Solid colour string or a gradient object'),
    },
  },
  {
    name: 'set_background',
    description: 'Set the canvas background to a solid colour or a linear/radial gradient. Can also resize or rename the canvas.',
    schema: { color: color.optional(), gradient: gradient.optional(), width: num.optional(), height: num.optional(), name: z.string().optional() },
  },
  {
    name: 'add_text',
    description: 'Add a text layer. Text wraps inside `width`; height grows with the text. Any Google Font works by name (e.g. "Anton", "Bebas Neue", "Montserrat", "Poppins", "Playfair Display", "Great Vibes", "Oswald", "Archivo Black", "Mountains of Christmas"). If x is omitted the box is centred.',
    schema: {
      text: z.string(), ...box,
      width: num.optional().describe('Text box width (wrap width). Default: canvas width minus 160px margins'),
      fontFamily: z.string().optional(), fontSize: num.optional(), fontWeight: z.union([num, z.string()]).optional().describe('100–900 or "bold"'),
      fontStyle: z.enum(['normal', 'italic']).optional(),
      color: color.optional().describe('Text colour (alias of fill)'), fill: color.optional(),
      gradient: gradient.optional().describe('Gradient text fill (overrides colour)'),
      letterSpacing: num.optional().describe('Extra space between letters in px'), lineHeight: num.optional().describe('Line height multiplier, e.g. 1.0 for tight headlines'),
      align: z.enum(['left', 'center', 'right', 'justify']).optional(),
      stroke: color.optional().describe('Outline colour'), strokeWidth: num.optional(), underline: z.boolean().optional(),
      at,
    },
  },
  {
    name: 'add_shape',
    description: 'Add a shape: rect (cornerRadius for rounded/pill buttons), ellipse/circle, triangle, star (points, innerRadius), polygon (sides), line (width = length, strokeWidth = thickness, rotate for angle).',
    schema: {
      shape: z.enum(['rect', 'ellipse', 'circle', 'triangle', 'star', 'polygon', 'line', 'path']), ...box,
      color: color.optional().describe('Fill colour (for line: line colour)'), fill: color.optional(), gradient: gradient.optional(),
      stroke: color.optional(), strokeWidth: num.optional(), cornerRadius: num.optional(),
      points: num.optional().describe('Star points'), innerRadius: num.min(0.1).max(0.95).optional().describe('Star inner radius ratio'),
      sides: num.optional().describe('Polygon sides'), dash: z.array(num).optional().describe('Dashed outline, e.g. [12, 8]'),
      path: z.string().optional().describe('For shape "path" (a brush stroke): SVG path data in design pixels, e.g. "M 100 400 Q 500 100 900 400". Give x, y, width, height of its bounding box; colour = fill/gradient, thickness = strokeWidth'),
      softness: num.optional().describe('For shape "path": soft edge blur in px (0 = hard)'),
      at,
    },
  },
  {
    name: 'add_image',
    description: 'Place an image from a local file path (e.g. C:\\Users\\me\\Pictures\\logo.png), an http(s) URL, a data URL or an /assets/ URL. fit "cover" fills the width×height box and crops (default), "contain" fits inside it, "stretch" distorts. Give only width to keep the aspect ratio. With no size, cover fills the whole canvas (good for background photos). removeBackground makes a cut-out.',
    schema: {
      source: z.string(), ...box,
      fit: z.enum(['cover', 'contain', 'stretch']).optional(),
      removeBackground: z.union([z.boolean(), z.enum(['auto', 'removebg', 'rembg', 'simple'])]).optional(),
      filters: filters.optional(), cornerRadius: num.optional(), mask: z.enum(['none', 'ellipse']).optional().describe('ellipse = round photo'),
      flipX: z.boolean().optional(), at,
    },
  },
  {
    name: 'generate_image',
    description: 'Generate an image with AI and (by default) place it on the canvas. Providers: "pollinations" (free, no key, can be slow or busy), "huggingface" (free token), "openai" (gpt-image-1, user\'s paid key), "sdwebui"/"comfyui" (local). Omit provider to use the user\'s default from Settings. For cut-outs, prompt for "isolated on a plain white background" and set removeBackground. Describe photos concretely (subject, setting, lighting, lens, mood) and do NOT ask the model to render words; add text as text layers instead.',
    schema: {
      prompt: z.string(), negativePrompt: z.string().optional(),
      provider: z.enum(['pollinations', 'huggingface', 'openai', 'sdwebui', 'comfyui', 'chatgpt']).optional().describe('"chatgpt" = ChatGPT Assist: same as request_chatgpt_asset (the user makes the image in their own ChatGPT)'), model: z.string().optional(),
      ...box,
      imageWidth: num.optional().describe('Pixel size to generate (default: the placement box or canvas size; providers may round it)'), imageHeight: num.optional(),
      fit: z.enum(['cover', 'contain', 'stretch']).optional(),
      removeBackground: z.union([z.boolean(), z.enum(['auto', 'removebg', 'rembg', 'simple'])]).optional(),
      addToCanvas: z.boolean().optional().describe('Default true'), seed: num.optional(),
      quality: z.enum(['low', 'medium', 'high']).optional().describe('OpenAI only; affects price'),
      filters: filters.optional(), cornerRadius: num.optional(), mask: z.enum(['none', 'ellipse']).optional(), at,
    },
  },
  {
    name: 'request_chatgpt_asset',
    description: 'ChatGPT Assist: ask the USER to make an image in their own ChatGPT account (free or Plus). Adds a dashed placeholder box on the canvas and writes a ready-to-send ChatGPT prompt. In the Design Studio desktop app the prompt is typed into the built-in ChatGPT panel and the user presses Send; in the browser editor they copy it to chatgpt.com. When the image arrives (auto-capture, saved to Downloads, or pasted) it is cleaned up (background removal for cut-outs, trim) and fitted into the placeholder automatically. Use when the user prefers ChatGPT images or their default provider is "chatgpt". Never claim the image is done until list_incoming_assets / get_canvas_snapshot shows it.',
    schema: {
      description: z.string().describe('What the image should show, written like a photographer\'s brief (subject, setting, light, style). No text in the image.'),
      cutout: z.boolean().optional().describe('Subject on a transparent background (for placing over the design)'),
      ...box, fit: z.enum(['cover', 'contain', 'stretch']).optional(), at,
    },
  },
  { name: 'list_incoming_assets', description: 'Show waiting ChatGPT placeholders and the Incoming assets tray (images saved to the watched Downloads folder, captured from the ChatGPT panel, or pasted).', schema: {} },
  {
    name: 'place_incoming_asset',
    description: 'Place an image from the Incoming tray (or any file/URL) onto the canvas, or into a waiting placeholder (layerId). Without source, takes the newest unplaced incoming image.',
    schema: { source: z.string().optional(), layerId: z.string().optional().describe('Placeholder layer to fill'), cutout: z.boolean().optional(), trim: z.boolean().optional(), ...box, fit: z.enum(['cover', 'contain', 'stretch']).optional(), at },
  },
  {
    name: 'remove_background',
    description: 'Cut out the subject of an image layer (replaces its picture) or of an image file. method: auto (default), removebg (API key), rembg (local Python), simple (removes plain/solid backgrounds, free).',
    schema: { layerId: z.string().optional(), source: z.string().optional(), method: z.enum(['auto', 'removebg', 'rembg', 'simple']).optional() },
  },
  {
    name: 'update_layer',
    description: 'Change any properties of a layer, e.g. {"id":"t_x1","props":{"text":"NEW","fontSize":120,"y":200}}. Works for all layer properties (position, size, rotation, opacity, blendMode, shadow, visible, locked, text props, fill/gradient, stroke, image crop {x,y,width,height} in source pixels, filters, cornerRadius, mask). Set props.source to swap an image. Set a property to null to clear it (e.g. gradient, shadow).',
    schema: { id: z.string(), props: z.record(z.any()) },
  },
  { name: 'delete_layer', description: 'Delete one layer (id) or several (ids).', schema: { id: z.string().optional(), ids: z.array(z.string()).optional() } },
  {
    name: 'reorder_layer',
    description: 'Move a layer in the stack: to = "top" | "bottom" | "up" | "down" | an index (0 = bottom) | "above:<id>" | "below:<id>".',
    schema: { id: z.string(), to: z.union([z.string(), num]) },
  },
  {
    name: 'group_layers',
    description: 'Put layers into a group (a folder in the Layers panel). The layers are gathered together in the stack where the top-most one was. Returns the group id.',
    schema: { ids: z.array(z.string()), name: z.string().optional() },
  },
  { name: 'ungroup_layers', description: 'Remove a group (id from list_layers); its layers stay.', schema: { id: z.string() } },
  {
    name: 'update_group',
    description: 'Rename, hide/show, lock/unlock or collapse a group: {"id":"g_x","name":"Prices","visible":false}.',
    schema: { id: z.string(), name: z.string().optional(), visible: z.boolean().optional(), locked: z.boolean().optional(), collapsed: z.boolean().optional() },
  },
  { name: 'duplicate_layer', description: 'Copy a layer (offset by dx, dy; default 20px).', schema: { id: z.string(), dx: num.optional(), dy: num.optional() } },
  { name: 'list_layers', description: 'List the open design and all its layers (bottom to top) with ids and properties. Call this before editing, since the user may have changed things by hand.', schema: {} },
  {
    name: 'get_canvas_snapshot',
    description: 'Render the design to a PNG so you can see it, plus the drawn bounds of each layer and layout warnings. Default scale 0.5. Check your work with this after each round of changes.',
    schema: { scale: num.min(0.1).max(1).optional() },
  },
  {
    name: 'export',
    description: 'Export the design at full resolution to PNG or JPG. Saved in the Design Studio exports folder unless path (a folder or full file path) is given.',
    schema: { format: z.enum(['png', 'jpg']).optional(), scale: num.min(0.25).max(4).optional().describe('1 = actual size, 2 = double'), quality: num.min(0.5).max(1).optional(), filename: z.string().optional(), path: z.string().optional() },
  },
  { name: 'undo', description: 'Undo the last change (the user\'s or yours).', schema: {} },
  { name: 'redo', description: 'Redo the last undone change.', schema: {} },
  { name: 'list_designs', description: 'List saved designs.', schema: {} },
  { name: 'open_design', description: 'Open a saved design by id (it becomes the open document).', schema: { id: z.string() } },
  { name: 'open_editor', description: 'Open the editor in the user\'s browser so they can watch and edit by hand.', schema: {} },
  { name: 'get_editor_info', description: 'Editor URL, the design file path, and the exports/assets folders.', schema: {} },
];

for (const t of TOOLS) {
  server.registerTool(t.name, { description: t.description, inputSchema: t.schema }, async (args: unknown) => callStudio(t.name, args));
}

async function main() {
  await server.connect(new StdioServerTransport());
  ensureServer().catch(() => undefined); // warm up in the background
}

main();
