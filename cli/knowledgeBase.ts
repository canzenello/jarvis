import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import axios from 'axios';
import { extractDocumentBufferText } from './systemAndFiles';

export interface IKbChunk {
    id: string;
    filePath: string;
    fileName: string;
    chunkIndex: number;
    text: string;
    embedding?: number[] | undefined;
}

export interface IKbIndexData {
    files: Record<string, { mtimeMs: number; size: number }>;
    chunks: IKbChunk[];
    updatedAt: string;
}

const BASE_DIR = __dirname.endsWith('dist') ? path.join(__dirname, '..') : __dirname;
const KB_FOLDERS_FILE = path.join(BASE_DIR, 'jarvis_kb_folders.json');
const KB_INDEX_FILE = path.join(BASE_DIR, 'jarvis_kb_index.json');

const SUPPORTED_KB_EXTS = new Set([
    '.txt', '.md', '.json', '.csv', '.log', '.pdf', '.docx',
    '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.yml', '.yaml'
]);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'piper', '.history', '.electron-session', '.jarvis-browser-profile']);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function getDefaultKbFolders(): string[] {
    const home = os.homedir();
    return [path.join(home, 'Documents'), path.join(home, 'Desktop')].filter(d => fs.existsSync(d));
}

export function loadKbFolders(): string[] {
    try {
        if (fs.existsSync(KB_FOLDERS_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(KB_FOLDERS_FILE, 'utf8'));
            if (Array.isArray(parsed) && parsed.length > 0) {
                return parsed.map(String).filter(d => fs.existsSync(d));
            }
        }
    } catch {}
    return getDefaultKbFolders();
}

export function saveKbFolders(folders: string[]): void {
    const unique = Array.from(new Set(folders.map(f => path.resolve(f))));
    fs.writeFileSync(KB_FOLDERS_FILE, JSON.stringify(unique, null, 2), 'utf8');
}

export function addKbFolder(folderPath: string): string {
    const resolved = path.resolve(folderPath.trim());
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return `Folder not found: ${folderPath}`;
    }
    const existing = loadKbFolders();
    if (!existing.includes(resolved)) {
        existing.push(resolved);
        saveKbFolders(existing);
    }
    return `Added "${resolved}" to knowledge base folders, Sir.`;
}

export function removeKbFolder(folderPath: string): string {
    const resolved = path.resolve(folderPath.trim()).toLowerCase();
    const existing = loadKbFolders();
    const next = existing.filter(f => f.toLowerCase() !== resolved && !f.toLowerCase().includes(resolved));
    if (next.length === existing.length) return `Folder "${folderPath}" was not in your knowledge base list, Sir.`;
    saveKbFolders(next);
    return `Removed "${folderPath}" from knowledge base folders, Sir.`;
}

export function loadKbIndex(): IKbIndexData {
    try {
        if (fs.existsSync(KB_INDEX_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(KB_INDEX_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object' && Array.isArray(parsed.chunks)) {
                return parsed as IKbIndexData;
            }
        }
    } catch {}
    return { files: {}, chunks: [], updatedAt: '' };
}

function saveKbIndex(data: IKbIndexData): void {
    fs.writeFileSync(KB_INDEX_FILE, JSON.stringify(data), 'utf8');
}

export function chunkDocumentText(text: string, chunkSize = 700, overlap = 120): string[] {
    const normalized = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!normalized) return [];
    if (normalized.length <= chunkSize) return [normalized];

    const chunks: string[] = [];
    let start = 0;
    while (start < normalized.length) {
        const end = Math.min(normalized.length, start + chunkSize);
        const slice = normalized.slice(start, end).trim();
        if (slice) chunks.push(slice);
        if (end >= normalized.length) break;
        start = Math.max(start + 1, end - overlap);
    }
    return chunks;
}

