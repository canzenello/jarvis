// Wraps the existing JARVIS web UI/server (unchanged) in a desktop shell: a system
// tray icon plus a normal window that just loads http://localhost:3000. Closing the
// window hides it instead of quitting — JARVIS (voice, automation, the server)
// keeps running in the background until "Quit JARVIS" is chosen from the tray menu.
const { app, BrowserWindow, Tray, Menu, ipcMain, session, desktopCapturer, globalShortcut, Notification, screen } = require('electron');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const whisperRunner = require('./whisper-runner');

const PORT = 3000;
const CLI_DIR = path.join(__dirname, '..');
const SERVER_ENTRY = path.join(CLI_DIR, 'dist', 'server.js');
const ICON_PATH = path.join(__dirname, 'icon.png');
const ICON_LISTENING_PATH = path.join(__dirname, 'icon-listening.png');
const PRELOAD_PATH = path.join(__dirname, 'preload.js');

// Avoid Windows Chromium/Electron cache-lock errors ("Unable to move the cache: Access is denied")
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.setPath('sessionData', path.join(CLI_DIR, '.electron-session'));

let mainWindow = null;
let hudWindow = null;
let spotlightWindow = null;
let miniHudEnabled = true;
let tray = null;
let serverProcess = null;
let isQuitting = false;
let isListening = false;

function isServerUp() {
    return new Promise((resolve) => {
        const req = http.get(`http://localhost:${PORT}/`, (res) => {
            res.resume();
            resolve(true);
        });
        req.on('error', () => resolve(false));
        req.setTimeout(1000, () => { req.destroy(); resolve(false); });
    });
}

async function waitForServer(maxWaitMs) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
        if (await isServerUp()) return true;
        await new Promise((r) => setTimeout(r, 300));
    }
    return false;
}

// If the server is already running (e.g. started manually via "npm run web"),
// reuse it instead of trying to spawn a second instance on the same port.
async function ensureServerRunning() {
    if (await isServerUp()) {
        console.log('[Tray] Server already running — reusing it.');
        return true;
    }
    console.log('[Tray] Starting server...');
    serverProcess = spawn(process.execPath, [SERVER_ENTRY], {
        cwd: CLI_DIR,
        stdio: 'inherit',
        windowsHide: true
    });
    serverProcess.on('exit', (code) => {
        console.log(`[Tray] Server process exited (${code})`);
        serverProcess = null;
    });
    return waitForServer(15000);
}

// A plain Chrome tab auto-prompts for mic access and has a native screen-share
// picker built in — Electron has neither by default, which is exactly why the
// wake word (getUserMedia audio) and Live Vision (getDisplayMedia) silently did
// nothing in the tray app despite working fine in a browser. This is our own
// trusted local UI (http://localhost:3000 only, never a remote origin), so it's
// safe to auto-grant instead of building a custom permission/picker UI.
function configurePermissions() {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        callback(['media', 'microphone', 'camera', 'display-capture'].includes(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
        ['media', 'microphone', 'camera', 'display-capture'].includes(permission)
    );
    // getDisplayMedia() has no OS-level source picker under Electron unless a
    // handler supplies one — without this it just rejects. Live Vision only ever
    // wants "the screen" (see index.html's startLiveVision), so hand back the
    // primary display directly rather than building a source-chooser dialog.
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
        desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
            callback({ video: sources[0] });
        });
    }, { useSystemPicker: false });
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 860,
        title: 'JARVIS',
        icon: ICON_PATH,
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: PRELOAD_PATH
        }
    });
    mainWindow.loadURL(`http://localhost:${PORT}`);
    if (process.env.JARVIS_DEBUG) {
        mainWindow.webContents.openDevTools({ mode: 'detach' });
        mainWindow.webContents.on('console-message', (_event, _level, message) => {
            console.log(`[Renderer] ${message}`);
        });
    }

    // Minimize to tray instead of actually closing, so JARVIS keeps listening.
    mainWindow.on('close', (event) => {
        if (!isQuitting) {
            event.preventDefault();
            mainWindow.hide();
        }
    });
}

function showWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
        return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

