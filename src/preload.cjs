const { contextBridge, ipcRenderer } = require('electron');

const eventChannels = new Set(['state', 'marks', 'cursor', 'frame', 'voice-level', 'speak', 'speak-note', 'speak-part', 'speak-ready', 'talk', 'microphone', 'hidden', 'plugins-changed', 'add-connection', 'games-changed', 'update', 'meeting', 'listen', 'recent-sound', 'watching', 'record', 'moments', 'fill', 'languages', 'meeting-translated', 'problems', 'activity', 'needs', 'setup', 'objects', 'browser-link', 'live']);
// The state comes in parts, and only with what has changed. Messages are not kept, because the page shows them already.
const listeners = [];
let state = {};
ipcRenderer.on('state', (_event, { whole, news }) => {
  const { messages, ...rest } = news;
  state = whole ? rest : { ...state, ...rest };
  for (const listener of listeners) listener(messages ? { ...state, messages } : state);
});
contextBridge.exposeInMainWorld('wormdive', {
  call: (action, value) => ipcRenderer.invoke('wormdive', action, value),
  voiceMode: (mode) => ipcRenderer.send('voice-mode', mode),
  voiceLevel: (id, level) => ipcRenderer.send('voice-level', id, level),
  on: (channel, listener) => {
    if (!eventChannels.has(channel)) throw new Error('Unknown WormDive event.');
    if (channel === 'state') return void listeners.push(listener);
    ipcRenderer.on(channel, (_event, value) => listener(value));
  },
});

