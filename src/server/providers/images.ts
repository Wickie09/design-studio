import type { Settings } from '../config';

// AI image generation. Each provider takes a prompt and size and returns image bytes.
//  - pollinations : free, no key needed (rate limited). Optional token raises limits.
//  - huggingface  : free token from huggingface.co (monthly free credits), FLUX.1-schnell by default.
//  - openai       : gpt-image-1, needs your own paid API key (billed per image).
//  - sdwebui      : your own Stable Diffusion (AUTOMATIC1111 / Forge) running locally with --api.
//  - comfyui      : your own ComfyUI running locally (basic text-to-image workflow).

export interface GenerateOptions {
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  seed?: number;
  provider?: string;
  model?: string;
  transparent?: boolean; // ask for a transparent background where the provider supports it
  quality?: string;
}

export interface GenerateResult {
  buf: Buffer;
  provider: string;
  model: string;
  transparentDone?: boolean;
  note?: string;
}

export const PROVIDERS = ['pollinations', 'huggingface', 'openai', 'sdwebui', 'comfyui'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function scaleTo(w: number, h: number, maxSide: number, multiple: number) {
  const s = Math.min(1, maxSide / Math.max(w, h));
  const r = (v: number) => Math.max(multiple, Math.round((v * s) / multiple) * multiple);
  return { width: r(w), height: r(h) };
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 180000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e: any) {
    if (e.name === 'AbortError') throw new Error(`Timed out after ${ms / 1000}s waiting for ${new URL(url).host}`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

async function errorText(res: Response) {
  const t = await res.text().catch(() => '');
  return `${res.status} ${res.statusText}${t ? ': ' + t.slice(0, 400) : ''}`;
}

async function pollinations(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  const model = o.model || s.pollinationsModel || 'flux';
  const size = scaleTo(o.width, o.height, 2048, 8);
  const params = new URLSearchParams({
    width: String(size.width), height: String(size.height), model, nologo: 'true', private: 'true',
    seed: String(o.seed ?? Math.floor(Math.random() * 1e9)),
  });
  if (o.negativePrompt) params.set('negative_prompt', o.negativePrompt);
  const headers: Record<string, string> = typeof (globalThis as any).window === 'undefined' ? { 'User-Agent': 'claude-design-studio' } : {};
  if (s.pollinationsToken) headers.Authorization = `Bearer ${s.pollinationsToken}`;
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(o.prompt)}?${params}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchWithTimeout(url, { headers });
    if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) {
      return { buf: Buffer.from(await res.arrayBuffer()), provider: 'pollinations', model };
    }
    if (res.status === 429 || res.status >= 500) { await sleep(8000 * (attempt + 1)); continue; }
    throw new Error(`Pollinations error ${await errorText(res)}`);
  }
  throw new Error('Pollinations is busy (rate limited). Wait a minute and try again, or add a free token in Settings.');
}

async function huggingface(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  if (!s.hfToken) throw new Error('Hugging Face needs a free access token. Create one at https://huggingface.co/settings/tokens (type "Read" with Inference permission) and paste it in Settings, or set HF_TOKEN.');
  const model = o.model || s.hfModel;
  const size = scaleTo(o.width, o.height, 1440, 16);
  const body = { inputs: o.prompt, parameters: { width: size.width, height: size.height, negative_prompt: o.negativePrompt || undefined, seed: o.seed } };
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchWithTimeout(`https://router.huggingface.co/hf-inference/models/${model}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.hfToken}`, 'Content-Type': 'application/json', Accept: 'image/png' },
      body: JSON.stringify(body),
    });
    if (res.ok) return { buf: Buffer.from(await res.arrayBuffer()), provider: 'huggingface', model };
    if (res.status === 503) { await sleep(10000); continue; } // model loading
    throw new Error(`Hugging Face error ${await errorText(res)}`);
  }
  throw new Error('Hugging Face model is still loading, try again in a minute.');
}