function collectKbFiles(roots: string[], maxFiles = 300, maxDepth = 4): string[] {
    const files: string[] = [];
    const walk = (dir: string, depth: number) => {
        if (depth > maxDepth || files.length >= maxFiles) return;
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const ent of entries) {
            if (files.length >= maxFiles) break;
            if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                walk(full, depth + 1);
            } else if (SUPPORTED_KB_EXTS.has(path.extname(ent.name).toLowerCase())) {
                try {
                    const st = fs.statSync(full);
                    if (st.size > 0 && st.size <= MAX_FILE_BYTES) files.push(full);
                } catch {}
            }
        }
    };
    for (const r of roots) walk(r, 0);
    return files;
}

export function cosineSimilarity(a: number[], b: number[]): number {
    if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
}

export async function fetchLmStudioEmbeddings(texts: string[], lmBaseUrl?: string): Promise<number[][] | null> {
    if (!lmBaseUrl || texts.length === 0) return null;
    try {
        const cleanBase = lmBaseUrl.replace(/\/+$/, '');
        const res = await axios.post(`${cleanBase}/v1/embeddings`, {
            input: texts.map(t => t.slice(0, 1500))
        }, { timeout: 3000 });
        const rows = Array.isArray(res.data?.data) ? res.data.data : [];
        if (rows.length !== texts.length) return null;
        return rows.map((r: any) => Array.isArray(r?.embedding) ? r.embedding.map(Number) : []);
    } catch {
        return null;
    }
}

export async function indexKnowledgeFolders(
    customFolders?: string[],
    forceReindex = false,
    lmBaseUrl?: string
): Promise<{ indexedFiles: number; totalChunks: number; skippedFiles: number; folders: string[] }> {
    const folders = customFolders && customFolders.length > 0 ? customFolders : loadKbFolders();
    const indexData = forceReindex ? { files: {}, chunks: [], updatedAt: '' } : loadKbIndex();
    const diskFiles = collectKbFiles(folders);
    const diskSet = new Set(diskFiles);

    // Drop chunks for deleted/removed files
    const prunedFileSet = new Set<string>();
    for (const existingPath of Object.keys(indexData.files)) {
        if (!diskSet.has(existingPath)) {
            delete indexData.files[existingPath];
            prunedFileSet.add(existingPath);
        }
    }
    if (prunedFileSet.size > 0) {
        indexData.chunks = indexData.chunks.filter(c => !prunedFileSet.has(c.filePath));
    }

    let indexedFiles = 0;
    let skippedFiles = 0;
    const newChunks: IKbChunk[] = [];

    for (const filePath of diskFiles) {
        try {
            const st = fs.statSync(filePath);
            const prev = indexData.files[filePath];
            if (!forceReindex && prev && Math.abs(prev.mtimeMs - st.mtimeMs) < 10 && prev.size === st.size) {
                skippedFiles++;
                continue;
            }
            const buf = fs.readFileSync(filePath);
            const text = await extractDocumentBufferText(filePath, buf);
            indexData.chunks = indexData.chunks.filter(c => c.filePath !== filePath);
            const parts = chunkDocumentText(text);
            const fileName = path.basename(filePath);
            parts.forEach((part, idx) => {
                const ch: IKbChunk = {
                    id: `${filePath}#${idx}`,
                    filePath,
                    fileName,
                    chunkIndex: idx,
                    text: part
                };
                indexData.chunks.push(ch);
                newChunks.push(ch);
            });
            indexData.files[filePath] = { mtimeMs: st.mtimeMs, size: st.size };
            indexedFiles++;
        } catch {
            // Skip unreadable/corrupt file
        }
    }

    if (lmBaseUrl && newChunks.length > 0) {
        const batchSize = 16;
        for (let i = 0; i < newChunks.length; i += batchSize) {
            const slice = newChunks.slice(i, i + batchSize);
            const embs = await fetchLmStudioEmbeddings(slice.map(c => c.text), lmBaseUrl);
            if (!embs) break;
            slice.forEach((c, idx) => {
                if (embs[idx] && embs[idx].length > 0) c.embedding = embs[idx];
            });
        }
    }

    indexData.updatedAt = new Date().toISOString();
    saveKbIndex(indexData);
    return { indexedFiles, totalChunks: indexData.chunks.length, skippedFiles, folders };
}

