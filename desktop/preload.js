// Gives the Starsky page one narrow, read-only ability: ask whether Docker is installed. It cannot run anything else.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('starskyDesktop', { dockerCheck: () => ipcRenderer.invoke('docker-check') });
