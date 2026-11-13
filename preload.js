const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  saveFile: (defaultName, filters, data) => ipcRenderer.invoke('save-file', { defaultName, filters, data }),
  openFile: (filters) => ipcRenderer.invoke('open-file', { filters }),
  updates: {
    configure: (opts) => ipcRenderer.invoke('updates:configure', opts),
    state: () => ipcRenderer.invoke('updates:state'),
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    install: () => ipcRenderer.invoke('updates:install'),
    openReleases: () => ipcRenderer.invoke('updates:open-releases'),
    onStatus: (cb) => ipcRenderer.on('updates:status', (e, state) => cb(state)),
  },
});
