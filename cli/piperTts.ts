import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawn, ChildProcess } from 'child_process';

export interface IPiperWorkerState {
    proc: ChildProcess;
    stdoutBuffer: string;
    lengthScale: number;
    modelPath: string;
    pending: Array<{ outputFilePath: string; resolve: () => void; reject: (err: Error) => void; timer: NodeJS.Timeout }>;
}

export interface IPiperTtsOptions {
    audioDir: string;
    getLengthScale: () => number;
    getConfiguredVoice: () => string | undefined;
}

let piperWorker: IPiperWorkerState | null = null;
let piperChain: Promise<void> = Promise.resolve();

export function prepareTextForSpeech(text: string): string {
    if (!text || typeof text !== 'string') return '';

    let speech = text;
    speech = speech.replace(/https?:\/\/[^\s)\]]+/gi, '');
    speech = speech.replace(/(?:www\.)?[a-zA-Z0-9-]+\.(?:com|org|net|edu|gov|io|ai)\S*/gi, '');
    speech = speech.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    speech = speech.replace(/\b(?:URL|SNIPPET|TITLE|AUTHOR|UPVOTES?|SCORE|TOP COMMENTS?|REDDIT POST(?: from r\/\w+)?|WEBPAGE TITLE):\s*/gi, '');
    speech = speech.replace(/```[\s\S]*?```/g, '');
    speech = speech.replace(/`([^`]+)`/g, '$1');
    speech = speech.replace(/[-=_*~#|`><]{2,}/g, ' ');
    speech = speech.replace(/[*#_~|`><]/g, '');
    speech = speech.replace(/\s*[/\\:]\s*/g, ', ');
    speech = speech.replace(/[/\\:^$@]/g, ' ');
    speech = speech.replace(/[()[\]{}"'“”‘’]/g, ' ');
    speech = speech
        .replace(/\r?\n+/g, '. ')
        .replace(/\s+/g, ' ')
        .replace(/\s*([.,?!])\s*/g, '$1 ')
        .replace(/,\s*,+/g, ',')
        .replace(/\.\s*\.+/g, '.')
        .trim();

    if (speech.length > 4000) {
        const sentenceEnd = speech.slice(0, 4000).lastIndexOf('.');
        if (sentenceEnd > 200) {
            speech = speech.slice(0, sentenceEnd + 1);
        } else {
            speech = speech.slice(0, 3950) + ', and more.';
        }
    }

    return speech.trim() || 'Here is what I found, Sir.';
}

export function getPiperDir(): string | null {
    const piperDirectories = [
        path.join(__dirname, 'piper', 'piper'),
        path.join(__dirname, '..', 'piper', 'piper'),
        path.join(process.cwd(), 'piper', 'piper'),
        'd:/Ai/test/vs/cli/piper/piper'
    ];
    return piperDirectories.find(candidate => fs.existsSync(path.join(candidate, 'piper.exe'))) || null;
}

export function listPiperVoices(): string[] {
    const piperDir = getPiperDir();
    if (!piperDir) return [];
    try {
        return fs.readdirSync(piperDir).filter(f => f.toLowerCase().endsWith('.onnx')).sort();
    } catch {
        return [];
    }
}

export function resolvePiperPaths(configuredVoice?: string): { piperExe: string; modelPath: string } {
    const piperDir = getPiperDir();
    if (!piperDir) {
        throw new Error('Piper executable not found.');
    }
    const piperExe = path.join(piperDir, 'piper.exe');
    const candidateVoice = configuredVoice ? path.join(piperDir, path.basename(configuredVoice)) : '';
    const defaultVoice = path.join(piperDir, 'jarvis-high.onnx');
    const voices = listPiperVoices();
    const modelPath = (candidateVoice && fs.existsSync(candidateVoice))
        ? candidateVoice
        : fs.existsSync(defaultVoice)
            ? defaultVoice
            : (voices.length > 0 ? path.join(piperDir, voices[0]) : defaultVoice);
    if (!fs.existsSync(modelPath)) {
        throw new Error(`Piper voice model not found at ${modelPath}`);
    }
    return { piperExe, modelPath };
}

export function stopPiperWorker(): void {
    if (piperWorker) {
        try { piperWorker.proc.kill(); } catch {}
        piperWorker = null;
    }
}

function getOrStartPiperWorker(piperExe: string, modelPath: string, lengthScale: number, audioDir: string): IPiperWorkerState {
    if (
        piperWorker &&
        !piperWorker.proc.killed &&
        piperWorker.proc.exitCode === null &&
        piperWorker.modelPath === modelPath &&
        Math.abs(piperWorker.lengthScale - lengthScale) < 0.01
    ) {
        return piperWorker;
    }
    stopPiperWorker();

    const proc = spawn(piperExe, ['--model', modelPath, '--length_scale', String(lengthScale), '--json-input', '--output_dir', audioDir], {
        windowsHide: true
    });
    const state: IPiperWorkerState = { proc, stdoutBuffer: '', lengthScale, modelPath, pending: [] };

    proc.stdout?.on('data', (chunk: Buffer) => {
        state.stdoutBuffer += chunk.toString('utf8');
        const lines = state.stdoutBuffer.split(/\r?\n/);
        state.stdoutBuffer = lines.pop() || '';
        for (const line of lines) {
            if (!line.trim()) continue;
            const current = state.pending.shift();
            if (current) {
                clearTimeout(current.timer);
                current.resolve();
            }
        }
    });

    const failPending = (reason: string) => {
        while (state.pending.length > 0) {
            const item = state.pending.shift()!;
            clearTimeout(item.timer);
            item.reject(new Error(reason));
        }
        if (piperWorker === state) piperWorker = null;
    };

    proc.on('error', (err: any) => failPending(err?.message || 'Piper worker error'));
    proc.on('exit', (code) => failPending(`Piper worker exited (${code})`));

    piperWorker = state;
    return state;
}

export function synthesizeViaWarmPiper(piperExe: string, modelPath: string, speechText: string, outputFilePath: string, lengthScale: number, audioDir: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const worker = getOrStartPiperWorker(piperExe, modelPath, lengthScale, audioDir);
        const absOut = path.resolve(outputFilePath);
        const timer = setTimeout(() => {
            const idx = worker.pending.findIndex(p => p.outputFilePath === absOut);
            if (idx !== -1) worker.pending.splice(idx, 1);
            stopPiperWorker();
            reject(new Error('Piper synthesis timeout'));
        }, 30000);

        worker.pending.push({ outputFilePath: absOut, resolve, reject, timer });
        try {
            worker.proc.stdin?.write(JSON.stringify({ text: speechText, output_file: absOut }) + '\n');
        } catch (err: any) {
            const idx = worker.pending.findIndex(p => p.outputFilePath === absOut);
            if (idx !== -1) worker.pending.splice(idx, 1);
            clearTimeout(timer);
            stopPiperWorker();
            reject(err);
        }
    });
}

function synthesizeViaOneShotPiper(piperExe: string, modelPath: string, speechText: string, outputFilePath: string, lengthScale: number): Promise<void> {
    return new Promise((resolve, reject) => {
        try {
            const child = spawn(piperExe, ['--model', modelPath, '--length_scale', String(lengthScale), '--output_file', outputFilePath], { windowsHide: true });
            child.on('error', (err: any) => reject(err));
            child.on('close', (code: any) => {
                if (code === 0 && fs.existsSync(outputFilePath)) resolve();
                else reject(new Error(`Piper exited with code ${code}`));
            });
            child.stdin.write(speechText);
            child.stdin.end();
        } catch (err) {
            reject(err);
        }
    });
}

export async function generatePiperSpeech(text: string, outputFilePath: string, opts: IPiperTtsOptions): Promise<void> {
    const { piperExe, modelPath } = resolvePiperPaths(opts.getConfiguredVoice());
    const speechText = prepareTextForSpeech(text);
    const lengthScale = opts.getLengthScale();
    const voiceKey = path.basename(modelPath);

    if (speechText.length <= 120) {
        try {
            const cacheDir = path.join(path.dirname(outputFilePath), 'cache');
            const hash = crypto.createHash('sha1').update(`${voiceKey}|${lengthScale.toFixed(2)}|${speechText}`).digest('hex');
            const cachedPath = path.join(cacheDir, `${hash}.wav`);
            if (fs.existsSync(cachedPath) && fs.statSync(cachedPath).size > 44) {
                fs.copyFileSync(cachedPath, outputFilePath);
                return;
            }
        } catch {}
    }

    const run = piperChain.then(async () => {
        try {
            await synthesizeViaWarmPiper(piperExe, modelPath, speechText, outputFilePath, lengthScale, opts.audioDir);
        } catch {
            await synthesizeViaOneShotPiper(piperExe, modelPath, speechText, outputFilePath, lengthScale);
        }
        if (speechText.length <= 120 && fs.existsSync(outputFilePath)) {
            try {
                const cacheDir = path.join(path.dirname(outputFilePath), 'cache');
                if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                const hash = crypto.createHash('sha1').update(`${voiceKey}|${lengthScale.toFixed(2)}|${speechText}`).digest('hex');
                const cachedPath = path.join(cacheDir, `${hash}.wav`);
                if (!fs.existsSync(cachedPath)) fs.copyFileSync(outputFilePath, cachedPath);
            } catch {}
        }
    });
    piperChain = run.catch(() => {});
    return run;
}
