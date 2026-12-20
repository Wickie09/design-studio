// Design Studio editor. The server owns the document; this page sends small edit
// operations over a websocket and re-draws whenever a new version arrives (from you,
// from Claude, or from undo/redo).
import { applyOps, BLEND_MODES, PRESETS, fitImage } from './shared/ops.js';
import { syncCanvas, readGeometry, cssGradient } from './shared/docrender.js';

const F = window.fabric;
// Web version (runs in the browser, no desktop server): see src/web/backend.ts
const WEB = window.DS_BACKEND || null;
const assetSrc = (u) => (WEB ? WEB.src(u) : u);
const $ = (s, el = document) => el.querySelector(s);
const FONTS = ['Montserrat', 'Poppins', 'Anton', 'Bebas Neue', 'Oswald', 'Archivo Black', 'Inter', 'Roboto', 'Open Sans', 'Lato',
  'Raleway', 'Playfair Display', 'Lobster', 'Pacifico', 'Great Vibes', 'Dancing Script', 'Mountains of Christmas', 'Berkshire Swash',
  'Bangers', 'Righteous', 'Russo One', 'Black Ops One', 'Fredoka', 'Nunito', 'Rubik', 'Barlow Condensed', 'League Spartan',
  'DM Serif Display', 'Abril Fatface', 'Permanent Marker', 'Caveat', 'Satisfy', 'Alfa Slab One', 'Teko', 'Kanit', 'Exo 2',
  'Orbitron', 'Josefin Sans', 'Ubuntu', 'Arial', 'Impact', 'Georgia'];
$('#fontList').innerHTML = FONTS.map((f) => `<option value="${f}">`).join('');

const svgIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const SVG_EYE = svgIcon('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
const SVG_EYE_OFF = svgIcon('<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>');
const SVG_LOCK = svgIcon('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>');
const SVG_UNLOCK = svgIcon('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.8"/>');

// ---------------- state ----------------
let doc = null;
let clientId = null;
let ws = null;
let pending = 0;
let zoom = 1;
let showMargins = false;
let guides = [];
let panelId = null; // layer shown in the properties panel (can be a locked layer picked in the list)
let crop = null;

const canvas = new F.Canvas('c', { preserveObjectStacking: true, selectionColor: 'rgba(55,142,240,0.12)', selectionBorderColor: '#378ef0', stopContextMenu: true });
F.InteractiveFabricObject.ownDefaults.borderColor = '#378ef0';
F.InteractiveFabricObject.ownDefaults.cornerColor = '#ffffff';
F.InteractiveFabricObject.ownDefaults.cornerStrokeColor = '#378ef0';
F.InteractiveFabricObject.ownDefaults.cornerStyle = 'circle';
F.InteractiveFabricObject.ownDefaults.transparentCorners = false;
F.InteractiveFabricObject.ownDefaults.cornerSize = 11;

function toast(msg, err = false, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast._t);
  if (ms) toast._t = setTimeout(() => (t.className = ''), ms);
}

// ---------------- connection ----------------
function connect() {
  ws = WEB ? WEB.socket() : new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => setStatus('live', true);
  ws.onclose = () => { setStatus('disconnected – retrying', false); setTimeout(connect, 1500); };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'hello') { clientId = msg.clientId; pending = 0; }
    else if (msg.type === 'error') toast(msg.message, true);
    else if (msg.type === 'incoming') { incomingItems = msg.items; incomingFolder = msg.folder; renderIncoming(); }
    else if (msg.type === 'chatgpt-request') onChatgptRequest(msg);
    else if (msg.type === 'thumb') onThumb(msg.id);
    else if (msg.type === 'doc') {
      const mine = msg.origin === clientId;
      if (mine) pending = Math.max(0, pending - 1);
      $('[data-act=undo]').disabled = !msg.canUndo;
      $('[data-act=redo]').disabled = !msg.canRedo;
      homeOnDoc(msg);
      tabsOnDoc(msg);
      if (pending > 0) return; // more of our own edits are on the way; wait for the last echo
      const sizeChanged = !doc || doc.width !== msg.doc.width || doc.height !== msg.doc.height || doc.id !== msg.doc.id;
      if (doc && doc.id !== msg.doc.id) { canvas.discardActiveObject(); panelId = null; }
      doc = msg.doc;
      $('#docName').textContent = `${doc.name} · ${doc.width}×${doc.height}`;
      if (sizeChanged) fitZoom();
      drawGuides();
      scheduleSync();
      renderLayers();
      renderRequests();
      if (!mine) renderProps();
      document.title = `${doc.name} · Design Studio`;
    }
  };
}
function setStatus(t, ok) { const s = $('#status'); s.textContent = t; s.className = 'status ' + (ok ? 'ok' : 'bad'); }

// Apply edits locally right away, and send them to the server.
function commit(ops, coalesce) {
  if (!doc || !ops.length) return;
  try { applyOps(doc, ops); } catch (e) { toast(e.message, true); return; }
  pending++;
  ws.send(JSON.stringify({ type: 'ops', ops, coalesce }));
  scheduleSync();
  renderLayers();
}
const update = (id, props, coalesce) => commit([{ op: 'update', id, props }], coalesce);
const layerById = (id) => doc && doc.layers.find((l) => l.id === id);

// ---------------- drawing ----------------
let syncing = null, syncAgain = false;
function scheduleSync() {
  if (syncing) { syncAgain = true; return; }
  syncing = (async () => {
    do {
      syncAgain = false;
      const active = canvas.getActiveObject();
      const multi = active instanceof F.ActiveSelection;
      const ids = multi ? active.getObjects().map((o) => o.layerId) : [];
      if (multi) canvas.discardActiveObject();
      await syncCanvas(canvas, doc, { interactive: true });
      if (crop) bringCropToFront();
      if (multi) {
        const objs = canvas.getObjects().filter((o) => ids.includes(o.layerId) && o.selectable);
        if (objs.length) canvas.setActiveObject(new F.ActiveSelection(objs, { canvas }));
      } else if (active && (!canvas.getObjects().includes(active) || !active.selectable)) canvas.discardActiveObject();
      canvas.requestRenderAll();
    } while (syncAgain);
    syncing = null;
  })();
}

function setZoom(z, focus) {
  const st = $('#stage'), ab = $('#artboard');
  // keep the point under the cursor (or the middle of the view) in place
  const fx = focus ? focus.x : st.clientWidth / 2, fy = focus ? focus.y : st.clientHeight / 2;
  const old = zoom || 1;
  const dx = (st.scrollLeft + fx - ab.offsetLeft) / old, dy = (st.scrollTop + fy - ab.offsetTop) / old;
  zoom = Math.max(0.05, Math.min(8, z));
  // room around the artboard so there is always something to scroll, like a pasteboard
  ab.style.margin = `${Math.round(st.clientHeight * 0.45)}px ${Math.round(st.clientWidth * 0.45)}px`;
  canvas.setDimensions({ width: Math.round(doc.width * zoom), height: Math.round(doc.height * zoom) });
  canvas.setZoom(zoom);
  $('#zoomLabel').textContent = Math.round(zoom * 100) + '%';
  canvas.requestRenderAll();
  st.scrollLeft = dx * zoom + ab.offsetLeft - fx;
  st.scrollTop = dy * zoom + ab.offsetTop - fy;
  drawGuides();
  drawRulers();
}
function fitZoom() {
  const st = $('#stage'), ab = $('#artboard');
  setZoom(Math.min((st.clientWidth - 80) / doc.width, (st.clientHeight - 80) / doc.height));
  st.scrollLeft = ab.offsetLeft + ab.offsetWidth / 2 - st.clientWidth / 2;
  st.scrollTop = ab.offsetTop + ab.offsetHeight / 2 - st.clientHeight / 2;
}
window.addEventListener('resize', () => doc && fitZoom());

// ---------------- snapping & guides ----------------
const SNAP = 6;
function rectOf(o) { const r = o.getBoundingRect(); return { l: r.left, t: r.top, r: r.left + r.width, b: r.top + r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }
canvas.on('object:moving', (e) => {
  const t = e.target;
  if (e.e && e.e.altKey) { guides = []; return; } // hold Alt to move freely
  const me = rectOf(t);
  const skip = new Set(t instanceof F.ActiveSelection ? t.getObjects() : [t]);
  const xs = [0, doc.width / 2, doc.width], ys = [0, doc.height / 2, doc.height];
  if (guidesOn) for (const g of doc.guides || []) (g.axis === 'x' ? xs : ys).push(g.pos);
  if (showMargins) { xs.push(60, doc.width - 60); ys.push(60, doc.height - 60); }
  for (const o of canvas.getObjects()) {
    if (skip.has(o) || !o.layerId || !o.visible) continue;
    const r = rectOf(o);
    xs.push(r.l, r.cx, r.r); ys.push(r.t, r.cy, r.b);
  }
  const th = SNAP / zoom;
  const best = (vals, cands) => {
    let b = null;
    for (const v of vals) for (const c of cands) { const d = c - v; if (Math.abs(d) <= th && (!b || Math.abs(d) < Math.abs(b.d))) b = { d, c }; }
    return b;
  };
  const bx = best([me.l, me.cx, me.r], xs), by = best([me.t, me.cy, me.b], ys);
  guides = [];
  if (bx) { t.left += bx.d; guides.push({ x: bx.c }); }
  if (by) { t.top += by.d; guides.push({ y: by.c }); }
  t.setCoords();
});
canvas.on('mouse:up', () => { if (guides.length) { guides = []; canvas.requestRenderAll(); } });
canvas.on('after:render', () => {
  if (!doc || (!guides.length && !showMargins && !crop)) return;
  const ctx = canvas.getContext();
  const r = canvas.getRetinaScaling();
  ctx.save();
  ctx.setTransform(r * zoom, 0, 0, r * zoom, 0, 0);
  ctx.lineWidth = 1 / zoom;
  if (showMargins) {
    ctx.strokeStyle = 'rgba(0,200,255,0.8)';
    ctx.setLineDash([6 / zoom, 4 / zoom]);
    ctx.strokeRect(60, 60, doc.width - 120, doc.height - 120);
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = '#ff3d8b';
  for (const g of guides) {
    ctx.beginPath();
    if (g.x !== undefined) { ctx.moveTo(g.x, 0); ctx.lineTo(g.x, doc.height); }
    else { ctx.moveTo(0, g.y); ctx.lineTo(doc.width, g.y); }
    ctx.stroke();
  }
  ctx.restore();
});

// ---------------- canvas -> document ----------------
canvas.on('object:modified', (e) => {
  if (crop) return;
  const t = e.target;
  const objs = t instanceof F.ActiveSelection ? t.getObjects() : [t];
  const ops = [];
  for (const o of objs) {
    const l = o.layerId && layerById(o.layerId);
    if (l) ops.push({ op: 'update', id: l.id, props: readGeometry(o, l) });
  }
  commit(ops);
  renderProps();
});
canvas.on('text:editing:exited', (e) => {
  const o = e.target, l = layerById(o.layerId);
  if (l && l.text !== o.text) update(l.id, { text: o.text, name: l.name === nameFromText(l.text) ? nameFromText(o.text) : l.name });
});
const nameFromText = (t) => String(t || 'Text').replace(/\s+/g, ' ').slice(0, 28);
canvas.on('selection:created', onSelect);
canvas.on('selection:updated', onSelect);
canvas.on('selection:cleared', onSelect);
function onSelect() {
  if (crop) return;
  const a = canvas.getActiveObject();
  panelId = a && !(a instanceof F.ActiveSelection) ? a.layerId : null;
  renderLayers();
  renderProps();
}
function selectedIds() {
  const a = canvas.getActiveObject();
  if (!a) return panelId ? [panelId] : [];
  return (a instanceof F.ActiveSelection ? a.getObjects() : [a]).map((o) => o.layerId).filter(Boolean);
}
function selectLayer(id, additive) {
  const o = canvas.getObjects().find((x) => x.layerId === id);
  if (o && o.selectable) {
    if (additive) {
      const cur = canvas.getActiveObject();
      const list = cur ? (cur instanceof F.ActiveSelection ? cur.getObjects() : [cur]) : [];
      canvas.discardActiveObject();
      const next = list.includes(o) ? list.filter((x) => x !== o) : [...list, o];
      if (next.length > 1) canvas.setActiveObject(new F.ActiveSelection(next, { canvas }));
      else if (next.length) canvas.setActiveObject(next[0]);
    } else canvas.setActiveObject(o);
    canvas.requestRenderAll();
    onSelect();
  } else {
    canvas.discardActiveObject();
    panelId = id;
    renderLayers();
    renderProps();
  }
}

// ---------------- layers panel ----------------
const ICON = { text: 'T', image: '🖼', rect: '▭', ellipse: '◯', triangle: '△', star: '☆', polygon: '⬡', line: '╱', path: '✎' };
let dragId = null;
function renderLayers() {
  if (!doc) return;
  const ul = $('#layers');
  const sel = new Set(selectedIds());
  ul.innerHTML = '';
  const groups = new Map((doc.groups || []).map((g) => [g.id, g]));
  let lastGroup = null;
  [...doc.layers].reverse().forEach((l) => {
    const g = l.group ? groups.get(l.group) : null;
    if (g && lastGroup !== g.id) ul.appendChild(groupRow(g, sel));
    lastGroup = g ? g.id : null;
    if (g && g.collapsed) return;
    const li = document.createElement('li');
    li.className = (sel.has(l.id) ? 'sel ' : '') + (l.visible === false ? 'hidden ' : '') + (g ? 'in-grp' : '');
    li.draggable = true;
    li.innerHTML = `<span class="ic">${ICON[l.type === 'shape' ? l.shape : l.type] || '?'}</span><span class="name"></span>
      <button class="tg vis ${l.visible === false ? 'off' : ''}" data-t="vis" title="${l.visible === false ? 'Show layer' : 'Hide layer'}">${l.visible === false ? SVG_EYE_OFF : SVG_EYE}</button>
      <button class="tg lock ${l.locked ? 'locked' : ''}" data-t="lock" title="${l.locked ? 'Unlock layer' : 'Lock layer'}">${l.locked ? SVG_LOCK : SVG_UNLOCK}</button>`;
    $('.name', li).textContent = l.name || l.id;
    li.onclick = (e) => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (t === 'vis') return update(l.id, { visible: l.visible === false });
      if (t === 'lock') { update(l.id, { locked: !l.locked }); return renderProps(); }
      if (e.shiftKey && layerAnchor && layerAnchor !== l.id) return selectRange(layerAnchor, l.id, e.ctrlKey);
      selectLayer(l.id, e.ctrlKey || e.metaKey);
      layerAnchor = l.id;
    };
    $('.name', li).ondblclick = () => {
      const inp = document.createElement('input');
      inp.value = l.name || '';
      $('.name', li).replaceWith(inp);
      inp.focus(); inp.select();
      const done = () => { if (inp.value.trim() && inp.value !== l.name) update(l.id, { name: inp.value.trim() }); else renderLayers(); };
      inp.onblur = done;
      inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = l.name; inp.blur(); } };
    };
    li.ondragstart = () => { dragId = l.id; dragGroup = null; };
    li.ondragover = (e) => {
      e.preventDefault();
      const below = e.offsetY > li.clientHeight / 2;
      li.classList.toggle('drop-below', below); li.classList.toggle('drop-above', !below);
    };
    li.ondragleave = () => li.classList.remove('drop-above', 'drop-below');
    li.ondrop = (e) => {
      e.preventDefault();
      const below = li.classList.contains('drop-below');
      li.classList.remove('drop-above', 'drop-below');
      // list is shown top-first, so "drop below" in the list means "below" in the stack
      if (dragGroup) { if (l.group !== dragGroup) commit([{ op: 'group_move', id: dragGroup, [below ? 'below' : 'above']: l.id }]); dragGroup = null; return; }
      if (!dragId || dragId === l.id) return;
      // dropping next to a layer also puts it in (or takes it out of) that layer's group
      commit([{ op: 'move', id: dragId, [below ? 'below' : 'above']: l.id }, { op: 'update', id: dragId, props: { group: l.group || null } }]);
      dragId = null;
    };
    ul.appendChild(li);
  });
}

