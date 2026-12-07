const { contextBridge, ipcRenderer } = require('electron');

// Exposed as window.listrDesktop (the app checks for it to switch on desktop touches)
contextBridge.exposeInMainWorld('listrDesktop', {
  version: () => ipcRenderer.invoke('listr:version'),
});
