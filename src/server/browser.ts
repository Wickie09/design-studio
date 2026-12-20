// Finds the user's default web browser (Windows) so the app can open ChatGPT there and
// explain how to add the Design Studio helper extension to it.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';

export interface BrowserInfo {
  id: string;
  name: string;
  exe: string | null;
  extensionsUrl: string | null;
  supported: boolean; // can load our Chromium (MV3) extension
}

const KNOWN: [RegExp, string, string | null][] = [
  [/^ChromeHTML/i, 'Google Chrome', 'chrome://extensions'],
  [/^MSEdge/i, 'Microsoft Edge', 'edge://extensions'],
  [/^Brave/i, 'Brave', 'brave://extensions'],
  [/^Opera ?GX/i, 'Opera GX', 'opera://extensions'],
  [/^Opera/i, 'Opera', 'opera://extensions'],
  [/^Vivaldi/i, 'Vivaldi', 'vivaldi://extensions'],
  [/^Firefox/i, 'Firefox', null],
];

function reg(key: string, value?: string): string {
  try {
    const args = ['query', key, ...(value ? ['/v', value] : ['/ve'])];
    return execFileSync('reg', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

export function defaultBrowser(): BrowserInfo {
  const unknown: BrowserInfo = { id: '', name: 'your browser', exe: null, extensionsUrl: null, supported: true };
  if (process.platform !== 'win32') return unknown;
  const prog = (reg('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', 'ProgId').match(/ProgId\s+REG_SZ\s+(.+)/) || [])[1]?.trim();
  if (!prog) return unknown;
  const known = KNOWN.find(([re]) => re.test(prog));
  const cmd = (reg(`HKCR\\${prog}\\shell\\open\\command`).match(/REG_SZ\s+(.+)/) || [])[1] || '';
  const exe = (cmd.match(/^"([^"]+)"/) || cmd.match(/^(\S+\.exe)/i) || [])[1] || null;
  return {
    id: prog,
    name: known ? known[1] : 'your browser',
    exe: exe && fs.existsSync(exe) ? exe : null,
    extensionsUrl: known ? known[2] : null,
    supported: !(known && known[2] === null),
  };
}

/** Opens a browser-internal page such as chrome://extensions (Windows won't open those by URL). */
export function openInDefaultBrowserExe(url: string): boolean {
  const b = defaultBrowser();
  if (!b.exe) return false;
  spawn(b.exe, [url], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return true;
}

export function showFolder(dir: string) {
  const [cmd, args] = process.platform === 'win32' ? ['explorer', [dir]] : process.platform === 'darwin' ? ['open', [dir]] : ['xdg-open', [dir]];
  spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore' }).unref();
}
