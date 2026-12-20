---
name: poster-design
description: How to design posters, flyers and social-media graphics with the Design Studio MCP tools (create_canvas, add_text, add_image, add_shape, generate_image, get_canvas_snapshot, export). Use whenever the user asks for a poster, flyer, social post, banner, thumbnail or promo graphic, or wants to edit a design in Design Studio.
---

# Designing posters with Design Studio

Design Studio is a live editor. Everything you do appears in the user's browser at
http://localhost:5178, and the user can move, restyle or delete anything by hand. Treat the
design as shared: **call `list_layers` before changing a design you did not just build**, and
never "fix" a change the user made by hand unless they ask.

## Workflow

1. **Brief.** Get (or assume and state) size, brand name and colours, the one main message,
   offer/price, call to action, contact line (phone, website, social handle) and logo file path.
2. **`create_canvas`**. Default `portrait-4x5` (1080×1350) for Instagram/Facebook feed;
   `square`, `story` (1080×1920) or `landscape` when asked. Then `open_editor` so the user can watch.
3. **Background**: a gradient via `set_background`, or a photo with `generate_image` / `add_image`
   (no size = fills the canvas; use `at: "bottom"`). Over busy photos add a dark gradient
   rectangle (e.g. transparent → rgba(0,0,0,0.75)) behind the text for legibility.
4. **Hero image**: subject cut-out (`removeBackground`) or photo.
5. **Text**: headline, sub-headline, offer, CTA, contact strip.
6. **Accents**: badges (star/ellipse with price), pill buttons (rect with `cornerRadius` = height/2), lines.
7. **Look**: `get_canvas_snapshot` after each round. Check hierarchy, overlaps, edges,
   contrast, spelling of names and numbers. Read the `warnings` and `bounds` it returns
   (text height is only known after rendering, so use bounds to stack text blocks).
8. **Fix**, snapshot again, then **`export`** (PNG by default) and tell the user the file path
   and that they can now fine-tune it in the editor.

## Layout rules that work

- Coordinates: x, y = top-left of the box; rotation turns around the centre; layer 0 is the bottom.
- **Safe margin** 60–80px on 1080-wide canvases. Keep text and logos inside it; only backgrounds bleed.
- **One focal point.** Headline biggest (110–180px on 1080 wide), sub-headline 40–60px,
  body 28–36px, fine print ≥ 22px. Never more than 3 text sizes plus fine print.
- **Grid**: align text blocks to the same left edge or centre them all; don't mix.
- Stack vertically with consistent gaps (24–40px between related lines, 60–100px between groups).
- Put the CTA and contact info in the bottom 20%; logo top-left/top-centre or bottom.
- Leave breathing room: about 30% empty space reads as premium; crowded reads as cheap.

## Type

- Pair one display face with one clean sans: Anton / Bebas Neue / Archivo Black / Oswald (headlines)
  with Montserrat / Poppins / Inter (body). Script accents (Great Vibes, Pacifico,
  Mountains of Christmas) only for 1–3 words.
- Headlines: `lineHeight` 0.95–1.05, `letterSpacing` 0–4. Uppercase headlines: write them in caps.
- Contrast: light text on dark areas or vice versa; add `shadow` ({blur 16–30, offsetY 6–10,
  rgba(0,0,0,0.45)}) or a stroke when text sits on photos. Gradient text (`gradient`) is good for
  short, big words only.
- Prices: make the number huge, currency and "/month" small next to it (separate text layers).

## Colour

- Use the brand colours. Otherwise pick 1 dominant + 1 accent + neutrals.
- Festive: deep red #B3001B / green #0B6E4F / gold #F5C542 / white. Tech/ISP: navy #0B1F4D →
  blue #1D5FD1 gradients with a bright accent (yellow #FFD400, orange #FF7A1A, cyan #00D1FF).
- Check that small text has strong contrast (WCAG ≥ 4.5:1 is a good bar).

## AI images (`generate_image`)

- Providers: `pollinations` (free, no key, can be slow/busy and lower quality, may add a small
  watermark), `huggingface` (free token, FLUX.1-schnell, good quality), `openai` (gpt-image-1,
  the user's own paid API key; supports real transparent backgrounds), `sdwebui` / `comfyui`
  (user's own local Stable Diffusion). Omit `provider` to use the user's default. If one fails
  (rate limit, no key), say so and suggest another; never ask the user to paste keys in chat,
  point them to the Settings button in the editor instead.
- Prompt like a photographer: subject, action, setting, lighting, lens/angle, mood, style.
  E.g. "smiling young Kenyan woman holding a smartphone, wearing a red Santa hat, soft studio
  light, 85mm portrait, photorealistic".
- **Never ask the model to write words or logos**; add text as text layers.
- For cut-outs: add "isolated on a plain white background, full body/upper body, centred" and
  set `removeBackground: true`. `simple` removal only works on plain backgrounds.
- Generate at the size you will show it (`width`/`height` of the placement box).
- Real people, brand logos and trademarks: use the user's own files (`add_image` with their path)
  rather than generating look-alikes.

## ChatGPT Assist (the user's own ChatGPT account)

- Use `request_chatgpt_asset` when the user wants images from their ChatGPT, or their default
  provider is `chatgpt`. Give a clear `description`, `cutout: true` for subjects to place over the
  design, and the box (x, y, width, height) where it should go. A dashed placeholder appears.
- The user sends the prompt **themselves** (desktop app: it is pre-typed in the ChatGPT panel;
  browser: "Copy & open ChatGPT"). Never claim you generated it, and never try to drive chatgpt.com.
- The image arrives automatically (panel capture, Downloads folder, or Ctrl+V) and fills the box.
  Check `list_incoming_assets` / `get_canvas_snapshot` before continuing. If it went to the
  Incoming tray instead, use `place_incoming_asset`.
- You can ask for several assets at once (background, cut-out subject, props), one placeholder each.
- If the user wants it fully automatic with OpenAI, that needs their paid API key (provider `openai`).

## Editing tips

- `update_layer` takes any property; `props.source` swaps an image while keeping its box.
- Image `crop` is in source pixels; `fit: "cover"` crops automatically.
- `mask: "ellipse"` makes round photos; `cornerRadius` rounds corners.
- `reorder_layer` with `"above:<id>"` / `"below:<id>"` for precise stacking.
- `duplicate_layer` for repeated elements (e.g. bullet rows), then `update_layer`.
- `undo` undoes the last change by anyone (user or you).

## Before you say "done"

- Snapshot at the end and look at it carefully: nothing cut off, nothing overlapping by accident,
  headline readable at phone size, phone numbers/prices exactly as the user gave them.
- Export, give the path, and remind the user they can adjust anything in the editor.