function tokenize(text: string): string[] {
    return text.toLowerCase().replace(/[^a-z0-9_]+/g, ' ').split(/\s+/).filter(w => w.length >= 2);
}

export async function searchKnowledgeBase(
    query: string,
    topK = 5,
    customFolders?: string[],
    lmBaseUrl?: string
): Promise<{ matches: Array<{ filePath: string; fileName: string; snippet: string; score: number }>; text: string }> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
        return { matches: [], text: 'Please provide a question or keywords to search your local documents, Sir.' };
    }

    let indexData = loadKbIndex();
    if (indexData.chunks.length === 0 || (customFolders && customFolders.length > 0)) {
        await indexKnowledgeFolders(customFolders, false, lmBaseUrl);
        indexData = loadKbIndex();
    }
    if (indexData.chunks.length === 0) {
        return { matches: [], text: 'No readable documents were found in your indexed folders, Sir.' };
    }

    const qTokens = Array.from(new Set(tokenize(cleanQuery)));
    if (qTokens.length === 0) {
        return { matches: [], text: 'Please provide clearer search keywords, Sir.' };
    }

    const docFreq: Record<string, number> = {};
    for (const qt of qTokens) docFreq[qt] = 0;

    for (const ch of indexData.chunks) {
        const lower = ch.text.toLowerCase();
        for (const qt of qTokens) {
            if (lower.includes(qt)) docFreq[qt]++;
        }
    }

    let queryEmbedding: number[] | null = null;
    if (lmBaseUrl && indexData.chunks.some(c => Array.isArray(c.embedding) && c.embedding.length > 0)) {
        const embs = await fetchLmStudioEmbeddings([cleanQuery], lmBaseUrl);
        if (embs && embs[0] && embs[0].length > 0) queryEmbedding = embs[0];
    }

    const totalDocs = indexData.chunks.length;
    const lowerQuery = cleanQuery.toLowerCase();
    const scored: Array<{ chunk: IKbChunk; score: number }> = [];

    for (const ch of indexData.chunks) {
        const lower = ch.text.toLowerCase();
        const nameLower = ch.fileName.toLowerCase();
        let score = 0;
        let matchedTerms = 0;

        for (const qt of qTokens) {
            const idf = Math.log(1 + (totalDocs - (docFreq[qt] || 0) + 0.5) / ((docFreq[qt] || 0) + 0.5));
            const tfMatches = lower.split(qt).length - 1;
            if (tfMatches > 0) {
                matchedTerms++;
                score += idf * (1 + Math.log(1 + tfMatches));
            }
            if (nameLower.includes(qt)) {
                score += 1.5;
            }
        }

        const sim = (queryEmbedding && ch.embedding) ? cosineSimilarity(queryEmbedding, ch.embedding) : 0;
        if (matchedTerms === 0 && sim < 0.35) continue;
        if (lower.includes(lowerQuery)) score += 6;
        if (matchedTerms > 0) score += (matchedTerms / qTokens.length) * 2;
        if (sim > 0) score += sim * 8;
        scored.push({ chunk: ch, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const seenFiles = new Map<string, number>();
    const picked: Array<{ filePath: string; fileName: string; snippet: string; score: number }> = [];

    for (const item of scored) {
        const count = seenFiles.get(item.chunk.filePath) || 0;
        if (count >= 2) continue; // Diversity across documents
        seenFiles.set(item.chunk.filePath, count + 1);
        picked.push({
            filePath: item.chunk.filePath,
            fileName: item.chunk.fileName,
            snippet: item.chunk.text.slice(0, 500),
            score: Number(item.score.toFixed(2))
        });
        if (picked.length >= topK) break;
    }

    if (picked.length === 0) {
        return { matches: [], text: `No matching passages found in your local documents for "${cleanQuery}", Sir.` };
    }

    const text = `Knowledge base matches for "${cleanQuery}" (${picked.length}):\n\n` +
        picked.map((m, i) => `[${i + 1}] ${m.fileName} (${m.filePath})\n${m.snippet}`).join('\n\n');
    return { matches: picked, text };
}
