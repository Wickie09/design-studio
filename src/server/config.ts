import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// dist/server.cjs -> project root is one level up
export const ROOT = path.resolve(__dirname, '..');
export const VERSION = '0.2.0';
export const PORT = Number(process.env.CDS_PORT || 5178);
export const HOST = '127.0.0.1';

export const DATA_DIR = path.resolve(process.env.CDS_HOME || path.join(os.homedir(), 'Documents', 'Design Studio'));
export const DIRS = {
  designs: path.join(DATA_DIR, 'designs'),
  assets: path.join(DATA_DIR, 'assets'),
  exports: path.join(DATA_DIR, 'exports'),
  thumbs: path.join(DATA_DIR, 'thumbs'),
};
for (const d of [DATA_DIR, ...Object.values(DIRS)]) fs.mkdirSync(d, { recursive: true });

// ---------- .env loading (never overrides real environment variables) ----------
function loadEnvFile(file: string) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnvFile(path.join(DATA_DIR, '.env'));
loadEnvFile(path.join(ROOT, '.env'));

// ---------- settings ----------
export interface Settings {
  imageProvider: string; // pollinations | huggingface | openai | sdwebui | comfyui
  bgRemoval: string; // auto | removebg | rembg | simple
  openaiApiKey: string;
  openaiModel: string;
  openaiQuality: string; // low | medium | high
  hfToken: string;
  hfModel: string;
  pollinationsToken: string;
  pollinationsModel: string;
  removeBgApiKey: string;
  sdWebuiUrl: string;
  comfyUrl: string;
  comfyCheckpoint: string;
  incomingFolder: string; // watched for new images (e.g. saved from ChatGPT)
  watchIncoming: string; // 'true' | 'false'
  autoPlaceIncoming: string; // fill the oldest waiting placeholder automatically
  trimIncoming: string; // crop empty borders on import
}

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const DEFAULTS: Settings = {
  imageProvider: 'pollinations',
  bgRemoval: 'auto',
  openaiApiKey: '',
  openaiModel: 'gpt-image-1',
  openaiQuality: 'medium',
  hfToken: '',
  hfModel: 'black-forest-labs/FLUX.1-schnell',
  pollinationsToken: '',
  pollinationsModel: 'flux',
  removeBgApiKey: '',
  sdWebuiUrl: 'http://127.0.0.1:7860',
  comfyUrl: 'http://127.0.0.1:8188',
  comfyCheckpoint: '',
  incomingFolder: path.join(os.homedir(), 'Downloads'),
  watchIncoming: 'true',
  autoPlaceIncoming: 'true',
  trimIncoming: 'true',
};
const ENV_MAP: Partial<Record<keyof Settings, string>> = {
  imageProvider: 'CDS_IMAGE_PROVIDER',
  openaiApiKey: 'OPENAI_API_KEY',
  openaiModel: 'OPENAI_IMAGE_MODEL',
  hfToken: 'HF_TOKEN',
  pollinationsToken: 'POLLINATIONS_TOKEN',
  removeBgApiKey: 'REMOVEBG_API_KEY',
  sdWebuiUrl: 'SD_WEBUI_URL',
  comfyUrl: 'COMFYUI_URL',
  comfyCheckpoint: 'COMFYUI_CHECKPOINT',
  incomingFolder: 'CDS_INCOMING_FOLDER',
};
export const SECRET_KEYS: (keyof Settings)[] = ['openaiApiKey', 'hfToken', 'pollinationsToken', 'removeBgApiKey'];

function readSaved(): Partial<Settings> {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

export function getSettings(): Settings {
  const saved = readSaved();
  const out = { ...DEFAULTS } as Settings;
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const env = ENV_MAP[k] && process.env[ENV_MAP[k]!];
    if (env) out[k] = env;
    if (saved[k] !== undefined && saved[k] !== null && saved[k] !== '') out[k] = String(saved[k]);
  }
  return out;
}

export function saveSettings(patch: Partial<Settings>) {
  const saved = readSaved();
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS)) continue;
    if (SECRET_KEYS.includes(k as keyof Settings) && typeof v === 'string' && v.includes('•')) continue; // masked value sent back unchanged
    (saved as Record<string, unknown>)[k] = v;
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(saved, null, 2));
}

export function maskedSettings() {
  const s = getSettings() as unknown as Record<string, string>;
  const out: Record<string, string | boolean> = { ...s };
  for (const k of SECRET_KEYS) out[k] = s[k] ? s[k].slice(0, 3) + '••••' + s[k].slice(-4) : '';
  out.dataDir = DATA_DIR;
  return out;
}
