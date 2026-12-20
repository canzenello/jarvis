import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import chalk from 'chalk';
import { glob } from 'glob';
import { isDangerousCommand } from './automationExtras';

export interface IDevToolsCommandConfirmation {
    kind: 'command';
    summary: string;
    command: string;
    cwd: string;
    createdAt: number;
}

/** Resolve a workspace-relative or absolute path against the configured workspace root. */
export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): string {
    if (!targetPath) return workspaceRoot;
    if (path.isAbsolute(targetPath)) return targetPath;
    return path.resolve(workspaceRoot, targetPath);
}

/** Read a workspace file with 1-based line numbers and bounded window. */
export async function executeViewFile(workspaceRoot: string, args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(workspaceRoot, args?.path || args?.file_path || '');
        if (!fs.existsSync(filePath)) {
            return `Error: File not found at "${filePath}"`;
        }
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
            return `Error: "${filePath}" is a directory. Use list_dir instead.`;
        }
        if (stat.size > 2 * 1024 * 1024) {
            return `Error: File is too large (>2MB).`;
        }
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split(/\r?\n/);
        const totalLines = lines.length;

        const startLine = Math.max(1, parseInt(args?.start_line || '1', 10));
        const endLine = args?.end_line ? Math.min(totalLines, parseInt(args?.end_line, 10)) : Math.min(totalLines, startLine + 300);

        if (startLine > totalLines) {
            return `File "${filePath}" has only ${totalLines} lines. (Requested start: ${startLine})`;
        }

        const sliced = lines.slice(startLine - 1, endLine);
        const formatted = sliced.map((line, idx) => `${startLine + idx}: ${line}`).join('\n');
        return `[FILE: ${filePath}] (Showing lines ${startLine}-${endLine} of ${totalLines}):\n\n${formatted}`;
    } catch (e: any) {
        return `Error reading file: ${e.message}`;
    }
}

/** Create or overwrite a file in the workspace. */
export async function executeWriteToFile(workspaceRoot: string, args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(workspaceRoot, args?.path || args?.file_path || '');
        const content = String(args?.content ?? '');
        const overwrite = args?.overwrite !== false;

        if (fs.existsSync(filePath) && !overwrite) {
            return `Error: File already exists at "${filePath}". Set overwrite=true to overwrite.`;
        }

        const parentDir = path.dirname(filePath);
        if (!fs.existsSync(parentDir)) {
            fs.mkdirSync(parentDir, { recursive: true });
        }

        fs.writeFileSync(filePath, content, 'utf-8');
        return `Successfully wrote ${content.length} characters to "${filePath}".`;
    } catch (e: any) {
        return `Error writing file: ${e.message}`;
    }
}

/** Replace an exact snippet inside an existing file. */
export async function executeReplaceFileContent(workspaceRoot: string, args: any): Promise<string> {
    try {
        const filePath = resolveWorkspacePath(workspaceRoot, args?.path || args?.file_path || '');
        if (!fs.existsSync(filePath)) {
            return `Error: File not found at "${filePath}"`;
        }

        const targetContent = String(args?.target_content || args?.old_string || '');
        const replacementContent = String(args?.replacement_content || args?.new_string || '');

        if (!targetContent) {
            return `Error: target_content must not be empty.`;
        }

        const content = fs.readFileSync(filePath, 'utf-8');
        if (!content.includes(targetContent)) {
            return `Error: target_content not found in "${filePath}". Please view the file first to verify exact matching lines/whitespace.`;
        }

        const updated = content.replace(targetContent, replacementContent);
        fs.writeFileSync(filePath, updated, 'utf-8');
        return `Successfully updated content in "${filePath}".`;
    } catch (e: any) {
        return `Error replacing file content: ${e.message}`;
    }
}