function ensureHudWindow() {
    if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;
    const workArea = screen.getPrimaryDisplay().workArea;
    const width = 340;
    const height = 56;
    hudWindow = new BrowserWindow({
        width,
        height,
        x: Math.round(workArea.x + workArea.width - width - 20),
        y: Math.round(workArea.y + workArea.height - height - 20),
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        focusable: false,
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
    });
    hudWindow.setIgnoreMouseEvents(true);
    const hudHtml = `<!DOCTYPE html><html><body style="margin:0;background:transparent;overflow:hidden;font-family:Consolas,monospace;">
        <div id="pill" style="display:flex;align-items:center;gap:10px;height:46px;margin:4px;padding:0 14px;border-radius:24px;background:rgba(8,14,24,0.92);border:1px solid rgba(0,229,255,0.65);box-shadow:0 4px 18px rgba(0,0,0,0.45);color:#00e5ff;">
            <span id="dot" style="width:10px;height:10px;border-radius:50%;background:#00ffcc;flex-shrink:0;"></span>
            <div style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">
                <div id="st" style="font-size:11px;font-weight:bold;letter-spacing:1.2px;">JARVIS</div>
                <div id="dt" style="font-size:11px;color:#cde7f0;overflow:hidden;text-overflow:ellipsis;">Ready</div>
            </div>
        </div>
        <script>
            window.__updateHud = (status, detail) => {
                document.getElementById('st').textContent = status || 'JARVIS';
                document.getElementById('dt').textContent = detail || '';
                const dot = document.getElementById('dot');
                const pill = document.getElementById('pill');
                const isListen = /listen|heard/i.test(status || '');
                const isThink = /think|tool|step|prepar|generat/i.test(status || '');
                const color = isListen ? '#00ff88' : isThink ? '#ffaa00' : '#00e5ff';
                dot.style.background = color;
                pill.style.borderColor = color;
                pill.style.color = color;
            };
        </script></body></html>`;
    hudWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(hudHtml));
    return hudWindow;
}

function updateMiniHud(state) {
    const active = Boolean(state && state.active);
    const mainVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
    if (!miniHudEnabled || !active || mainVisible) {
        if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) hudWindow.hide();
        return;
    }
    const win = ensureHudWindow();
    const st = JSON.stringify(String(state.status || 'JARVIS'));
    const dt = JSON.stringify(String(state.detail || ''));
    win.webContents.executeJavaScript(`window.__updateHud && window.__updateHud(${st}, ${dt})`).catch(() => {});
    if (!win.isVisible()) win.showInactive();
}

