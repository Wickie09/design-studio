import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { applyOps, createDoc } from '../../shared/ops.js';
import { DATA_DIR, DIRS } from './config';

export type Doc = { id: string; name: string; width: number; height: number; background: any; layers: any[]; rev: number; [k: string]: any };
export type Op = { op: string; [k: string]: any };

const STATE_FILE = path.join(DATA_DIR, 'state.json');
const MAX_HISTORY = 150;

function writeJson(file: string, data: unknown) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// Holds the open design. Every change goes through apply(), which records undo history,
// saves to disk and tells listeners (websocket clients) about the new version.
export class Store extends EventEmitter {
  doc!: Doc;
  private past: string[] = [];
  private future: string[] = [];
  private lastCoalesce: { key: string; at: number } | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  load() {
    let id: string | undefined;
    try {
      id = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).currentId;
    } catch { /* first run */ }
    const doc = id && this.readDoc(id);
    this.doc = doc || (createDoc({ name: 'Untitled design', preset: 'portrait-4x5' }) as Doc);
    if (!doc) this.saveNow();
  }

  private readDoc(id: string): Doc | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(DIRS.designs, `${id}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  apply(ops: Op[], origin: string, coalesce?: string) {
    const before = JSON.stringify(this.doc);
    const next = JSON.parse(before);
    applyOps(next, ops); // throws on bad ops -> nothing changes
    const now = Date.now();
    const merge = coalesce && this.lastCoalesce && this.lastCoalesce.key === coalesce && now - this.lastCoalesce.at < 1500;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > MAX_HISTORY) this.past.shift();
    }
    this.lastCoalesce = coalesce ? { key: coalesce, at: now } : null;
    this.future = [];
    next.rev = (this.doc.rev || 0) + 1;
    this.doc = next;
    this.changed(origin);
    return this.doc;
  }

  undo(origin = 'undo') {
    const prev = this.past.pop();
    if (!prev) return false;
    this.future.push(JSON.stringify(this.doc));
    const rev = this.doc.rev + 1;
    this.doc = JSON.parse(prev);
    this.doc.rev = rev;
    this.lastCoalesce = null;
    this.changed(origin);
    return true;
  }

  redo(origin = 'redo') {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(JSON.stringify(this.doc));
    const rev = this.doc.rev + 1;
    this.doc = JSON.parse(next);
    this.doc.rev = rev;
    this.lastCoalesce = null;
    this.changed(origin);
    return true;
  }

  // Switch to another design (new or existing). History is per session and starts fresh.
  setDoc(doc: Doc, origin: string) {
    this.flush();
    this.doc = doc;
    this.past = [];
    this.future = [];
    this.lastCoalesce = null;
    this.changed(origin);
  }

  open(id: string, origin: string) {
    const doc = this.readDoc(id);
    if (!doc) throw new Error(`No design with id "${id}"`);
    this.setDoc(doc, origin);
    return doc;
  }

  list() {
    return fs
      .readdirSync(DIRS.designs)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          const d = JSON.parse(fs.readFileSync(path.join(DIRS.designs, f), 'utf8'));
          return { id: d.id, name: d.name, width: d.width, height: d.height, layers: d.layers.length, updatedAt: d.updatedAt };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  delete(id: string) {
    const isOpen = id === this.doc.id;
    if (isOpen && this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    fs.rmSync(path.join(DIRS.designs, `${id}.json`), { force: true });
    fs.rmSync(path.join(DIRS.thumbs, `${id}.jpg`), { force: true });
    if (isOpen) {
      // the open design was deleted: switch to the most recent other one, or a fresh blank design
      const next = this.list().find((d: any) => d.id !== id);
      const doc = (next && this.readDoc(next.id)) || (createDoc({ name: 'Untitled design', preset: 'portrait-4x5' }) as Doc);
      this.setDoc(doc, 'delete');
    }
  }

  private changed(origin: string) {
    this.scheduleSave();
    this.emit('doc', this.doc, origin);
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 250);
  }

  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveNow();
    }
  }

  private saveNow() {
    this.saveTimer = null;
    writeJson(path.join(DIRS.designs, `${this.doc.id}.json`), this.doc);
    writeJson(STATE_FILE, { currentId: this.doc.id });
  }

  docPath() {
    return path.join(DIRS.designs, `${this.doc.id}.json`);
  }
}
