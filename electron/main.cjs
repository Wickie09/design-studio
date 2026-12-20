// Design Studio desktop app: the editor plus a built-in ChatGPT panel.
//
// The ChatGPT panel is an ordinary browser view of chatgpt.com in its own saved profile
// ("persist:chatgpt"). You sign in yourself; the app never sees or stores your password,
// only the cookies a normal browser keeps. The app can type a prompt into ChatGPT's message
// box, but YOU press Send – it never sends or runs ChatGPT on its own (OpenAI's terms do not
// allow automated use of ChatGPT). Images you generate are captured into your design.
const { app, BrowserWindow, session, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = Number(process.env.CDS_PORT || 5178);
const BASE = `http://127.0.0.1:${PORT}`;
const PARTITION = 'persist:chatgpt';
const CHATGPT = /^https:\/\/(chatgpt\.com|chat\.openai\.com)(\/|$)/;
// sign-in pages ChatGPT may open in a popup
const AUTH = /^https:\/\/([a-z0-9-]+\.)*(openai\.com|chatgpt\.com|google\.com|microsoftonline\.com|live\.com|microsoft\.com|apple\.com)(\/|$)/;

async function ping() {
  try {
    const r = await fetch(`${BASE}/api/ping`);
    return (await r.json()).app === 'claude-design-studio';
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await ping()) return;
  require(path.join(__dirname, '..', 'dist', 'server.cjs')); // runs the studio server inside this process
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await ping()) return;
  }
  throw new Error('Design Studio server did not start');
}

let win = null;

function setupChatgptSession() {
  const ses = session.fromPartition(PARTITION);
  // Look like the normal Chromium browser this is (without the "Electron" tag some sites reject)
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|claude-design-studio)\/\S+/gi, ''));
  ses.on('will-download', (_e, item) => {
    const mime = item.getMimeType() || '';
    if (!mime.startsWith('image/') && !/\.(png|jpe?g|webp)$/i.test(item.getFilename())) return; // other files: normal save dialog
    const tmp = path.join(os.tmpdir(), `cds-chatgpt-${Date.now()}-${item.getFilename().replace(/[^\w.-]+/g, '_')}`);
    item.setSavePath(tmp); // no save dialog
    item.once('done', async (_ev, state) => {
      try {
        if (state !== 'completed') throw new Error(state);
        const buf = fs.readFileSync(tmp);
        const name = path.parse(item.getFilename()).name || 'chatgpt';
        const r = await fetch(`${BASE}/api/incoming/add?source=chatgpt-panel&name=${encodeURIComponent(name)}`, { method: 'POST', body: buf });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.statusText);
        win?.webContents.send('captured', { ok: true, placed: j.placed, url: j.url });
      } catch (err) {
        win?.webContents.send('captured', { ok: false, error: String(err.message || err) });
      } finally {
        fs.rm(tmp, { force: true }, () => {});
      }
    });
  });
  return ses;
}

async function createWindow() {
  await ensureServer();
  setupChatgptSession();
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700, title: 'Design Studio', icon: path.join(__dirname, '..', 'build', 'icon.png'), backgroundColor: '#17181c', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, webviewTag: true },
  });
  // The editor may only embed chatgpt.com, with no Node access and our saved profile.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    if (!CHATGPT.test(params.src)) e.preventDefault();
    params.partition = PARTITION;
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(BASE) && !url.startsWith(`http://localhost:${PORT}`)) { e.preventDefault(); shell.openExternal(url); } });
  await win.loadURL(`${BASE}/?app=1`);
}

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  // Sign-in popups stay inside the ChatGPT profile; any other link opens in the normal browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (AUTH.test(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, webPreferences: { partition: PARTITION, nodeIntegration: false, contextIsolation: true } } };
    shell.openExternal(url);
    return { action: 'deny' };
  });
});

ipcMain.handle('clear-chatgpt', async () => {
  const ses = session.fromPartition(PARTITION);
  await ses.clearStorageData();
  await ses.clearCache();
  return true;
});

app.whenReady().then(createWindow).catch((e) => {
  console.error(e);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
