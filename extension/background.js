// Talks to the Design Studio app on this PC (http://127.0.0.1:5178) for the ChatGPT tab.
// It only reads waiting prompts and hands back images you made. It never sends anything to ChatGPT.
const STUDIO = 'http://127.0.0.1:5178';

async function filledSet() {
  const { filled = [] } = await chrome.storage.local.get('filled');
  return filled;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    try {
      if (msg.type === 'poll') {
        const r = await fetch(`${STUDIO}/api/chatgpt/pending?from=helper`);
        const j = await r.json();
        reply({ ok: true, waiting: j.waiting, design: j.design, filled: await filledSet() });
      } else if (msg.type === 'mark-filled') {
        const filled = [...new Set([...(await filledSet()), msg.layerId])].slice(-200);
        await chrome.storage.local.set({ filled });
        reply({ ok: true });
      } else if (msg.type === 'send-image') {
        // dataUrl from the page, or a URL we fetch here (image servers that block page scripts)
        let blob;
        if (msg.dataUrl) blob = await (await fetch(msg.dataUrl)).blob();
        else {
          const r = await fetch(msg.url, { credentials: 'include' });
          if (!r.ok) throw new Error(`Image download failed (${r.status})`);
          blob = await r.blob();
        }
        const q = new URLSearchParams({ source: 'chatgpt-browser', name: msg.name || 'chatgpt' });
        if (msg.layerId) q.set('layerId', msg.layerId);
        const r = await fetch(`${STUDIO}/api/incoming/add?${q}`, { method: 'POST', body: blob });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.statusText);
        reply({ ok: true, placed: j.placed });
      }
    } catch (e) {
      reply({ ok: false, error: String(e.message || e), offline: msg.type === 'poll' });
    }
  })();
  return true; // async reply
});
