const { contextBridge, ipcRenderer } = require('electron');

const eventChannels = new Set(['state', 'marks', 'cursor', 'frame', 'voice-level', 'speak', 'speak-note', 'talk', 'microphone', 'hidden', 'plugins-changed', 'add-connection', 'games-changed', 'update', 'meeting', 'listen', 'recent-sound', 'watching', 'record', 'moments', 'fill', 'languages', 'meeting-translated', 'problems', 'activity', 'needs', 'objects', 'browser-link']);
contextBridge.exposeInMainWorld('wormdive', {
  call: (action, value) => ipcRenderer.invoke('wormdive', action, value),
  voiceMode: (mode) => ipcRenderer.send('voice-mode', mode),
  voiceLevel: (id, level) => ipcRenderer.send('voice-level', id, level),
  on: (channel, listener) => {
    if (!eventChannels.has(channel)) throw new Error('Unknown WormDive event.');
    ipcRenderer.on(channel, (_event, value) => listener(value));
  },
});

