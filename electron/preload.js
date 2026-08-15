const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getPort: () => ipcRenderer.invoke('get-port'),
  getStatus: () => ipcRenderer.invoke('get-status'),
  startNativePlayback: (payload) => ipcRenderer.invoke('playback:start', payload),
  stopNativePlayback: () => ipcRenderer.invoke('playback:stop'),
  getPlaybackState: () => ipcRenderer.invoke('playback:state'),
  getPlaybackPosition: () => ipcRenderer.invoke('playback:getPosition'),
  // Backward-compatible aliases.
  startPlayback: (payload) => ipcRenderer.invoke('playback:start', payload),
  stopPlayback: () => ipcRenderer.invoke('playback:stop'),
  getPlaybackStateLegacy: () => ipcRenderer.invoke('playback:getState'),
  onPlaybackEvent: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('playback:event', listener);
    return () => ipcRenderer.removeListener('playback:event', listener);
  }
});