async function openai(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  if (!s.openaiApiKey) throw new Error('OpenAI needs your own API key (paid per image; a ChatGPT subscription does not include it). Get one at https://platform.openai.com/api-keys and paste it in Settings, or set OPENAI_API_KEY.');
  const model = o.model || s.openaiModel || 'gpt-image-1';
  const ratio = o.width / o.height;
  const size = ratio > 1.2 ? '1536x1024' : ratio < 0.83 ? '1024x1536' : '1024x1024';
  const body: Record<string, unknown> = { model, prompt: o.prompt, size, n: 1, quality: o.quality || s.openaiQuality || 'medium' };
  if (model.startsWith('gpt-image')) {
    body.output_format = 'png';
    if (o.transparent) body.background = 'transparent';
  } else {
    body.response_format = 'b64_json';
    delete body.quality;
  }
  const res = await fetchWithTimeout('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.openaiApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, 300000);
  if (!res.ok) throw new Error(`OpenAI error ${await errorText(res)}`);
  const json = (await res.json()) as { data: { b64_json?: string; url?: string }[] };
  const item = json.data[0];
  const buf = item.b64_json ? Buffer.from(item.b64_json, 'base64') : Buffer.from(await (await fetch(item.url!)).arrayBuffer());
  return { buf, provider: 'openai', model, transparentDone: !!o.transparent && model.startsWith('gpt-image'), note: `size ${size}` };
}

async function sdwebui(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  const size = scaleTo(o.width, o.height, 1024, 64);
  const base = s.sdWebuiUrl.replace(/\/$/, '');
  const res = await fetchWithTimeout(`${base}/sdapi/v1/txt2img`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: o.prompt, negative_prompt: o.negativePrompt || '', width: size.width, height: size.height, steps: 28, cfg_scale: 6, seed: o.seed ?? -1 }),
  }, 600000).catch((e) => { throw new Error(`Could not reach Stable Diffusion WebUI at ${base} (start it with --api). ${e.message}`); });
  if (!res.ok) throw new Error(`SD WebUI error ${await errorText(res)}`);
  const json = (await res.json()) as { images: string[] };
  return { buf: Buffer.from(json.images[0], 'base64'), provider: 'sdwebui', model: 'current checkpoint' };
}

async function comfyui(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  const base = s.comfyUrl.replace(/\/$/, '');
  if (!s.comfyCheckpoint) throw new Error('Set the ComfyUI checkpoint file name (e.g. sd_xl_base_1.0.safetensors) in Settings or COMFYUI_CHECKPOINT.');
  const size = scaleTo(o.width, o.height, 1024, 64);
  const wf = {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: s.comfyCheckpoint } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: size.width, height: size.height, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: o.prompt, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: o.negativePrompt || 'blurry, low quality, watermark, text', clip: ['4', 1] } },
    '3': { class_type: 'KSampler', inputs: { seed: o.seed ?? Math.floor(Math.random() * 1e9), steps: 25, cfg: 6, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'design-studio', images: ['8', 0] } },
  };
  const res = await fetchWithTimeout(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: wf }) })
    .catch((e) => { throw new Error(`Could not reach ComfyUI at ${base}. ${e.message}`); });
  if (!res.ok) throw new Error(`ComfyUI error ${await errorText(res)}`);
  const { prompt_id } = (await res.json()) as { prompt_id: string };
  for (let i = 0; i < 600; i++) {
    await sleep(1000);
    const h = (await (await fetch(`${base}/history/${prompt_id}`)).json()) as Record<string, any>;
    const outputs = h[prompt_id]?.outputs;
    if (!outputs) continue;
    for (const out of Object.values<any>(outputs)) {
      const img = out.images?.[0];
      if (img) {
        const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
        const r = await fetch(`${base}/view?${q}`);
        return { buf: Buffer.from(await r.arrayBuffer()), provider: 'comfyui', model: s.comfyCheckpoint };
      }
    }
  }
  throw new Error('ComfyUI did not finish within 10 minutes');
}

export async function generateImage(o: GenerateOptions, s: Settings): Promise<GenerateResult> {
  const provider = (o.provider || s.imageProvider || 'pollinations').toLowerCase();
  switch (provider) {
    case 'pollinations': return pollinations(o, s);
    case 'huggingface': case 'hf': return huggingface(o, s);
    case 'openai': return openai(o, s);
    case 'sdwebui': case 'automatic1111': case 'forge': return sdwebui(o, s);
    case 'comfyui': return comfyui(o, s);
    default: throw new Error(`Unknown image provider "${provider}". Use one of: ${PROVIDERS.join(', ')}`);
  }
}
