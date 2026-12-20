// Web replacement for src/server/providers/bgremove.ts: remove.bg (with a key) or the built-in
// "simple" cut-out. rembg needs Python, so it is only in the desktop app.
import type { Settings } from './config';
import { toBytes } from './assets';

const b64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function removeBackground(buf: any, method: string, s: Settings, renderer: any): Promise<{ buf: Uint8Array; method: string }> {
  const b = toBytes(buf);
  let m = (method || s.bgRemoval || 'auto').toLowerCase();
  if (m === 'auto' || m === 'rembg') m = s.removeBgApiKey ? 'removebg' : 'simple';
  if (m === 'removebg') {
    if (!s.removeBgApiKey) throw new Error('remove.bg needs an API key (free tier at https://www.remove.bg/api). Add it in Settings.');
    const form = new FormData();
    form.append('image_file', new Blob([b as BlobPart]), 'image.png');
    form.append('size', 'auto');
    const res = await fetch('https://api.remove.bg/v1.0/removebg', { method: 'POST', headers: { 'X-Api-Key': s.removeBgApiKey }, body: form });
    if (!res.ok) throw new Error(`remove.bg error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return { buf: new Uint8Array(await res.arrayBuffer()), method: m };
  }
  if (m === 'simple') {
    const out = await renderer.call('keyOutBackground', `data:image/png;base64,${b64(b)}`, 38);
    return { buf: unb64(out.split(',')[1]), method: m };
  }
  throw new Error(`Unknown background removal method "${method}". Use auto, removebg or simple.`);
}
