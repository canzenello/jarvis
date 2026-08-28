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
const MODEL_PATH = path.join(WHISPER_DIR, 'models', 'ggml-tiny.en.bin');

function isAvailable() {
    return fs.existsSync(WHISPER_EXE) && fs.existsSync(MODEL_PATH);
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

            const proc = spawn(WHISPER_EXE, ['-m', MODEL_PATH, '-f', tempPath, '-nt'], {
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

module.exports = { transcribeWavBuffer, isAvailable };