/** Execute a shell command with safety confirmation for destructive operations. */
export async function executeRunCommand(
    workspaceRoot: string,
    args: any,
    onStageConfirmation?: (pending: IDevToolsCommandConfirmation) => void
): Promise<string> {
    try {
        const cmd = String(args?.command || args?.cmd || args?.script || '').trim();
        if (!cmd) return 'Error: No command provided.';

        const cwd = args?.cwd ? resolveWorkspacePath(workspaceRoot, args.cwd) : workspaceRoot;
        const dangerReason = args?.confirm === true ? null : isDangerousCommand(cmd);
        if (dangerReason) {
            onStageConfirmation?.({
                kind: 'command',
                summary: `${dangerReason}: ${cmd}`,
                command: cmd,
                cwd,
                createdAt: Date.now()
            });
            return `Safety check: this command involves ${dangerReason}:\n${cmd}\n\nSay "yes" or "confirm" to run it, or "cancel" to abort.`;
        }

        console.log(chalk.yellow(`[Agent Command]: Executing "${cmd}" in ${cwd}...`));

        return new Promise<string>((resolve) => {
            exec(cmd, { cwd, timeout: 45000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
                let output = '';
                if (stdout && stdout.trim()) {
                    output += `STDOUT:\n${stdout.trim()}\n`;
                }
                if (stderr && stderr.trim()) {
                    output += `STDERR:\n${stderr.trim()}\n`;
                }
                if (error) {
                    output += `\n[Command Failed with Exit Code ${error.code ?? '1'}: ${error.message}]`;
                } else if (!output.trim()) {
                    output = `[Command completed successfully with no output (Exit Code 0)]`;
                } else {
                    output += `\n[Command completed successfully (Exit Code 0)]`;
                }
                resolve(output.substring(0, 4000));
            });
        });
    } catch (e: any) {
        return `Error running command: ${e.message}`;
    }
}

/** Recursively search workspace files for a plain text or regex pattern. */
export async function executeGrepSearch(workspaceRoot: string, args: any): Promise<string> {
    try {
        const query = String(args?.query || '').trim();
        if (!query) return 'Error: query cannot be empty.';
        const searchPath = resolveWorkspacePath(workspaceRoot, args?.path || args?.search_path || '');
        const isRegex = !!args?.is_regex;

        const regex = isRegex ? new RegExp(query, 'gi') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        const results: string[] = [];

        function scan(dir: string, depth = 0) {
            if (depth > 6 || results.length >= 40) return;
            let entries: fs.Dirent[] = [];
            try {
                entries = fs.readdirSync(dir, { withFileTypes: true });
            } catch {
                return;
            }

            for (const entry of entries) {
                if (results.length >= 40) break;
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (['node_modules', '.git', 'dist', 'out', 'piper', '.vscode'].includes(entry.name)) continue;
                    scan(full, depth + 1);
                } else if (entry.isFile()) {
                    try {
                        const stat = fs.statSync(full);
                        if (stat.size > 500 * 1024) continue;
                        const content = fs.readFileSync(full, 'utf-8');
                        const lines = content.split(/\r?\n/);
                        lines.forEach((line, idx) => {
                            if (results.length >= 40) return;
                            regex.lastIndex = 0;
                            if (regex.test(line)) {
                                const rel = path.relative(workspaceRoot, full);
                                results.push(`${rel}:${idx + 1}: ${line.trim()}`);
                            }
                        });
                    } catch {}
                }
            }
        }

        scan(searchPath);
        if (results.length === 0) return `No matches found for "${query}".`;
        return `GREP RESULTS (${results.length} matches):\n` + results.join('\n');
    } catch (e: any) {
        return `Error in grep_search: ${e.message}`;
    }
}

/** Find files or directories matching a glob pattern inside the workspace. */
export async function executeFindByName(workspaceRoot: string, args: any): Promise<string> {
    try {
        const pattern = String(args?.pattern || '*').trim();
        const searchDir = resolveWorkspacePath(workspaceRoot, args?.search_dir || args?.path || '');
        const files = await glob(pattern, {
            cwd: searchDir,
            nodir: false,
            ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/out/**', '**/piper/**']
        });
        if (files.length === 0) return `No files found matching pattern "${pattern}" in ${searchDir}.`;
        const preview = files.slice(0, 40);
        return `FOUND ${files.length} ITEMS:\n` + preview.map(f => `- ${f}`).join('\n') + (files.length > 40 ? `\n...and ${files.length - 40} more.` : '');
    } catch (e: any) {
        return `Error in find_by_name: ${e.message}`;
    }
}

/** List immediate children of a workspace directory. */
export async function executeListDir(workspaceRoot: string, args: any): Promise<string> {
    try {
        const dirPath = resolveWorkspacePath(workspaceRoot, args?.path || '');
        if (!fs.existsSync(dirPath)) return `Directory not found at "${dirPath}"`;
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        const list = entries
            .filter(e => !['node_modules', '.git', 'dist', 'out', 'piper'].includes(e.name))
            .map(e => `${e.isDirectory() ? '📁 [DIR]' : '📄 [FILE]'} ${e.name}`);
        return `DIRECTORY: ${dirPath}\n\n` + list.join('\n');
    } catch (e: any) {
        return `Error in list_dir: ${e.message}`;
    }
}
