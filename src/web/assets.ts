// Web replacement for src/server/assets.ts: images live in IndexedDB and in memory, under the
// same "/assets/<name>" addresses the desktop app uses, so designs look the same in both.
import { idb } from './idb';

export interface Asset { url: string; file: string; width: number; height: number; mime: string }

const bytes = new Map<string, Uint8Array>(); // loaded image bytes
const blobUrls = new Map<string, string>(); // what <img> elements use

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));

export function toBytes(x: any): Uint8Array {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  throw new Error('Expected image bytes');
}

export function sniffType(b: Uint8Array): { ext: string; mime: string } | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return { ext: 'png', mime: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (ascii(b, 0, 3) === 'GIF') return { ext: 'gif', mime: 'image/gif' };
  const head = new TextDecoder().decode(b.subarray(0, 400)).trim();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { ext: 'svg', mime: 'image/svg+xml' };
  return null;
}

export function imageSize(b: Uint8Array, ext: string): { width: number; height: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (ext === 'png') return { width: v.getUint32(16), height: v.getUint32(20) };
    if (ext === 'gif') return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (ext === 'webp') {
      const chunk = ascii(b, 12, 16);
      const u24 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
      if (chunk === 'VP8X') return { width: 1 + u24(24), height: 1 + u24(27) };
      if (chunk === 'VP8L') { const x = v.getUint32(21, true); return { width: (x & 0x3fff) + 1, height: ((x >> 14) & 0x3fff) + 1 }; }
      return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    }
    if (ext === 'jpg') {
      let i = 2;
      while (i < b.length - 8) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
        i += 2 + v.getUint16(i + 2);
      }
    }
    if (ext === 'svg') {
      const s = new TextDecoder().decode(b.subarray(0, 2000));
      const w = s.match(/\bwidth="([\d.]+)/), h = s.match(/\bheight="([\d.]+)/);
      const vb = s.match(/viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/);
      if (w && h) return { width: +w[1], height: +h[1] };
      if (vb) return { width: +vb[1], height: +vb[2] };
    }
  } catch { /* fall through */ }
  return { width: 1000, height: 1000 };
}

// Fast non-cryptographic hash (cyrb53, two lanes) so the same image is stored once.
function hash(b: Uint8Array) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < b.length; i++) { h1 = Math.imul(h1 ^ b[i], 2654435761); h2 = Math.imul(h2 ^ b[i], 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')) + b.length.toString(16);
}

function info(url: string, b: Uint8Array): Asset {
  const t = sniffType(b)!;
  return { url, file: url, mime: t.mime, ...imageSize(b, t.ext) };
}

export function saveAsset(buf: any, hint = ''): Asset {
  const b = toBytes(buf);
  const t = sniffType(b);
  if (!t) throw new Error('That file is not a supported image (PNG, JPG, WebP, GIF or SVG).');
  const base = hint ? hint.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) + '-' : '';
  const url = `/assets/${base}${hash(b).slice(0, 16)}.${t.ext}`;
  if (!bytes.has(url)) {
    bytes.set(url, b);
    idb.put('assets', url, new Blob([b as BlobPart], { type: t.mime })).catch((e) => console.warn('Could not store image', e));
  }
  return info(url, b);
}

// Make sure an /assets/ image is in memory (reads it from browser storage if needed).
export async function loadAsset(url: string): Promise<Uint8Array | null> {
  const have = bytes.get(url);
  if (have) return have;
  const blob = await idb.get<Blob>('assets', url);
  if (!blob) return null;
  const b = new Uint8Array(await blob.arrayBuffer());
  bytes.set(url, b);
  return b;
}

export async function importImage(source: string, hint = ''): Promise<Asset> {
  source = String(source || '').trim();
  const local = source.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, '');
  if (local.startsWith('/assets/')) {
    const b = await loadAsset(local.split(/[?#]/)[0]);
    if (b) return info(local.split(/[?#]/)[0], b);
    throw new Error(`Unknown image ${local}`);
  }
  if (source.startsWith('data:')) {
    const m = source.match(/^data:[^;,]*(;base64)?,(.*)$/s);
    if (!m) throw new Error('Bad data URL');
    const b = m[1] ? Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[2]));
    return saveAsset(b, hint);
  }
  if (/^https?:\/\//i.test(source)) {
    let res: Response;
    try {
      res = await fetch(source);
    } catch {
      throw new Error(`Could not download ${source}. That website does not allow other sites to load its images; download the image and drag it onto the canvas instead.`);
    }
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${source}`);
    return saveAsset(new Uint8Array(await res.arrayBuffer()), hint);
  }
  throw new Error('The web version cannot read files from your computer by path. Give an image URL or a data: URL, or ask the user to drag the image onto the canvas.');
}

export function readAsset(url: string): Uint8Array {
  const b = bytes.get(url.split(/[?#]/)[0]);
  if (!b) throw new Error(`Image ${url} is still loading, try again in a moment.`);
  return b;
}

// For <img> / canvas: turn an /assets/ address into a blob: URL.
export async function resolveSrc(src: string): Promise<string> {
  if (!src || !src.startsWith('/assets/')) return src;
  const key = src.split(/[?#]/)[0];
  const known = blobUrls.get(key);
  if (known) return known;
  const b = await loadAsset(key);
  if (!b) return src;
  return srcNow(key);
}

// Same, without waiting: works for images already in memory.
export function srcNow(src: string): string {
  if (!src || !src.startsWith('/assets/')) return src;
  const key = src.split(/[?#]/)[0];
  let u = blobUrls.get(key);
  const b = bytes.get(key);
  if (!u && b) {
    u = URL.createObjectURL(new Blob([b as BlobPart], { type: sniffType(b)?.mime || 'image/png' }));
    blobUrls.set(key, u);
  }
  return u || src;
}

export function assetsIn(doc: any): string[] {
  return (doc?.layers || []).map((l: any) => l.src).filter((s: any) => typeof s === 'string' && s.startsWith('/assets/'));
}