let dragGroup = null, layerAnchor = null;
// Shift+click: everything between the last clicked layer and this one (as listed in the panel)
function selectRange(fromId, toId, add) {
  const order = [...doc.layers].reverse().map((l) => l.id);
  let a = order.indexOf(fromId), b = order.indexOf(toId);
  if (a < 0 || b < 0) return selectLayer(toId);
  if (a > b) [a, b] = [b, a];
  const ids = new Set(order.slice(a, b + 1));
  if (add) selectedIds().forEach((id) => ids.add(id));
  selectLayers([...ids]);
}
function selectLayers(ids) {
  const objs = canvas.getObjects().filter((o) => ids.includes(o.layerId) && o.selectable);
  canvas.discardActiveObject();
  if (objs.length > 1) canvas.setActiveObject(new F.ActiveSelection(objs, { canvas }));
  else if (objs.length) canvas.setActiveObject(objs[0]);
  canvas.requestRenderAll();
  onSelect();
  const skipped = ids.length - objs.length;
  if (skipped > 0) toast(`${skipped} locked or hidden layer${skipped > 1 ? 's were' : ' was'} left out.`);
}
function groupRow(g, sel) {
  const ids = doc.layers.filter((l) => l.group === g.id).map((l) => l.id);
  const li = document.createElement('li');
  li.className = 'grp' + (g.collapsed ? ' collapsed' : '') + (ids.length && ids.every((id) => sel.has(id)) ? ' sel' : '') + (g.visible === false ? ' hidden' : '');
  li.draggable = true;
  li.innerHTML = `<button class="fold" data-t="fold" title="${g.collapsed ? 'Open group' : 'Close group'}">${svgIcon(ICONS.caret)}</button><span class="ic">${svgIcon(ICONS.folder)}</span><span class="name"></span>
    <button class="tg vis ${g.visible === false ? 'off' : ''}" data-t="vis" title="${g.visible === false ? 'Show group' : 'Hide group'}">${g.visible === false ? SVG_EYE_OFF : SVG_EYE}</button>
    <button class="tg lock ${g.locked ? 'locked' : ''}" data-t="lock" title="${g.locked ? 'Unlock group' : 'Lock group'}">${g.locked ? SVG_LOCK : SVG_UNLOCK}</button>`;
  $('.name', li).textContent = `${g.name}`;
  const gu = (props) => commit([{ op: 'group_update', id: g.id, props }]);
  li.onclick = (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (t === 'fold') return gu({ collapsed: !g.collapsed });
    if (t === 'vis') return gu({ visible: g.visible === false });
    if (t === 'lock') { if (!g.locked) canvas.discardActiveObject(); return gu({ locked: !g.locked }); }
    selectGroup(g.id);
  };
  $('.name', li).ondblclick = (e) => {
    e.stopPropagation();
    const inp = document.createElement('input');
    inp.value = g.name;
    $('.name', li).replaceWith(inp);
    inp.focus(); inp.select();
    inp.onblur = () => { if (inp.value.trim() && inp.value !== g.name) gu({ name: inp.value.trim() }); else renderLayers(); };
    inp.onkeydown = (ev) => { if (ev.key === 'Enter') inp.blur(); if (ev.key === 'Escape') { inp.value = g.name; inp.blur(); } };
  };
  li.ondragstart = () => { dragGroup = g.id; dragId = null; };
  li.ondragover = (e) => { e.preventDefault(); li.classList.add('drop-above'); };
  li.ondragleave = () => li.classList.remove('drop-above');
  li.ondrop = (e) => {
    e.preventDefault();
    li.classList.remove('drop-above');
    const top = [...doc.layers].reverse().find((l) => l.group === g.id);
    if (dragGroup && dragGroup !== g.id && top) commit([{ op: 'group_move', id: dragGroup, above: top.id }]);
    else if (dragId && top && dragId !== top.id) commit([{ op: 'move', id: dragId, above: top.id }, { op: 'update', id: dragId, props: { group: g.id } }]);
    else if (dragId) update(dragId, { group: g.id });
    dragId = dragGroup = null;
  };
  return li;
}
function selectGroup(gid) {
  const ids = doc.layers.filter((l) => l.group === gid).map((l) => l.id);
  const objs = canvas.getObjects().filter((o) => ids.includes(o.layerId) && o.selectable);
  canvas.discardActiveObject();
  if (objs.length > 1) canvas.setActiveObject(new F.ActiveSelection(objs, { canvas }));
  else if (objs.length) canvas.setActiveObject(objs[0]);
  canvas.requestRenderAll();
  onSelect();
}
function groupSelected() {
  const ids = selectedIds();
  if (!ids.length) return toast('Select the layers to group first: Shift+click them in the Layers list or drag a box around them.');
  canvas.discardActiveObject();
  const op = { op: 'group', ids };
  commit([op]);
  toast('Grouped ' + ids.length + ' layer' + (ids.length > 1 ? 's' : '') + '. Double-click the group name to rename it.');
  setTimeout(() => selectGroup(op.id), 150);
}
function ungroupSelected() {
  const gids = [...new Set(selectedIds().map((id) => layerById(id)?.group).filter(Boolean))];
  if (!gids.length) return toast('Select a group (click its folder in the Layers list) to ungroup it.');
  commit(gids.map((id) => ({ op: 'ungroup', id })));
}

// ---------------- properties panel ----------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el[k] = v; else if (k === 'class') el.className = v; else if (v !== undefined && v !== null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
}
function sec(title, ...rows) { return h('div', { class: 'sec' }, h('h3', {}, title), ...rows); }
function row(label, ...inputs) { return h('div', { class: 'row' }, h('label', {}, label), ...inputs); }
function num(value, onchange, opts = {}) {
  const i = h('input', { type: 'number', step: opts.step || 1, min: opts.min, max: opts.max });
  i.value = value == null ? '' : Math.round(value * 100) / 100;
  i.onchange = () => i.value !== '' && onchange(Number(i.value));
  return i;
}
function slider(value, min, max, step, onInput, fmt = (v) => v) {
  const i = h('input', { type: 'range', min, max, step });
  i.value = value;
  const v = h('span', { class: 'val' }, String(fmt(Number(value))));
  i.oninput = () => { v.textContent = fmt(Number(i.value)); onInput(Number(i.value)); };
  return [i, v];
}
function color(value, onInput) {
  const i = h('input', { type: 'color' });
  i.value = toHex(value);
  i.oninput = () => onInput(i.value);
  return h('span', { class: 'colorpick' }, i, hexBox(i));
}
// A small box next to a colour picker that shows its code (#FF8A4C) and takes a typed or pasted one.
function hexBox(picker) {
  const t = h('input', { type: 'text', class: 'hex', spellcheck: 'false', maxlength: '24', title: 'Colour code: type or paste one like #FF8A4C, then press Enter' });
  const show = () => { t.value = picker.value.toUpperCase(); };
  const apply = () => {
    let v = t.value.trim();
    if (/^#?[0-9a-f]{3}$/i.test(v)) v = '#' + v.replace('#', '').split('').map((c) => c + c).join('');
    else if (/^#?[0-9a-f]{6}$/i.test(v)) v = '#' + v.replace('#', '');
    else if (v && CSS.supports('color', v)) v = toHex(v);
    else { t.classList.add('bad'); setTimeout(() => t.classList.remove('bad'), 700); return show(); }
    if (v.toLowerCase() !== picker.value.toLowerCase()) { picker.value = v.toLowerCase(); picker.dispatchEvent(new Event('input', { bubbles: true })); }
    show();
  };
  picker.addEventListener('input', show);
  t.addEventListener('change', apply);
  t.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') t.blur(); if (e.key === 'Escape') { show(); t.blur(); } });
  t.addEventListener('focus', () => t.select());
  show();
  return t;
}
function text(value, onchange, attrs = {}) {
  const i = h('input', { type: 'text', ...attrs });
  i.value = value ?? '';
  i.onchange = () => onchange(i.value);
  return i;
}
function select(value, options, onchange) {
  const s = h('select', {}, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v }, t); }));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
}
function check(value, onchange) { const c = h('input', { type: 'checkbox' }); c.checked = !!value; c.onchange = () => onchange(c.checked); return c; }
function btn(label, onclick, cls) { return h('button', { type: 'button', class: cls, onclick }, label); }
// Icon buttons for the properties panel (icon on top, short label underneath)
const ICONS = {
  front: '<path d="M5 4h14M12 20V8M7 13l5-5 5 5"/>',
  forward: '<path d="M12 19V7M7 12l5-5 5 5"/>',
  backward: '<path d="M12 5v12M7 12l5 5 5-5"/>',
  back: '<path d="M5 20h14M12 4v12M7 11l5 5 5-5"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.8"/>',
  centre: '<path d="M12 3v18"/><rect x="6" y="8" width="12" height="8" rx="1.5"/>',
  del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  group: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="M12 10.5v5M9.5 13h5"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  caret: '<path d="M6 9l6 6 6-6"/>',
  al: '<path d="M4 3v18"/><rect x="8" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="7" height="4" rx="1"/>',
  ac: '<path d="M12 3v18"/><rect x="6" y="6" width="12" height="4" rx="1"/><rect x="8.5" y="14" width="7" height="4" rx="1"/>',
  ar: '<path d="M20 3v18"/><rect x="4" y="6" width="12" height="4" rx="1"/><rect x="9" y="14" width="7" height="4" rx="1"/>',
  at: '<path d="M3 4h18"/><rect x="6" y="8" width="4" height="12" rx="1"/><rect x="14" y="8" width="4" height="7" rx="1"/>',
  am: '<path d="M3 12h18"/><rect x="6" y="6" width="4" height="12" rx="1"/><rect x="14" y="8.5" width="4" height="7" rx="1"/>',
  ab: '<path d="M3 20h18"/><rect x="6" y="4" width="4" height="12" rx="1"/><rect x="14" y="9" width="4" height="7" rx="1"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4"/>',
  replace: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  wand: '<path d="M4 20L16 8M14 4l.8 1.7 1.7.8-1.7.8L14 9l-.8-1.7-1.7-.8 1.7-.8zM19 10l.6 1.4 1.4.6-1.4.6L19 14l-.6-1.4-1.4-.6 1.4-.6z"/>',
  flipx: '<path d="M12 3v18M9 7l-5 5 5 5zM15 7l5 5-5 5z"/>',
  flipy: '<path d="M3 12h18M7 9l5-5 5 5zM7 15l5 5 5-5z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/>',
};
function ibtn(icon, label, onclick, cls = '') {
  const b = h('button', { type: 'button', class: 'ib ' + cls, title: label, onclick });
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
  b.append(h('span', {}, label));
  return b;
}
const plabel = (t) => h('div', { class: 'plabel' }, t);
function toHex(c) {
  if (!c) return '#000000';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  const ctx = toHex.ctx || (toHex.ctx = document.createElement('canvas').getContext('2d'));
  ctx.fillStyle = '#000'; ctx.fillStyle = c;
  const v = ctx.fillStyle;
  if (v.startsWith('#')) return v;
  const m = v.match(/\d+/g);
  return m ? '#' + m.slice(0, 3).map((x) => (+x).toString(16).padStart(2, '0')).join('') : '#000000';
}

