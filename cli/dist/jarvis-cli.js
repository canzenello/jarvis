#!/usr/bin/env node
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const readline = __importStar(require("readline"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const node_fetch_1 = __importDefault(require("node-fetch"));
const execAsync = (0, util_1.promisify)(child_process_1.exec);
// Color utilities for terminal output
const colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    bgBlue: '\x1b[44m',
    bgGreen: '\x1b[42m'
};
class JarvisCLI {
    constructor() {
        this.conversationHistory = [];
        // Todo management for visual display
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        this.currentTodos = [];
        this.config = {
            apiUrl: 'http://localhost:1234/v1/chat/completions',
            model: 'gpt-4',
            timeout: 120000, // 2 minutes for slower models
            currentDir: process.cwd()
        };
        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            prompt: this.getPrompt()
        });
        this.setupEventHandlers();
        this.displayWelcomeMessage();
    }
    getPrompt() {
        const dir = path.basename(this.config.currentDir);
        return `${colors.cyan}jarvis${colors.reset}:${colors.blue}${dir}${colors.reset}$ `;
    }
    setupEventHandlers() {
        this.rl.on('line', async (input) => {
            await this.handleInput(input.trim());
            this.rl.setPrompt(this.getPrompt());
            this.rl.prompt();
        });
        this.rl.on('close', () => {
            this.log('\n👋 Goodbye! JARVIS is shutting down.', 'cyan');
            process.exit(0);
        });
        // Handle Ctrl+C gracefully
        process.on('SIGINT', () => {
            this.rl.close();
        });
    }
    displayWelcomeMessage() {
        console.clear();
        this.log('╔════════════════════════════════════════════════════════════════╗', 'cyan');
        this.log('║                    🤖 JARVIS AI ASSISTANT                      ║', 'cyan');
        this.log('║                     Terminal Edition                          ║', 'cyan');
        this.log('╚════════════════════════════════════════════════════════════════╝', 'cyan');
        this.log('');
        this.log('Welcome to JARVIS CLI! Your AI-powered terminal assistant.', 'green');
        this.log('Type "help" to see available commands or just chat with me!', 'yellow');
        this.log('💡 Configured for slower models - responses may take a moment', 'dim');
        this.log('');
        this.rl.prompt();
    }
    log(message, color) {
        const colorCode = color ? colors[color] : '';
        const resetCode = color ? colors.reset : '';
        console.log(`${colorCode}${message}${resetCode}`);
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async streamText(text, color, delayMs = 25) {
        const colorCode = color ? colors[color] : '';
        const resetCode = color ? colors.reset : '';
        process.stdout.write(colorCode);
        for (let i = 0; i < text.length; i++) {
            process.stdout.write(text[i]);
            if (text[i] !== ' ' && text[i] !== '\n') {
                await new Promise(resolve => setTimeout(resolve, delayMs));
            }
        }
        process.stdout.write(resetCode);
    }
    // Visual thinking system like Claude Code
    logThought(title, color = 'cyan') {
        this.log(`● ${title}`, color);
    }
    logSubItem(text, color = 'white', completed = false) {
        const checkbox = completed ? '☒' : '☐';
        // Add strikethrough effect for completed items like Claude Code
        const displayText = completed ? this.addStrikethrough(text) : text;
        this.log(`  ⎿  ${checkbox} ${displayText}`, color);
    }
    addStrikethrough(text) {
        // Add strikethrough using Unicode combining characters
        return text.split('').map(char => char + '\u0336').join('');
    }
    logToolUsage(tool, description) {
        this.log(`● ${tool}(${description})`, 'yellow');
    }
    logToolOutput(output) {
        const lines = output.split('\n');
        lines.forEach((line, index) => {
            if (index === 0) {
                this.log(`  ⎿  ${line}`, 'dim');
            }
            else {
                this.log(`     ${line}`, 'dim');
            }
        });
    }
    updateTodos(todos) {
        this.logThought('Update Todos');
        todos.forEach(todo => {
            this.logSubItem(todo.text, 'white', todo.completed);
        });
        this.log(''); // Empty line for spacing
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    showThinkingProcess(steps) {
        this.logThought('JARVIS Thinking Process', 'magenta');
        steps.forEach(step => {
            this.logSubItem(step, 'dim', false);
        });
        this.log('');
    }
    async showProgressiveThinking(steps) {
        this.logThought('JARVIS Thinking Process', 'magenta');
        // Show all steps initially as pending
        for (const step of steps) {
            this.logSubItem(step, 'dim', false);
        }
        this.log('');
        // Now update them progressively (but don't redisplay, just for timing)
        for (let i = 0; i < steps.length; i++) {
            await new Promise(resolve => setTimeout(resolve, 600));
        }
    }
    async showCompletedTodos(todos) {
        this.logThought('Update Todos', 'cyan');
        todos.forEach(todo => {
            this.logSubItem(todo.text, todo.completed ? 'green' : 'dim', todo.completed);
        });
        this.log('');
    }
    async handleInput(input) {
        if (!input)
            return;
        // Only handle system commands that should bypass LLM
        const systemCommands = [
            { pattern: /^(exit|quit|bye)$/i, handler: () => this.rl.close() },
            { pattern: /^(clear|cls)$/i, handler: () => console.clear() },
            { pattern: /^pwd$/i, handler: () => this.showCurrentDirectory() },
            { pattern: /^cd\s+(.+)$/i, handler: (match) => this.changeDirectory(match[1]) },
            { pattern: /^cd\s*$/i, handler: () => this.showCurrentDirectory() },
            { pattern: /^run\s+(.+)$/i, handler: (match) => this.executeCommand(match[1]) },
            { pattern: /^config\s*(.*)$/i, handler: (match) => this.manageConfig(match[1]) },
            { pattern: /^whoami$/i, handler: () => this.showUserInfo() },
            { pattern: /^version$/i, handler: () => this.showVersion() }
        ];
        // Check for system command matches
        for (const command of systemCommands) {
            const match = input.match(command.pattern);
            if (match) {
                await command.handler(match);
                return;
            }
        }
        // All other input goes through LLM classification
        await this.handleChat(input);
    }
    showHelp() {
        this.log('\n🤖 JARVIS CLI - Available Commands (Optimized for Slower Models):', 'bright');
        this.log('');
        this.log('📁 File & Directory Operations:', 'yellow');
        this.log('  pwd                    - Show current directory');
        this.log('  cd <directory>         - Change directory (cd .. to go up)');
        this.log('  ls / dir [directory]   - List files and folders');
        this.log('  cat / type <file>      - Display file contents');
        this.log('  read <file>            - Read file with syntax highlighting');
        this.log('  tree                   - Show directory structure');
        this.log('');
        this.log('🔍 Analysis & Search:', 'yellow');
        this.log('  analyze <file>         - AI-powered file analysis');
        this.log('  search / find <text>   - Search for text in project files');
        this.log('  fix <file>             - Analyze and fix code issues');
        this.log('');
        this.log('🖥️ System Commands:', 'yellow');
        this.log('  run <command>          - Execute any Windows command');
        this.log('  config [set|show]      - Manage JARVIS configuration');
        this.log('  whoami                 - Show user information');
        this.log('  version                - Show JARVIS version');
        this.log('');
        this.log('💬 Chat & Utilities:', 'yellow');
        this.log('  help / ?               - Show this help message');
        this.log('  clear / cls            - Clear terminal screen');
        this.log('  exit|quit|bye          - Exit JARVIS');
        this.log('');
        this.log('💡 Windows-Specific Examples:', 'green');
        this.log('   run dir /s             - Recursive directory listing');
        this.log('   run npm install        - Run npm commands');
        this.log('   run python script.py  - Run Python scripts');
        this.log('   run code .             - Open VS Code');
        this.log('   search "TODO"          - Find TODO comments');
        this.log('');
        this.log('🗨️ Or just chat with me naturally!', 'green');
        this.log('   "What files are in this folder?"');
        this.log('   "How do I fix this Python error?"');
        this.log('   "Explain this JavaScript code"');
        this.log('');
    }
    showCurrentDirectory() {
        this.log(`📍 Current Directory: ${this.config.currentDir}`, 'blue');
    }
    async changeDirectory(targetDir) {
        try {
            const newPath = path.resolve(this.config.currentDir, targetDir);
            if (fs.existsSync(newPath) && fs.statSync(newPath).isDirectory()) {
                this.config.currentDir = newPath;
                process.chdir(newPath);
                this.log(`📁 Changed to: ${this.config.currentDir}`, 'green');
            }
            else {
                this.log(`❌ Directory not found: ${targetDir}`, 'red');
            }
        }
        catch (error) {
            this.log(`❌ Failed to change directory: ${error}`, 'red');
        }
    }
    async listFiles(targetDir) {
        try {
            const dirPath = targetDir ? path.resolve(this.config.currentDir, targetDir) : this.config.currentDir;
            if (!fs.existsSync(dirPath)) {
                this.log(`❌ Directory not found: ${targetDir}`, 'red');
                return;
            }
            this.log('⚡ Enumerating directory entries...', 'dim');
            const files = fs.readdirSync(dirPath);
            this.log(`✅ Found ${files.length} items`, 'dim');
            this.log('🔄 Analyzing file types and properties...', 'dim');
            await new Promise(resolve => setTimeout(resolve, 300));
            this.log(`\n📁 Contents of: ${dirPath}`, 'blue');
            this.log('');
            // Sort files: directories first, then files
            const sortedFiles = files.sort((a, b) => {
                const aPath = path.join(dirPath, a);
                const bPath = path.join(dirPath, b);
                const aIsDir = fs.statSync(aPath).isDirectory();
                const bIsDir = fs.statSync(bPath).isDirectory();
                if (aIsDir && !bIsDir)
                    return -1;
                if (!aIsDir && bIsDir)
                    return 1;
                return a.localeCompare(b, undefined, { numeric: true });
            });
            let dirCount = 0;
            let fileCount = 0;
            for (const file of sortedFiles) {
                const filePath = path.join(dirPath, file);
                const stats = fs.statSync(filePath);
                const isDir = stats.isDirectory();
                const icon = isDir ? '📁' : '📄';
                const size = isDir ? '' : ` (${this.formatFileSize(stats.size)})`;
                const color = isDir ? 'blue' : 'white';
                const modified = stats.mtime.toLocaleDateString();
                if (isDir)
                    dirCount++;
                else
                    fileCount++;
                this.log(`${icon} ${file.padEnd(30)}${size.padEnd(12)} ${modified}`, color);
            }
            this.log('');
            this.log(`📊 Summary: ${dirCount} directories, ${fileCount} files`, 'cyan');
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to list directory: ${error}`, 'red');
        }
    }
    async readFile(filePath) {
        try {
            const fullPath = path.resolve(this.config.currentDir, filePath);
            this.log(`🔍 Locating file: ${filePath}`, 'dim');
            if (!fs.existsSync(fullPath)) {
                this.log(`❌ File not found: ${filePath}`, 'red');
                return;
            }
            this.log('✅ File found, checking permissions...', 'dim');
            this.log('📖 Reading file contents...', 'dim');
            await new Promise(resolve => setTimeout(resolve, 400));
            const content = fs.readFileSync(fullPath, 'utf8');
            const extension = path.extname(filePath).slice(1);
            const stats = fs.statSync(fullPath);
            this.log(`✅ Successfully read ${this.formatFileSize(stats.size)}`, 'dim');
            this.log(`🔤 Detected file type: ${extension || 'plaintext'}`, 'dim');
            this.log(`\n📖 File: ${filePath}`, 'blue');
            this.log('─'.repeat(60), 'dim');
            if (content.length > 5000) {
                this.log(`${content.substring(0, 5000)}...`, 'white');
                this.log(`\n[File truncated - showing first 5000 characters of ${content.length}]`, 'yellow');
            }
            else {
                this.log(content, 'white');
            }
            this.log('─'.repeat(60), 'dim');
            this.log(`📊 File Info: ${content.split('\n').length} lines, ${content.length} characters`, 'cyan');
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to read file: ${error}`, 'red');
        }
    }
    async analyzeFile(filePath) {
        try {
            const fullPath = path.resolve(this.config.currentDir, filePath);
            this.log(`🔍 Locating file: ${filePath}`, 'dim');
            if (!fs.existsSync(fullPath)) {
                this.log(`❌ File not found: ${filePath}`, 'red');
                return;
            }
            this.log('✅ File located, beginning analysis...', 'dim');
            this.log('📖 Reading file contents...', 'dim');
            await new Promise(resolve => setTimeout(resolve, 300));
            const content = fs.readFileSync(fullPath, 'utf8');
            const stats = fs.statSync(fullPath);
            const lines = content.split('\n');
            const extension = path.extname(filePath).slice(1);
            this.log('✅ File read successfully', 'dim');
            this.log('🔢 Computing file statistics...', 'dim');
            await new Promise(resolve => setTimeout(resolve, 200));
            // Basic analysis
            this.log(`\n📊 File Statistics:`, 'blue');
            this.log(`   Size: ${this.formatFileSize(stats.size)}`);
            this.log(`   Lines: ${lines.length}`);
            this.log(`   Type: ${extension || 'no extension'}`);
            this.log(`   Modified: ${stats.mtime.toLocaleString()}`);
            // AI Analysis if possible
            const codeExtensions = ['js', 'ts', 'py', 'java', 'cpp', 'c', 'cs', 'php', 'go', 'rs', 'rb'];
            if (codeExtensions.includes(extension)) {
                this.log(`\n🤖 Detected code file, preparing AI analysis...`, 'yellow');
                this.log('🧠 Connecting to language model...', 'dim');
                const analysisPrompt = `Analyze this ${extension} code file and provide insights about its structure, purpose, potential issues, and suggestions for improvement:\n\n\`\`\`${extension}\n${content.substring(0, 3000)}\n\`\`\``;
                try {
                    this.log('⚡ Generating analysis...', 'dim');
                    this.log(`\n🧠 AI Analysis:`, 'green');
                    await this.callLLMStreaming(analysisPrompt, (chunk) => {
                        process.stdout.write(chunk);
                    });
                    this.log(''); // New line after streaming
                }
                catch (error) {
                    this.log(`⚠️ AI analysis unavailable (LLM connection failed)`, 'yellow');
                }
            }
            else {
                this.log(`\n📄 Non-code file detected, skipping AI analysis`, 'dim');
            }
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to analyze file: ${error}`, 'red');
        }
    }
    async searchFiles(query) {
        try {
            this.log(`🔍 Initiating search for: "${query}"`, 'yellow');
            this.log('🏃 Preparing search algorithms...', 'dim');
            this.log('📂 Scanning project files recursively...', 'dim');
            await new Promise(resolve => setTimeout(resolve, 300));
            // Windows-optimized search
            const isWindows = process.platform === 'win32';
            let searchCommand;
            if (isWindows) {
                // Use PowerShell's Select-String for better results on Windows
                searchCommand = `powershell -Command "Get-ChildItem -Recurse -File | Select-String -Pattern '${query}' -AllMatches | Select-Object -First 20 | ForEach-Object { Write-Output ($_.Filename + ':' + $_.LineNumber + ':' + $_.Line.Trim()) }"`;
                // Fallback to findstr if PowerShell fails
                const fallbackCommand = `findstr /s /i /n "${query}" *.* 2>nul`;
                try {
                    const { stdout } = await execAsync(searchCommand, { cwd: this.config.currentDir });
                    if (stdout && stdout.trim()) {
                        this.displaySearchResults(stdout, query);
                        return;
                    }
                }
                catch (psError) {
                    // Try fallback
                    try {
                        const { stdout } = await execAsync(fallbackCommand, { cwd: this.config.currentDir });
                        if (stdout && stdout.trim()) {
                            this.displaySearchResults(stdout, query);
                            return;
                        }
                    }
                    catch (fallbackError) {
                        // Use Node.js search as last resort
                        await this.nodeJsSearch(query);
                        return;
                    }
                }
            }
            else {
                searchCommand = `grep -r -n -i "${query}" . 2>/dev/null | head -20`;
                const { stdout } = await execAsync(searchCommand, { cwd: this.config.currentDir });
                if (stdout && stdout.trim()) {
                    this.displaySearchResults(stdout, query);
                    return;
                }
            }
            this.log(`No results found for "${query}"`, 'yellow');
            this.log('');
        }
        catch (error) {
            this.log(`❌ Search failed, trying alternative method...`, 'yellow');
            await this.nodeJsSearch(query);
        }
    }
    displaySearchResults(stdout, query) {
        const lines = stdout.split('\n').filter(line => line.trim()).slice(0, 20);
        this.log(`\n📋 Search Results for "${query}":`, 'green');
        this.log('');
        lines.forEach(line => {
            // Clean up the line for better display
            const cleanLine = line.replace(/\r/g, '').trim();
            if (cleanLine) {
                this.log(`• ${cleanLine}`, 'white');
            }
        });
        if (lines.length >= 20) {
            this.log(`\n... showing first 20 results`, 'dim');
        }
        this.log('');
    }
    async nodeJsSearch(query) {
        try {
            this.log(`🔍 Searching with Node.js...`, 'dim');
            const results = [];
            const searchInDirectory = (dir) => {
                const files = fs.readdirSync(dir);
                for (const file of files) {
                    const fullPath = path.join(dir, file);
                    const stats = fs.statSync(fullPath);
                    if (stats.isDirectory() && !file.startsWith('.') && file !== 'node_modules') {
                        try {
                            searchInDirectory(fullPath);
                        }
                        catch (err) {
                            // Skip directories we can't read
                        }
                    }
                    else if (stats.isFile()) {
                        try {
                            const content = fs.readFileSync(fullPath, 'utf8');
                            const lines = content.split('\n');
                            lines.forEach((line, index) => {
                                if (line.toLowerCase().includes(query.toLowerCase())) {
                                    const relativePath = path.relative(this.config.currentDir, fullPath);
                                    results.push(`${relativePath}:${index + 1}:${line.trim()}`);
                                }
                            });
                        }
                        catch (err) {
                            // Skip files we can't read
                        }
                    }
                    if (results.length >= 20)
                        break;
                }
            };
            searchInDirectory(this.config.currentDir);
            if (results.length > 0) {
                this.log(`\n📋 Search Results for "${query}":`, 'green');
                results.slice(0, 20).forEach(result => {
                    this.log(`• ${result}`, 'white');
                });
                if (results.length > 20) {
                    this.log(`\n... and ${results.length - 20} more results`, 'dim');
                }
            }
            else {
                this.log(`No results found for "${query}"`, 'yellow');
            }
            this.log('');
        }
        catch (error) {
            this.log(`❌ Search failed: ${error}`, 'red');
        }
    }
    async executeCommand(command) {
        this.log(`🖥️ Executing: ${command}`, 'yellow');
        try {
            const { stdout, stderr } = await execAsync(command, { cwd: this.config.currentDir });
            if (stdout) {
                this.log('\n📤 Output:', 'green');
                this.log(stdout, 'white');
            }
            if (stderr) {
                this.log('\n⚠️ Errors:', 'yellow');
                this.log(stderr, 'white');
            }
            if (!stdout && !stderr) {
                this.log('✅ Command executed successfully (no output)', 'green');
            }
            this.log('');
        }
        catch (error) {
            this.log(`❌ Command failed: ${error.message}`, 'red');
            if (error.stdout) {
                this.log('\n📤 Output:', 'green');
                this.log(error.stdout, 'white');
            }
            if (error.stderr) {
                this.log('\n⚠️ Errors:', 'yellow');
                this.log(error.stderr, 'white');
            }
        }
    }
    async fixCode(filePath) {
        try {
            const fullPath = path.resolve(this.config.currentDir, filePath);
            if (!fs.existsSync(fullPath)) {
                this.log(`❌ File not found: ${filePath}`, 'red');
                return;
            }
            this.log(`🛠️ Analyzing and fixing: ${filePath}`, 'yellow');
            const content = fs.readFileSync(fullPath, 'utf8');
            const extension = path.extname(filePath).slice(1);
            const fixPrompt = `Analyze this ${extension} code and fix any issues you find. Return the corrected code:\n\n\`\`\`${extension}\n${content}\n\`\`\`\n\nPlease fix any syntax errors, logical issues, or improvements and return the complete corrected code.`;
            try {
                const fixedCode = await this.callLLM(fixPrompt);
                // Extract code from markdown if present
                const codeMatch = fixedCode.match(/```(?:\w+)?\n([\s\S]*?)\n```/);
                const cleanedCode = codeMatch ? codeMatch[1] : fixedCode;
                if (cleanedCode.trim() !== content.trim()) {
                    // Create backup
                    const backupPath = `${fullPath}.backup`;
                    fs.writeFileSync(backupPath, content);
                    // Write fixed code
                    fs.writeFileSync(fullPath, cleanedCode);
                    this.log(`✅ Code fixed! Backup saved as: ${path.basename(backupPath)}`, 'green');
                    this.log(`📝 Changes applied to: ${filePath}`, 'green');
                }
                else {
                    this.log(`✅ No issues found in the code!`, 'green');
                }
            }
            catch (error) {
                this.log(`❌ Failed to fix code: ${error}`, 'red');
            }
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to process file: ${error}`, 'red');
        }
    }
    async manageConfig(action) {
        if (!action || action === 'show') {
            this.log('\n⚙️ Current Configuration:', 'blue');
            this.log(`   API URL: ${this.config.apiUrl}`);
            this.log(`   Model: ${this.config.model}`);
            this.log(`   Timeout: ${this.config.timeout}ms`);
            this.log(`   Current Dir: ${this.config.currentDir}`);
            this.log(`   Platform: ${process.platform}`);
            this.log(`   Node.js: ${process.version}`);
            this.log('');
            this.log('💡 Use "config set" to modify settings', 'dim');
        }
        else if (action === 'set') {
            this.log('⚙️ Configuration setup coming soon...', 'yellow');
            this.log('For now, you can modify the config in the code directly.', 'dim');
        }
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async showDirectoryTree() {
        try {
            this.log('🌳 Directory Tree:', 'blue');
            // Try Windows tree command first
            if (process.platform === 'win32') {
                try {
                    const { stdout } = await execAsync('tree /f', { cwd: this.config.currentDir });
                    this.log(stdout, 'white');
                    return;
                }
                catch (error) {
                    // Fallback to PowerShell if tree command fails
                    try {
                        const psCommand = `powershell -Command "Get-ChildItem -Recurse | Format-Table -Property Mode, LastWriteTime, Length, Name"`;
                        const { stdout } = await execAsync(psCommand, { cwd: this.config.currentDir });
                        this.log(stdout, 'white');
                        return;
                    }
                    catch (psError) {
                        // Use Node.js implementation as fallback
                    }
                }
            }
            // Node.js fallback for directory tree
            this.showNodeTree(this.config.currentDir, '', 0);
        }
        catch (error) {
            this.log(`❌ Failed to show directory tree: ${error}`, 'red');
        }
    }
    showNodeTree(dir, prefix, depth) {
        if (depth > 3)
            return; // Limit depth to avoid too much output
        try {
            const files = fs.readdirSync(dir);
            const filteredFiles = files.filter(file => !file.startsWith('.') &&
                file !== 'node_modules' &&
                file !== 'dist' &&
                file !== 'build');
            filteredFiles.forEach((file, index) => {
                const fullPath = path.join(dir, file);
                const isLast = index === filteredFiles.length - 1;
                const connector = isLast ? '└── ' : '├── ';
                const stats = fs.statSync(fullPath);
                const icon = stats.isDirectory() ? '📁' : '📄';
                this.log(`${prefix}${connector}${icon} ${file}`, stats.isDirectory() ? 'blue' : 'white');
                if (stats.isDirectory()) {
                    const newPrefix = prefix + (isLast ? '    ' : '│   ');
                    this.showNodeTree(fullPath, newPrefix, depth + 1);
                }
            });
        }
        catch (error) {
            // Skip directories we can't read
        }
    }
    async showUserInfo() {
        try {
            const username = process.env.USERNAME || process.env.USER || 'Unknown';
            const hostname = process.env.COMPUTERNAME || process.env.HOSTNAME || 'Unknown';
            const platform = process.platform;
            const arch = process.arch;
            this.log('\n👤 User Information:', 'blue');
            this.log(`   Username: ${username}`);
            this.log(`   Computer: ${hostname}`);
            this.log(`   Platform: ${platform}`);
            this.log(`   Architecture: ${arch}`);
            this.log(`   Working Directory: ${this.config.currentDir}`);
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to get user info: ${error}`, 'red');
        }
    }
    showVersion() {
        this.log('\n🤖 JARVIS CLI Version Information:', 'blue');
        this.log('   JARVIS CLI: 1.0.0');
        this.log('   Windows Terminal Edition');
        this.log(`   Node.js: ${process.version}`);
        this.log(`   Platform: ${process.platform} ${process.arch}`);
        this.log('   AI-Powered Terminal Assistant');
        this.log('');
        this.log('   🌟 Features: Code Analysis, File Operations, AI Chat, Terminal Commands');
        this.log('');
    }
    async analyzeProjectPurpose() {
        try {
            this.logToolUsage('FileSystemAnalyzer', 'Examining project structure');
            await new Promise(resolve => setTimeout(resolve, 300));
            const files = fs.readdirSync(this.config.currentDir);
            const analysis = [];
            this.logToolOutput('Found ' + files.length + ' items to analyze');
            this.logToolOutput('Scanning for project indicators...');
            // Check for package.json (Node.js project)
            if (files.includes('package.json')) {
                try {
                    const packageContent = fs.readFileSync(path.join(this.config.currentDir, 'package.json'), 'utf8');
                    const packageData = JSON.parse(packageContent);
                    analysis.push(`📦 **Node.js Project**: ${packageData.description || packageData.name || 'JavaScript/TypeScript project'}`);
                    if (packageData.scripts) {
                        const scripts = Object.keys(packageData.scripts);
                        analysis.push(`🔧 **Available Scripts**: ${scripts.join(', ')}`);
                    }
                }
                catch (error) {
                    analysis.push('📦 **Node.js Project**: Package.json detected');
                }
            }
            // Check for TypeScript config
            if (files.includes('tsconfig.json')) {
                analysis.push('📘 **TypeScript**: Configured for type-safe JavaScript development');
            }
            // Check for VS Code extension files
            if (files.some(f => f.includes('extension'))) {
                analysis.push('🔌 **VS Code Extension**: This appears to be a Visual Studio Code extension project');
            }
            // Analyze source directories
            const srcDirs = files.filter(f => {
                try {
                    return fs.statSync(path.join(this.config.currentDir, f)).isDirectory() &&
                        (f === 'src' || f === 'lib' || f === 'app');
                }
                catch {
                    return false;
                }
            });
            if (srcDirs.length > 0) {
                analysis.push(`📁 **Source Code**: Found in ${srcDirs.join(', ')} directories`);
            }
            // Check for CLI tools
            if (files.includes('cli') || files.some(f => f.includes('cli'))) {
                analysis.push('⚡ **CLI Tool**: Contains command-line interface components');
            }
            // Check for test files
            const testFiles = files.filter(f => f.includes('test') || f.includes('spec'));
            if (testFiles.length > 0) {
                analysis.push(`🧪 **Testing**: ${testFiles.length} test files found`);
            }
            // Check for Python files
            const pythonFiles = files.filter(f => f.endsWith('.py'));
            if (pythonFiles.length > 0) {
                analysis.push(`🐍 **Python Scripts**: ${pythonFiles.length} Python files for testing/utilities`);
            }
            // Check for documentation
            const docFiles = files.filter(f => f.endsWith('.md') || f.includes('README'));
            if (docFiles.length > 0) {
                analysis.push(`📚 **Documentation**: ${docFiles.join(', ')}`);
            }
            await new Promise(resolve => setTimeout(resolve, 400));
            this.updateTodos([
                { text: 'Scan directory for files and folders', completed: true },
                { text: 'Analyze file types and structure', completed: true },
                { text: 'Generate project purpose analysis', completed: false }
            ]);
            this.logThought('Project Analysis Complete', 'blue');
            if (analysis.length > 0) {
                analysis.forEach(item => {
                    this.logSubItem(item.replace(/\*\*/g, ''), 'white', true);
                });
            }
            else {
                this.logSubItem('General file directory - no specific project type detected', 'white', true);
            }
            // Try AI analysis if available
            try {
                this.logToolUsage('LLMAnalyzer', 'Connecting to language model for deeper analysis');
                const fileList = files.slice(0, 20).join(', ');
                const aiPrompt = `Analyze this project structure and explain what this project does. Files: ${fileList}`;
                this.logToolOutput('Generating AI insights...');
                this.logThought('AI Analysis Results', 'green');
                process.stdout.write('  ⎿  '); // Indent for AI response
                await this.callLLMStreaming(aiPrompt, (chunk) => {
                    process.stdout.write(chunk);
                });
                this.log('\n'); // New line after streaming
                // Show final completion
                this.log('\n');
                this.logThought('Final Status', 'cyan');
                this.logSubItem('Scan directory for files and folders', 'green', true);
                this.logSubItem('Analyze file types and structure', 'green', true);
                this.logSubItem('Generate project purpose analysis', 'green', true);
            }
            catch (error) {
                this.logToolOutput('⚠️ AI analysis unavailable (LLM connection failed)');
            }
            this.log('');
        }
        catch (error) {
            this.log(`❌ Failed to analyze project: ${error}`, 'red');
        }
    }
    async handleChat(input) {
        // Use LLM to classify user intent
        await this.showProgressiveThinking([
            'Analyzing user request intent',
            'Determining appropriate action',
            'Executing task'
        ]);
        this.logToolUsage('IntentClassifier', 'Using AI to understand user request');
        try {
            const result = await this.classifyUserIntent(input);
            this.logToolOutput(`Classified intent: ${result.intent}${result.target ? `, target: ${result.target}` : ''}`);
            // Route to appropriate handler based on AI classification
            switch (result.intent) {
                case 'FIX_FILE':
                    this.logThought('Executing code fix', 'green');
                    const fileToFix = this.extractFileName(input) || input.replace(/^fix\s+(?:file\s+)?/i, '').trim();
                    this.logToolUsage('CodeFixer', `Fixing: ${fileToFix}`);
                    await this.fixCode(fileToFix);
                    break;
                case 'LIST_FILES':
                    this.logThought('Executing file listing', 'green');
                    this.logToolUsage('DirectoryScanner', this.config.currentDir);
                    await this.listFiles();
                    break;
                case 'ANALYZE_PROJECT':
                    this.logThought('Executing project analysis', 'green');
                    await this.showCompletedTodos([
                        { text: 'Scan directory for files and folders', completed: false },
                        { text: 'Analyze file types and structure', completed: false },
                        { text: 'Generate project purpose analysis', completed: false }
                    ]);
                    this.logToolUsage('DirectoryScanner', this.config.currentDir);
                    await this.listFiles();
                    await this.showCompletedTodos([
                        { text: 'Scan directory for files and folders', completed: true },
                        { text: 'Analyze file types and structure', completed: false },
                        { text: 'Generate project purpose analysis', completed: false }
                    ]);
                    await this.analyzeProjectPurpose();
                    break;
                case 'SEARCH_TEXT':
                    this.logThought('Executing text search', 'green');
                    const searchQuery = result.target || input.replace(/^(search|find)\s+/i, '').trim();
                    this.logToolUsage('TextSearcher', `Searching for: "${searchQuery}"`);
                    await this.searchFiles(searchQuery);
                    break;
                case 'READ_FILE':
                    this.logThought('Executing file read', 'green');
                    const fileToRead = result.target || input.replace(/^(read|show|open)\s+/i, '').trim();
                    this.logToolUsage('FileReader', `Reading: ${fileToRead}`);
                    await this.readFile(fileToRead);
                    break;
                case 'ANALYZE_FILE':
                    this.logThought('Executing file analysis', 'green');
                    const fileToAnalyze = this.extractFileName(input) || input.replace(/^analyze\s+/i, '').trim();
                    this.logToolUsage('FileAnalyzer', `Analyzing: ${fileToAnalyze}`);
                    await this.analyzeFile(fileToAnalyze);
                    break;
                case 'GIT_STATUS':
                    this.logThought('Checking Git status', 'green');
                    await this.gitStatus();
                    break;
                case 'GIT_DIFF':
                    this.logThought('Showing Git changes', 'green');
                    const diffFile = result.target; // Could extract filename if provided
                    await this.gitDiff(diffFile);
                    break;
                case 'GIT_COMMIT':
                    this.logThought('Creating Git commit', 'green');
                    const commitMessage = result.target; // Could extract message if provided
                    await this.gitCommit(commitMessage);
                    break;
                case 'GIT_LOG':
                    this.logThought('Showing Git history', 'green');
                    await this.gitLog();
                    break;
                case 'HELP':
                    this.logThought('Showing help information', 'green');
                    this.showHelp();
                    break;
                case 'CHAT':
                default:
                    this.logThought('Engaging in conversation', 'green');
                    // Build contextual prompt
                    const contextPrompt = this.buildContextualPrompt(input);
                    this.logToolUsage('LLMChat', 'Processing user query with AI model');
                    this.logToolOutput('Connecting to language model...');
                    this.logToolOutput('⏳ This may take a moment with slower models...');
                    this.logThought('JARVIS Response', 'green');
                    process.stdout.write('  ⎿  ');
                    let fullResponse = '';
                    // Stream the response
                    await this.callLLMStreaming(contextPrompt, (chunk) => {
                        process.stdout.write(chunk);
                        fullResponse += chunk;
                    });
                    this.log('\n'); // New line after streaming response
                    // Add to conversation history
                    this.conversationHistory.push({ role: 'user', content: input }, { role: 'assistant', content: fullResponse });
                    // Keep history manageable
                    if (this.conversationHistory.length > 20) {
                        this.conversationHistory = this.conversationHistory.slice(-20);
                    }
                    break;
            }
        }
        catch (error) {
            this.log('❌ Sorry, I encountered an error. Please check if LM Studio is running.', 'red');
            this.log(`   Error: ${error}`, 'dim');
        }
    }
    buildContextualPrompt(userInput) {
        const context = {
            currentDir: this.config.currentDir,
            platform: process.platform,
            nodeVersion: process.version
        };
        let prompt = `You are JARVIS, an advanced AI terminal assistant. You can help with coding questions, explain concepts, troubleshoot issues, and provide guidance.

Current Context:
• Working Directory: ${context.currentDir}
• Platform: ${context.platform}
• Node.js: ${context.nodeVersion}

For file operations, I automatically handle common requests like "what's in my folder" by executing the appropriate commands directly. For other questions, provide helpful answers and guidance.

Available commands users can run:
- "ls" or "dir" - list files
- "read <filename>" - view file contents  
- "analyze <filename>" - code analysis
- "search <text>" - find text in files
- "tree" - project structure

User: ${userInput}

Provide a helpful response. If they need file information and I haven't already shown it, suggest the appropriate command.`;
        return prompt;
    }
    async callLLM(prompt) {
        const response = await (0, node_fetch_1.default)(this.config.apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: this.config.model,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.7,
                max_tokens: 1000
            })
        });
        if (!response.ok) {
            throw new Error(`LLM API error: ${response.status} ${response.statusText}`);
        }
        const data = await response.json();
        return data.choices[0]?.message?.content || 'No response received';
    }
    async callLLMStreaming(prompt, onChunk) {
        try {
            // Try streaming first
            const response = await (0, node_fetch_1.default)(this.config.apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model: this.config.model,
                    messages: [{ role: 'user', content: prompt }],
                    temperature: 0.7,
                    max_tokens: 1000,
                    stream: true
                })
            });
            if (!response.ok) {
                throw new Error(`LLM API error: ${response.status} ${response.statusText}`);
            }
            let fullResponse = '';
            if (response.body) {
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    const chunk = decoder.decode(value);
                    const lines = chunk.split('\n').filter(line => line.trim());
                    for (const line of lines) {
                        if (line.startsWith('data: ')) {
                            const data = line.slice(6);
                            if (data === '[DONE]')
                                break;
                            try {
                                const parsed = JSON.parse(data);
                                const content = parsed.choices?.[0]?.delta?.content;
                                if (content) {
                                    fullResponse += content;
                                    if (onChunk) {
                                        onChunk(content);
                                    }
                                }
                            }
                            catch (e) {
                                // Skip invalid JSON chunks
                            }
                        }
                    }
                }
            }
            return fullResponse || 'No response received';
        }
        catch (error) {
            // Fallback to simulated streaming with regular LLM call
            return await this.callLLMWithSimulatedStreaming(prompt, onChunk);
        }
    }
    async callLLMWithSimulatedStreaming(prompt, onChunk) {
        try {
            // Get the full response first
            const fullResponse = await this.callLLM(prompt);
            // Simulate streaming by outputting word by word
            if (onChunk && fullResponse) {
                const words = fullResponse.split(' ');
                for (let i = 0; i < words.length; i++) {
                    const word = words[i];
                    const isLastWord = i === words.length - 1;
                    // Output the word
                    onChunk(word);
                    // Add space if not the last word
                    if (!isLastWord) {
                        onChunk(' ');
                    }
                    // Slower delay to match slower model response time
                    await new Promise(resolve => setTimeout(resolve, 80 + Math.random() * 120));
                }
            }
            return fullResponse;
        }
        catch (error) {
            throw error;
        }
    }
    formatFileSize(bytes) {
        const sizes = ['B', 'KB', 'MB', 'GB'];
        if (bytes === 0)
            return '0 B';
        const i = Math.floor(Math.log(bytes) / Math.log(1024));
        return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
    }
    // Git Operations Class
    async gitStatus() {
        try {
            this.logToolUsage('GitStatus', 'Checking repository status');
            const { stdout: status } = await execAsync('git status --porcelain', { cwd: this.config.currentDir });
            const { stdout: branch } = await execAsync('git branch --show-current', { cwd: this.config.currentDir });
            this.logThought('Git Repository Status', 'blue');
            this.logSubItem(`Branch: ${branch.trim()}`, 'cyan', true);
            if (status.trim()) {
                const lines = status.trim().split('\n');
                this.logSubItem(`${lines.length} changes detected`, 'yellow', true);
                lines.forEach(line => {
                    const status = line.substring(0, 2);
                    const file = line.substring(3);
                    let statusText = '';
                    let color = 'white';
                    if (status.includes('M')) {
                        statusText = 'Modified';
                        color = 'yellow';
                    }
                    else if (status.includes('A')) {
                        statusText = 'Added';
                        color = 'green';
                    }
                    else if (status.includes('D')) {
                        statusText = 'Deleted';
                        color = 'red';
                    }
                    else if (status.includes('??')) {
                        statusText = 'Untracked';
                        color = 'dim';
                    }
                    else {
                        statusText = 'Changed';
                        color = 'white';
                    }
                    this.logSubItem(`${statusText}: ${file}`, color, true);
                });
            }
            else {
                this.logSubItem('Working directory clean', 'green', true);
            }
            this.log('');
        }
        catch (error) {
            this.logToolOutput('❌ Not a git repository or git not available');
        }
    }
    async gitDiff(file) {
        try {
            this.logToolUsage('GitDiff', file ? `Showing changes in ${file}` : 'Showing all changes');
            const command = file ? `git diff ${file}` : 'git diff';
            const { stdout: diff } = await execAsync(command, { cwd: this.config.currentDir });
            if (diff.trim()) {
                this.logThought('Git Changes', 'blue');
                this.logToolOutput('Diff output:');
                // Show first 20 lines of diff to avoid overwhelming output
                const lines = diff.split('\n');
                const displayLines = lines.slice(0, 20);
                displayLines.forEach(line => {
                    let color = 'white';
                    if (line.startsWith('+'))
                        color = 'green';
                    else if (line.startsWith('-'))
                        color = 'red';
                    else if (line.startsWith('@@'))
                        color = 'cyan';
                    this.log(`     ${line}`, color);
                });
                if (lines.length > 20) {
                    this.logToolOutput(`... ${lines.length - 20} more lines (truncated)`);
                }
            }
            else {
                this.logToolOutput('No changes to display');
            }
            this.log('');
        }
        catch (error) {
            this.logToolOutput('❌ Failed to get git diff');
        }
    }
    async gitCommit(message) {
        try {
            this.logThought('Preparing Git Commit', 'blue');
            // Check if there are changes to commit
            const { stdout: status } = await execAsync('git status --porcelain', { cwd: this.config.currentDir });
            if (!status.trim()) {
                this.logToolOutput('❌ No changes to commit');
                return;
            }
            this.logToolUsage('GitCommit', 'Analyzing changes for commit');
            // If no message provided, generate one with AI
            if (!message) {
                this.logToolOutput('Generating AI commit message...');
                const { stdout: diff } = await execAsync('git diff --cached', { cwd: this.config.currentDir });
                const { stdout: statusLong } = await execAsync('git status', { cwd: this.config.currentDir });
                const commitPrompt = `Generate a concise git commit message for these changes:

STATUS:
${statusLong}

DIFF:
${diff.substring(0, 2000)}

Follow conventional commit format. Be specific about what changed. Max 50 characters for first line.

COMMIT MESSAGE:`;
                try {
                    message = await this.callLLM(commitPrompt);
                    message = message.trim().split('\n')[0]; // Take first line only
                    this.logToolOutput(`Generated message: "${message}"`);
                }
                catch (error) {
                    message = 'Update files'; // Fallback
                    this.logToolOutput('Using fallback commit message');
                }
            }
            // Stage all changes and commit
            await execAsync('git add .', { cwd: this.config.currentDir });
            await execAsync(`git commit -m "${message}"`, { cwd: this.config.currentDir });
            this.logThought('Commit Successful', 'green');
            this.logSubItem(`Message: ${message}`, 'green', true);
            this.logSubItem('All changes committed', 'green', true);
            this.log('');
        }
        catch (error) {
            this.logToolOutput(`❌ Commit failed: ${error}`);
        }
    }
    async gitLog(count = 5) {
        try {
            this.logToolUsage('GitLog', `Showing last ${count} commits`);
            const { stdout: log } = await execAsync(`git log --oneline -${count}`, { cwd: this.config.currentDir });
            this.logThought('Recent Commits', 'blue');
            if (log.trim()) {
                const commits = log.trim().split('\n');
                commits.forEach(commit => {
                    const [hash, ...messageParts] = commit.split(' ');
                    const message = messageParts.join(' ');
                    this.logSubItem(`${hash} ${message}`, 'white', true);
                });
            }
            else {
                this.logSubItem('No commits found', 'dim', true);
            }
            this.log('');
        }
        catch (error) {
            this.logToolOutput('❌ Failed to get git log');
        }
    }
    // Helper method to extract filename from user input
    extractFileName(input) {
        // Look for common file patterns
        const filePatterns = [
            /(?:fix|read|analyze|edit)\s+(?:file\s+)?([^\s]+\.[a-zA-Z]+)/i,
            /([^\s]+\.py|[^\s]+\.js|[^\s]+\.ts|[^\s]+\.java|[^\s]+\.cpp|[^\s]+\.c|[^\s]+\.h|[^\s]+\.cs|[^\s]+\.php|[^\s]+\.rb|[^\s]+\.go|[^\s]+\.rs|[^\s]+\.json|[^\s]+\.xml|[^\s]+\.html|[^\s]+\.css|[^\s]+\.md)/i
        ];
        for (const pattern of filePatterns) {
            const match = input.match(pattern);
            if (match) {
                return match[1] || match[0];
            }
        }
        return null;
    }
    // LLM-powered intent classification
    async classifyUserIntent(userInput) {
        const classificationPrompt = `JARVIS INTENT CLASSIFIER

USER INPUT: "${userInput}"

IF the user wants to fix/repair code in a file → FIX_FILE
IF the user wants to understand what files do or what their project is about → ANALYZE_PROJECT
IF the user just wants to list files without explanation → LIST_FILES  
IF the user wants to search for text inside files → SEARCH_TEXT
IF the user wants to read one specific file → READ_FILE
IF the user wants to analyze a specific file → ANALYZE_FILE
IF the user wants git status/changes/commits → GIT_STATUS
IF the user wants to see git changes/diff → GIT_DIFF  
IF the user wants to commit changes → GIT_COMMIT
IF the user wants git history/log → GIT_LOG
IF the user wants help → HELP
OTHERWISE → CHAT

EXAMPLES:
"fix file test.py" → FIX_FILE
"fix test_errors.py" → FIX_FILE
"repair code in main.js" → FIX_FILE
"search my files and tell me what they are" → ANALYZE_PROJECT
"what do these files do" → ANALYZE_PROJECT
"show me files" → LIST_FILES
"find TODO" → SEARCH_TEXT
"read main.py" → READ_FILE
"analyze main.py" → ANALYZE_FILE
"git status" → GIT_STATUS
"show changes" → GIT_DIFF
"commit changes" → GIT_COMMIT
"git log" → GIT_LOG

RESPOND WITH ONLY ONE WORD: FIX_FILE, ANALYZE_PROJECT, LIST_FILES, SEARCH_TEXT, READ_FILE, ANALYZE_FILE, GIT_STATUS, GIT_DIFF, GIT_COMMIT, GIT_LOG, HELP, or CHAT

CLASSIFICATION:`;
        try {
            const response = await this.callLLM(classificationPrompt);
            console.log(`[DEBUG] LLM Raw Response: "${response}"`); // Debug output
            // Extract the intent from the response (should be a single word)
            const cleanResponse = response.trim().toUpperCase();
            const intentMatch = cleanResponse.match(/FIX_FILE|ANALYZE_PROJECT|LIST_FILES|SEARCH_TEXT|READ_FILE|ANALYZE_FILE|GIT_STATUS|GIT_DIFF|GIT_COMMIT|GIT_LOG|HELP|CHAT/);
            let result;
            if (intentMatch) {
                result = { intent: intentMatch[0] };
                console.log(`[DEBUG] Extracted intent: ${result.intent}`);
            }
            else {
                console.log(`[DEBUG] No valid intent found in response, using fallback`);
                // Enhanced fallback pattern matching
                const lowerInput = userInput.toLowerCase();
                // Git operations
                if (lowerInput.includes('git status') || (lowerInput.includes('status') && lowerInput.includes('git'))) {
                    return { intent: 'GIT_STATUS' };
                }
                if (lowerInput.includes('git diff') || lowerInput.includes('show changes') || lowerInput.includes('git changes')) {
                    return { intent: 'GIT_DIFF' };
                }
                if (lowerInput.includes('commit') || lowerInput.includes('git commit')) {
                    return { intent: 'GIT_COMMIT' };
                }
                if (lowerInput.includes('git log') || lowerInput.includes('git history')) {
                    return { intent: 'GIT_LOG' };
                }
                // Original file operations
                if ((lowerInput.includes('search') || lowerInput.includes('find')) &&
                    (lowerInput.includes('files') || lowerInput.includes('my files')) &&
                    (lowerInput.includes('what') || lowerInput.includes('tell me') || lowerInput.includes('are'))) {
                    console.log(`[DEBUG] Fallback pattern matched: ANALYZE_PROJECT`);
                    return { intent: 'ANALYZE_PROJECT' };
                }
                return { intent: 'CHAT' };
            }
            // Validate the response
            const validIntents = ['FIX_FILE', 'LIST_FILES', 'ANALYZE_PROJECT', 'SEARCH_TEXT', 'READ_FILE', 'ANALYZE_FILE', 'GIT_STATUS', 'GIT_DIFF', 'GIT_COMMIT', 'GIT_LOG', 'CHAT', 'HELP'];
            if (validIntents.includes(result.intent)) {
                console.log(`[DEBUG] Valid intent classified: ${result.intent}`);
                return result;
            }
            else {
                console.log(`[DEBUG] Invalid intent, defaulting to CHAT: ${result.intent}`);
                return { intent: 'CHAT' };
            }
        }
        catch (error) {
            console.log(`[DEBUG] LLM call failed: ${error}`);
            // Fallback to CHAT if LLM call fails
            return { intent: 'CHAT' };
        }
    }
    start() {
        this.rl.prompt();
    }
}
// Start JARVIS CLI
const jarvis = new JarvisCLI();
jarvis.start();
//# sourceMappingURL=jarvis-cli.js.map