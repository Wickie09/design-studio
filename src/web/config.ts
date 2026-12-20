// Web replacement for src/server/config.ts: settings are kept in this browser's local storage.
// (Set before the tool code loads: its messages mention the editor address.)
(globalThis as any).DS_EDITOR_URL = location.href.split('#')[0];
export const VERSION = '0.3.0';
export const PORT = 0;
export const HOST = 'web';
export const DATA_DIR = 'this browser';
export const ROOT = '';
export const DIRS = { designs: 'browser storage', assets: 'browser storage', exports: 'your Downloads folder', thumbs: 'browser storage' };

export interface Settings {
  imageProvider: string; bgRemoval: string;
  openaiApiKey: string; openaiModel: string; openaiQuality: string;
  hfToken: string; hfModel: string;
  pollinationsToken: string; pollinationsModel: string;
  removeBgApiKey: string;
  sdWebuiUrl: string; comfyUrl: string; comfyCheckpoint: string;
  incomingFolder: string; watchIncoming: string; autoPlaceIncoming: string; trimIncoming: string;
}

const KEY = 'ds.settings';
const DEFAULTS: Settings = {
  imageProvider: 'pollinations', bgRemoval: 'auto',
  openaiApiKey: '', openaiModel: 'gpt-image-1', openaiQuality: 'medium',
  hfToken: '', hfModel: 'black-forest-labs/FLUX.1-schnell',
  pollinationsToken: '', pollinationsModel: 'flux',
  removeBgApiKey: '',
  sdWebuiUrl: 'http://127.0.0.1:7860', comfyUrl: 'http://127.0.0.1:8188', comfyCheckpoint: '',
  incomingFolder: '', watchIncoming: 'false', autoPlaceIncoming: 'true', trimIncoming: 'true',
};
export const SECRET_KEYS: (keyof Settings)[] = ['openaiApiKey', 'hfToken', 'pollinationsToken', 'removeBgApiKey'];

function readSaved(): Partial<Settings> {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}

export function getSettings(): Settings {
  const saved = readSaved();
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (saved[k] !== undefined && saved[k] !== null && saved[k] !== '') out[k] = String(saved[k]);
  }
  return out;
}

export function saveSettings(patch: Partial<Settings>) {
  const saved = readSaved() as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS)) continue;
    if (SECRET_KEYS.includes(k as keyof Settings) && typeof v === 'string' && v.includes('•')) continue;
    saved[k] = v;
  }
  localStorage.setItem(KEY, JSON.stringify(saved));
}

export function maskedSettings() {
  const s = getSettings() as unknown as Record<string, string>;
  const out: Record<string, string | boolean> = { ...s };
  for (const k of SECRET_KEYS) out[k] = s[k] ? s[k].slice(0, 3) + '••••' + s[k].slice(-4) : '';
  out.dataDir = DATA_DIR;
  out.web = true;
  return out;
}