// Solid / gradient fill editor. get() returns { fill, gradient }; set(props) commits.
function fillEditor(cur, set, key) {
  const g = cur.gradient;
  const mode = g ? g.type : 'solid';
  const wrap = h('div');
  wrap.append(row('Fill', select(mode, [['solid', 'Solid colour'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']], (m) => {
    if (m === 'solid') set({ gradient: null, fill: cur.fill || (g && g.stops[0].color) || '#ffffff' });
    else set({ gradient: { type: m, angle: g ? g.angle : 180, stops: g ? g.stops : [{ offset: 0, color: toHex(cur.fill || '#ffffff') }, { offset: 1, color: '#ffd400' }] } });
    renderProps();
  })));
  if (!g) {
    wrap.append(row('', color(cur.fill || '#000000', (v) => set({ fill: v }, key + 'fill'))));
  } else {
    const sw = h('div', { class: 'swatch' }); sw.style.background = cssGradient(g); wrap.append(sw);
    g.stops.forEach((s, i) => {
      wrap.append(row(`Stop ${i + 1}`, color(s.color, (v) => { const stops = g.stops.map((x, j) => (j === i ? { ...x, color: v } : x)); set({ gradient: { ...g, stops } }, key + 'g' + i); g.stops = stops; sw.style.background = cssGradient(g); }),
        ...slider(s.offset, 0, 1, 0.01, (v) => { const stops = g.stops.map((x, j) => (j === i ? { ...x, offset: v } : x)); set({ gradient: { ...g, stops } }, key + 'o' + i); g.stops = stops; sw.style.background = cssGradient(g); }, (v) => Math.round(v * 100) + '%'),
        g.stops.length > 2 ? btn('×', () => { set({ gradient: { ...g, stops: g.stops.filter((_, j) => j !== i) } }); renderProps(); }) : null));
    });
    wrap.append(row('', btn('+ Add stop', () => { set({ gradient: { ...g, stops: [...g.stops, { offset: 0.5, color: '#ffffff' }].sort((a, b) => a.offset - b.offset) } }); renderProps(); })));
    if (g.type === 'linear') wrap.append(row('Angle', ...slider(g.angle ?? 180, 0, 360, 1, (v) => { g.angle = v; set({ gradient: { ...g } }, key + 'angle'); sw.style.background = cssGradient(g); }, (v) => v + '°')));
  }
  return wrap;
}

function renderProps() {
  const p = $('#props');
  p.innerHTML = '';
  if (!doc) return;
  if (crop) { p.append(sec('Crop', h('p', { class: 'hint' }, 'Move and resize the dashed box, then Apply (Enter) or Cancel (Esc).'))); return; }
  const ids = selectedIds();
  if (ids.length > 1) {
    p.append(sec(`${ids.length} layers selected`,
      plabel('Align'),
      h('div', { class: 'btns six' }, ibtn('al', 'Left', () => alignSel('l')), ibtn('ac', 'Centre', () => alignSel('cx')), ibtn('ar', 'Right', () => alignSel('r')),
        ibtn('at', 'Top', () => alignSel('t')), ibtn('am', 'Middle', () => alignSel('cy')), ibtn('ab', 'Bottom', () => alignSel('b'))),
      h('div', { class: 'btns', style: 'margin-top:8px' }, ibtn('group', 'Group', groupSelected), ibtn('del', 'Delete', deleteSelected, 'danger'))));
    return;
  }
  const l = ids.length === 1 ? layerById(ids[0]) : null;
  if (!l) return renderCanvasProps(p);
  const set = (props, key) => update(l.id, props, key ? l.id + key : undefined);

  p.append(sec(l.type === 'shape' ? l.shape : l.type,
    row('Name', text(l.name, (v) => set({ name: v }))),
    h('div', { class: 'grid2' },
      row('X', num(l.x, (v) => set({ x: v }))), row('Y', num(l.y, (v) => set({ y: v }))),
      row('W', num(l.width, (v) => { const r = l.type === 'image' && lockRatio ? { height: Math.round(v * l.height / l.width) } : {}; set({ width: v, ...r }); renderProps(); })),
      l.type === 'text' || (l.type === 'shape' && l.shape === 'line') ? row('H', h('span', { class: 'hint' }, 'auto')) : row('H', num(l.height, (v) => set({ height: v })))),
    row('Rotate', ...slider(l.rotation || 0, -180, 180, 1, (v) => set({ rotation: v }, 'rot'), (v) => v + '°')),
    row('Opacity', ...slider(l.opacity ?? 1, 0, 1, 0.01, (v) => set({ opacity: v }, 'op'), (v) => Math.round(v * 100) + '%')),
    row('Blend', select(l.blendMode || 'normal', BLEND_MODES, (v) => set({ blendMode: v }))),
    plabel('Arrange'),
    h('div', { class: 'btns' }, ibtn('front', 'To front', () => commit([{ op: 'move', id: l.id, to: 'top' }])), ibtn('forward', 'Forward', () => commit([{ op: 'move', id: l.id, to: 'up' }])),
      ibtn('backward', 'Backward', () => commit([{ op: 'move', id: l.id, to: 'down' }])), ibtn('back', 'To back', () => commit([{ op: 'move', id: l.id, to: 'bottom' }]))),
    plabel('Actions'),
    h('div', { class: 'btns' }, ibtn('dup', 'Duplicate', duplicateSelected), ibtn(l.locked ? 'unlock' : 'lock', l.locked ? 'Unlock' : 'Lock', () => { set({ locked: !l.locked }); renderProps(); }, l.locked ? 'on' : ''),
      ibtn('centre', 'Centre', () => set({ x: Math.round((doc.width - l.width) / 2) })), ibtn('del', 'Delete', deleteSelected, 'danger'))));

  if (l.type === 'text') {
    const ta = h('textarea', {}); ta.value = l.text; ta.oninput = () => set({ text: ta.value }, 'text');
    p.append(sec('Text', ta,
      row('Font', text(l.fontFamily, (v) => set({ fontFamily: v }), { list: 'fontList' })),
      row('Weight', select(String(l.fontWeight), [['100', 'Thin'], ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semi-bold'], ['700', 'Bold'], ['800', 'Extra-bold'], ['900', 'Black']], (v) => set({ fontWeight: Number(v) }))),
      row('Size', num(l.fontSize, (v) => set({ fontSize: v }), { min: 4 })),
      row('Spacing', ...slider(l.letterSpacing || 0, -10, 60, 0.5, (v) => set({ letterSpacing: v }, 'ls'), (v) => v + 'px')),
      row('Line height', ...slider(l.lineHeight ?? 1.15, 0.6, 2.5, 0.01, (v) => set({ lineHeight: v }, 'lh'), (v) => v.toFixed(2))),
      row('Align', select(l.align || 'left', ['left', 'center', 'right', 'justify'], (v) => set({ align: v }))),
      row('Style', check(l.fontStyle === 'italic', (v) => set({ fontStyle: v ? 'italic' : 'normal' })), h('span', {}, 'Italic'), check(l.underline, (v) => set({ underline: v })), h('span', {}, 'Underline')),
      fillEditor(l, set, 'f'),
      row('Outline', color(l.stroke || '#000000', (v) => set({ stroke: v, strokeWidth: l.strokeWidth || 2 }, 'stroke')), ...slider(l.strokeWidth || 0, 0, 30, 0.5, (v) => set({ strokeWidth: v, stroke: l.stroke || '#000000' }, 'sw'), (v) => v + 'px'))));
  }
  if (l.type === 'shape') {
    const rows = l.shape === 'path' ? [fillEditor(l, set, 'f'),
      row('Size', ...slider(l.strokeWidth || 8, 1, 200, 1, (v) => set({ strokeWidth: v }, 'sw'), (v) => v + 'px')),
      row('Softness', ...slider(l.softness || 0, 0, 100, 0.5, (v) => set({ softness: v }, 'soft'), (v) => v + 'px'))] : [fillEditor(l, set, 'f'),
      row('Stroke', color(l.stroke || '#000000', (v) => set({ stroke: v, strokeWidth: l.strokeWidth || 2 }, 'stroke')), ...slider(l.strokeWidth || 0, 0, 60, 1, (v) => set({ strokeWidth: v, stroke: l.stroke || '#000000' }, 'sw'), (v) => v + 'px'))];
    if (l.shape !== 'path') rows.push(row('Dashed', check(!!l.dash, (v) => set({ dash: v ? [12, 8] : null }))));
    if (l.shape === 'rect') rows.push(row('Corners', ...slider(l.cornerRadius || 0, 0, Math.round(Math.min(l.width, l.height) / 2), 1, (v) => set({ cornerRadius: v }, 'cr'), (v) => v + 'px')));
    if (l.shape === 'star') rows.push(row('Points', ...slider(l.points || 5, 3, 24, 1, (v) => set({ points: v }, 'pts'))), row('Inner', ...slider(l.innerRadius ?? 0.5, 0.1, 0.95, 0.01, (v) => set({ innerRadius: v }, 'in'), (v) => v.toFixed(2))));
    if (l.shape === 'polygon') rows.push(row('Sides', ...slider(l.sides || 6, 3, 16, 1, (v) => set({ sides: v }, 'sides'))));
    p.append(sec('Shape', ...rows));
  }
  if (l.type === 'image') {
    const f = l.filters || {};
    const sf = (k) => (v) => set({ filters: { [k]: v } }, 'f' + k);
    p.append(sec('Image',
      h('div', { class: 'btns three' }, ibtn('crop', 'Crop', () => startCrop(l)), ibtn('reset', 'Reset crop', () => set({ crop: null, height: Math.round(l.width * l.naturalHeight / l.naturalWidth) })), ibtn('replace', 'Replace', () => pickFile((a) => set({ src: a.url, naturalWidth: a.width, naturalHeight: a.height, crop: fitImage(a.width, a.height, { width: l.width, height: l.height }, 'cover').crop })))),
      h('div', { class: 'btns three', style: 'margin-top:4px' }, ibtn('wand', 'Remove BG', () => removeBg(l), 'magic'), ibtn('flipx', 'Flip ↔', () => set({ flipX: !l.flipX }), l.flipX ? 'on' : ''), ibtn('flipy', 'Flip ↕', () => set({ flipY: !l.flipY }), l.flipY ? 'on' : '')),
      row('Corners', ...slider(l.cornerRadius || 0, 0, Math.round(Math.min(l.width, l.height) / 2), 1, (v) => set({ cornerRadius: v }, 'cr'), (v) => v + 'px')),
      row('Mask', select(l.mask || 'none', [['none', 'None'], ['ellipse', 'Circle / oval']], (v) => set({ mask: v }))),
      row('Keep ratio', check(lockRatio, (v) => { lockRatio = v; }))),
    sec('Adjust',
      row('Brightness', ...slider(f.brightness || 0, -1, 1, 0.01, sf('brightness'), (v) => Math.round(v * 100))),
      row('Contrast', ...slider(f.contrast || 0, -1, 1, 0.01, sf('contrast'), (v) => Math.round(v * 100))),
      row('Saturation', ...slider(f.saturation || 0, -1, 1, 0.01, sf('saturation'), (v) => Math.round(v * 100))),
      row('Blur', ...slider(f.blur || 0, 0, 1, 0.01, sf('blur'), (v) => Math.round(v * 100))),
      row('Grayscale', check(f.grayscale, (v) => set({ filters: { grayscale: v } }))),
      btn('Reset adjustments', () => { set({ filters: { blur: 0, brightness: 0, contrast: 0, saturation: 0, grayscale: false } }); renderProps(); })));
  }
  const sh = l.shadow;
  const ss = (k) => (v) => set({ shadow: { ...(l.shadow || {}), [k]: v } }, 'sh' + k);
  p.append(sec('Shadow',
    row('Drop shadow', check(!!sh, (v) => { set({ shadow: v ? { color: 'rgba(0,0,0,0.45)', blur: 24, offsetX: 0, offsetY: 10 } : null }); renderProps(); })),
    sh ? [row('Colour', color(sh.color || '#000000', (v) => ss('color')(hexA(v, 0.5)))),
      row('Blur', ...slider(sh.blur ?? 20, 0, 120, 1, ss('blur'))), row('Offset X', ...slider(sh.offsetX ?? 0, -80, 80, 1, ss('offsetX'))), row('Offset Y', ...slider(sh.offsetY ?? 8, -80, 80, 1, ss('offsetY')))] : null));
}
let lockRatio = true;
const hexA = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

function renderCanvasProps(p) {
  const setC = (props, key) => commit([{ op: 'canvas', props }], key ? 'canvas' + key : undefined);
  const bg = doc.background || { type: 'solid', color: '#ffffff' };
  const cur = bg.type === 'solid' ? { fill: bg.color, gradient: null } : { fill: bg.stops[0].color, gradient: bg };
  const presetVal = Object.entries(PRESETS).find(([, v]) => v.width === doc.width && v.height === doc.height)?.[0] || 'custom';
  p.append(sec('Design',
    row('Name', text(doc.name, (v) => setC({ name: v }))),
    row('Size', select(presetVal, [...Object.entries(PRESETS).map(([k, v]) => [k, v.label]), ['custom', 'Custom']], (k) => { if (PRESETS[k]) { setC({ width: PRESETS[k].width, height: PRESETS[k].height }); fitZoom(); renderProps(); } })),
    h('div', { class: 'grid2' }, row('W', num(doc.width, (v) => { setC({ width: v }); fitZoom(); })), row('H', num(doc.height, (v) => { setC({ height: v }); fitZoom(); })))),
  sec('Background', fillEditor(cur, (props, key) => {
    if (props.gradient) setC({ background: props.gradient }, key);
    else if (props.gradient === null) setC({ background: { type: 'solid', color: props.fill } });
    else if (props.fill) setC({ background: { type: 'solid', color: props.fill } }, key);
  }, 'bg'), h('p', { class: 'hint' }, 'Tip: for a photo background, add an image and send it to the back.')),
  sec('Guides', h('p', { class: 'hint' }, (doc.guides || []).length ? `${doc.guides.length} guide${doc.guides.length > 1 ? 's' : ''}. Drag one back onto a ruler to remove it.` : 'No guides yet. Drag from the ruler at the top or left of the canvas to add one.'),
    h('div', { class: 'btns three' },
      ibtn('del', 'Clear guides', clearGuides, 'danger'),
      ibtn('centre', 'Centre guides', () => setGuides([...(doc.guides || []), { axis: 'x', pos: doc.width / 2 }, { axis: 'y', pos: doc.height / 2 }])),
      ibtn(guidesOn ? 'eye' : 'eyeoff', guidesOn ? 'Hide guides' : 'Show guides', () => { toggleGuides(); renderProps(); }))),
  sec('Shortcuts', h('p', { class: 'hint' }, 'Ctrl + / Ctrl − zoom · Shift+click layers to select a range · Ctrl+G group · Ctrl+Z undo · double-click text to edit · drag image files onto the canvas.'), btn('All keyboard shortcuts (F1)', shortcutsDialog)));
}

function alignSel(how) {
  const ids = selectedIds();
  const ls = ids.map(layerById).filter(Boolean);
  const minX = Math.min(...ls.map((l) => l.x)), maxX = Math.max(...ls.map((l) => l.x + l.width));
  const minY = Math.min(...ls.map((l) => l.y)), maxY = Math.max(...ls.map((l) => l.y + (l.height || 0)));
  const ops = ls.map((l) => {
    const hgt = l.height || 0;
    const props = how === 'l' ? { x: minX } : how === 'r' ? { x: maxX - l.width } : how === 'cx' ? { x: (minX + maxX) / 2 - l.width / 2 }
      : how === 't' ? { y: minY } : how === 'b' ? { y: maxY - hgt } : { y: (minY + maxY) / 2 - hgt / 2 };
    return { op: 'update', id: l.id, props };
  });
  canvas.discardActiveObject();
  commit(ops);
}

// ---------------- tools: select & brush ----------------
let tool = 'select';
function setTool(t) {
  if (crop && t !== 'select') return;
  tool = t;
  document.querySelectorAll('#tools [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  canvas.isDrawingMode = t === 'brush';
  $('#brushbar').hidden = t !== 'brush';
  if (t === 'brush') { canvas.discardActiveObject(); onSelect(); updateBrush(); }
  canvas.requestRenderAll();
}
function updateBrush() {
  if (!(canvas.freeDrawingBrush instanceof F.PencilBrush)) canvas.freeDrawingBrush = new F.PencilBrush(canvas);
  const b = canvas.freeDrawingBrush, grad = $('#brMode').value === 'gradient';
  b.width = +$('#brSize').value;
  b.color = $('#brC1').value;
  b.strokeLineCap = 'round'; b.strokeLineJoin = 'round'; b.decimate = 0.6;
  $('#brHardV').textContent = $('#brHard').value + '%';
  if (!b._dsSoft) {
    // show the soft edge while painting too
    b._dsSoft = true;
    const base = b._setBrushStyles.bind(b);
    b._setBrushStyles = (ctx) => { base(ctx); const s = brushSoftness(); ctx.filter = s > 0 ? `blur(${(s * canvas.getZoom() * canvas.getRetinaScaling()).toFixed(2)}px)` : 'none'; };
    const up = b.onMouseUp.bind(b);
    b.onMouseUp = (...a) => { const r = up(...a); canvas.contextTop.filter = 'none'; return r; };
  }
  $('#brC2').hidden = $('#brArrow').hidden = $('#brC2').nextElementSibling.hidden = !grad;
  $('#brSizeV').textContent = b.width + 'px';
  $('#brOpV').textContent = $('#brOp').value + '%';
}
const brushSoftness = () => Math.round(+$('#brSize').value * (1 - +$('#brHard').value / 100) * 0.4 * 10) / 10;
['brC1', 'brC2'].forEach((id) => $('#' + id).after(hexBox($('#' + id))));
['brMode', 'brC1', 'brC2', 'brSize', 'brOp', 'brHard'].forEach((id) => $('#' + id).addEventListener('input', updateBrush));
$('#brTip').addEventListener('input', () => { $('#brHard').value = $('#brTip').value; updateBrush(); });
canvas.on('path:created', ({ path }) => {
  canvas.remove(path);
  if (!doc) return;
  const segs = path.path || [];
  const d = segs.map((s) => s.join(' ')).join(' ');
  const w = Math.max(1, path.width), hgt = Math.max(1, path.height);
  const c1 = $('#brC1').value, c2 = $('#brC2').value;
  const layer = {
    type: 'shape', shape: 'path', name: 'Brush stroke', path: d,
    x: Math.round((path.pathOffset.x - w / 2) * 10) / 10, y: Math.round((path.pathOffset.y - hgt / 2) * 10) / 10,
    width: Math.round(w * 10) / 10, height: Math.round(hgt * 10) / 10,
    fill: c1, stroke: null, strokeWidth: +$('#brSize').value, opacity: +$('#brOp').value / 100, softness: brushSoftness(),
  };
  if ($('#brMode').value === 'gradient' && segs.length) {
    // blend from the first colour where the stroke starts to the second where it ends
    const a = segs[0], z = segs[segs.length - 1];
    const dx = z[z.length - 2] - a[1], dy = z[z.length - 1] - a[2];
    const angle = Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360);
    layer.gradient = { type: 'linear', angle, stops: [{ offset: 0, color: c1 }, { offset: 1, color: c2 }] };
  }
  commit([{ op: 'add', layer }]);
});

// ---------------- adding things ----------------
function addLayer(layer) {
  const op = { op: 'add', layer };
  commit([op]);
  setTimeout(() => selectLayer(op.layer.id), 120);
}
function addShape(shape) {
  const s = Math.round(Math.min(doc.width, doc.height) * 0.3);
  const base = { type: 'shape', shape, x: Math.round((doc.width - s) / 2), y: Math.round((doc.height - s) / 2), width: s, height: s, fill: '#ff5a1f' };
  if (shape === 'line') Object.assign(base, { height: 6, strokeWidth: 6, stroke: '#111111', y: Math.round(doc.height / 2) });
  if (shape === 'star') base.fill = '#ffd400';
  addLayer(base);
}
function addText() {
  addLayer({ type: 'text', text: 'Double-click to edit', x: 80, y: Math.round(doc.height / 2 - 50), width: doc.width - 160, fontFamily: 'Montserrat', fontSize: Math.round(doc.width / 14), fontWeight: 800, fill: '#111111', align: 'center' });
}
async function uploadFile(file) {
  const r = await fetch('/api/upload?name=' + encodeURIComponent(file.name.replace(/\.[^.]+$/, '')), { method: 'POST', body: file });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'Upload failed');
  return j;
}
function pickFile(cb) {
  const inp = $('#fileInput');
  inp.value = '';
  inp.onchange = async () => { if (inp.files[0]) try { cb(await uploadFile(inp.files[0])); } catch (e) { toast(e.message, true); } };
  inp.click();
}
function addImageAsset(a, at) {
  const box = { width: Math.round(doc.width * 0.7), height: Math.round(doc.height * 0.7) };
  const f = fitImage(a.width, a.height, box, 'contain');
  const x = at ? at.x - f.width / 2 : (doc.width - f.width) / 2, y = at ? at.y - f.height / 2 : (doc.height - f.height) / 2;
  addLayer({ type: 'image', src: a.url, naturalWidth: a.width, naturalHeight: a.height, width: f.width, height: f.height, x: Math.round(x), y: Math.round(y), name: a.url.split('/').pop().replace(/-[0-9a-f]{16}\..+$/, '') || 'Image' });
}
async function removeBg(l) {
  toast('Removing background…', false, 0);
  const r = await callTool('remove_background', { layerId: l.id });
  if (r) toast(r);
}
async function callTool(name, args) {
  const res = await fetch('/api/tools/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await res.json();
  const msg = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (j.isError) { toast(msg, true, 8000); return null; }
  return msg;
}
function deleteSelected() {
  const ids = selectedIds();
  if (!ids.length) return;
  canvas.discardActiveObject();
  panelId = null;
  commit(ids.map((id) => ({ op: 'delete', id })));
  renderProps();
}
function duplicateSelected() {
  const ids = selectedIds();
  const ops = ids.map((id) => { const l = layerById(id); return { op: 'add', layer: { ...JSON.parse(JSON.stringify(l)), id: undefined, name: l.name + ' copy', x: l.x + 20, y: l.y + 20 }, index: doc.layers.indexOf(l) + 1 }; });
  commit(ops);
  if (ops.length === 1) setTimeout(() => selectLayer(ops[0].layer.id), 120);
}

// ---------------- crop mode ----------------
function startCrop(l) {
  const obj = canvas.getObjects().find((o) => o.layerId === l.id);
  if (!obj) return;
  if (l.rotation) { update(l.id, { rotation: 0 }); }
  canvas.discardActiveObject();
  const el = obj._originalElement || obj.getElement();
  const nw = el.naturalWidth || el.width, nh = el.naturalHeight || el.height;
  const c = l.crop || { x: 0, y: 0, width: nw, height: nh };
  const s = l.width / c.width;
  const ghost = new F.FabricImage(el, { left: l.x - c.x * s, top: l.y - c.y * s, scaleX: s, scaleY: l.height / c.height, opacity: 0.35, selectable: false, evented: false, originX: 'left', originY: 'top' });
  const box = new F.Rect({ left: l.x, top: l.y, width: l.width, height: l.height, fill: 'rgba(255,255,255,0.02)', stroke: '#ffffff', strokeWidth: 2, strokeDashArray: [8, 6], strokeUniform: true, originX: 'left', originY: 'top', lockRotation: true, hasRotatingPoint: false });
  box.setControlsVisibility({ mtr: false });
  crop = { id: l.id, ghost, box, s, sy: l.height / c.height, nw, nh, gx: ghost.left, gy: ghost.top, prevSelectable: canvas.getObjects().map((o) => [o, o.selectable]) };
  canvas.getObjects().forEach((o) => { o.selectable = false; o.evented = false; });
  canvas.add(ghost, box);
  canvas.setActiveObject(box);
  $('#cropbar').hidden = false;
  renderProps();
}
function bringCropToFront() { canvas.bringObjectToFront(crop.ghost); canvas.bringObjectToFront(crop.box); }
function endCrop(apply) {
  if (!crop) return;
  const { box, ghost, s, sy, nw, nh, id } = crop;
  const r = box.getBoundingRect();
  canvas.remove(ghost, box);
  $('#cropbar').hidden = true;
  const st = crop;
  crop = null;
  if (apply) {
    let cx = (r.left - st.gx) / s, cy = (r.top - st.gy) / sy, cw = r.width / s, ch = r.height / sy;
    cx = Math.max(0, cx); cy = Math.max(0, cy); cw = Math.min(cw, nw - cx); ch = Math.min(ch, nh - cy);
    update(id, { crop: { x: Math.round(cx), y: Math.round(cy), width: Math.round(cw), height: Math.round(ch) }, x: Math.round(st.gx + cx * s), y: Math.round(st.gy + cy * sy), width: Math.round(cw * s), height: Math.round(ch * sy) });
  } else scheduleSync();
  setTimeout(() => selectLayer(id), 150);
}

// ---------------- dialogs ----------------
function dialog(build) {
  const d = $('#dlg'), body = $('#dlgBody');
  body.innerHTML = '';
  build(body, () => d.close());
  const x = h('button', { type: 'button', class: 'dlg-x', title: 'Close (Esc)', onclick: () => d.close() });
  x.innerHTML = svgIcon('<path d="M6 6l12 12M18 6L6 18"/>');
  body.prepend(x);
  d.showModal();
}
$('#dlg').addEventListener('mousedown', (e) => { if (e.target === $('#dlg')) $('#dlg').close(); }); // click outside closes

// Our own yes/no box (the browser's one shows the wrong app name and looks out of place)
function confirmBox(title, message, okLabel = 'OK', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    dialog((b, close) => {
      b.append(h('h2', {}, title), h('p', { class: 'msg' }, message),
        h('div', { class: 'actions' }, btn('Cancel', () => { fin(false); close(); }), btn(okLabel, () => { fin(true); close(); }, danger ? 'danger' : 'primary')));
      setTimeout(() => b.querySelector('.actions button:last-child')?.focus(), 30);
    });
    $('#dlg').addEventListener('close', () => fin(false), { once: true });
  });
}
function numberBox(title, label, value) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    dialog((b, close) => {
      const inp = h('input', { type: 'number', value: String(value) });
      const ok = () => { fin(isFinite(+inp.value) ? +inp.value : null); close(); };
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } };
      b.append(h('h2', {}, title), row(label, inp), h('div', { class: 'actions' }, btn('Cancel', () => { fin(null); close(); }), btn('OK', ok, 'primary')));
      setTimeout(() => { inp.focus(); inp.select(); }, 30);
    });
    $('#dlg').addEventListener('close', () => fin(null), { once: true });
  });
}

