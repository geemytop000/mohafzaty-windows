// Sandboxed preload: expose only payload-free signals to the official main frame.
const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.origin === 'https://mohafzatypro.com' &&
    ['/app/', '/app', '/app/index.html'].includes(location.pathname)) {
  contextBridge.exposeInMainWorld('mohafzatyWindows', Object.freeze({
    receptionArrived() { ipcRenderer.send('wallet:reception-arrived'); },
    receptionRecorded() { ipcRenderer.send('wallet:reception-recorded'); }
  }));
}
