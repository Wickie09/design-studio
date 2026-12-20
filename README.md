# Design Studio

**⬇ [Download for Windows](https://github.com/Wickie09/design-studio/releases/latest) · 🌐 [Website](https://Wickie09.github.io/design-studio/)**

A free, open-source poster and social-graphic editor that **Claude can design in** and **you can
finish by hand**, like a small Photoshop/Canva in your browser, with AI image generation built in.

- Claude builds the design through MCP tools (create canvas, add text, images, shapes, generate
  AI images, look at a snapshot, export).
- The same design is open live in your browser. Every change Claude makes appears instantly, and
  everything you change by hand is visible to Claude.
- Export full-resolution PNG or JPG.


## Web version (no install) + Claude connector

The same editor also runs **in the browser**, at `https://Wickie09.github.io/design-studio/app/`
(the `docs/app/` folder, made by `npm run build`).

- Nothing to install. Designs and images are saved **in your browser** on that computer, and
  Export downloads the PNG or JPG.
- AI images work too: Pollinations needs no key, and Hugging Face or OpenAI work with your own
  key, which stays in your browser.
- **Claude can design in it.** Click **Claude** in the top bar and turn it on. Copy the link and
  add it in Claude under **Settings → Connectors → Add custom connector**. Claude then has the
  same tools as in the desktop app and works on the design open in your tab while you watch.
- The link goes through a tiny free relay server (`relay/`, runs on Cloudflare Workers). It
  passes messages along and stores nothing; see [relay/README.md](relay/README.md) to run your
  own.
- Keep the tab open while Claude works. Only one Design Studio tab can be open at a time, so
  two tabs never overwrite each other.

| | Desktop app | Web version |
|---|---|---|
| Install | Windows installer | none, open the link |
| Designs saved in | `Documents\Design Studio` | your browser |
| Claude connects through | Claude Code (local MCP) | custom connector link (relay) |
| ChatGPT panel / Downloads watcher | yes | paste or drag images in |
| rembg cut-outs | yes (with Python) | simple + remove.bg |

## Three ways to get images

| Option | Cost | How it works |
|---|---|---|
| **1. Free AI providers** | Free | Pollinations (no key), Hugging Face (free token) or your own Stable Diffusion. Fully automatic: Claude generates and places the image. |
| **2. OpenAI API key** | Paid per image | gpt-image-1 through OpenAI's official API. Fully automatic. The key comes from [platform.openai.com](https://platform.openai.com/api-keys) and is billed separately from any ChatGPT subscription. |
| **3. ChatGPT Assist** | Your ChatGPT plan (free or Plus) | You make the image in **your own ChatGPT**, by hand. Claude writes the prompt and puts a dashed box where the image goes; the image you get back is cleaned up and dropped into that box automatically. |

**Why there's no "log in with ChatGPT" for automatic generation:** OpenAI doesn't offer a way for
other apps to generate images on a ChatGPT subscription. Automating chatgpt.com, or reusing its
login cookies or session token from a program, is against OpenAI's terms, risks your account and
breaks whenever the site changes. So in ChatGPT Assist **you always press Send yourself**, and the
fully automatic route is the official API key (option 2).

### ChatGPT Assist, step by step

1. Ask Claude for an image from ChatGPT (it uses `request_chatgpt_asset`), or in the editor click
   **✦ AI image** and choose *ChatGPT Assist*. A dashed purple box appears on the canvas, and the
   prompt appears under **ChatGPT requests** on the left.
2. Send the prompt to ChatGPT:
   - **Desktop app** (`npm run app`): the prompt is typed into the built-in ChatGPT panel for you.
     Check it and **press Send**.
   - **Browser editor**: click **Copy & open ChatGPT**, paste with Ctrl+V and press Send.
3. Get the image back. Any of these works:
   - **Desktop app:** new images in the panel are captured automatically (or click **Capture image**,
     or ChatGPT's own download button), with no save dialog.
   - **Download / save** the image: the editor watches your **Downloads** folder (changeable in
     Settings) and imports new images.
   - **Copy** the image in ChatGPT and press **Ctrl+V** in the editor, or drag the file onto the canvas.
4. The image fills the dashed box: the background is removed for cut-outs (if ChatGPT didn't
   already make it transparent), empty borders are trimmed, and it's fitted to the box. Everything
   that comes in is also kept in the **Incoming** tray on the left; click one to place it again.

### ChatGPT in your normal browser (helper extension)

If you sign in to ChatGPT with **Google**, use this: Google blocks its login inside apps, but
your normal browser (Chrome, Edge, Brave, Opera, Vivaldi) is fine. In the app click **💬 ChatGPT →
Open in my browser**: it finds your default browser and walks you through adding the helper, with
a live "✓ Helper connected" check. The small **Design Studio – ChatGPT helper** extension
connects your ChatGPT tab to Design Studio on this PC:

- When Claude asks for an image, it **types the prompt into ChatGPT for you** (only if the
  message box is empty). You check it and **press Send**: it never sends anything by itself.
- When the finished picture appears, it is **sent straight into your design** (into the dashed
  box), full size. A small "◆ Design Studio" box in the corner of ChatGPT shows what's happening
  and has a **Send last image** button.
- It only talks to Design Studio on your own PC (127.0.0.1). It never sees your password and
  sends nothing anywhere else.

**Install it once:**
1. Open your browser's extensions page: `chrome://extensions`, `edge://extensions`, `brave://extensions`…
2. Turn on **Developer mode** (left side in Edge, top right in Chrome).
3. Click **Load unpacked** and choose the `extension` folder (the app shows its exact path; with the
   installer it is `%LOCALAPPDATA%\Programs\Design Studio\resources\app\extension`).
4. Open or refresh chatgpt.com and sign in as usual. Keep Design Studio running.

Like the app panel, it depends on how chatgpt.com looks today and may need an update when
ChatGPT's website changes. **Copy** + Ctrl+V, or saving to Downloads, always works as a backup.

### The desktop app and its built-in ChatGPT panel

```powershell
npm run app
```

This opens Design Studio as a desktop window (Electron) with a **ChatGPT** panel on the right. It
is simply your own ChatGPT in a small built-in browser:

- **You sign in yourself**, in the panel, the same way as on chatgpt.com. The app never asks for,
  sees or stores your password. Like any browser, it keeps the login cookies on your PC (in the
  app's own profile), so you stay signed in after a restart.
- **Sending stays manual on purpose.** The app may type a prompt into ChatGPT's message box, but it
  never presses Send, never repeats requests and never runs ChatGPT on its own.
- **Sign out / clear ChatGPT session** is in ⚙ Settings.
- **Google sign-in does not work inside the app.** Google refuses logins from embedded app
  windows ("This browser or app may not be secure"). Use **Continue with email** (ChatGPT emails
  you a code) or **Continue with phone** in the panel. If your ChatGPT account only has a Google
  login, use the browser route instead: **Copy & open ChatGPT** opens it in Edge, and the image
  you save to Downloads is picked up automatically.
- It depends on how chatgpt.com looks today, so **it may break when ChatGPT's website changes**.
  If prompt filling or auto-capture stops working, use **Copy** + Ctrl+V and save/paste the image
  instead; that route always works.

The desktop app needs Electron (installed by `npm install`, about 100 MB). The browser editor
(`npm start`) and the Claude plugin work without it.

## What's in it

**App**
- Opens fast with a start screen, then a **home screen** with your recent designs (with previews), quick sizes and search
- Dark, pro-tool look: tool strip on the left, Layers and Properties panels, icon buttons and thin sliders
- **Select** (V) and **Brush** (B) tools: paint freehand strokes in a colour or a two-colour gradient; each stroke is its own layer
- Scroll around the artboard when zoomed in, or hold Space and drag

**Editor (browser)**
- Artboard presets: 1080×1350, 1080×1080, 1080×1920, 1920×1080, Facebook cover, YouTube thumbnail, A4/A3 print, or any size
- Layers panel: drag to reorder, show/hide, lock, double-click to rename, Shift/Ctrl-click to multi-select
- Move, resize, rotate, with snapping to the page centre/edges and other layers (pink guides), optional safe-margin guides
- Text: any Google Font, size, weight, italic, colour or **gradient fill**, letter spacing, line height, alignment, outline, drop shadow
- Images: upload / drag-and-drop / paste, **crop tool**, opacity, **blend modes**, brightness, contrast, saturation, blur, grayscale, rounded corners, circle mask, flip, one-click background removal
- Shapes: rectangle (rounded), circle/ellipse, triangle, star, polygon, line, with solid/gradient fills, outlines, dashes
- Solid or gradient (linear/radial) backgrounds
- Undo/redo (covers your changes **and** Claude's), keyboard shortcuts
- AI image dialog and Settings dialog for keys
- Export PNG/JPG at 0.5×, 1× or 2×

**AI image providers** (pick in Settings, or Claude picks per image)

| Provider | Cost | Key | Notes |
|---|---|---|---|
| `pollinations` | Free | none | Default. No sign-up, but rate limited, can be slow, quality varies and free images carry a small "pollinations.ai" mark. A free token from [enter.pollinations.ai](https://enter.pollinations.ai) raises limits. |
| `huggingface` | Free (monthly credits) | free token | FLUX.1-schnell by default, good quality. Token: [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens) |
| `openai` | **Paid per image** | your API key | gpt-image-1. Best for real transparent backgrounds. |
| `sdwebui` | Free | none | Your own Stable Diffusion WebUI / Forge, started with `--api` |
| `comfyui` | Free | none | Your own ComfyUI (simple text-to-image workflow, set the checkpoint name) |
| `chatgpt` | Your ChatGPT plan | none | ChatGPT Assist (see above): you press Send in your own ChatGPT |

> **About ChatGPT/OpenAI:** the OpenAI image API is **not free**. It needs an API key from
> [platform.openai.com](https://platform.openai.com/api-keys) with billing set up, and each image
> costs money. A ChatGPT account (free or Plus) does **not** include API access, and automating
> the ChatGPT website is against OpenAI's terms, so this tool does not do that. For free images
> use Pollinations, Hugging Face or a local Stable Diffusion.

**Background removal (cut-outs):** `simple` (built in, free, for plain backgrounds, so prompt for
"isolated on a plain white background"), `rembg` (free, offline, needs Python:
`pip install "rembg[cpu,cli]"`), or `removebg` ([remove.bg](https://www.remove.bg/api) key).
`auto` picks the best one you have.

## Install on Windows

You need **Node.js 18 or newer** ([nodejs.org](https://nodejs.org), LTS) and **Microsoft Edge**
(already on Windows; Chrome also works). Edge is used in the background to render snapshots and
exports, so nothing big is downloaded.

1. Get the code (or copy the folder):
   ```powershell
   git clone https://github.com/Wickie09/design-studio.git "$HOME\Documents\claude-design-studio"
   ```
2. Install and build:
   ```powershell
   cd "$HOME\Documents\claude-design-studio"
   ```
   ```powershell
   npm install
   ```
3. Start the editor (opens your browser at http://localhost:5178):
   ```powershell
   npm start
   ```
   Or just double-click **`Start Design Studio.cmd`** in the folder (installs on first run, then
   opens the desktop app). Or start the desktop app from PowerShell, **inside this folder**:
   ```powershell
   npm run app
   ```

Your designs, images and exports are saved in **`Documents\Design Studio`**
(`designs\`, `assets\`, `exports\`). Change it with the `CDS_HOME` environment variable.

### Add it to Claude Code (plugin)

In Claude Code, add this folder as a plugin marketplace and install the plugin:

```
/plugin marketplace add C:\Users\<you>\Documents\claude-design-studio
/plugin install design-studio@claude-design-studio
```

Restart Claude Code if asked. You get:
- the **design-studio** MCP server (23 tools: `request_chatgpt_asset`, `list_incoming_assets`, `place_incoming_asset`, `create_canvas`, `add_text`, `add_image`,
  `add_shape`, `generate_image`, `remove_background`, `update_layer`, `delete_layer`,
  `reorder_layer`, `duplicate_layer`, `list_layers`, `get_canvas_snapshot`, `export`, `undo`,
  `redo`, `list_designs`, `open_design`, `open_editor`, `get_editor_info`, `set_background`)
- the **poster-design** skill (layout, type, colour and AI-prompt guidance for Claude)
- the **/design-studio:poster** command, e.g.
  `/design-studio:poster 1080x1350 Christmas promo for my ISP, 20% off, call 0700 000 000`

The MCP server starts the editor server by itself if it is not running. Ask Claude to
"open the editor" to watch it work.

**Without the plugin system** you can register just the MCP server:

```powershell
claude mcp add design-studio -- node "C:\Users\<you>\Documents\claude-design-studio\dist\mcp.cjs"
```

### API keys

Click **⚙ Settings** in the editor and paste keys there (saved only on your PC, in
`Documents\Design Studio\settings.json`), or copy `.env.example` to `.env` and fill it in. `.env`
and settings files are in `.gitignore` and are never committed. Don't paste keys into the chat.

## How it works

```
Claude Code ──stdio──► dist/mcp.cjs (MCP server) ──HTTP──► dist/server.cjs (studio server :5178)
                                                             │  owns the design JSON file, undo history
                                     browser editor ◄──websocket──┤  pushes every change live
                                     headless Edge  ◄──DevTools───┘  renders snapshots/exports
```

- One JSON design document (`Documents\Design Studio\designs\<id>.json`) is the source of truth.
  The editor sends small edit operations; Claude's tools apply the same operations
  (`shared/ops.js`), so both sides stay in sync and undo works across both.
- Drawing uses [Fabric.js](https://fabricjs.com). The same renderer (`shared/docrender.js`) runs in
  the editor and in the headless renderer, so Claude's snapshot matches what you see.

## Develop

```powershell
npm run build       # bundle server + MCP server into dist/, copy Fabric.js into editor/vendor/
npm run typecheck   # TypeScript check
npm run test:e2e    # builds a sample poster through the MCP tools (needs internet for the AI image)
```

`dist/` and `editor/vendor/` are committed on purpose so the plugin works straight from a git
clone without a build step. Run `npm run build` after changing anything in `src/` or `shared/`.

Folder map: `src/server` (HTTP/websocket server, tools, renderer, AI providers), `src/mcp` (MCP
server), `shared` (document model and renderer used by both sides), `editor` (browser UI),
`skills`, `commands`, `.claude-plugin` (plugin + marketplace manifests), `electron` (desktop app
with the ChatGPT panel), `extension` (Edge/Chrome ChatGPT helper).

## Limits and ideas

- Pollinations' free tier can be busy or slow and adds a small mark to images; use a token or Hugging Face for cleaner results.
- `simple` background removal only handles plain backgrounds; use rembg or remove.bg for photos.
- Not yet: masks other than circle/rounded, text on a path, multiple pages, PSD import/export.

## Building the Windows installer

```powershell
npm install
npm run dist      # creates release\Design-Studio-Setup.exe
```

The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC" the
first time: click **More info → Run anyway**.

## License

MIT. See [LICENSE](LICENSE).

---

Design Studio is an independent community project. It is not made by or affiliated with Anthropic
or OpenAI. Claude is a trademark of Anthropic; ChatGPT is a trademark of OpenAI.
