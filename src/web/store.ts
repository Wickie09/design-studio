// Web version of src/server/store.ts: same undo/redo and events, designs kept in IndexedDB
// (and in memory, so the tool code can read them without waiting).
import { applyOps, createDoc } from '../../shared/ops.js';
import { idb } from './idb';

export type Doc = { id: string; name: string; width: number; height: number; background: any; layers: any[]; rev: number; [k: string]: any };
export type Op = { op: string; [k: string]: any };

const MAX_HISTORY = 150;
const CURRENT = 'ds.current';

export class Emitter {
  private handlers = new Map<string, ((...a: any[]) => void)[]>();
  on(ev: string, fn: (...a: any[]) => void) { this.handlers.set(ev, [...(this.handlers.get(ev) || []), fn]); return this; }
  off(ev: string, fn: (...a: any[]) => void) { this.handlers.set(ev, (this.handlers.get(ev) || []).filter((f) => f !== fn)); }
  emit(ev: string, ...a: any[]) { for (const f of this.handlers.get(ev) || []) f(...a); return true; }
}

export class Store extends Emitter {
  doc!: Doc;
  designs = new Map<string, Doc>();
  private past: string[] = [];
  private future: string[] = [];
  private lastCoalesce: { key: string; at: number } | null = null;
  private saveTimer: any = null;

  async load() {
    for (const [id, d] of await idb.entries<Doc>('designs')) if (d && d.id) this.designs.set(id, d);
    const id = localStorage.getItem(CURRENT);
    const doc = (id && this.designs.get(id)) || this.list()[0] && this.designs.get(this.list()[0].id);
    this.doc = doc ? clone(doc) : (createDoc({ name: 'Untitled design', preset: 'portrait-4x5' }) as Doc);
    if (!doc) this.saveNow();
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  apply(ops: Op[], origin: string, coalesce?: string) {
    const before = JSON.stringify(this.doc);
    const next = JSON.parse(before);
    applyOps(next, ops);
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

  setDoc(doc: Doc, origin: string) {
    this.flush();
    this.doc = doc;
    this.past = [];
    this.future = [];
    this.lastCoalesce = null;
    this.changed(origin);
  }

  open(id: string, origin: string) {
    const d = this.designs.get(id);
    if (!d) throw new Error(`No design with id "${id}"`);
    this.setDoc(clone(d), origin);
    return this.doc;
  }

  list() {
    return [...this.designs.values()]
      .map((d) => ({ id: d.id, name: d.name, width: d.width, height: d.height, layers: d.layers.length, updatedAt: d.updatedAt }))
      .sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  delete(id: string) {
    const isOpen = id === this.doc.id;
    if (isOpen && this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.designs.delete(id);
    idb.del('designs', id).catch(() => undefined);
    idb.del('thumbs', id).catch(() => undefined);
    this.emit('deleted', id);
    if (isOpen) {
      const next = this.list().find((d: any) => d.id !== id);
      const doc = next ? clone(this.designs.get(next.id)!) : (createDoc({ name: 'Untitled design', preset: 'portrait-4x5' }) as Doc);
      this.setDoc(doc, 'delete');
    }
  }

  private changed(origin: string) {
    this.designs.set(this.doc.id, clone(this.doc));
    this.scheduleSave();
    this.emit('doc', this.doc, origin);
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 250);
  }

  flush() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveNow(); }
  }

  private saveNow() {
    this.saveTimer = null;
    if (!this.doc.updatedAt) this.doc.updatedAt = new Date().toISOString();
    this.designs.set(this.doc.id, clone(this.doc));
    idb.put('designs', this.doc.id, clone(this.doc)).catch((e) => this.emit('error', 'Could not save: ' + e.message));
    localStorage.setItem(CURRENT, this.doc.id);
  }

  docPath() { return `browser storage (design ${this.doc.id})`; }
}

function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }
