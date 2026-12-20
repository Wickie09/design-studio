// Exposes a tiny, safe API to the editor page when it runs inside the desktop app.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioApp', {
  isApp: true,
  clearChatGPT: () => ipcRenderer.invoke('clear-chatgpt'),
  onCaptured: (cb) => ipcRenderer.on('captured', (_e, info) => cb(info)),
});
