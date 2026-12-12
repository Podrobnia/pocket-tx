'use strict';
const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame && location.origin === 'https://pocket-tx.invalid') {
  let serial = 0;
  contextBridge.exposeInMainWorld('PocketWindowsLocation', {
    watch(receive, language) {
      const id = ++serial;
      const listener = (_event, key, data) => {
        if (id === key) receive(data);
      };
      ipcRenderer.on('location:fix', listener);
      ipcRenderer.send('location:start', id, language === 'bg');
      return () => {
        ipcRenderer.removeListener('location:fix', listener);
        ipcRenderer.send('location:stop', id);
      };
    }
  });
}