function ensureSpotlightWindow() {
    if (spotlightWindow && !spotlightWindow.isDestroyed()) return spotlightWindow;
    const workArea = screen.getPrimaryDisplay().workArea;
    const width = 620;
    const height = 240;
    spotlightWindow = new BrowserWindow({
        width,
        height,
        x: Math.round(workArea.x + (workArea.width - width) / 2),
        y: Math.round(workArea.y + Math.min(140, workArea.height * 0.16)),
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true, preload: PRELOAD_PATH }
    });
    const spotHtml = `<!DOCTYPE html><html><body style="margin:0;background:transparent;font-family:Consolas,monospace;color:#00ffcc;">
        <div style="margin:6px;padding:12px 14px;border-radius:14px;background:rgba(8,14,24,0.96);border:1px solid rgba(0,229,255,0.7);box-shadow:0 12px 34px rgba(0,0,0,0.6);">
            <form id="f" style="display:flex;gap:6px;align-items:center;">
                <span style="font-size:13px;font-weight:bold;color:#00e5ff;letter-spacing:1px;">JARVIS</span>
                <input id="q" type="text" placeholder="Command... (Up/Down history, Esc close)" autofocus
                    style="flex:1;padding:8px 10px;background:rgba(0,0,0,0.5);border:1px solid rgba(0,255,204,0.35);border-radius:8px;color:#fff;font-family:inherit;font-size:13px;outline:none;">
                <button id="mic" type="button" title="Hold or click to dictate" style="padding:8px 10px;background:#111;color:#00e5ff;border:1px solid rgba(0,229,255,0.4);border-radius:8px;cursor:pointer;font-family:inherit;">🎙️</button>
                <button id="tts" type="button" title="Toggle voice reply" style="padding:8px 10px;background:#111;color:#00ffcc;border:1px solid rgba(0,255,204,0.4);border-radius:8px;cursor:pointer;font-family:inherit;">🔊</button>
                <button type="submit" style="padding:8px 12px;background:#111;color:#00ffcc;border:1px solid #00ffcc;border-radius:8px;cursor:pointer;font-family:inherit;">Run</button>
            </form>
            <div id="out" style="display:none;margin-top:10px;padding:8px 10px;max-height:140px;overflow-y:auto;background:rgba(0,0,0,0.4);border-radius:8px;font-size:12px;color:#d6f7ff;white-space:pre-wrap;"></div>
        </div>
        <script>
            const inp = document.getElementById('q');
            const out = document.getElementById('out');
            const micBtn = document.getElementById('mic');
            const ttsBtn = document.getElementById('tts');
            const history = [];
            let histIdx = -1;
            let ttsOn = true;
            const player = new Audio();

            ttsBtn.onclick = () => {
                ttsOn = !ttsOn;
                ttsBtn.textContent = ttsOn ? '🔊' : '🔇';
                if (!ttsOn) { try { player.pause(); } catch {} }
            };

            window.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    try { player.pause(); } catch {}
                    window.close();
                } else if (e.key === 'ArrowUp' && history.length > 0) {
                    e.preventDefault();
                    histIdx = Math.min(history.length - 1, histIdx + 1);
                    inp.value = history[histIdx];
                } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (histIdx > 0) { histIdx--; inp.value = history[histIdx]; }
                    else { histIdx = -1; inp.value = ''; }
                }
            });

            async function runText(text) {
                if (!text) return;
                if (history[0] !== text) history.unshift(text);
                if (history.length > 30) history.length = 30;
                histIdx = -1;
                out.style.display = 'block';
                out.textContent = 'Thinking...';
                try {
                    const res = await fetch('http://localhost:${PORT}/api/chat', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ message: text })
                    });
                    const data = await res.json();
                    out.textContent = data.text || data.error || 'Done.';
                    if (ttsOn && data.audioUrl) {
                        player.src = 'http://localhost:${PORT}' + data.audioUrl;
                        player.play().catch(() => {});
                    }
                } catch (err) {
                    out.textContent = 'Error: ' + err.message;
                }
            }

            document.getElementById('f').addEventListener('submit', (e) => {
                e.preventDefault();
                const text = inp.value.trim();
                inp.value = '';
                runText(text);
            });

            // Quick 3.5s mic dictation via whisper.cpp bridge
            let recording = false;
            micBtn.onclick = async () => {
                if (recording || !window.jarvisTray?.transcribeClip) return;
                recording = true;
                micBtn.style.color = '#ff0055';
                out.style.display = 'block';
                out.textContent = 'Listening (3.5s)...';
                try {
                    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    const ctx = new (window.AudioContext || window.webkitAudioContext)();
                    const src = ctx.createMediaStreamSource(stream);
                    const proc = ctx.createScriptProcessor(4096, 1, 1);
                    const chunks = [];
                    let total = 0;
                    proc.onaudioprocess = (ev) => {
                        const ch = ev.inputBuffer.getChannelData(0);
                        chunks.push(new Float32Array(ch));
                        total += ch.length;
                    };
                    src.connect(proc);
                    proc.connect(ctx.destination);
                    await new Promise(r => setTimeout(r, 3500));
                    proc.disconnect(); src.disconnect(); ctx.close();
                    stream.getTracks().forEach(t => t.stop());

                    const merged = new Float32Array(total);
                    let off = 0;
                    for (const c of chunks) { merged.set(c, off); off += c.length; }
                    const int16 = new Int16Array(merged.length);
                    for (let i = 0; i < merged.length; i++) {
                        const s = Math.max(-1, Math.min(1, merged[i]));
                        int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
                    }
                    const buf = new ArrayBuffer(44 + int16.length * 2);
                    const v = new DataView(buf);
                    const ws = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
                    ws(0,'RIFF'); v.setUint32(4, 36 + int16.length * 2, true); ws(8,'WAVE');
                    ws(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
                    v.setUint32(24, ctx.sampleRate || 48000, true); v.setUint32(28, (ctx.sampleRate || 48000) * 2, true);
                    v.setUint16(32,2,true); v.setUint16(34,16,true); ws(36,'data'); v.setUint32(40, int16.length * 2, true);
                    new Int16Array(buf, 44).set(int16);
                    const text = await window.jarvisTray.transcribeClip(buf);
                    if (text && text !== '[BLANK_AUDIO]') {
                        inp.value = text;
                        runText(text);
                    } else {
                        out.textContent = 'No speech detected.';
                    }
                } catch (e) {
                    out.textContent = 'Mic error: ' + e.message;
                } finally {
                    recording = false;
                    micBtn.style.color = '#00e5ff';
                }
            };
        </script></body></html>`;
    spotlightWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(spotHtml));
    spotlightWindow.on('blur', () => {
        if (spotlightWindow && !spotlightWindow.isDestroyed() && spotlightWindow.isVisible()) {
            spotlightWindow.hide();
        }
    });
    spotlightWindow.on('close', (e) => {
        if (!isQuitting) {
            e.preventDefault();
            spotlightWindow.hide();
        }
    });
    return spotlightWindow;
}

function toggleSpotlightWindow() {
    const win = ensureSpotlightWindow();
    if (win.isVisible()) {
        win.hide();
        return;
    }
    win.setSize(580, 230);
    win.show();
    win.focus();
    win.webContents.executeJavaScript('document.getElementById("q")?.focus()').catch(() => {});
}

