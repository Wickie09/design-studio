// Design Studio desktop app: the editor plus a built-in ChatGPT panel.
//
// The ChatGPT panel is an ordinary browser view of chatgpt.com in its own saved profile
// ("persist:chatgpt"). You sign in yourself; the app never sees or stores your password,
// only the cookies a normal browser keeps. The app can type a prompt into ChatGPT's message
// box, but YOU press Send – it never sends or runs ChatGPT on its own (OpenAI's terms do not
// allow automated use of ChatGPT). Images you generate are captured into your design.
const { app, BrowserWindow, Menu, session, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Show the app as "Design Studio" everywhere, but keep the data folder it already uses
// (it holds your ChatGPT sign-in).
{
  const keep = app.getPath('userData');
  app.setName('Design Studio');
  app.setPath('userData', keep);
}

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

// A small start screen shows at once while the studio server and editor load.
function showSplash() {
  const splash = new BrowserWindow({
    width: 780, height: 440, frame: false, transparent: true, resizable: false, movable: true, skipTaskbar: false, alwaysOnTop: true,
    show: false, center: true, title: 'Design Studio', icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  splash.loadFile(path.join(__dirname, 'splash.html'), { query: { v: app.getVersion() } });
  const shown = new Promise((r) => splash.once('ready-to-show', () => { splash.show(); r(); }));
  const status = (t) => { if (!splash.isDestroyed()) splash.webContents.executeJavaScript(`setStatus(${JSON.stringify(t)})`).catch(() => {}); };
  return { splash, shown, status };
}

async function createWindow() {
  const started = Date.now();
  const { splash, shown, status } = showSplash();
  await Promise.race([shown, new Promise((r) => setTimeout(r, 1500))]);
  status('Starting the design engine…');
  await new Promise((r) => setTimeout(r, 30)); // let the splash paint before the server loads
  await ensureServer();
  status('Opening your workspace…');
  setupChatgptSession();
  win = new BrowserWindow({
    show: false,
    width: 1600, height: 960, minWidth: 1100, minHeight: 700, title: 'Design Studio', icon: path.join(__dirname, '..', 'build', 'icon.png'), backgroundColor: '#1e1e1e', autoHideMenuBar: true,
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
  win.once('ready-to-show', () => {
    // keep the start screen up for at least a moment so it doesn't flicker
    setTimeout(() => {
      win.maximize();
      win.show();
      if (!splash.isDestroyed()) splash.destroy();
    }, Math.max(0, 1200 - (Date.now() - started)));
  });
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

// One window only: opening the app again brings the running one to the front.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(() => {
    // A small menu (hidden; Alt shows it). The default one grabbed Ctrl+R, Ctrl+W, Ctrl+Plus/Minus
    // and Ctrl+0, which the editor uses for its own shortcuts.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }] },
      { label: 'View', submenu: [{ role: 'toggleDevTools', accelerator: 'F12' }, { role: 'togglefullscreen', accelerator: 'F11' }] },
    ]));
    return createWindow();
  }).catch((e) => {
    console.error(e);
    app.quit();
  });
}
app.on('window-all-closed', () => app.quit());