const SHORTCUTS = [
  ['Tools', [['V', 'Select / move'], ['B', 'Brush'], ['T', 'Add text'], ['R', 'Rectangle'], ['O', 'Ellipse'], ['L', 'Line'], ['[  ]', 'Brush smaller / bigger'], ['Esc', 'Deselect / leave the brush']]],
  ['View', [['Ctrl +', 'Zoom in'], ['Ctrl −', 'Zoom out'], ['Ctrl 0', 'Fit on screen'], ['Ctrl 1', 'Actual size (100%)'], ['Mouse wheel', 'Zoom at the mouse'], ['Shift + wheel', 'Scroll sideways'], ['Space + drag', 'Move around'], ['Ctrl ;', 'Show / hide guides'], ['Ctrl Alt ;', 'Clear all guides']]],
  ['Layers', [['Click', 'Select a layer'], ['Shift + click', 'Select every layer from the last one you clicked to this one'], ['Ctrl + click', 'Add or remove one layer'], ['Ctrl A', 'Select all'], ['Ctrl G', 'Group'], ['Ctrl Shift G', 'Ungroup'], ['Ctrl J / Ctrl D', 'Duplicate'], ['Ctrl C / X / V', 'Copy / cut / paste layers'], ['Ctrl ]  /  Ctrl [', 'Forward / backward'], ['Ctrl Shift ]  /  [', 'To front / to back'], ['Ctrl /', 'Lock / unlock'], ['Ctrl ,', 'Hide / show'], ['Del', 'Delete'], ['Arrows', 'Nudge 1px (Shift = 10px)']]],
  ['Design', [['Ctrl Z / Ctrl Y', 'Undo / redo'], ['Ctrl N', 'New design'], ['Ctrl O', 'Home (open a design)'], ['Ctrl S', 'Save (it also saves by itself)'], ['Ctrl E', 'Export'], ['Ctrl Tab', 'Next tab (desktop app)'], ['Ctrl W', 'Close tab (desktop app)'], ['F1 or ?', 'This list']]],
];
function shortcutsDialog() {
  dialog((b, close) => {
    b.append(h('h2', {}, 'Keyboard shortcuts'),
      h('div', { class: 'kbd-grid' }, SHORTCUTS.map(([t, list]) => h('div', { class: 'kbd-col' }, h('h3', {}, t),
        list.map(([k, d]) => h('div', { class: 'kbd-row' }, h('span', { class: 'kbd' }, k), h('span', {}, d)))))),
      h('div', { class: 'actions' }, btn('Close', close, 'primary')));
  });
}

