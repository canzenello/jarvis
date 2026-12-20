// Runs the prebuilt whisper.cpp CLI (no native Node module, no build toolchain
// needed — see the CLAUDE session notes on why: Vosk's ffi-napi dependency fails to
// build on this machine, and no cmake is installed for building whisper.cpp from
// source). Takes a WAV clip, returns the transcript. whisper-cli.exe prints ONLY
// the transcript to stdout and all its verbose model/timing logs to stderr, so
// stdout alone is exactly the text we want — confirmed empirically, not just
// documented behavior.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WHISPER_DIR = path.join(__dirname, 'whisper');
const WHISPER_EXE = path.join(WHISPER_DIR, 'Release', 'whisper-cli.exe');
const MODELS_DIR = path.join(WHISPER_DIR, 'models');
const DEFAULT_MODEL = 'ggml-tiny.en.bin';
let selectedModelFile = DEFAULT_MODEL;

function listWhisperModels() {
    if (!fs.existsSync(MODELS_DIR)) return [];
    try {
        return fs.readdirSync(MODELS_DIR)
            .filter((f) => f.toLowerCase().endsWith('.bin'))
            .sort();
    } catch {
        return [];
    }
}

function getActiveModelPath() {
    const candidate = path.join(MODELS_DIR, selectedModelFile);
    if (fs.existsSync(candidate)) return candidate;
    const fallback = path.join(MODELS_DIR, DEFAULT_MODEL);
    if (fs.existsSync(fallback)) return fallback;
    const available = listWhisperModels();
    return available.length > 0 ? path.join(MODELS_DIR, available[0]) : fallback;
}

function setWhisperModel(modelName) {
    if (!modelName || typeof modelName !== 'string') return getActiveWhisperModel();
    const clean = path.basename(modelName.trim());
    const target = path.join(MODELS_DIR, clean);
    if (fs.existsSync(target)) {
        selectedModelFile = clean;
    }
    return getActiveWhisperModel();
}

function getActiveWhisperModel() {
    return path.basename(getActiveModelPath());
}

function isAvailable() {
    return fs.existsSync(WHISPER_EXE) && fs.existsSync(getActiveModelPath());
}

let queue = Promise.resolve();
let tempCounter = 0;

// Serialized on purpose: running two whisper-cli processes at once would just
// make both slower on a CPU-bound box, with no benefit since clips must be
// transcribed in order anyway.
function transcribeWavBuffer(buffer) {
    queue = queue.then(() => runOnce(buffer), () => runOnce(buffer));
    return queue;
}

function runOnce(buffer) {
    return new Promise((resolve, reject) => {
        if (!isAvailable()) {
            reject(new Error('whisper-cli.exe or the model is missing from electron/whisper/'));
            return;
        }
        const tempPath = path.join(os.tmpdir(), `jarvis-clip-${Date.now()}-${tempCounter++}.wav`);
        fs.writeFile(tempPath, Buffer.from(buffer), (writeErr) => {
            if (writeErr) { reject(writeErr); return; }

            const proc = spawn(WHISPER_EXE, ['-m', getActiveModelPath(), '-f', tempPath, '-nt'], {
                windowsHide: true
            });

            let stdout = '';
            proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
            proc.on('error', (e) => {
                fs.unlink(tempPath, () => {});
                reject(e);
            });
            proc.on('close', () => {
                fs.unlink(tempPath, () => {});
                resolve(stdout.trim());
            });
        });
    });
}

module.exports = { transcribeWavBuffer, isAvailable, listWhisperModels, setWhisperModel, getActiveWhisperModel };