function buildTrayMenu() {
    return Menu.buildFromTemplate([
        { label: 'Open JARVIS', click: showWindow },
        {
            label: 'Listen Now (Ctrl+Shift+Space)',
            click: () => {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('jarvis-hotkey-listen');
                }
            }
        },
        {
            label: 'Quick Command Bar (Ctrl+Shift+J)',
            click: toggleSpotlightWindow
        },
        {
            label: `Mini HUD Overlay: ${miniHudEnabled ? 'ON' : 'OFF'}`,
            click: () => {
                miniHudEnabled = !miniHudEnabled;
                if (!miniHudEnabled && hudWindow && !hudWindow.isDestroyed()) hudWindow.hide();
                if (tray) tray.setContextMenu(buildTrayMenu());
            }
        },
        {
            label: `Launch at Windows Login: ${app.getLoginItemSettings().openAtLogin ? 'ON' : 'OFF'}`,
            click: () => {
                const next = !app.getLoginItemSettings().openAtLogin;
                app.setLoginItemSettings({ openAtLogin: next });
                if (tray) tray.setContextMenu(buildTrayMenu());
            }
        },
        { type: 'separator' },
        {
            label: 'Quit JARVIS', click: () => {
                isQuitting = true;
                app.quit();
            }
        }
    ]);
}

function createTray() {
    tray = new Tray(ICON_PATH);
    tray.setToolTip('JARVIS');
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', showWindow);
}

// The page (see index.html's setVoiceMode, via preload.js's contextBridge) reports
// whenever it starts/stops actively listening for a command after the wake word —
// this is the only way to know that while the window is hidden in the tray, so the
// tray icon itself doubles as the "JARVIS is listening right now" indicator.
ipcMain.on('jarvis-listening-state', (_event, listening) => {
    isListening = !!listening;
    if (!tray) return;
    tray.setImage(isListening ? ICON_LISTENING_PATH : ICON_PATH);
    tray.setToolTip(isListening ? 'JARVIS — Listening...' : 'JARVIS');
});

ipcMain.on('jarvis-hud-state', (_event, state) => {
    updateMiniHud(state);
});

// The renderer's whisper.cpp shim (see index.html's createElectronRecognitionShim)
// sends a ~3s WAV clip here, we transcribe it locally, and return the text — this
// entirely replaces Electron's non-functional built-in SpeechRecognition.
ipcMain.handle('jarvis-transcribe-clip', async (_event, wavArrayBuffer) => {
    if (!whisperRunner.isAvailable()) {
        console.error('[Whisper]: whisper-cli.exe or the model is missing from electron/whisper/');
        return '';
    }
    try {
        return await whisperRunner.transcribeWavBuffer(wavArrayBuffer);
    } catch (e) {
        console.error(`[Whisper]: transcription failed: ${e.message}`);
        return '';
    }
});

ipcMain.handle('jarvis-list-whisper-models', async () => {
    return {
        models: whisperRunner.listWhisperModels(),
        current: whisperRunner.getActiveWhisperModel()
    };
});

ipcMain.handle('jarvis-set-whisper-model', async (_event, modelName) => {
    const active = whisperRunner.setWhisperModel(modelName);
    return { current: active };
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
} else {
    app.on('second-instance', () => showWindow());

    app.whenReady().then(async () => {
        configurePermissions();
        createTray();
        const ready = await ensureServerRunning();
        if (!ready) {
            console.error('[Tray] Server did not become ready in time — opening the window anyway.');
        }
        createWindow();

        // Global push-to-talk / summon shortcut from anywhere on Windows
        try {
            globalShortcut.register('CommandOrControl+Shift+Space', () => {
                if (!miniHudEnabled) showWindow();
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('jarvis-hotkey-listen');
                }
            });
            globalShortcut.register('CommandOrControl+Shift+J', () => {
                toggleSpotlightWindow();
            });
        } catch (e) {
            console.error(`[Tray] Failed to register globalShortcut: ${e.message}`);
        }

        // Poll background notifications for native Windows toasts when minimized to tray
        setInterval(() => {
            if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
                return;
            }
            const req = http.get(`http://localhost:${PORT}/api/notifications`, (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    try {
                        const data = JSON.parse(raw);
                        if (Array.isArray(data.notifications)) {
                            data.notifications.forEach((n) => {
                                if (Notification.isSupported()) {
                                    new Notification({ title: n.title || 'JARVIS', body: n.message || '' }).show();
                                }
                            });
                        }
                    } catch {}
                });
            });
            req.on('error', () => {});
            req.setTimeout(2000, () => req.destroy());
        }, 15000);
    });

    // Deliberately no-op: normal Electron behavior quits once every window is
    // closed, but here "close" hides the window instead, so this only matters if
    // something destroys the window directly — in which case staying alive in the
    // tray is still the right behavior, not quitting silently in the background.
    app.on('window-all-closed', () => {});

    app.on('before-quit', () => {
        isQuitting = true;
        globalShortcut.unregisterAll();
        if (serverProcess) serverProcess.kill();
    });
}