function newDesignDialog() {
  dialog((b, close) => {
    let preset = 'portrait-4x5';
    const name = text('Untitled design', () => {});
    b.append(h('h2', {}, 'New design'), row('Name', name),
      row('Size', select(preset, Object.entries(PRESETS).map(([k, v]) => [k, v.label]), (v) => (preset = v))),
      h('div', { class: 'actions' }, btn('Cancel', close), btn('Create', async () => {
        await fetch('/api/designs/new', { method: 'POST', body: JSON.stringify({ name: name.value, preset }) });
        close();
        hideHome();
      }, 'primary')));
  });
}

async function openDialog() {
  const { designs, open } = await (await fetch('/api/designs')).json();
  dialog((b, close) => {
    const list = h('div', { class: 'designs' });
    for (const d of designs) {
      list.append(h('div', { class: 'd' }, h('span', {}, `${d.name}  `, h('small', { class: 'hint' }, `${d.width}×${d.height} · ${d.layers} layers · ${new Date(d.updatedAt).toLocaleString()}`)),
        d.id === open ? h('small', { class: 'hint' }, 'open') : btn('Open', async () => { await fetch('/api/designs/open', { method: 'POST', body: JSON.stringify({ id: d.id }) }); close(); }),
        d.id === open ? null : btn('🗑', async () => { if (await confirmBox('Delete design', `Delete "${d.name}"? This cannot be undone.`, 'Delete', true)) { await fetch('/api/designs/delete', { method: 'POST', body: JSON.stringify({ id: d.id }) }); dropTab(d.id); } openDialog(); })));
    }
    b.append(h('h2', {}, 'Open design'), list, h('div', { class: 'actions' }, btn('Close', close)));
  });
}

async function aiDialog() {
  const s = await (await fetch('/api/settings')).json();
  dialog((b, close) => {
    const prompt = h('textarea', { rows: 4, placeholder: 'e.g. a smiling Kenyan family in Christmas sweaters watching TV on a sofa, warm living room lights, photorealistic' });
    let provider = s.imageProvider, place = 'background', bgm = 'auto';
    const status = h('p', { class: 'note' });
    const go = btn('Generate', async () => {
      if (!prompt.value.trim()) return;
      go.disabled = true;
      status.textContent = 'Generating… this can take 10–60 seconds.';
      const args = { prompt: prompt.value.trim(), provider, name: prompt.value.trim().slice(0, 30) };
      if (place === 'background') Object.assign(args, { x: 0, y: 0, width: doc.width, height: doc.height, fit: 'cover', at: 'bottom' });
      else if (place === 'cutout') Object.assign(args, { removeBackground: bgm, fit: 'contain', width: Math.round(doc.width * 0.8), height: Math.round(doc.height * 0.6) });
      else Object.assign(args, { fit: 'contain', width: Math.round(doc.width * 0.6), height: Math.round(doc.height * 0.6) });
      if (provider === 'chatgpt') { args.cutout = place === 'cutout'; delete args.removeBackground; }
      const r = await callTool(provider === 'chatgpt' ? 'request_chatgpt_asset' : 'generate_image', provider === 'chatgpt' ? { ...args, description: args.prompt } : args);
      go.disabled = false;
      if (r) { status.textContent = 'Done.'; close(); toast('Image added'); } else status.textContent = 'Failed – see the message at the bottom.';
    }, 'primary');
    b.append(h('h2', {}, '✦ Generate an image'), prompt,
      row('Provider', select(provider, [['chatgpt', 'ChatGPT Assist (your account, you press Send)'], ['pollinations', 'Pollinations (free, no key)'], ['huggingface', 'Hugging Face (free token)'], ['openai', 'OpenAI gpt-image-1 (paid key)'], ['sdwebui', 'Local Stable Diffusion WebUI'], ['comfyui', 'Local ComfyUI']], (v) => (provider = v))),
      row('Use as', select(place, [['background', 'Full background (sent to back)'], ['cutout', 'Cut-out (remove background)'], ['free', 'Picture in the middle']], (v) => (place = v))),
      row('Cut-out method', select(bgm, [['auto', 'Auto'], ['simple', 'Simple (free, plain backgrounds)'], ['rembg', 'rembg (free, local Python)'], ['removebg', 'remove.bg (API key)']], (v) => (bgm = v))),
      h('p', { class: 'note' }, 'Tip: for cut-outs ask for "isolated on a plain white background". Add words as text layers, not in the prompt.'),
      status, h('div', { class: 'actions' }, btn('Cancel', close), go));
    setTimeout(() => prompt.focus(), 50);
  });
}

// ---------------- Claude link (web version) ----------------
// Claude connects to a small relay server as a "custom connector" (remote MCP). The relay passes
// each tool call to this page, which runs it on the open design. The link contains a long random
// code: anyone who has it can edit designs in this browser while the page is open and connected.
function claudeDialog() {
  if (!WEB) return;
  const R = WEB.relay;
  dialog((b, close) => {
    const box = h('div');
    const copy = (txt, what) => { navigator.clipboard.writeText(txt).then(() => toast(what + ' copied'), () => toast('Copy failed: select the text and press Ctrl+C', true)); };
    const draw = () => {
      const s = R.info();
      const label = { off: 'Off', connecting: 'Connecting…', connected: 'Connected: Claude can edit your designs', error: 'Not connected' }[s.state];
      const url = s.mcpUrl;
      box.replaceChildren(...[
        h('h2', {}, 'Connect Claude'),
        h('p', { class: 'msg' }, 'Let Claude design with you: it can add text, shapes and images, look at the poster and change it while you watch. Designs stay in this browser.'),
        row('Status', h('span', { class: 'claude-state ' + s.state }, label), btn(s.on ? 'Turn off' : 'Turn on', () => { R.enable(!s.on); draw(); }, s.on ? '' : 'primary')),
        s.error ? h('p', { class: 'note err' }, s.error) : null,
        s.lastCall ? h('p', { class: 'note' }, 'Last action from Claude: ' + s.lastCall) : null,
        h('h3', {}, '1. Your connector link'),
        url ? h('div', { class: 'linkrow' }, (() => { const i = h('input', { type: 'text', readonly: 'readonly', value: url }); i.onclick = () => i.select(); return i; })(), btn('Copy', () => copy(url, 'Link'), 'primary'))
          : h('p', { class: 'note err' }, 'No relay server is set yet (see "Relay server" below).'),
        h('p', { class: 'note' }, 'Keep this link private, like a password. ', h('a', { href: '#', onclick: async (e) => { e.preventDefault(); if (await confirmBox('Make a new link', 'The old link will stop working. You will need to add the new one in Claude again.', 'Make new link')) { R.newLink(); } claudeDialog(); } }, 'Make a new link'), ' if you shared it by mistake.'),
        h('h3', {}, '2. Add it to Claude'),
        h('ol', { class: 'steps' },
          h('li', {}, 'In Claude (claude.ai or the Claude app) open ', h('b', {}, 'Settings → Connectors'), ' and click ', h('b', {}, 'Add custom connector'), '.'),
          h('li', {}, 'Name it ', h('b', {}, 'Design Studio'), ', paste the link, and click ', h('b', {}, 'Add'), '.'),
          h('li', {}, 'In a chat, turn the connector on (the tools menu) and ask: ', h('i', {}, '"Design a poster for my WiFi packages in Design Studio"'), '.')),
        h('p', { class: 'note' }, 'Claude Code: ', h('code', { class: 'cmd' }, url ? `claude mcp add --transport http design-studio ${url}` : '…'), url ? ' ' : '', url ? btn('Copy', () => copy(`claude mcp add --transport http design-studio ${url}`, 'Command')) : null),
        h('p', { class: 'note' }, 'Keep this tab open while Claude works. Claude cannot see your other tabs, files or passwords: only the design open here.'),
        h('details', {}, h('summary', {}, 'Relay server'),
          row('Address', text(s.server, (x) => { R.setServer(x); draw(); }, { placeholder: 'https://design-studio-relay.<you>.workers.dev' })),
          h('p', { class: 'note' }, 'The relay passes messages between Claude and this page. Anyone can run their own for free: see relay/README.md in the project.')),
        h('div', { class: 'actions' }, btn('Done', close, 'primary'))].filter(Boolean));
    };
    draw();
    const off = R.onChange(() => { if ($('#dlg').open && box.isConnected) draw(); });
    $('#dlg').addEventListener('close', off, { once: true });
    b.append(box);
  });
}
if (WEB) {
  const cb = $('#claudeBtn');
  cb.hidden = false;
  const paint = (s) => { cb.classList.toggle('live', s.state === 'connected'); cb.title = s.state === 'connected' ? 'Claude is connected' : 'Connect Claude (MCP)'; };
  paint(WEB.relay.info());
  WEB.relay.onChange(paint);
}

async function settingsDialog() {
  const s = await (await fetch('/api/settings')).json();
  dialog((b, close) => {
    const v = { ...s };
    const f = (key, label, ph = '') => row(label, text(s[key], (x) => (v[key] = x), { placeholder: ph }));
    b.append(h('h2', {}, 'Settings'),
      row('Default AI provider', select(s.imageProvider, [['chatgpt', 'ChatGPT Assist (your ChatGPT, by hand)'], ['pollinations', 'Pollinations (free, no key)'], ['huggingface', 'Hugging Face (free token)'], ['openai', 'OpenAI (paid key)'], ['sdwebui', 'Local SD WebUI'], ['comfyui', 'Local ComfyUI']], (x) => (v.imageProvider = x))),
      row('Background removal', select(s.bgRemoval, [['auto', 'Auto'], ['simple', 'Simple (built in)'], ['rembg', 'rembg (Python)'], ['removebg', 'remove.bg']], (x) => (v.bgRemoval = x))),
      WEB ? h('p', { class: 'note' }, 'Keys are saved only in this browser on this computer. Leave a field as it is to keep the saved key.')
        : h('p', { class: 'note' }, 'Keys are saved only on this computer in ', h('code', {}, s.dataDir + '\\settings.json'), '. Leave a field as it is to keep the saved key.'),
      f('openaiApiKey', 'OpenAI API key', 'sk-… (paid per image)'), f('openaiModel', 'OpenAI model'), row('OpenAI quality', select(s.openaiQuality, ['low', 'medium', 'high'], (x) => (v.openaiQuality = x))),
      f('hfToken', 'Hugging Face token', 'hf_…'), f('hfModel', 'HF model'),
      f('pollinationsToken', 'Pollinations token', 'optional'), f('pollinationsModel', 'Pollinations model'),
      f('removeBgApiKey', 'remove.bg API key', 'optional'),
      h('h3', { style: 'margin-top:14px' }, 'ChatGPT Assist'),
      f('incomingFolder', 'Watch folder', 'e.g. C:\\Users\\you\\Downloads'),
      row('Watch it', check(s.watchIncoming === 'true', (x) => (v.watchIncoming = String(x))), h('span', { class: 'hint' }, 'new images saved there go to the Incoming tray')),
      row('Auto-place', check(s.autoPlaceIncoming === 'true', (x) => (v.autoPlaceIncoming = String(x))), h('span', { class: 'hint' }, 'fill the waiting ChatGPT box automatically')),
      row('Trim borders', check(s.trimIncoming === 'true', (x) => (v.trimIncoming = String(x))), h('span', { class: 'hint' }, 'crop empty edges on import')),
      window.studioApp ? row('ChatGPT login', btn('Sign out / clear ChatGPT session', async () => { if (await confirmBox('Sign out of ChatGPT', 'Sign out of ChatGPT in this app and delete its saved cookies?', 'Sign out', true)) { await window.studioApp.clearChatGPT(); gptView && gptView.reload(); toast('ChatGPT session cleared'); } else settingsDialog(); })) : '',
      h('h3', { style: 'margin-top:14px' }, 'Local Stable Diffusion'),
      f('sdWebuiUrl', 'SD WebUI URL'), f('comfyUrl', 'ComfyUI URL'), f('comfyCheckpoint', 'ComfyUI checkpoint', 'e.g. sd_xl_base_1.0.safetensors'),
      h('p', { class: 'note' }, 'Free keys: ', h('a', { href: 'https://huggingface.co/settings/tokens', target: '_blank' }, 'Hugging Face'), ' · ', h('a', { href: 'https://enter.pollinations.ai', target: '_blank' }, 'Pollinations'), ' · ', h('a', { href: 'https://www.remove.bg/api', target: '_blank' }, 'remove.bg'), '. OpenAI keys: ', h('a', { href: 'https://platform.openai.com/api-keys', target: '_blank' }, 'platform.openai.com'), ' (paid).'),
      h('div', { class: 'actions' }, btn('Cancel', close), btn('Save', async () => {
        await fetch('/api/settings', { method: 'POST', body: JSON.stringify(v) });
        close();
        toast('Settings saved');
      }, 'primary')));
  });
}

