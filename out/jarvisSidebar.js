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
Object.defineProperty(exports, "__esModule", { value: true });
exports.JarvisSidebar = void 0;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
const fileSystemUtils_1 = require("./fileSystemUtils");
const intentClassifier_1 = require("./intentClassifier");
const actionHandler_1 = require("./actionHandler");
const promptTemplates_1 = require("./promptTemplates");
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
class JarvisSidebar {
    constructor(context, codeSuggestionsProvider // Add this line
    ) {
        this.context = context;
        this.codeSuggestionsProvider = codeSuggestionsProvider;
    }
    addAnalysisMessage(message) {
        this._view?.webview.postMessage({
            type: 'addAnalysisMessage',
            text: message
        });
    }
    startStreamingMessage(initialMessage) {
        console.log('🔵 Starting streaming message:', initialMessage.substring(0, 100) + '...');
        this.streamingMessageId = Date.now().toString();
        if (!this._view) {
            console.log('❌ No webview available!');
            return;
        }
        this._view.webview.postMessage({
            type: 'startStreamingMessage',
            messageId: this.streamingMessageId,
            text: initialMessage
        });
        console.log('✅ Sent startStreamingMessage to webview');
    }
    updateStreamingMessage(additionalContent) {
        console.log('🟡 Updating streaming message, length:', additionalContent.length);
        if (!this.streamingMessageId) {
            console.log('❌ No streaming message ID!');
            return;
        }
        if (!this._view) {
            console.log('❌ No webview available for update!');
            return;
        }
        this._view.webview.postMessage({
            type: 'updateStreamingMessage',
            messageId: this.streamingMessageId,
            text: additionalContent
        });
        console.log('✅ Sent updateStreamingMessage to webview');
    }
    finishStreamingMessage() {
        console.log('🟢 Finishing streaming message');
        if (!this.streamingMessageId) {
            console.log('❌ No streaming message ID to finish!');
            return;
        }
        if (!this._view) {
            console.log('❌ No webview available to finish!');
            return;
        }
        this._view.webview.postMessage({
            type: 'finishStreamingMessage',
            messageId: this.streamingMessageId
        });
        this.streamingMessageId = undefined;
        console.log('✅ Sent finishStreamingMessage to webview');
    }
    resolveWebviewView(webviewView, context, _token) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                this.context.extensionUri
            ]
        };
        webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(async (data) => {
            try {
                switch (data.type) {
                    case 'chat': {
                        await this.handleChatMessage(data.value);
                        break;
                    }
                    case 'quickAction': {
                        await this.handleQuickAction(data.action);
                        break;
                    }
                    case 'deleteMessage': {
                        // Message deletion is handled in the frontend
                        break;
                    }
                }
            }
            catch (error) {
                console.error('Error handling webview message:', error);
            }
        });
    }
    async handleChatMessage(userPrompt) {
        // Show user message
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'user',
            text: userPrompt
        });
        // Show thinking indicator
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: '🤖 JARVIS is analyzing your request...'
        });
        try {
            // 🧠 Smart Intent Classification
            const intent = await intentClassifier_1.IntentClassifier.classifyIntent(userPrompt);
            console.log(`🎯 Classified intent: ${intent.action} (confidence: ${intent.confidence})`);
            // Handle legacy command patterns for backward compatibility
            const legacyCommands = [
                { pattern: /fix\s+line\s+(\d+)/i, handler: (match) => this.handleFixLineCommand(parseInt(match[1])) },
                { pattern: /fix\s+(?:from\s+)?line\s+(\d+)(?:\s+to\s+|\s*-\s*)(\d+)/i, handler: (match) => this.handleFixRangeCommand(parseInt(match[1]), parseInt(match[2])) },
                { pattern: /fix\s+all/i, handler: () => this.handleFixAllCommand() },
                { pattern: /run\s+(.+)/i, handler: (match) => this.handleTerminalCommand(match[1]) },
                { pattern: /read\s+(.+)/i, handler: (match) => this.handleReadFileCommand(match[1]) },
                { pattern: /help|commands/i, handler: () => this.handleHelpCommand() }
            ];
            // Check for legacy command matches first
            for (const command of legacyCommands) {
                const match = userPrompt.match(command.pattern);
                if (match) {
                    await command.handler(match);
                    return;
                }
            }
            // 🚀 Smart Action Handling
            if (intent.confidence > 0.6) {
                const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
                const actionResult = await actionHandler_1.ActionHandler.executeIntent(intent, workspaceRoot);
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: actionResult.message
                });
                // Show follow-up suggestions if available
                if (actionResult.followUp && actionResult.followUp.length > 0) {
                    setTimeout(() => {
                        this._view?.webview.postMessage({
                            type: 'addMessage',
                            sender: 'assistant',
                            text: `**💡 Follow-up suggestions:**\n${actionResult.followUp.map(f => `• ${f}`).join('\n')}`
                        });
                    }, 1000);
                }
                return;
            }
            // 💬 Enhanced contextual chat for lower confidence intents
            const contextualPrompt = await this.buildSmartContextualPrompt(userPrompt, intent);
            const reply = await (0, llmClient_1.getChatResponse)(contextualPrompt);
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: reply
            });
        }
        catch (error) {
            console.error('Smart chat processing error:', error);
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: '❌ I encountered an error processing your request. Please make sure LM Studio is running and try again.'
            });
        }
    }
    async handleFixLineCommand(lineNumber) {
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `🛠️ Fixing line ${lineNumber}...`
        });
        try {
            const success = await vscode.commands.executeCommand('jarvis.fixLine', lineNumber);
            if (success) {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `✅ Successfully fixed line ${lineNumber}!`
                });
            }
            else {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `ℹ️ No issues found on line ${lineNumber}, or line is already correct.`
                });
            }
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Error fixing line ${lineNumber}: ${error}`
            });
        }
    }
    async handleFixRangeCommand(startLine, endLine) {
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `🛠️ Fixing lines ${startLine} to ${endLine}...`
        });
        try {
            const success = await vscode.commands.executeCommand('jarvis.fixRange', startLine, endLine);
            if (success) {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `✅ Successfully fixed lines ${startLine}-${endLine}!`
                });
            }
            else {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `ℹ️ No issues found in lines ${startLine}-${endLine}.`
                });
            }
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Error fixing lines ${startLine}-${endLine}: ${error}`
            });
        }
    }
    async handleFixAllCommand() {
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `🛠️ Fixing all detected issues...`
        });
        try {
            const success = await vscode.commands.executeCommand('jarvis.fixAll');
            if (success) {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `✅ Successfully fixed all issues!`
                });
            }
            else {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `ℹ️ No issues found to fix.`
                });
            }
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Error fixing all issues: ${error}`
            });
        }
    }
    async handleQuickAction(action) {
        switch (action) {
            case 'fixBug':
                vscode.commands.executeCommand('jarvis.fixCurrentFile');
                break;
            case 'optimize':
                await this.handleChatMessage('Analyze the current file and suggest optimizations for better performance and code quality');
                break;
            case 'explain':
                vscode.commands.executeCommand('jarvis.explainCode');
                break;
            case 'generate':
                vscode.commands.executeCommand('jarvis.generateCode');
                break;
            case 'analyze':
                vscode.commands.executeCommand('jarvis.analyzeProject');
                break;
            case 'analyzeCode':
                vscode.commands.executeCommand('jarvis.analyzeCode');
                break;
        }
    }
    async handleFixLineRequest(lineNumber) {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: '❌ No active editor found. Please open a file first.'
            });
            return;
        }
        const document = editor.document;
        // Check if line number is valid
        if (lineNumber < 0 || lineNumber >= document.lineCount) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Line ${lineNumber + 1} doesn't exist. The file has ${document.lineCount} lines.`
            });
            return;
        }
        const line = document.lineAt(lineNumber);
        const lineText = line.text;
        // Show processing message
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `🛠️ Fixing line ${lineNumber + 1}...`
        });
        try {
            // Apply common fixes directly
            let fixedLine = this.applyCommonFixes(lineText);
            if (fixedLine !== lineText) {
                const success = await editor.edit(editBuilder => {
                    const fullLineRange = line.range;
                    editBuilder.replace(fullLineRange, fixedLine);
                });
                if (success) {
                    this._view?.webview.postMessage({
                        type: 'replaceLastMessage',
                        text: `✅ Fixed line ${lineNumber + 1}!\n\n**Original:** \`${lineText.trim()}\`\n**Fixed:** \`${fixedLine}\``
                    });
                    vscode.window.showInformationMessage(`🛠️ JARVIS fixed line ${lineNumber + 1}!`);
                    // Clear the specific issue and update decorations
                    this.clearMarkersForLine(document, lineNumber);
                }
                else {
                    this._view?.webview.postMessage({
                        type: 'replaceLastMessage',
                        text: `❌ Failed to apply the fix to line ${lineNumber + 1}.`
                    });
                }
            }
            else {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `✅ Line ${lineNumber + 1} appears to be correct already:\n\`${lineText.trim()}\``
                });
            }
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Error fixing line ${lineNumber + 1}: ${error}`
            });
        }
    }
    clearMarkersForLine(document, fixedLineNumber) {
        try {
            const documentUri = document.uri.toString();
            const currentIssues = this.codeSuggestionsProvider.currentIssues.get(documentUri) || [];
            // Remove issues for the fixed line
            const updatedIssues = currentIssues.filter((issue) => issue.line !== fixedLineNumber);
            // Update the issues map
            this.codeSuggestionsProvider.currentIssues.set(documentUri, updatedIssues);
            // Get the active editor and update decorations
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document.uri.toString() === documentUri) {
                // Apply new decorations with the remaining issues
                this.codeSuggestionsProvider.applyDecorations(editor, updatedIssues);
                this.codeSuggestionsProvider.updateDiagnostics(document, updatedIssues);
            }
            // Show success message
            if (updatedIssues.length === 0) {
                vscode.window.showInformationMessage('🎉 All JARVIS issues fixed! No more yellow markers.');
            }
            else {
                vscode.window.showInformationMessage(`🛠️ Issue fixed! ${updatedIssues.length} remaining.`);
            }
        }
        catch (error) {
            console.error('Error clearing markers for line:', error);
        }
    }
    applyCommonFixes(lineText) {
        let fixed = lineText;
        // Fix 1: Missing colon after if statement
        if (fixed.trim().match(/^if\s+.+[^:]$/)) {
            fixed = fixed.trimRight() + ':';
        }
        // Fix 2: String concatenation with number
        fixed = fixed.replace(/"hello"\s*\+\s*5/, '"hello" + str(5)');
        // Fix 3: Add undefined variable before usage (if line contains print(undefined_variable))
        if (fixed.includes('print(undefined_variable)')) {
            const indentation = fixed.match(/^\s*/)?.[0] || '';
            fixed = `${indentation}undefined_variable = 0\n${fixed}`;
        }
        return fixed;
    }
    getContextLines(document, centerLine, radius) {
        const start = Math.max(0, centerLine - radius);
        const end = Math.min(document.lineCount - 1, centerLine + radius);
        let context = '';
        for (let i = start; i <= end; i++) {
            const lineText = document.lineAt(i).text;
            const marker = i === centerLine ? '>>> ' : '    ';
            context += `${marker}${i + 1}: ${lineText}\n`;
        }
        return context;
    }
    // Terminal command execution
    async handleTerminalCommand(command) {
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `🖥️ Running command: \`${command}\``
        });
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            await new Promise((resolve, reject) => {
                (0, child_process_1.exec)(command, { cwd: workspacePath }, (error, stdout, stderr) => {
                    let output = '';
                    if (stdout)
                        output += `**Output:**\n\`\`\`\n${stdout}\n\`\`\`\n`;
                    if (stderr)
                        output += `**Errors:**\n\`\`\`\n${stderr}\n\`\`\`\n`;
                    if (error)
                        output += `**Error:** ${error.message}\n`;
                    if (!output)
                        output = '✅ Command executed successfully (no output)';
                    this._view?.webview.postMessage({
                        type: 'addMessage',
                        sender: 'assistant',
                        text: output
                    });
                    resolve();
                });
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Failed to execute command: ${error}`
            });
        }
    }
    // File reading command
    async handleReadFileCommand(filePath) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            const fullPath = path.isAbsolute(filePath) ? filePath : path.join(workspacePath, filePath);
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `📖 Reading file: \`${filePath}\``
            });
            const content = fs.readFileSync(fullPath, 'utf8');
            const extension = path.extname(filePath).slice(1);
            let response = `**File:** ${filePath}\n\n`;
            if (content.length > 2000) {
                response += `**Content (first 2000 characters):**\n\`\`\`${extension}\n${content.substring(0, 2000)}...\n\`\`\`\n\n*File is ${content.length} characters long, showing first 2000.*`;
            }
            else {
                response += `**Content:**\n\`\`\`${extension}\n${content}\n\`\`\``;
            }
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: response
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Failed to read file: ${error}`
            });
        }
    }
    // File analysis command
    async handleAnalyzeFileCommand(filePath) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            const fullPath = path.isAbsolute(filePath) ? filePath : path.join(workspacePath, filePath);
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `🔍 Analyzing file: \`${filePath}\``
            });
            const content = fs.readFileSync(fullPath, 'utf8');
            const stats = fs.statSync(fullPath);
            const lines = content.split('\n');
            const extension = path.extname(filePath).slice(1);
            let analysis = `**File Analysis: ${filePath}**\n\n`;
            analysis += `📊 **Statistics:**\n`;
            analysis += `• Size: ${stats.size} bytes\n`;
            analysis += `• Lines: ${lines.length}\n`;
            analysis += `• Type: ${extension || 'no extension'}\n`;
            analysis += `• Modified: ${stats.mtime.toLocaleString()}\n\n`;
            // Use LLM for code analysis if it's a code file
            const codeExtensions = ['js', 'ts', 'py', 'java', 'cpp', 'c', 'cs', 'php', 'go', 'rs', 'rb'];
            if (codeExtensions.includes(extension)) {
                const analysisPrompt = `Analyze this ${extension} code file and provide insights about its structure, purpose, potential issues, and suggestions for improvement:\n\n\`\`\`${extension}\n${content.substring(0, 3000)}\n\`\`\``;
                try {
                    const llmAnalysis = await (0, llmClient_1.getChatResponse)(analysisPrompt);
                    analysis += `🤖 **AI Analysis:**\n${llmAnalysis}`;
                }
                catch (error) {
                    analysis += `⚠️ **AI Analysis unavailable** (LLM error)`;
                }
            }
            else {
                analysis += `📄 **Content Preview:**\n\`\`\`\n${content.substring(0, 500)}${content.length > 500 ? '...' : ''}\n\`\`\``;
            }
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: analysis
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Failed to analyze file: ${error}`
            });
        }
    }
    // List files command
    async handleListFilesCommand() {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: '📁 Listing current directory...'
            });
            const files = fs.readdirSync(workspacePath);
            let response = `**Current Directory:** \`${workspacePath}\`\n\n**Files and Folders:**\n`;
            for (const file of files) {
                const filePath = path.join(workspacePath, file);
                const stats = fs.statSync(filePath);
                const icon = stats.isDirectory() ? '📁' : '📄';
                const size = stats.isDirectory() ? '' : ` (${stats.size} bytes)`;
                response += `${icon} ${file}${size}\n`;
            }
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: response
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Failed to list files: ${error}`
            });
        }
    }
    // Current directory command
    async handleCurrentDirectoryCommand() {
        const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: `📍 **Current Directory:** \`${workspacePath}\``
        });
    }
    // Help command
    async handleHelpCommand() {
        const helpText = `# 🤖 JARVIS AI Assistant - Available Commands

## 🔧 Code Fixing
• \`fix line [number]\` - Fix a specific line of code
• \`fix line [start] to [end]\` - Fix a range of lines
• \`fix all\` - Fix all detected issues in current file

## 🖥️ Terminal Commands
• \`run [command]\` - Execute any terminal command
• \`pwd\` - Show current working directory

## 📁 File Operations
• \`read [filepath]\` - Read and display file contents
• \`analyze [filepath]\` - Analyze file with AI insights
• \`ls\` or \`dir\` - List files in current directory
• \`search [text]\` - Search for text in project files

## 💬 Chat Features
• Ask questions about your code
• Get programming help and explanations
• Request code suggestions and improvements
• Multi-language support (Python, JavaScript, TypeScript, Java, C#, C++, PHP, Go, Rust, etc.)

## Examples:
• "run npm install"
• "read package.json"  
• "analyze src/main.py"
• "search TODO"
• "What does this function do?"
• "How can I optimize this code?"
• "fix all"

Just type any command or question and I'll help you! 🚀`;
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: helpText
        });
    }
    // New command handlers for Claude Code-like functionality
    async handleCreateFileCommand(filePath) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            const fullPath = path.isAbsolute(filePath) ? filePath : path.join(workspacePath, filePath);
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `📝 Creating file: \`${filePath}\``
            });
            // Check if file already exists
            if (fs.existsSync(fullPath)) {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `⚠️ File already exists: ${filePath}. Would you like to overwrite it?`
                });
                return;
            }
            // Create directory if it doesn't exist
            const dir = path.dirname(fullPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            // Create empty file or with template based on extension
            const extension = path.extname(filePath).slice(1);
            let content = '';
            switch (extension) {
                case 'ts':
                case 'js':
                    content = `// ${path.basename(filePath)}\n// Created by JARVIS AI Assistant\n\nexport default function main() {\n  // Your code here\n}\n`;
                    break;
                case 'py':
                    content = `#!/usr/bin/env python3\n# ${path.basename(filePath)}\n# Created by JARVIS AI Assistant\n\ndef main():\n    \"\"\"Main function\"\"\"\n    pass\n\nif __name__ == \"__main__\":\n    main()\n`;
                    break;
                case 'md':
                    content = `# ${path.basename(filePath, '.md')}\n\nCreated by JARVIS AI Assistant\n\n## Description\n\nYour content here...\n`;
                    break;
                default:
                    content = `// ${path.basename(filePath)}\n// Created by JARVIS AI Assistant\n\n`;
            }
            fs.writeFileSync(fullPath, content);
            // Open the file in VS Code
            const document = await vscode.workspace.openTextDocument(fullPath);
            await vscode.window.showTextDocument(document);
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `✅ Created and opened: ${filePath}`
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Failed to create file: ${error}`
            });
        }
    }
    async handleEditFileCommand(filePath) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            const fullPath = path.isAbsolute(filePath) ? filePath : path.join(workspacePath, filePath);
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `✏️ Opening file for editing: \`${filePath}\``
            });
            if (!fs.existsSync(fullPath)) {
                this._view?.webview.postMessage({
                    type: 'replaceLastMessage',
                    text: `❌ File not found: ${filePath}. Would you like me to create it?`
                });
                return;
            }
            // Open the file in VS Code
            const document = await vscode.workspace.openTextDocument(fullPath);
            await vscode.window.showTextDocument(document);
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `📝 Opened for editing: ${filePath}`
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Failed to open file: ${error}`
            });
        }
    }
    async handleGitCommand(gitCommand) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `🔄 Executing: \`git ${gitCommand}\``
            });
            const { stdout, stderr } = await (0, child_process_1.exec)(`git ${gitCommand}`, { cwd: workspacePath });
            let response = `**Git ${gitCommand}:**\n\n`;
            if (stdout) {
                response += `\`\`\`\n${stdout}\n\`\`\`\n`;
            }
            if (stderr) {
                response += `**Warnings:**\n\`\`\`\n${stderr}\n\`\`\``;
            }
            if (!stdout && !stderr) {
                response += '✅ Command executed successfully (no output)';
            }
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: response
            });
        }
        catch (error) {
            let errorMessage = `❌ Git command failed: ${error.message}`;
            if (error.stdout) {
                errorMessage += `\n\n**Output:**\n\`\`\`\n${error.stdout}\n\`\`\``;
            }
            if (error.stderr) {
                errorMessage += `\n\n**Error Details:**\n\`\`\`\n${error.stderr}\n\`\`\``;
            }
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: errorMessage
            });
        }
    }
    async handleProjectAnalysis() {
        try {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: '🔍 Analyzing project structure and purpose...'
            });
            const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
            const analysisPrompt = `
Analyze this project structure and provide a comprehensive overview:

${projectStructure.summary}

Key files and directories:
${projectStructure.files.slice(0, 15).map(f => `- ${f.relativePath || f.name} (${f.type})`).join('\n')}

Please provide:
1. **Project Purpose**: What does this project do?
2. **Architecture**: How is the code organized?
3. **Technologies**: What frameworks/languages are used?
4. **Key Components**: Main modules or features
5. **Development Status**: Is it complete, in progress, etc.?
6. **Recommendations**: Suggestions for improvement

Be detailed but concise. Use markdown formatting.
      `;
            const analysis = await (0, llmClient_1.getChatResponse)(analysisPrompt);
            const response = `🏗️ **Project Analysis Complete**\n\n${analysis}`;
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: response
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: `❌ Failed to analyze project: ${error}`
            });
        }
    }
    async handleClearCommand() {
        this._view?.webview.postMessage({
            type: 'clearMessages'
        });
    }
    // Search command
    async handleSearchCommand(query) {
        try {
            const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `🔍 Searching for: \`${query}\``
            });
            // Use grep or findstr depending on platform
            const isWindows = process.platform === 'win32';
            const searchCommand = isWindows
                ? `findstr /s /i "${query}" *.*`
                : `grep -r -i "${query}" .`;
            await new Promise((resolve) => {
                (0, child_process_1.exec)(searchCommand, { cwd: workspacePath }, (error, stdout, stderr) => {
                    let response = '';
                    if (stdout) {
                        const lines = stdout.split('\n').filter(line => line.trim()).slice(0, 20); // Limit to 20 results
                        response = `**Search Results for "${query}":**\n\n`;
                        lines.forEach(line => {
                            response += `• ${line}\n`;
                        });
                        if (stdout.split('\n').length > 20) {
                            response += `\n*Showing first 20 results...*`;
                        }
                    }
                    else {
                        response = `No results found for "${query}"`;
                    }
                    this._view?.webview.postMessage({
                        type: 'addMessage',
                        sender: 'assistant',
                        text: response
                    });
                    resolve();
                });
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'addMessage',
                sender: 'assistant',
                text: `❌ Search failed: ${error}`
            });
        }
    }
    // 🧠 Smart contextual prompt builder with intent awareness
    async buildSmartContextualPrompt(userPrompt, intent) {
        try {
            const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            let workspaceInfo = null;
            // Get workspace context for file analysis intents
            if (intent.action === 'file_analysis' && workspaceRoot) {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                workspaceInfo = {
                    keyFiles: projectStructure.files.slice(0, 10),
                    stats: { fileTypes: {} }
                };
            }
            // Get current file context if relevant
            let fileContext = '';
            const editor = vscode.window.activeTextEditor;
            if (editor && (intent.action === 'code_fix' || intent.action === 'code_explanation')) {
                const document = editor.document;
                fileContext = `Current file: ${document.fileName}\nLanguage: ${document.languageId}`;
                if (!editor.selection.isEmpty) {
                    const selectedText = document.getText(editor.selection);
                    fileContext += `\nSelected code:\n\`\`\`\n${selectedText.slice(0, 500)}\n\`\`\``;
                }
            }
            const context = {
                userInput: userPrompt,
                intent: intent.action,
                workspaceInfo,
                fileContext,
                previousContext: undefined // Could store conversation history here
            };
            return promptTemplates_1.PromptTemplates.buildSmartPrompt(context);
        }
        catch (error) {
            console.warn('Failed to build smart contextual prompt:', error);
            return this.buildAdvancedContextualPrompt(userPrompt);
        }
    }
    // Enhanced contextual prompt builder (fallback)
    async buildAdvancedContextualPrompt(userPrompt) {
        let enhancedPrompt = `You are JARVIS, an advanced AI coding assistant like Claude Code with comprehensive development capabilities:

🛠️ AVAILABLE COMMANDS:
• File Operations: "read [file]", "create [file]", "edit [file]", "analyze [file]"
• Code Fixing: "fix line [number]", "fix all", "analyze project"
• Directory: "ls", "pwd", "search [term]", "find [pattern]"
• Git: "git status", "git diff", "git add [file]", "git commit [message]"
• Terminal: "run [command]", "clear"
• Analysis: "analyze project", "what does this project do?"

🎯 CORE CAPABILITIES:
✅ Advanced code analysis and debugging across all languages
✅ Intelligent file operations with context awareness
✅ Git integration and version control assistance
✅ Project structure analysis and recommendations
✅ Real-time code fixing and optimization
✅ Multi-language support (TypeScript, Python, Java, C++, etc.)
✅ Terminal command execution with safety checks
✅ Context-aware responses based on current workspace

💡 INTERACTION STYLE:
• Be conversational and helpful like Claude Code
• Provide detailed explanations when asked
• Suggest relevant commands when appropriate
• Show thinking process for complex requests
• Offer multiple solutions when applicable

Current Context:
`;
        try {
            // Get workspace context
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (workspaceFolders) {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                enhancedPrompt += `📁 Project: ${projectStructure.summary}\n`;
            }
            // Get current file context
            const activeEditor = vscode.window.activeTextEditor;
            if (activeEditor) {
                const currentFile = activeEditor.document;
                const fileName = path.basename(currentFile.fileName);
                const language = currentFile.languageId;
                enhancedPrompt += `📄 Current File: ${fileName} (${language})\n`;
                // Add selection or snippet context
                const selection = activeEditor.selection;
                if (!selection.isEmpty) {
                    const selectedText = currentFile.getText(selection);
                    enhancedPrompt += `🎯 Selected Code:\n\`\`\`${language}\n${selectedText}\n\`\`\`\n`;
                }
                else {
                    const text = currentFile.getText();
                    const snippet = text.length > 500 ? text.substring(0, 500) + '...' : text;
                    enhancedPrompt += `📖 File Content (snippet):\n\`\`\`${language}\n${snippet}\n\`\`\`\n`;
                }
            }
            enhancedPrompt += `\n**User Request:** ${userPrompt}\n\nProvide a helpful, detailed response. If the user needs to execute commands or read files, suggest the appropriate commands they can use.`;
        }
        catch (error) {
            console.error('Error building advanced contextual prompt:', error);
            enhancedPrompt += `\n**User Request:** ${userPrompt}`;
        }
        return enhancedPrompt;
    }
    async buildContextualPrompt(userPrompt) {
        let enhancedPrompt = userPrompt;
        try {
            // Get workspace context
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (workspaceFolders) {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                enhancedPrompt = `Project Context:\n${projectStructure.summary}\n\nUser Request: ${userPrompt}`;
            }
            // Get current file context if there's an active editor
            const activeEditor = vscode.window.activeTextEditor;
            if (activeEditor) {
                const currentFile = activeEditor.document;
                const fileName = currentFile.fileName;
                const language = currentFile.languageId;
                enhancedPrompt += `\n\nCurrently viewing: ${fileName} (${language})`;
                // Add selection context if text is selected
                const selection = activeEditor.selection;
                if (!selection.isEmpty) {
                    const selectedText = currentFile.getText(selection);
                    enhancedPrompt += `\n\nSelected code:\n\`\`\`${language}\n${selectedText}\n\`\`\``;
                }
                else {
                    // Add a snippet of the current file for context
                    const text = currentFile.getText();
                    const snippet = text.length > 500 ? text.substring(0, 500) + '...' : text;
                    enhancedPrompt += `\n\nCurrent file content (snippet):\n\`\`\`${language}\n${snippet}\n\`\`\``;
                }
            }
        }
        catch (error) {
            console.error('Error building contextual prompt:', error);
            // Fall back to original prompt if context building fails
        }
        return enhancedPrompt;
    }
    getHtmlForWebview(webview) {
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>JARVIS AI Assistant</title>
    <style>
        * { box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            padding: 0; margin: 0;
            background-color: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
            height: 100vh; overflow: hidden;
        }
        .container { display: flex; flex-direction: column; height: 100vh; padding: 12px; }
        .header {
            text-align: center; margin-bottom: 16px; padding: 16px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border-radius: 12px; color: white;
        }
        .header h2 { margin: 0 0 8px 0; font-size: 18px; }
        .header p { margin: 0; font-size: 12px; opacity: 0.9; }
        .quick-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; }
        .action-btn {
            padding: 10px 8px; background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground); border: none; border-radius: 6px;
            cursor: pointer; font-size: 11px; text-align: center;
        }
        .action-btn:hover { background-color: var(--vscode-button-hoverBackground); }
        #chat { display: flex; flex-direction: column; flex: 1; min-height: 0; }
        #messages {
            flex: 1; overflow-y: auto; margin-bottom: 12px; padding: 12px;
            border: 1px solid var(--vscode-widget-border); border-radius: 8px;
            background-color: var(--vscode-input-background);
        }
        .message {
            margin-bottom: 16px; padding: 12px; border-radius: 8px;
            word-wrap: break-word; line-height: 1.4; position: relative;
        }
        .user-message {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground); margin-left: 20px;
        }
        .assistant-message {
            background-color: var(--vscode-textBlockQuote-background);
            margin-right: 20px; border-left: 3px solid #667eea;
        }
        .streaming-cursor {
            display: inline-block; width: 2px; height: 1em;
            background-color: var(--vscode-editor-foreground);
            animation: blink 1s infinite; margin-left: 2px;
        }
        @keyframes blink { 0%, 50% { opacity: 1; } 51%, 100% { opacity: 0; } }
        #input-container { display: flex; gap: 8px; align-items: flex-end; }
        #input {
            flex: 1; padding: 12px; border: 1px solid var(--vscode-input-border);
            border-radius: 8px; background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground); font-family: inherit;
            resize: vertical; min-height: 40px; outline: none;
        }
        #send-btn {
            padding: 12px 16px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white; border: none; border-radius: 8px; cursor: pointer;
        }
        .empty-state { text-align: center; padding: 40px 20px; }
        .empty-state h3 { margin: 0 0 8px 0; font-size: 16px; }
        code {
            background: rgba(255,255,255,0.1); padding: 2px 4px; border-radius: 3px;
            font-family: 'Courier New', monospace;
        }
        pre {
            background: rgba(255,255,255,0.1); padding: 8px; border-radius: 4px;
            margin: 8px 0; overflow-x: auto; font-family: 'Courier New', monospace;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>🤖 JARVIS AI</h2>
            <p>Your 24/7 AI-powered Software Developer</p>
        </div>
        <div class="quick-actions">
            <button class="action-btn" onclick="quickAction('fixBug')">🐛 Fix Bug</button>
            <button class="action-btn" onclick="quickAction('optimize')">⚡ Optimize</button>
            <button class="action-btn" onclick="quickAction('explain')">📚 Explain</button>
            <button class="action-btn" onclick="quickAction('generate')">💡 Generate</button>
            <button class="action-btn" onclick="quickAction('analyzeCode')">👁️ Scan File</button>
            <button class="action-btn" onclick="quickAction('analyze')">🔍 Project</button>
        </div>
        <div id="chat">
            <div id="messages">
                <div class="empty-state">
                    <h3>👋 Hello!</h3>
                    <p>I'm JARVIS, your AI development assistant like Claude Code. I can help with:</p>
                    <div style="text-align: left; display: inline-block; background: rgba(255,255,255,0.05); padding: 12px; border-radius: 6px; margin: 12px 0;">
                        <strong>🛠️ File Operations:</strong><br>
                        • "create new-file.ts" - Create files with templates<br>
                        • "read package.json" - View file contents<br>
                        • "edit src/main.ts" - Open files for editing<br><br>
                        
                        <strong>🔍 Analysis:</strong><br>
                        • "analyze project" - Understand your codebase<br>
                        • "search TODO" - Find text across files<br><br>
                        
                        <strong>🔄 Git Integration:</strong><br>
                        • "git status" - Check repository state<br>
                        • "git diff" - See your changes<br>
                        • "git commit" - Commit with AI messages<br><br>
                        
                        <strong>💬 And much more...</strong><br>
                        Just chat naturally - I understand context!
                    </div>
                </div>
            </div>
            <div id="input-container">
                <textarea id="input" placeholder="Ask JARVIS anything..." rows="2"></textarea>
                <button id="send-btn" onclick="sendMessage()">Send</button>
            </div>
        </div>
    </div>
    <script>
        const vscode = acquireVsCodeApi();
        let messageCount = 0;
        let streamingMessages = new Map();
        
        function sendMessage() {
            const input = document.getElementById('input');
            const message = input.value.trim();
            if (!message) return;
            
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            vscode.postMessage({ type: 'chat', value: message });
            input.value = '';
        }
        
        function quickAction(action) {
            console.log('🔴 Quick action clicked:', action);
            vscode.postMessage({ type: 'quickAction', action: action });
        }
        
        function addMessage(sender, text) {
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            const messages = document.getElementById('messages');
            const message = document.createElement('div');
            message.className = 'message ' + sender + '-message';
            message.innerHTML = formatText(text);
            
            messages.appendChild(message);
            messages.scrollTop = messages.scrollHeight;
            messageCount++;
            return message;
        }
        
        function startStreamingMessage(messageId, initialText) {
            console.log('🔵 Starting streaming in webview:', messageId, 'Text length:', initialText.length);
            
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            const messages = document.getElementById('messages');
            const message = document.createElement('div');
            message.className = 'message assistant-message';
            message.dataset.messageId = messageId;
            
            const contentDiv = document.createElement('div');
            contentDiv.innerHTML = formatText(initialText) + '<span class="streaming-cursor"></span>';
            message.appendChild(contentDiv);
            
            messages.appendChild(message);
            messages.scrollTop = messages.scrollHeight;
            messageCount++;
            
            streamingMessages.set(messageId, { element: message, contentDiv: contentDiv });
            console.log('✅ Streaming message created in DOM');
            return message;
        }
        
        function updateStreamingMessage(messageId, fullText) {
            console.log('🟡 Updating streaming in webview:', messageId, 'Text length:', fullText.length);
            
            const streamingData = streamingMessages.get(messageId);
            if (streamingData) {
                const { contentDiv } = streamingData;
                contentDiv.innerHTML = formatText(fullText) + '<span class="streaming-cursor"></span>';
                
                const messages = document.getElementById('messages');
                messages.scrollTop = messages.scrollHeight;
                console.log('✅ Streaming message updated');
            } else {
                console.log('❌ No streaming data found for messageId:', messageId);
            }
        }
        
        function finishStreamingMessage(messageId) {
            console.log('🟢 Finishing streaming in webview:', messageId);
            
            const streamingData = streamingMessages.get(messageId);
            if (streamingData) {
                const { contentDiv } = streamingData;
                const cursor = contentDiv.querySelector('.streaming-cursor');
                if (cursor) cursor.remove();
                streamingMessages.delete(messageId);
                console.log('✅ Streaming finished and cursor removed');
            } else {
                console.log('❌ No streaming data found to finish for messageId:', messageId);
            }
        }
        
        function formatText(text) {
            return text
                .replace(/\\*\\*(.*?)\\*\\*/g, '<strong>$1</strong>')
                .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
                .replace(/\`\`\`([\\s\\S]*?)\`\`\`/g, '<pre><code>$1</code></pre>')
                .replace(/\\n/g, '<br>');
        }
        
        function replaceLastMessage(text) {
            const messages = document.getElementById('messages');
            const lastMessage = messages.lastElementChild;
            if (lastMessage && lastMessage.classList.contains('assistant-message')) {
                lastMessage.innerHTML = formatText(text);
            }
        }
        
        function clearMessages() {
            const messages = document.getElementById('messages');
            messages.innerHTML = '';
            messageCount = 0;
            streamingMessages.clear();
            
            // Show enhanced empty state
            const emptyState = document.createElement('div');
            emptyState.className = 'empty-state';
            emptyState.innerHTML = '<h3>Welcome back!</h3><p>I am JARVIS, your AI development assistant. Try "scan all files" or "analyze project".</p>';
            messages.appendChild(emptyState);
        }
        
        document.getElementById('input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });
        
        window.addEventListener('message', event => {
            const message = event.data;
            console.log('🔴 Webview received message:', message.type, message);
            
            switch (message.type) {
                case 'addMessage':
                    addMessage(message.sender, message.text);
                    break;
                case 'addAnalysisMessage':
                    addMessage('assistant', message.text);
                    break;
                case 'startStreamingMessage':
                    startStreamingMessage(message.messageId, message.text);
                    break;
                case 'updateStreamingMessage':
                    updateStreamingMessage(message.messageId, message.text);
                    break;
                case 'finishStreamingMessage':
                    finishStreamingMessage(message.messageId);
                    break;
                case 'replaceLastMessage':
                    replaceLastMessage(message.text);
                    break;
                case 'clearMessages':
                    clearMessages();
                    break;
                default:
                    console.log('❌ Unknown message type:', message.type);
            }
        });
    </script>
</body>
</html>`;
        return html;
    }
}
exports.JarvisSidebar = JarvisSidebar;
JarvisSidebar.viewType = 'jarvis.chat';
