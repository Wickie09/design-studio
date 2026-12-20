// Runs on chatgpt.com in your own browser, where you are signed in as usual.
// - Shows a small "Design Studio" box in the corner.
// - When Claude asks for an image, it types the prompt into ChatGPT's message box.
//   YOU check it and press Send: it never sends anything by itself.
// - When the finished image appears, it is sent to Design Studio and lands in the design.
(() => {
  if (window.__designStudioHelper) return;
  window.__designStudioHelper = true;

  const state = { online: false, waiting: [], filled: [], armed: null, sentSrc: new Set(), firstSeen: new Map(), hidden: false };

  // ---------- small UI ----------
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:16px;bottom:90px;z-index:2147483647;width:250px;background:#1f2026;color:#e7e7ea;border:1px solid #7c5cff;border-radius:12px;padding:10px 12px;font:13px/1.4 system-ui,Segoe UI,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)';
  box.innerHTML = `<div style="display:flex;align-items:center;gap:6px"><b style="flex:1">◆ Design Studio</b><button data-a="min" title="Minimise" style="all:unset;cursor:pointer;padding:0 4px">–</button></div>
    <div data-r="status" style="color:#9a9ba5;font-size:12px;margin:4px 0 6px"></div>
    <div data-r="body"></div>`;
  const btnCss = 'all:unset;cursor:pointer;background:#7c5cff;color:#fff;border-radius:6px;padding:4px 8px;margin:3px 4px 0 0;font-size:12px;display:inline-block';
  const btn2Css = btnCss.replace('#7c5cff', '#33343d');
  document.documentElement.appendChild(box);
  const $ = (r) => box.querySelector(`[data-r="${r}"]`);

  function render() {
    if (state.hidden) { box.style.width = 'auto'; $('status').style.display = 'none'; $('body').style.display = 'none'; return; }
    box.style.width = '250px'; $('status').style.display = ''; $('body').style.display = '';
    const body = $('body');
    if (!state.online) {
      $('status').textContent = 'Design Studio app is not running.';
      body.innerHTML = '<div style="font-size:12px">Start it (double-click "Start Design Studio.cmd"), then come back here.</div>';
      return;
    }
    const req = state.waiting[0];
    if (!req) {
      $('status').textContent = 'Connected. No image requests waiting.';
      body.innerHTML = `<button data-a="capture" style="${btn2Css}">Send last image to design</button>`;
      return;
    }
    const filled = state.filled.includes(req.layerId);
    $('status').textContent = state.armed ? 'Prompt typed in. Press Send ↗ – the image will go into your design.' : `${state.waiting.length} image request${state.waiting.length > 1 ? 's' : ''} waiting.`;
    body.innerHTML = `<div style="font-size:12px;margin-bottom:4px"><b>${escapeHtml(req.name.replace(/^⏳ ChatGPT: /, ''))}</b></div>
      <button data-a="fill" style="${btnCss}">${filled ? 'Type prompt again' : 'Type prompt in'}</button>
      <button data-a="capture" style="${btn2Css}">Send last image</button>`;
  }
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  box.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'min') { state.hidden = !state.hidden; render(); }
    if (a === 'fill' && state.waiting[0]) fill(state.waiting[0], true);
    if (a === 'capture') captureLatest();
  });

  function toast(text, bad) {
    $('status').textContent = text;
    $('status').style.color = bad ? '#ff7a8a' : '#7ee2a8';
    setTimeout(() => { $('status').style.color = '#9a9ba5'; render(); }, 6000);
  }

  // ---------- prompt ----------
  function promptBox() {
    return document.querySelector('div.ProseMirror[contenteditable="true"]') || document.querySelector('#prompt-textarea') || document.querySelector('[contenteditable="true"][aria-label]') || document.querySelector('div[contenteditable="true"]') || document.querySelector('textarea');
  }
  function boxText(el) { return (el.tagName === 'TEXTAREA' ? el.value : el.innerText).trim(); }

  function fill(req, force) {
    const el = promptBox();
    if (!el) { toast('Open a chat first (and sign in) so the message box is showing.', true); return false; }
    if (!force && boxText(el)) return false; // don't overwrite what you are typing
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, req.prompt);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false);
      document.execCommand('insertText', false, req.prompt);
    }
    state.armed = { layerId: req.layerId, at: Date.now() };
    chrome.runtime.sendMessage({ type: 'mark-filled', layerId: req.layerId });
    if (!state.filled.includes(req.layerId)) state.filled.push(req.layerId);
    render();
    return true;
  }

  // ---------- images ----------
  const isBlurred = (el) => { for (let n = el, i = 0; n && i < 5; n = n.parentElement, i++) { const f = getComputedStyle(n).filter; if (f && f.includes('blur')) return true; } return false; };
  // ChatGPT shows finished pictures as <img alt="Generated image …"> with a blob: or https: address.
  const finishedImages = () => {
    const ok = (i) => i.complete && i.naturalWidth >= 512 && i.naturalHeight >= 512 && /^(blob:|https:)/.test(i.currentSrc || i.src) && !isBlurred(i);
    const all = [...document.querySelectorAll('main img')].filter(ok);
    const generated = all.filter((i) => /generated image/i.test(i.alt || ''));
    return generated.length ? generated : all.filter((i) => (i.currentSrc || i.src).startsWith('blob:'));
  };
  document.querySelectorAll('img').forEach((i) => state.sentSrc.add(i.currentSrc || i.src)); // never send old images

  async function sendImage(src, layerId) {
    state.sentSrc.add(src);
    toast('Sending image to Design Studio…');
    let msg;
    if (src.startsWith('blob:') || new URL(src).origin === location.origin) {
      let dataUrl;
      try {
        const blob = await (await fetch(src, { credentials: 'include' })).blob();
        dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
      } catch {
        // fall back to copying the picture as shown
        const img = [...document.images].find((i) => (i.currentSrc || i.src) === src);
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        cv.getContext('2d').drawImage(img, 0, 0);
        dataUrl = cv.toDataURL('image/png');
      }
      msg = { type: 'send-image', dataUrl, layerId, name: 'chatgpt' };
    } else msg = { type: 'send-image', url: src, layerId, name: 'chatgpt' };
    const r = await chrome.runtime.sendMessage(msg);
    if (r && r.ok) toast(r.placed ? 'Done ✓ The image is in your design.' : 'Done ✓ The image is in the Incoming tray.');
    else toast('Could not send the image: ' + (r ? r.error : 'no reply'), true);
  }

  function captureLatest() {
    const imgs = finishedImages();
    const img = imgs[imgs.length - 1];
    if (!img) return toast('No finished image found in this chat yet.', true);
    sendImage(img.currentSrc || img.src, state.waiting[0]?.layerId).catch((e) => toast(String(e.message || e), true));
  }

  setInterval(() => {
    if (!state.armed || Date.now() - state.armed.at > 20 * 60 * 1000) return;
    for (const img of finishedImages()) {
      const src = img.currentSrc || img.src;
      if (state.sentSrc.has(src)) continue;
      const t = state.firstSeen.get(src);
      if (!t) { state.firstSeen.set(src, Date.now()); continue; }
      if (t < state.armed.at) { state.sentSrc.add(src); continue; }
      if (Date.now() - t > 4000) {
        const layerId = state.armed.layerId;
        state.armed = null; // one image per request; use "Send last image" for more
        sendImage(src, layerId).catch((e) => toast(String(e.message || e), true));
        return;
      }
    }
  }, 1500);

  // ---------- poll the app ----------
  async function poll() {
    let r;
    try { r = await chrome.runtime.sendMessage({ type: 'poll' }); } catch { r = null; }
    state.online = !!(r && r.ok);
    if (state.online) {
      state.waiting = r.waiting || [];
      state.filled = r.filled || [];
      const next = state.waiting.find((w) => !state.filled.includes(w.layerId));
      if (next) fill(next, false); // only types into an empty message box
      if (state.armed && !state.waiting.some((w) => w.layerId === state.armed.layerId)) state.armed = null; // filled another way
    }
    render();
  }
  poll();
  setInterval(poll, 3000);
})();