function exportDialog() {
  dialog((b, close) => {
    let format = 'png', scale = 1, quality = 0.92;
    b.append(h('h2', {}, 'Export'),
      row('Format', select(format, [['png', 'PNG (best quality)'], ['jpg', 'JPG (smaller file)']], (x) => (format = x))),
      row('Size', select('1', [['1', `Actual size (${doc.width}×${doc.height})`], ['2', `Double (${doc.width * 2}×${doc.height * 2})`], ['0.5', 'Half']], (x) => (scale = Number(x)))),
      row('JPG quality', ...slider(quality, 0.5, 1, 0.01, (x) => (quality = x), (x) => Math.round(x * 100) + '%')),
      h('div', { class: 'actions' },
        WEB ? null : btn('Save to Design Studio folder', async () => { const r = await callTool('export', { format, scale, quality }); if (r) toast(r, false, 8000); close(); }),
        btn('Download', () => { downloadImage(format, scale, quality); close(); }, 'primary')));
  });
}
function downloadImage(format, scale, quality) {
  canvas.discardActiveObject();
  const prev = showMargins; showMargins = false; guides = [];
  canvas.renderAll();
  const url = canvas.toDataURL({ format: format === 'jpg' ? 'jpeg' : 'png', quality, multiplier: scale / zoom });
  showMargins = prev;
  canvas.requestRenderAll();
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(doc.name || 'design').replace(/[<>:"/\\|?*]+/g, '-')}.${format}`;
  a.click();
}

// ---------------- toolbar & keyboard ----------------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !doc) return;
  if (b.dataset.tool) return setTool(b.dataset.tool);
  if (b.dataset.add) { setTool('select'); return b.dataset.add === 'text' ? addText() : addShape(b.dataset.add); }
  switch (b.dataset.act) {
    case 'home': return showHome();
    case 'new': return newDesignDialog();
    case 'open': return openDialog();
    case 'dup-design': return fetch('/api/designs/duplicate', { method: 'POST' });
    case 'upload': return pickFile((a) => addImageAsset(a));
    case 'ai': return aiDialog();
    case 'undo': return ws.send(JSON.stringify({ type: 'undo' }));
    case 'redo': return ws.send(JSON.stringify({ type: 'redo' }));
    case 'zoom-in': return setZoom(zoom * 1.25);
    case 'zoom-out': return setZoom(zoom / 1.25);
    case 'zoom-fit': return fitZoom();
    case 'guides': return toggleGuides();
    case 'clear-guides': return clearGuides();
    case 'delete-design': return deleteDesign();
    case 'margins': showMargins = !showMargins; b.classList.toggle('on', showMargins); return canvas.requestRenderAll();
    case 'settings': return settingsDialog();
    case 'claude': return claudeDialog();
    case 'export': return exportDialog();
    case 'chatgpt': return toggleChatgpt();
    case 'gpt-browser': return browserRoute();
    case 'gpt-capture': return captureLatest();
    case 'gpt-reload': return gptView && gptView.reload();
    case 'gpt-tip-hide': localStorage.setItem('cdsGptTip2', 'hidden'); $('#gptTip').hidden = true; return;
    case 'tool-select': return setTool('select');
    case 'group': return groupSelected();
    case 'ungroup': return ungroupSelected();
    case 'delete-sel': return deleteSelected();
    case 'crop-apply': return endCrop(true);
    case 'crop-cancel': return endCrop(false);
  }
});

document.addEventListener('keydown', (e) => {
  const inField = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || (canvas.getActiveObject() && canvas.getActiveObject().isEditing);
  if ($('#dlg').open) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); return newDesignDialog(); }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); return showHome(); }
  if (homeVisible()) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (crop) {
    if (e.key === 'Enter') endCrop(true);
    if (e.key === 'Escape') endCrop(false);
    return;
  }
  if (ctrl && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); ws.send(JSON.stringify({ type: e.shiftKey ? 'redo' : 'undo' })); return; }
  if (ctrl && e.key.toLowerCase() === 'y' && !inField) { e.preventDefault(); ws.send(JSON.stringify({ type: 'redo' })); return; }
  if (ctrl && e.key === '0') { e.preventDefault(); fitZoom(); return; }
  if (ctrl && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd')) { e.preventDefault(); return setZoom(zoom * 1.25); }
  if (ctrl && (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract')) { e.preventDefault(); return setZoom(zoom / 1.25); }
  if (ctrl && e.key === '1') { e.preventDefault(); return setZoom(1); }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); return toast('Saved. Design Studio also saves by itself as you work.'); }
  if (ctrl && e.key.toLowerCase() === 'e') { e.preventDefault(); return exportDialog(); }
  if (ctrl && e.key === 'Tab' && tabs.length > 1) { e.preventDefault(); const i = tabs.findIndex((t) => t.id === doc.id); return switchTo(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id); }
  if (ctrl && e.key.toLowerCase() === 'w' && window.studioApp) { e.preventDefault(); return closeTab(doc.id); }
  if (e.key === 'F1' || (e.key === '?' && !inField)) { e.preventDefault(); return shortcutsDialog(); }
  if (inField) return;
  if (ctrl && (e.key.toLowerCase() === 'd' || e.key.toLowerCase() === 'j')) { e.preventDefault(); duplicateSelected(); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); return selectLayers(doc.layers.map((l) => l.id)); }
  if (ctrl && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
    e.preventDefault();
    const up = e.code === 'BracketRight', to = e.shiftKey ? (up ? 'top' : 'bottom') : (up ? 'up' : 'down');
    const ids = selectedIds();
    const ordered = doc.layers.filter((l) => ids.includes(l.id)).map((l) => l.id);
    // move in an order that keeps the selected layers in the same order as before
    if (to === 'up' || to === 'bottom') ordered.reverse();
    commit(ordered.map((id) => ({ op: 'move', id, to })));
    return;
  }
  if (ctrl && e.key === '/') { e.preventDefault(); const ids = selectedIds(); if (!ids.length) return; const lock = !ids.every((id) => layerById(id)?.locked); canvas.discardActiveObject(); commit(ids.map((id) => ({ op: 'update', id, props: { locked: lock } }))); return toast(lock ? 'Locked. Click the padlock in Layers to unlock.' : 'Unlocked.'); }
  if (ctrl && e.key === ',') { e.preventDefault(); const ids = selectedIds(); if (!ids.length) return; const hide = ids.some((id) => layerById(id)?.visible !== false); commit(ids.map((id) => ({ op: 'update', id, props: { visible: !hide } }))); return; }
  if (ctrl && e.altKey && (e.key === ';' || e.code === 'Semicolon')) { e.preventDefault(); return clearGuides(); }
  if (ctrl && e.key === ';') { e.preventDefault(); return toggleGuides(); }
  if (ctrl && e.key.toLowerCase() === 'g') { e.preventDefault(); return e.shiftKey ? ungroupSelected() : groupSelected(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === 'Escape') { canvas.discardActiveObject(); canvas.requestRenderAll(); onSelect(); return; }
  if (tool === 'brush' && (e.key === 'Escape' || e.key === 'Enter')) return setTool('select');
  if (!ctrl && e.key.toLowerCase() === 'v') return setTool('select');
  if (!ctrl && e.key.toLowerCase() === 'b') return setTool('brush');
  if (!ctrl && e.key === '[' && tool === 'brush') { $('#brSize').value = Math.max(1, +$('#brSize').value - 4); return updateBrush(); }
  if (!ctrl && e.key === ']' && tool === 'brush') { $('#brSize').value = Math.min(200, +$('#brSize').value + 4); return updateBrush(); }
  if (!ctrl && e.key.toLowerCase() === 't') return addText();
  if (!ctrl && e.key.toLowerCase() === 'r') return addShape('rect');
  if (!ctrl && e.key.toLowerCase() === 'o') return addShape('ellipse');
  if (!ctrl && e.key.toLowerCase() === 'l') return addShape('line');
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key]) {
    e.preventDefault();
    const [dx, dy] = arrows[e.key].map((v) => v * (e.shiftKey ? 10 : 1));
    const ops = selectedIds().map((id) => { const l = layerById(id); return l && !l.locked ? { op: 'update', id, props: { x: l.x + dx, y: l.y + dy } } : null; }).filter(Boolean);
    if (ops.length) commit(ops, 'nudge' + selectedIds().join());
  }
});

$('#stage').addEventListener('wheel', (e) => {
  if (e.shiftKey) return; // Shift + wheel scrolls sideways; the scrollbars and Space + drag also move around
  e.preventDefault();
  const r = $('#stage').getBoundingClientRect();
  const step = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.0016)); // wheel and touchpad pinch
  setZoom(zoom * step, { x: e.clientX - r.left, y: e.clientY - r.top });
}, { passive: false });

// Hold Space (or use the middle mouse button) and drag to move around the artboard
let spaceDown = false, panning = null;
const inTextField = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || (canvas.getActiveObject() && canvas.getActiveObject().isEditing);
function setPanMode(on) {
  canvas.skipTargetFind = on;
  canvas.selection = !on;
  canvas.defaultCursor = on ? 'grab' : 'default';
  canvas.setCursor(canvas.defaultCursor);
  $('#stage').classList.toggle('pan', on);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !spaceDown && !inTextField() && !$('#dlg').open && !homeVisible()) { spaceDown = true; setPanMode(true); e.preventDefault(); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space' && spaceDown) { spaceDown = false; if (!panning) setPanMode(false); } });
$('#stage').addEventListener('pointerdown', (e) => {
  if (!(spaceDown || e.button === 1)) return;
  e.preventDefault();
  const st = $('#stage');
  panning = { x: e.clientX, y: e.clientY, sl: st.scrollLeft, stp: st.scrollTop };
  if (e.button === 1) setPanMode(true);
  canvas.setCursor('grabbing');
}, true);
window.addEventListener('pointermove', (e) => {
  if (!panning) return;
  const st = $('#stage');
  st.scrollLeft = panning.sl - (e.clientX - panning.x);
  st.scrollTop = panning.stp - (e.clientY - panning.y);
});
window.addEventListener('pointerup', () => { if (!panning) return; panning = null; if (!spaceDown) setPanMode(false); else canvas.setCursor('grab'); });

// drag & drop and paste images
const stage = $('#stage');
stage.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); stage.classList.add('dragover'); } });
stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
stage.addEventListener('drop', async (e) => {
  stage.classList.remove('dragover');
  const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  const r = canvas.upperCanvasEl.getBoundingClientRect();
  const at = { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  try {
    if (await sendToPlaceholder(file, 'drop')) return;
    addImageAsset(await uploadFile(file), at.x > 0 && at.y > 0 && at.x < doc.width && at.y < doc.height ? at : null);
  } catch (err) { toast(err.message, true); }
});
const CLIP_TYPE = 'application/x-design-studio-layers';
let layerClip = null; // fallback when the clipboard can't hold our data
function copyLayers(e, cut) {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName) || homeVisible() || $('#dlg').open) return;
  const o = canvas.getActiveObject();
  if (o && o.isEditing) return;
  const ids = selectedIds();
  if (!ids.length || !doc) return;
  const layers = doc.layers.filter((l) => ids.includes(l.id)).map((l) => JSON.parse(JSON.stringify(l)));
  const data = JSON.stringify({ from: doc.id, layers });
  layerClip = data;
  e.preventDefault();
  e.clipboardData.setData(CLIP_TYPE, data);
  e.clipboardData.setData('text/plain', layers.map((l) => l.text || l.name).join('\n'));
  if (cut) deleteSelected();
  toast(`${cut ? 'Cut' : 'Copied'} ${layers.length} layer${layers.length > 1 ? 's' : ''}.`);
}
document.addEventListener('copy', (e) => copyLayers(e, false));
document.addEventListener('cut', (e) => copyLayers(e, true));
function pasteLayers(data) {
  let parsed;
  try { parsed = JSON.parse(data); } catch { return false; }
  if (!parsed || !Array.isArray(parsed.layers) || !doc) return false;
  const same = parsed.from === doc.id;
  const ops = parsed.layers.map((l) => ({ op: 'add', layer: { ...l, id: undefined, group: null, x: (l.x || 0) + (same ? 20 : 0), y: (l.y || 0) + (same ? 20 : 0) } }));
  commit(ops);
  setTimeout(() => selectLayers(ops.map((o) => o.layer.id)), 150);
  return true;
}

document.addEventListener('paste', async (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (homeVisible() || $('#dlg').open) return;
  const ours = e.clipboardData?.getData(CLIP_TYPE);
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (!item && (ours || layerClip)) { e.preventDefault(); pasteLayers(ours || layerClip); return; }
  if (!item) return;
  e.preventDefault();
  try {
    const file = item.getAsFile();
    if (await sendToPlaceholder(file, 'paste')) return;
    addImageAsset(await uploadFile(file));
  } catch (err) { toast(err.message, true); }
});

connect();


// ---------------- ChatGPT Assist ----------------
// The user's own ChatGPT, used by hand. Claude (or the AI dialog) writes the prompt and adds a
// dashed placeholder. The image comes back via the desktop app's ChatGPT panel, the watched
// Downloads folder, or paste/drop, and fills the placeholder.
let incomingItems = [];
let incomingFolder = '';
let gptView = null;
const IS_APP = !!window.studioApp;
const placeholders = () => (doc ? doc.layers.filter((l) => l.placeholder) : []);

function renderRequests() {
  const box = $('#requests');
  const list = placeholders();
  box.innerHTML = '';
  if (!list.length) return;
  box.append(h('h3', { style: 'margin-top:16px' }, 'ChatGPT requests'));
  for (const l of list) {
    box.append(h('div', { class: 'req' },
      h('b', {}, l.name.replace(/^⏳ ChatGPT: /, '')),
      h('div', { class: 'p', title: l.placeholder.prompt }, l.placeholder.prompt),
      h('div', { class: 'btns' },
        IS_APP ? btn('Put in ChatGPT', () => sendPromptToPanel(l.placeholder.prompt), 'primary') : btn('Copy & open ChatGPT', () => copyAndOpen(l.placeholder.prompt), 'primary'),
        btn('Copy', () => navigator.clipboard.writeText(l.placeholder.prompt).then(() => toast('Prompt copied')))),
      h('div', { class: 'btns', style: 'margin-top:4px' },
        btn('Choose file…', () => pickRaw((file) => sendToPlaceholder(file, 'upload', l.id))),
        btn('Cancel', () => commit([{ op: 'delete', id: l.id }])))));
  }
  box.append(h('p', { class: 'hint' }, IS_APP ? 'Press Send in the ChatGPT panel. New images are captured automatically.' : `Save the image from ChatGPT${incomingFolder ? ' (to ' + incomingFolder + ')' : ''}, or copy it and press Ctrl+V here.`));
}

