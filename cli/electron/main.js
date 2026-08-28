// Wraps the existing JARVIS web UI/server (unchanged) in a desktop shell: a system
// tray icon plus a normal window that just loads http://localhost:3000. Closing the
// window hides it instead of quitting — JARVIS (voice, automation, the server)
// keeps running in the background until "Quit JARVIS" is chosen from the tray menu.
const { app, BrowserWindow, Tray, Menu, ipcMain, session, desktopCapturer } = require('electron');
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

let mainWindow = null;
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

function createTray() {
    tray = new Tray(ICON_PATH);
    tray.setToolTip('JARVIS');
    tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Open JARVIS', click: showWindow },
        { type: 'separator' },
        {
            label: 'Quit JARVIS', click: () => {
                isQuitting = true;
                app.quit();
            }
        }
    ]));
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
    });

    // Deliberately no-op: normal Electron behavior quits once every window is
    // closed, but here "close" hides the window instead, so this only matters if
    // something destroys the window directly — in which case staying alive in the
    // tray is still the right behavior, not quitting silently in the background.
    app.on('window-all-closed', () => {});

    app.on('before-quit', () => {
        isQuitting = true;
        if (serverProcess) serverProcess.kill();
    });
}
