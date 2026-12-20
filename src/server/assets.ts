import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DIRS } from './config';

export interface Asset {
  url: string; // served path, e.g. /assets/ab12.png
  file: string; // absolute path on disk
  width: number;
  height: number;
  mime: string;
}

export function sniffType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return { ext: 'png', mime: 'image/png' };
  if (buf[0] === 0xff && buf[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.toString('ascii', 0, 3) === 'GIF') return { ext: 'gif', mime: 'image/gif' };
  const head = buf.toString('utf8', 0, Math.min(buf.length, 400)).trim();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { ext: 'svg', mime: 'image/svg+xml' };
  return null;
}

export function imageSize(buf: Buffer, ext: string): { width: number; height: number } {
  try {
    if (ext === 'png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (ext === 'gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (ext === 'webp') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (chunk === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (ext === 'jpg') {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + len;
      }
    }
    if (ext === 'svg') {
      const s = buf.toString('utf8', 0, 2000);
      const w = s.match(/\bwidth="([\d.]+)/), h = s.match(/\bheight="([\d.]+)/);
      const vb = s.match(/viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/);
      if (w && h) return { width: +w[1], height: +h[1] };
      if (vb) return { width: +vb[1], height: +vb[2] };
    }
  } catch { /* fall through */ }
  return { width: 1000, height: 1000 };
}

export function saveAsset(buf: Buffer, hint = ''): Asset {
  const t = sniffType(buf);
  if (!t) throw new Error('That file is not a supported image (PNG, JPG, WebP, GIF or SVG).');
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);
  const base = hint ? hint.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) + '-' : '';
  const name = `${base}${hash}.${t.ext}`;
  const file = path.join(DIRS.assets, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return { url: `/assets/${name}`, file, mime: t.mime, ...imageSize(buf, t.ext) };
}

export function assetFromUrl(url: string): Asset | null {
  const m = url.match(/^\/assets\/([^/?#]+)$/);
  if (!m) return null;
  const file = path.join(DIRS.assets, m[1]);
  if (!fs.existsSync(file)) return null;
  const buf = fs.readFileSync(file);
  const t = sniffType(buf)!;
  return { url, file, mime: t.mime, ...imageSize(buf, t.ext) };
}

// Accepts a local file path, an http(s) URL, a data: URL or an existing /assets/ URL.
export async function importImage(source: string, hint = ''): Promise<Asset> {
  source = source.trim();
  const existing = assetFromUrl(source.replace(/^https?:\/\/(localhost|127\.0\.0\.1):\d+/, ''));
  if (existing) return existing;
  if (source.startsWith('data:')) {
    const m = source.match(/^data:[^;,]*(;base64)?,(.*)$/s);
    if (!m) throw new Error('Bad data URL');
    return saveAsset(m[1] ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2])), hint);
  }
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { headers: { 'User-Agent': 'claude-design-studio' } });
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${source}`);
    return saveAsset(Buffer.from(await res.arrayBuffer()), hint);
  }
  const file = source.replace(/^file:\/\/\/?/, '');
  if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
  return saveAsset(fs.readFileSync(file), hint || path.parse(file).name);
}

export function readAsset(url: string): Buffer {
  const a = assetFromUrl(url);
  if (!a) throw new Error(`Unknown asset ${url}`);
  return fs.readFileSync(a.file);
}
