import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { DATA_DIR, getSettings } from './config';

// "Incoming assets" tray. Images arrive from:
//  - a watched folder (default: Downloads), e.g. when you save an image from ChatGPT
//  - the desktop app's built-in ChatGPT panel (auto-capture / download button)
//  - paste or drag-and-drop in the editor
// New items can automatically fill the oldest waiting ChatGPT placeholder.

export interface IncomingItem {
  url: string;
  width: number;
  height: number;
  name: string;
  source: string; // folder | chatgpt-panel | paste | upload
  at: string;
  placedIn?: string; // layer id, once placed
}

const FILE = path.join(DATA_DIR, 'incoming.json');
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const MAX = 40;

export class Incoming extends EventEmitter {
  items: IncomingItem[] = [];
  private watcher: fs.FSWatcher | null = null;
  private watching = '';
  private seen = new Map<string, number>();
  private startedAt = Date.now();

  constructor(private onFile: (buf: Buffer, name: string, source: string) => Promise<void>) {
    super();
    try { this.items = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { this.items = []; }
  }

  add(item: IncomingItem) {
    this.items = [item, ...this.items.filter((i) => i.url !== item.url)].slice(0, MAX);
    this.save();
  }

  markPlaced(url: string, layerId: string) {
    const it = this.items.find((i) => i.url === url);
    if (it) { it.placedIn = layerId; this.save(); }
  }

  remove(url: string) {
    this.items = this.items.filter((i) => i.url !== url);
    this.save();
  }

  clear() {
    this.items = [];
    this.save();
  }

  private save() {
    fs.writeFileSync(FILE, JSON.stringify(this.items, null, 1));
    this.emit('change', this.items);
  }

  // (Re)start watching the folder from settings. Only files that appear after this moment
  // are imported, so old downloads are never pulled in.
  restart() {
    const s = getSettings();
    const folder = s.watchIncoming === 'true' ? s.incomingFolder : '';
    if (folder === this.watching) return;
    this.watcher?.close();
    this.watcher = null;
    this.watching = '';
    if (!folder) return;
    if (!fs.existsSync(folder)) { console.warn(`Incoming folder not found: ${folder}`); return; }
    this.startedAt = Date.now();
    try {
      this.watcher = fs.watch(folder, (_ev, name) => name && this.consider(path.join(folder, String(name))));
      this.watching = folder;
      console.log(`Watching ${folder} for new images`);
    } catch (e: any) {
      console.warn(`Cannot watch ${folder}: ${e.message}`);
    }
  }

  get folder() { return this.watching; }

  private consider(file: string) {
    if (!IMAGE_EXT.test(file)) return;
    const last = this.seen.get(file);
    if (last && Date.now() - last < 10000) return;
    this.seen.set(file, Date.now());
    // wait until the browser has finished writing the file
    let prev = -1, tries = 0;
    const tick = () => {
      fs.stat(file, (err, st) => {
        if (err) return; // renamed away (temporary file)
        if (st.mtimeMs < this.startedAt - 2000 && st.birthtimeMs < this.startedAt - 2000) return;
        if (st.size > 0 && st.size === prev) {
          fs.readFile(file, (e2, buf) => {
            if (e2) return;
            this.onFile(buf, path.parse(file).name, 'folder').catch((e) => console.warn('Import failed', file, e.message));
          });
          return;
        }
        prev = st.size;
        if (++tries < 40) setTimeout(tick, 500);
      });
    };
    setTimeout(tick, 400);
  }

  close() { this.watcher?.close(); }
}
