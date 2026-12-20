// Exposes a minimal, safe bridge so the existing web UI (loaded unmodified from
// http://localhost:3000, same as in a plain browser tab) can tell the Electron
// shell "I'm actively listening right now" without needing direct Node/Electron
// access itself. Absent entirely when the same page loads in a normal browser —
// index.html guards every call with `window.jarvisTray?.`.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvisTray', {
    setListening: (isListening) => ipcRenderer.send('jarvis-listening-state', !!isListening),
    setHudState: (state) => ipcRenderer.send('jarvis-hud-state', state || {}),
    // Electron's Chromium has no working SpeechRecognition backend (see main.js) —
    // this sends a captured WAV clip to whisper.cpp in the main process and returns
    // its transcript, replacing the browser API entirely inside the tray app.
    transcribeClip: (wavArrayBuffer) => ipcRenderer.invoke('jarvis-transcribe-clip', wavArrayBuffer),
    listWhisperModels: () => ipcRenderer.invoke('jarvis-list-whisper-models'),
    setWhisperModel: (modelName) => ipcRenderer.invoke('jarvis-set-whisper-model', modelName),
    onHotkeyListen: (callback) => {
        if (typeof callback === 'function') {
            ipcRenderer.on('jarvis-hotkey-listen', () => callback());
        }
    }
});