function renderIncoming() {
  const box = $('#incoming');
  box.innerHTML = '';
  if (!incomingItems.length) return;
  const tray = h('div', { class: 'tray' });
  for (const it of incomingItems.slice(0, 12)) {
    const el = h('div', { class: 'it', title: `${it.name} · ${it.width}×${it.height} · ${it.source}${it.placedIn ? ' · placed' : ''}\nClick to place` },
      h('img', { src: assetSrc(it.url), loading: 'lazy' }), h('span', { class: 'tag' }, it.placedIn ? '✓ placed' : it.source),
      btn('×', async (e) => { e.stopPropagation(); await fetch('/api/incoming/remove', { method: 'POST', body: JSON.stringify({ url: it.url }) }); }, 'x'));
    el.onclick = async () => {
      const sel = selectedIds().map(layerById).find((l) => l && l.placeholder);
      const r = await (await fetch('/api/incoming/place', { method: 'POST', body: JSON.stringify(sel ? { source: it.url, layerId: sel.id } : { source: it.url }) })).json();
      const msg = (r.content || []).map((c) => c.text).join(' ');
      toast(msg, !!r.isError);
    };
    tray.append(el);
  }
  box.append(h('h3', { style: 'margin-top:16px' }, 'Incoming'), tray,
    h('p', { class: 'hint' }, 'Click an image to place it (into the selected ChatGPT box if one is selected).'));
}

function pickRaw(cb) {
  const inp = $('#fileInput');
  inp.value = '';
  inp.onchange = () => inp.files[0] && cb(inp.files[0]);
  inp.click();
}

// Paste / drop / choose: goes into the selected placeholder, else the oldest waiting one.
async function sendToPlaceholder(file, source, layerId) {
  const target = layerId || selectedIds().map(layerById).find((l) => l && l.placeholder)?.id || placeholders()[0]?.id;
  if (!target) return false;
  toast('Placing image…', false, 0);
  const res = await fetch(`/api/incoming/add?source=${source}&layerId=${encodeURIComponent(target)}&name=${encodeURIComponent((file.name || 'chatgpt').replace(/\.[^.]+$/, ''))}`, { method: 'POST', body: file });
  const j = await res.json();
  if (!res.ok) { toast(j.error || 'Could not place image', true); return true; }
  toast('Image placed' + (j.notes && j.notes.length ? ` (${j.notes.join(', ')})` : ''));
  return true;
}

async function copyAndOpen(prompt) {
  try { await navigator.clipboard.writeText(prompt); } catch { /* ignore */ }
  window.open('https://chatgpt.com/', '_blank', 'noopener');
  toast('Prompt copied – paste it in ChatGPT (Ctrl+V) and press Send. Then save the image or paste it here.', false, 7000);
}

// ---------- ChatGPT in the user's own default browser (with the helper extension) ----------
async function browserInfo() {
  return (await fetch('/api/browser/info')).json();
}

async function browserRoute() {
  const info = await browserInfo();
  if (info.helperConnected) return openChatgptInBrowser(info);
  browserSetupDialog(info);
}

async function openChatgptInBrowser(info) {
  const p = placeholders()[0];
  if (p) { try { await navigator.clipboard.writeText(p.placeholder.prompt); } catch { /* ignore */ } }
  if (IS_APP) await fetch('/api/browser/open', { method: 'POST', body: JSON.stringify({ what: 'chatgpt' }) });
  else window.open('https://chatgpt.com/', '_blank', 'noopener');
  toast(p ? `ChatGPT opened in ${info.browser.name}. The helper types the prompt in, you press Send, and the picture comes back here.`
    : `ChatGPT opened in ${info.browser.name}. When Claude asks for a picture, the helper types the prompt in for you.`, false, 9000);
}

function browserSetupDialog(info) {
  const b = info.browser;
  const extUrl = b.extensionsUrl || 'chrome://extensions';
  dialog((body, close) => {
    const status = h('p', { class: 'note', style: 'font-weight:600' }, '⏳ Waiting for the helper to connect…');
    const timer = setInterval(async () => {
      const i = await browserInfo().catch(() => null);
      if (i && i.helperConnected) { status.textContent = '✓ Helper connected! ChatGPT in your browser now works with Design Studio.'; status.style.color = '#7ee2a8'; }
    }, 2000);
    $('#dlg').addEventListener('close', () => clearInterval(timer), { once: true });
    const step = (n, title, ...rest) => h('div', { style: 'display:flex;gap:12px;margin:12px 0' },
      h('b', { style: 'flex:none;width:26px;height:26px;border-radius:50%;background:#378ef0;color:#fff;display:grid;place-items:center' }, String(n)),
      h('div', { style: 'flex:1' }, h('div', { style: 'font-weight:600' }, title), ...rest));
    const path = h('code', { style: 'display:block;margin:6px 0;word-break:break-all' }, info.extensionPath);
    body.append(...[
      h('h2', {}, 'Use ChatGPT in your own browser'),
      h('p', { class: 'note' }, 'Google blocks its sign-in inside apps, but it works in your normal browser. Add the small Design Studio helper to ',
        h('b', {}, b.name), ' once: it types Claude\'s prompt into ChatGPT for you (you press Send) and sends the pictures back into your design.'),
      b.supported ? null : h('p', { class: 'note', style: 'color:#ffb48a' }, `${b.name} can't run the helper. Use Chrome, Edge, Brave or Opera for ChatGPT (you don't have to make it your default).`),
      step(1, 'Open the extensions page',
        h('div', { class: 'hint' }, 'or type ', h('code', {}, extUrl), ' in the address bar'),
        b.exe && b.extensionsUrl ? btn(`Open it in ${b.name}`, () => fetch('/api/browser/open', { method: 'POST', body: JSON.stringify({ what: 'extensions' }) })) : null),
      step(2, 'Turn on "Developer mode"', h('div', { class: 'hint' }, 'a switch on that page (left side in Edge, top right in Chrome)')),
      step(3, 'Click "Load unpacked" and choose this folder', path,
        btn('Copy folder path', () => navigator.clipboard.writeText(info.extensionPath).then(() => toast('Folder path copied: paste it in the folder box'))),
        ' ', btn('Show folder', () => fetch('/api/browser/open', { method: 'POST', body: JSON.stringify({ what: 'extension-folder' }) }))),
      step(4, 'Open ChatGPT and sign in (Google works)',
        h('div', { class: 'hint' }, 'a small "◆ Design Studio" box appears in the corner when it is connected'),
        btn('Open ChatGPT in my browser', () => openChatgptInBrowser(info), 'primary')),
      status,
      h('div', { class: 'actions' }, btn('Close', close))].filter(Boolean));
  });
}

function onChatgptRequest(msg) {
  if (IS_APP) sendPromptToPanel(msg.prompt);
  else toast('Claude wrote a ChatGPT prompt – see "ChatGPT requests" on the left.', false, 6000);
}

// ---------- built-in ChatGPT panel (desktop app only) ----------
const CAPTURE_JS = `(() => {
  if (window.__cdsCap) return 'already';
  window.__cdsCap = true;
  window.__cdsArmed = window.__cdsArmed || 0;
  const first = new Map(), sent = new Set();
  const blurred = (el) => { for (let n = el, i = 0; n && i < 4; n = n.parentElement, i++) { const f = getComputedStyle(n).filter; if (f && f !== 'none' && f.includes('blur')) return true; } return false; };
  document.querySelectorAll('img').forEach((i) => sent.add(i.currentSrc || i.src));
  setInterval(() => {
    if (!window.__cdsArmed || Date.now() - window.__cdsArmed > 15 * 60 * 1000) return;
    document.querySelectorAll('main img').forEach((img) => {
      const src = img.currentSrc || img.src;
      if (!src || sent.has(src) || !/^(blob:|https:)/.test(src)) return;
      if (!/generated image/i.test(img.alt || '') && !src.startsWith('blob:')) return;
      if (!img.complete || img.naturalWidth < 512 || img.naturalHeight < 512 || blurred(img)) return;
      const t = first.get(src);
      if (!t) { first.set(src, Date.now()); return; }
      if (t < window.__cdsArmed) { sent.add(src); return; }
      if (Date.now() - t > 4000) { sent.add(src); console.log('__CDS_IMAGE__' + src); }
    });
  }, 1500);
  return 'installed';
})()`;
const LATEST_JS = `(() => { const imgs = [...document.querySelectorAll('main img')].filter((i) => i.complete && i.naturalWidth >= 512 && /^(blob:|https:)/.test(i.currentSrc || i.src) && (/generated image/i.test(i.alt || '') || (i.currentSrc || i.src).startsWith('blob:'))); const i = imgs[imgs.length - 1]; return i ? (i.currentSrc || i.src) : null; })()`;
// Read an image out of the ChatGPT page as a data URL (works for blob: and https: addresses)
const grabJs = (src) => `(async () => {
  const src = ${JSON.stringify(src)};
  try {
    const b = await (await fetch(src, { credentials: 'include' })).blob();
    return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  } catch (e) {
    const img = [...document.images].find((i) => (i.currentSrc || i.src) === src);
    if (!img) throw e;
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    return cv.toDataURL('image/png');
  }
})()`;
async function grabFromPanel(src) {
  toast('Capturing image from ChatGPT…', false, 0);
  try {
    const dataUrl = await gptView.executeJavaScript(grabJs(src));
    const blob = await (await fetch(dataUrl)).blob();
    const target = placeholders()[0]?.id;
    const res = await fetch(`/api/incoming/add?source=chatgpt-panel&name=chatgpt${target ? '&layerId=' + encodeURIComponent(target) : ''}`, { method: 'POST', body: blob });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || res.statusText);
    toast(j.placed ? 'Image captured from ChatGPT and placed' : 'Image captured – it is in Incoming');
  } catch (e) {
    toast('Capture failed: ' + (e.message || e), true, 8000);
  }
}
const fillJs = (t) => `(() => {
  const el = document.querySelector('div.ProseMirror[contenteditable="true"]') || document.querySelector('#prompt-textarea') || document.querySelector('[contenteditable="true"][aria-label]') || document.querySelector('div[contenteditable="true"]') || document.querySelector('textarea');
  if (!el) return 'no-box';
  el.focus();
  if (el.tagName === 'TEXTAREA') {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(t)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    document.execCommand('selectAll', false);
    document.execCommand('insertText', false, ${JSON.stringify(t)});
  }
  window.__cdsArmed = Date.now();
  return 'ok';
})()`;

function ensureGptView() {
  if (gptView) return gptView;
  gptView = document.createElement('webview');
  gptView.setAttribute('src', 'https://chatgpt.com/');
  gptView.setAttribute('partition', 'persist:chatgpt');
  gptView.setAttribute('allowpopups', '');
  gptView.addEventListener('dom-ready', () => gptView.executeJavaScript(CAPTURE_JS).catch(() => {}));
  gptView.addEventListener('did-navigate-in-page', () => gptView.executeJavaScript(CAPTURE_JS).catch(() => {}));
  gptView.addEventListener('console-message', (e) => {
    if (e.message && e.message.startsWith('__CDS_IMAGE__')) {
      grabFromPanel(e.message.slice('__CDS_IMAGE__'.length));
    }
  });
  $('#gptHost').append(gptView);
  return gptView;
}

function toggleChatgpt(force) {
  if (!IS_APP) return browserRoute();
  const panel = $('#gptPanel');
  const show = force ?? panel.hidden;
  panel.hidden = !show;
  $('#gptBtn').classList.toggle('on', show);
  if (show) ensureGptView();
  setTimeout(() => doc && fitZoom(), 50);
}

