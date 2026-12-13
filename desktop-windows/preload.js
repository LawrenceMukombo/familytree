const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kinweaveDesktop', {
  platform: 'windows',
  version: '1.1.0',
  otaCapable: true,
  serverUrl: process.env.KINWEAVE_SERVER_URL || 'https://familytree.lamtoninvestments.com',
  checkOtaUpdate: () => ipcRenderer.invoke('kinweave:ota-check'),
  applyOtaUpdate: () => ipcRenderer.invoke('kinweave:ota-apply'),
  getOtaStatus: () => ipcRenderer.invoke('kinweave:ota-status'),
});
