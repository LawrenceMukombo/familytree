const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('kinweaveDesktop', {
  platform: 'windows',
  version: '1.0.0',
  serverUrl: process.env.KINWEAVE_SERVER_URL || 'https://familytree.lamtoninvestments.com',
});