async function sendPromptToPanel(prompt) {
  toggleChatgpt(true);
  const v = ensureGptView();
  for (let i = 0; i < 40; i++) {
    try {
      const r = await v.executeJavaScript(fillJs(prompt));
      if (r === 'ok') { toast('Prompt is in ChatGPT – check it and press Send. The image will be captured automatically.', false, 7000); return; }
    } catch { /* page still loading */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  await navigator.clipboard.writeText(prompt).catch(() => {});
  toast('Could not find ChatGPT\'s message box (are you signed in?). The prompt is copied – paste it with Ctrl+V.', true, 8000);
}

async function captureLatest() {
  if (!gptView) return;
  const src = await gptView.executeJavaScript(LATEST_JS).catch(() => null);
  if (!src) return toast('No finished image found in this chat yet.', true);
  grabFromPanel(src);
}

if (localStorage.getItem('cdsGptTip2') === 'hidden') $('#gptTip').hidden = true;
if (IS_APP) {
  window.studioApp.onCaptured?.((info) => toast(info.ok ? 'Image captured from ChatGPT' + (info.placed ? ' and placed' : ' – it is in Incoming') : 'Capture failed: ' + info.error, !info.ok, 5000));
} else {
  $('#gptBtn').title = 'Open ChatGPT in your browser (the desktop app has a built-in panel)';
}


// ---------- home screen (recent designs, quick sizes) ----------
let homeOpenedAt = 0;
const homeVisible = () => !$('#home').hidden || document.documentElement.classList.contains('boot-home');
function showHome() {
  $('#home').hidden = false;
  homeOpenedAt = Date.now();
  renderHome();
}
function hideHome() {
  $('#home').hidden = true;
  document.documentElement.classList.remove('boot-home');
  setTimeout(() => doc && fitZoom(), 30);
}
// Leave the home screen by itself when Claude starts or opens a design.
let homeDocId = null;
// ---------------- tabs for open designs ----------------
const TABS_KEY = 'ds.tabs';
let tabs = [];
try { tabs = JSON.parse(localStorage.getItem(TABS_KEY) || '[]').filter((t) => t && t.id); } catch {}
let tabsSig = '';
const saveTabs = () => localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
function tabsOnDoc(msg) {
  const d = msg.doc;
  let t = tabs.find((x) => x.id === d.id);
  if (!t && msg.origin === 'delete') return renderTabs(d.id); // switched because a design was deleted: don't add a tab
  if (!t) { t = { id: d.id, name: d.name }; tabs.push(t); saveTabs(); }
  else if (t.name !== d.name) { t.name = d.name; saveTabs(); }
  renderTabs(d.id);
}
function renderTabs(activeId = doc && doc.id) {
  const sig = JSON.stringify([activeId, tabs]);
  if (sig === tabsSig) return;
  tabsSig = sig;
  const bar = $('#tabs');
  bar.innerHTML = '';
  for (const t of tabs) {
    const x = h('button', { class: 'tx', title: 'Close tab', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } });
    x.innerHTML = svgIcon('<path d="M6 6l12 12M18 6L6 18"/>');
    const tab = h('div', { class: 'tab' + (t.id === activeId ? ' on' : ''), title: t.name, onclick: () => switchTo(t.id), onauxclick: (e) => { if (e.button === 1) closeTab(t.id); } },
      h('span', { class: 'tn' }, t.name), x);
    bar.append(tab);
  }
  bar.append(h('button', { class: 'tadd', title: 'New design (Ctrl+N)', onclick: () => newDesignDialog() }, '+'));
  bar.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function switchTo(id) {
  if (doc && id === doc.id) { if (homeVisible()) hideHome(); return; }
  const r = await fetch('/api/designs/open', { method: 'POST', body: JSON.stringify({ id }) });
  if (!r.ok) { dropTab(id); return toast('That design is gone (it may have been deleted).', true); }
  hideHome();
}
function dropTab(id) { tabs = tabs.filter((t) => t.id !== id); saveTabs(); tabsSig = ''; renderTabs(); }
function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  tabs.splice(i, 1); saveTabs(); tabsSig = '';
  if (doc && id === doc.id) {
    const next = tabs[i] || tabs[i - 1];
    if (next) switchTo(next.id); else showHome();
  }
  renderTabs();
}
async function deleteDesign() {
  if (!doc) return;
  const { id, name } = doc;
  if (!(await confirmBox('Delete design', `Delete "${name}"?\n\nIt is removed from Design Studio and cannot be undone. Pictures you exported are kept.`, 'Delete', true))) return;
  const i = tabs.findIndex((t) => t.id === id);
  const next = tabs.filter((t) => t.id !== id)[Math.max(0, i - 0)] || tabs.filter((t) => t.id !== id).slice(-1)[0];
  const r = await fetch('/api/designs/delete', { method: 'POST', body: JSON.stringify({ id }) });
  if (!r.ok) return toast('Could not delete this design.', true);
  dropTab(id);
  toast(`Deleted "${name}".`);
  if (next) switchTo(next.id); else showHome();
}

// ---------------- rulers & guides ----------------
let guidesOn = true;
const guideLayer = $('#guideLayer');
function toggleGuides() {
  guidesOn = !guidesOn;
  $('#guidesBtn').classList.toggle('on', guidesOn);
  guideLayer.classList.toggle('off', !guidesOn);
  if (!guidesOn) toast('Guides hidden. Ctrl+; shows them again.');
}
const setGuides = (list) => { commit([{ op: 'canvas', props: { guides: list } }]); drawGuides(); if (!panelId && !canvas.getActiveObject()) renderProps(); };
function clearGuides() {
  const n = (doc.guides || []).length;
  if (!n) return toast('There are no guides to clear.');
  setGuides([]);
  toast(`Cleared ${n} guide${n > 1 ? 's' : ''}. Ctrl+Z brings them back.`);
}
function drawGuides() {
  if (!doc) return;
  const st = $('#stage'), ab = $('#artboard');
  guideLayer.innerHTML = '';
  (doc.guides || []).forEach((g, i) => {
    const el = h('div', { class: 'guide ' + g.axis, title: 'Drag to move · drag onto the ruler to remove' });
    if (g.axis === 'x') Object.assign(el.style, { left: ab.offsetLeft + g.pos * zoom + 'px', top: '0px', height: st.scrollHeight + 'px' });
    else Object.assign(el.style, { top: ab.offsetTop + g.pos * zoom + 'px', left: '0px', width: st.scrollWidth + 'px' });
    el.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); dragGuide(g.axis, i, e); };
    el.ondblclick = async () => { const v = await numberBox('Move guide', g.axis === 'x' ? 'Px from the left' : 'Px from the top', g.pos); if (v != null) { const list = [...doc.guides]; list[i] = { ...g, pos: v }; setGuides(list); } };
    guideLayer.append(el);
  });
}
// a guide follows the pointer; dropped back on a ruler (or outside the canvas) it is removed
function dragGuide(axis, index, e0) {
  const st = $('#stage'), ab = $('#artboard');
  const tip = h('div', { class: 'guide-tip' });
  document.body.append(tip);
  if (!guidesOn) toggleGuides();
  let list = [...(doc.guides || [])];
  if (index < 0) { list.push({ axis, pos: 0 }); index = list.length - 1; }
  const posAt = (e) => {
    const r = st.getBoundingClientRect();
    const v = axis === 'x' ? (e.clientX - r.left + st.scrollLeft - ab.offsetLeft) / zoom : (e.clientY - r.top + st.scrollTop - ab.offsetTop) / zoom;
    return e.shiftKey ? Math.round(v / 10) * 10 : Math.round(v);
  };
  const outside = (e) => { const r = st.getBoundingClientRect(); return e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom; };
  const move = (e) => {
    list[index] = { axis, pos: posAt(e) };
    doc.guides = list; drawGuides();
    guideLayer.children[index]?.classList.add('drag');
    tip.textContent = outside(e) ? 'Release to remove' : `${axis === 'x' ? 'X' : 'Y'}: ${list[index].pos} px`;
    Object.assign(tip.style, { left: e.clientX + 14 + 'px', top: e.clientY + 14 + 'px' });
  };
  const up = (e) => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    tip.remove();
    if (outside(e)) list.splice(index, 1);
    setGuides(list);
    drawGuides();
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  move(e0);
}
$('#rulerTop').addEventListener('pointerdown', (e) => { if (doc) { e.preventDefault(); dragGuide('y', -1, e); } });
$('#rulerLeft').addEventListener('pointerdown', (e) => { if (doc) { e.preventDefault(); dragGuide('x', -1, e); } });
function drawRulers() {
  if (!doc) return;
  const st = $('#stage'), ab = $('#artboard'), dpr = window.devicePixelRatio || 1;
  for (const [id, horiz] of [['rulerTop', true], ['rulerLeft', false]]) {
    const c = $('#' + id), w = c.clientWidth, hh = c.clientHeight;
    if (!w || !hh) continue;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
    const x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.fillStyle = '#262626'; x.fillRect(0, 0, w, hh);
    const origin = horiz ? ab.offsetLeft - st.scrollLeft : ab.offsetTop - st.scrollTop;
    const len = horiz ? w : hh;
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].find((s) => s * zoom >= 60) || 5000;
    const minor = step / (String(step).startsWith('25') ? 5 : step % 5 === 0 ? 5 : 2);
    // the artboard's span is a little lighter
    x.fillStyle = '#2f2f2f';
    x.fillRect(horiz ? origin : 0, horiz ? 0 : origin, horiz ? (doc.width * zoom) : hh, horiz ? hh : (doc.height * zoom));
    x.strokeStyle = '#6a6a6a'; x.fillStyle = '#9a9a9a'; x.font = '10px Segoe UI, sans-serif'; x.lineWidth = 1;
    x.beginPath();
    const from = Math.floor(-origin / zoom / minor) * minor, to = (len - origin) / zoom;
    for (let v = from; v <= to; v += minor) {
      const p = Math.round(origin + v * zoom) + 0.5;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const t = major ? 20 : 5;
      if (horiz) { x.moveTo(p, 20 - t); x.lineTo(p, 20); } else { x.moveTo(20 - t, p); x.lineTo(20, p); }
      if (major) {
        const label = String(Math.round(v));
        if (horiz) x.fillText(label, p + 3, 9);
        else { x.save(); x.translate(9, p + 3); x.rotate(-Math.PI / 2); x.fillText(label, 0, 0); x.restore(); }
      }
    }
    x.stroke();
  }
}
$('#stage').addEventListener('scroll', drawRulers, { passive: true });
// clicking the grey area around the artboard deselects (but not when clicking a scrollbar)
$('#stage').addEventListener('pointerdown', (e) => {
  const st = $('#stage');
  if (e.target !== st || e.button !== 0 || spaceDown || crop) return;
  const r = st.getBoundingClientRect();
  if (e.clientX - r.left >= st.clientWidth || e.clientY - r.top >= st.clientHeight) return;
  if (canvas.getActiveObject() || panelId) { canvas.discardActiveObject(); panelId = null; canvas.requestRenderAll(); onSelect(); }
});
window.addEventListener('resize', () => setTimeout(drawRulers, 0));

function homeOnDoc(msg) {
  if (!homeVisible()) { homeDocId = msg.doc.id; return; }
  if (homeDocId === null) { homeDocId = msg.doc.id; return; }
  if ((msg.doc.id !== homeDocId && msg.origin !== 'delete') || msg.origin === 'claude') hideHome();
  homeDocId = msg.doc.id;
}
const ago = (t) => {
  const s = (Date.now() - Date.parse(t)) / 1000;
  if (!isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} days ago`;
  return new Date(t).toLocaleDateString();
};
let homeDesigns = [];
async function renderHome() {
  $('#homeVersion').textContent = 'v' + ((await (await fetch('/api/ping')).json()).version || '');
  // quick-start sizes
  const q = $('#homeQuick');
  if (!q.childElementCount) {
    for (const [key, p] of Object.entries(PRESETS)) {
      const k = 60 / Math.max(p.width, p.height);
      q.append(h('div', { class: 'qcard', title: `New ${p.label}`, onclick: async () => {
        await fetch('/api/designs/new', { method: 'POST', body: JSON.stringify({ name: 'Untitled design', preset: key }) });
        hideHome();
      } }, h('div', { class: 'shape', style: `width:${Math.round(p.width * k)}px;height:${Math.round(p.height * k)}px` }),
        h('b', {}, p.label.replace(/\s*\(.*\)$/, '')), h('small', {}, `${p.width} × ${p.height}`)));
    }
  }
  const r = await (await fetch('/api/designs')).json();
  homeDesigns = r.designs;
  drawRecent(r.open);
}
function drawRecent(openId) {
  const list = $('#homeRecent');
  const term = $('#homeSearch').value.trim().toLowerCase();
  const items = homeDesigns.filter((d) => !term || d.name.toLowerCase().includes(term));
  $('#homeCount').textContent = homeDesigns.length ? `${homeDesigns.length} design${homeDesigns.length > 1 ? 's' : ''}` : '';
  list.innerHTML = '';
  if (!items.length) list.append(h('div', { class: 'home-empty' }, term ? 'No designs match your search.' : 'No designs yet. Pick a size above to start your first one.'));
  for (const d of items) {
    const card = h('div', { class: 'rcard', 'data-id': d.id, title: d.name, onclick: async () => {
      if (d.id !== openId) await fetch('/api/designs/open', { method: 'POST', body: JSON.stringify({ id: d.id }) });
      hideHome();
    } },
      h('div', { class: 'th' }, d.thumb ? h('img', { src: d.thumb, alt: '', loading: 'lazy' }) : h('span', { class: 'ph' }, 'Preview coming…')),
      h('div', { class: 'nm' }, d.name),
      h('div', { class: 'mt' }, `${d.width} × ${d.height} · ${ago(d.updatedAt)}`),
      d.id === openId ? h('span', { class: 'open-tag' }, 'Open') : null,
      delBtn(d));
    list.append(card);
  }
  function delBtn(d) {
    const b = h('button', { class: 'del', title: 'Delete design', onclick: async (e) => {
      e.stopPropagation();
      if (!(await confirmBox('Delete design', `Delete "${d.name}"? This cannot be undone.`, 'Delete', true))) return;
      const r = await fetch('/api/designs/delete', { method: 'POST', body: JSON.stringify({ id: d.id }) });
      if (r.ok) dropTab(d.id);
      if (!r.ok) toast('Could not delete: ' + ((await r.json().catch(() => ({}))).error || r.status), true);
      renderHome();
    } });
    b.innerHTML = svgIcon(ICONS.del);
    return b;
  }
}
function onThumb(id) {
  if (!homeVisible()) return;
  const img = $(`.rcard[data-id="${id}"] .th`);
  if (img) img.innerHTML = `<img src="${WEB ? WEB.thumb(id) : `/thumbs/${id}.jpg?v=${Date.now()}`}" alt="">`;
}
$('#homeSearch').addEventListener('input', () => drawRecent(doc && doc.id));
$('#home').addEventListener('click', async (e) => {
  const a = e.target.closest('[data-home]')?.dataset.home;
  if (a === 'new') newDesignDialog();
  if (a === 'settings') settingsDialog();
  if (a === 'open-image') {
    const inp = $('#fileInput');
    inp.value = '';
    inp.onchange = async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        const asset = await uploadFile(f);
        await fetch('/api/designs/new', { method: 'POST', body: JSON.stringify({ name: f.name.replace(/\.[^.]+$/, ''), width: asset.width, height: asset.height }) });
        await callTool('add_image', { source: asset.url, x: 0, y: 0, width: asset.width, height: asset.height, name: 'Background image' });
        hideHome();
      } catch (err) { toast(err.message, true); }
    };
    inp.click();
  }
});
if (homeVisible()) { $('#home').hidden = false; renderHome(); }

// ---------- sliders fill up to their value ----------
function paintRange(el) {
  const min = +el.min || 0, max = el.max === '' ? 100 : +el.max, v = +el.value;
  el.style.setProperty('--p', `${max > min ? ((v - min) / (max - min)) * 100 : 0}%`);
}
document.addEventListener('input', (e) => { if (e.target.type === 'range') paintRange(e.target); }, true);
new MutationObserver(() => document.querySelectorAll('input[type=range]').forEach(paintRange)).observe(document.body, { childList: true, subtree: true });
