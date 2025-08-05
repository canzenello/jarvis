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
exports.ModelStatusBarProvider = void 0;
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
const jarvisSidebar_1 = require("./jarvisSidebar");
const fileSystemUtils_1 = require("./fileSystemUtils");
const codeSuggestionsProvider_1 = require("./codeSuggestionsProvider");
const inlineSuggestionsProvider_1 = require("./inlineSuggestionsProvider");
const dynamicCodeAnalyzer_1 = require("./dynamicCodeAnalyzer");
const storageManager_1 = require("./storageManager");
class ModelStatusBarProvider {
    constructor(context) {
        this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        this.statusBarItem.command = 'jarvis.showCurrentModel';
        this.statusBarItem.tooltip = 'Click to see model info';
        context.subscriptions.push(this.statusBarItem);
        this.updateModelDisplay();
        this.updateInterval = setInterval(() => this.updateModelDisplay(), 30000);
        context.subscriptions.push({
            dispose: () => {
                if (this.updateInterval) {
                    clearInterval(this.updateInterval);
                }
            }
        });
    }
    async updateModelDisplay() {
        try {
            const currentModel = await llmClient_1.LLMConfig.getCurrentModel();
            const modelName = currentModel.length > 20
                ? currentModel.substring(0, 17) + '...'
                : currentModel;
            this.statusBarItem.text = `🤖 ${modelName}`;
            this.statusBarItem.backgroundColor = undefined;
            this.statusBarItem.show();
        }
        catch (error) {
            this.statusBarItem.text = '🤖 No Model';
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            this.statusBarItem.show();
        }
    }
    async forceUpdate() {
        llmClient_1.LLMConfig.clearModelCache();
        await this.updateModelDisplay();
    }
}
exports.ModelStatusBarProvider = ModelStatusBarProvider;
function activate(context) {
    console.log('🤖 JARVIS AI Assistant is now active!');
    // Initialize storage manager first
    storageManager_1.StorageManager.initialize(context);
    vscode.window.showInformationMessage('🤖 JARVIS AI Assistant activated! Multi-language code assistant ready.');
    // Initialize components
    const codeSuggestionsProvider = new codeSuggestionsProvider_1.CodeSuggestionsProvider(context);
    global.codeSuggestionsProvider = codeSuggestionsProvider;
    const codeAnalyzer = new dynamicCodeAnalyzer_1.DynamicCodeAnalyzer();
    // Initialize inline suggestions
    const inlineSuggestionsProvider = new inlineSuggestionsProvider_1.InlineSuggestionsProvider(context);
    const inlineProvider = vscode.languages.registerInlineCompletionItemProvider({ scheme: 'file' }, inlineSuggestionsProvider);
    context.subscriptions.push(inlineProvider);
    // Register JARVIS sidebar
    const jarvisSidebar = new jarvisSidebar_1.JarvisSidebar(context, codeSuggestionsProvider);
    const sidebarProvider = vscode.window.registerWebviewViewProvider('jarvis.chat', jarvisSidebar, { webviewOptions: { retainContextWhenHidden: true } });
    context.subscriptions.push(sidebarProvider);
    // Initialize model status bar
    const modelStatusBar = new ModelStatusBarProvider(context);
    // ========== CORE ANALYSIS COMMANDS ==========
    // Command: Analyze current file
    const analyzeCodeCommand = vscode.commands.registerCommand('jarvis.analyzeCode', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor found. Please open a code file.');
            return;
        }
        const language = editor.document.languageId;
        console.log(`🔍 Starting analysis for ${language} file`);
        await codeSuggestionsProvider.analyzeCurrentFile();
    });
    context.subscriptions.push(analyzeCodeCommand);
    // Command: Clear suggestions
    const clearSuggestionsCommand = vscode.commands.registerCommand('jarvis.clearSuggestions', () => {
        codeSuggestionsProvider.clearDecorations();
        vscode.window.showInformationMessage('🧹 JARVIS suggestions cleared.');
    });
    context.subscriptions.push(clearSuggestionsCommand);
    // ========== FIX COMMANDS WITH MULTI-LANGUAGE SUPPORT ==========
    // Command: Fix single line
    const fixLineCommand = vscode.commands.registerCommand('jarvis.fixLine', async (lineNumber) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            console.log('❌ No active editor found');
            return false;
        }
        const document = editor.document;
        const documentUri = document.uri.toString();
        const language = document.languageId;
        console.log(`🔧 Fixing line ${lineNumber} in ${language} file`);
        const currentIssues = codeSuggestionsProvider.currentIssues.get(documentUri) || [];
        const zeroBasedLineNumber = lineNumber - 1;
        const lineIssues = currentIssues.filter(issue => issue.line === zeroBasedLineNumber);
        console.log(`📋 Found ${lineIssues.length} issues on line ${lineNumber}`);
        // If no stored issues, analyze fresh
        if (lineIssues.length === 0) {
            console.log('🔄 Running fresh analysis...');
            const freshIssues = codeAnalyzer.analyzeCode(document);
            const freshLineIssues = freshIssues.filter(issue => issue.line === zeroBasedLineNumber);
            if (freshLineIssues.length === 0) {
                console.log(`ℹ️ No ${language} issues found on line ${lineNumber}`);
                return false;
            }
            // Apply fresh fixes
            for (const issue of freshLineIssues) {
                if (issue.suggestedFix) {
                    console.log(`🔧 Applying ${language} fix: ${issue.id}`);
                    console.log(`   Fix: "${issue.suggestedFix}"`);
                    try {
                        const success = await editor.edit(editBuilder => {
                            if (issue.replaceWholeLine) {
                                const currentLineText = document.lineAt(issue.line).text;
                                const lineRange = new vscode.Range(issue.line, 0, issue.line, currentLineText.length);
                                editBuilder.replace(lineRange, issue.suggestedFix);
                            }
                            else {
                                const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
                                editBuilder.replace(range, issue.suggestedFix);
                            }
                        });
                        if (!success) {
                            console.log('❌ Failed to apply edit');
                            return false;
                        }
                    }
                    catch (error) {
                        console.error('❌ Error applying edit:', error);
                        return false;
                    }
                }
            }
            return true;
        }
        // Apply stored fixes
        for (const issue of lineIssues) {
            if (issue.suggestedFix) {
                console.log(`🔧 Applying stored ${language} fix: ${issue.id}`);
                try {
                    const success = await editor.edit(editBuilder => {
                        if (issue.replaceWholeLine) {
                            const currentLineText = document.lineAt(issue.line).text;
                            const lineRange = new vscode.Range(issue.line, 0, issue.line, currentLineText.length);
                            editBuilder.replace(lineRange, issue.suggestedFix);
                        }
                        else {
                            const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
                            editBuilder.replace(range, issue.suggestedFix);
                        }
                    });
                    if (!success) {
                        console.log('❌ Failed to apply stored edit');
                        return false;
                    }
                }
                catch (error) {
                    console.error('❌ Error applying stored edit:', error);
                    return false;
                }
            }
        }
        // Update stored issues and decorations
        const updatedIssues = currentIssues.filter(issue => issue.line !== zeroBasedLineNumber);
        codeSuggestionsProvider.currentIssues.set(documentUri, updatedIssues);
        setTimeout(() => {
            codeSuggestionsProvider.applyDecorations(editor, updatedIssues);
            codeSuggestionsProvider.updateDiagnostics(document, updatedIssues);
        }, 100);
        console.log(`✅ Successfully fixed ${language} line ${lineNumber}`);
        return true;
    });
    context.subscriptions.push(fixLineCommand);
    // Command: Fix line range
    const fixRangeCommand = vscode.commands.registerCommand('jarvis.fixRange', async (startLine, endLine) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return false;
        const document = editor.document;
        const language = document.languageId;
        console.log(`🔧 Fixing ${language} lines ${startLine}-${endLine}`);
        const documentUri = document.uri.toString();
        const currentIssues = codeSuggestionsProvider.currentIssues.get(documentUri) || [];
        const zeroBasedStart = startLine - 1;
        const zeroBasedEnd = endLine - 1;
        const rangeIssues = currentIssues.filter(issue => issue.line >= zeroBasedStart && issue.line <= zeroBasedEnd);
        if (rangeIssues.length === 0) {
            const freshIssues = codeAnalyzer.analyzeCode(document);
            const freshRangeIssues = freshIssues.filter(issue => issue.line >= zeroBasedStart && issue.line <= zeroBasedEnd);
            if (freshRangeIssues.length === 0)
                return false;
            const sortedIssues = freshRangeIssues.sort((a, b) => b.line - a.line);
            for (const issue of sortedIssues) {
                if (issue.suggestedFix) {
                    const success = await editor.edit(editBuilder => {
                        if (issue.replaceWholeLine) {
                            const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                            editBuilder.replace(lineRange, issue.suggestedFix);
                        }
                        else {
                            const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
                            editBuilder.replace(range, issue.suggestedFix);
                        }
                    });
                    if (!success)
                        return false;
                }
            }
            return true;
        }
        const sortedIssues = rangeIssues.sort((a, b) => b.line - a.line);
        for (const issue of sortedIssues) {
            if (issue.suggestedFix) {
                const success = await editor.edit(editBuilder => {
                    if (issue.replaceWholeLine) {
                        const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                        editBuilder.replace(lineRange, issue.suggestedFix);
                    }
                    else {
                        const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
                        editBuilder.replace(range, issue.suggestedFix);
                    }
                });
                if (!success)
                    return false;
            }
        }
        const updatedIssues = currentIssues.filter(issue => issue.line < zeroBasedStart || issue.line > zeroBasedEnd);
        codeSuggestionsProvider.currentIssues.set(documentUri, updatedIssues);
        codeSuggestionsProvider.applyDecorations(editor, updatedIssues);
        codeSuggestionsProvider.updateDiagnostics(document, updatedIssues);
        return true;
    });
    context.subscriptions.push(fixRangeCommand);
    // Command: Fix all issues
    const fixAllCommand = vscode.commands.registerCommand('jarvis.fixAll', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            console.log('❌ No active editor found');
            return false;
        }
        const document = editor.document;
        const language = document.languageId;
        console.log(`🔧 Fixing all ${language} issues`);
        const documentUri = document.uri.toString();
        let currentIssues = codeSuggestionsProvider.currentIssues.get(documentUri) || [];
        if (currentIssues.length === 0) {
            console.log('🔄 Running fresh analysis for fix all...');
            currentIssues = codeAnalyzer.analyzeCode(document);
            if (currentIssues.length === 0) {
                console.log(`ℹ️ No ${language} issues found to fix`);
                return false;
            }
        }
        console.log(`📋 Fixing ${currentIssues.length} ${language} issues`);
        // Sort in reverse line order
        const sortedIssues = [...currentIssues].sort((a, b) => b.line - a.line);
        // Apply fixes with delays to prevent conflicts
        for (let i = 0; i < sortedIssues.length; i++) {
            const issue = sortedIssues[i];
            if (!issue.suggestedFix) {
                console.log(`⏭️ Skipping ${issue.id} - no fix available`);
                continue;
            }
            console.log(`🔧 Applying ${language} fix ${i + 1}/${sortedIssues.length}: ${issue.id}`);
            console.log(`   Line ${issue.line + 1}: ${issue.message}`);
            try {
                const success = await editor.edit(editBuilder => {
                    if (issue.line >= document.lineCount) {
                        console.log(`⚠️ Line ${issue.line + 1} no longer exists`);
                        return;
                    }
                    if (issue.replaceWholeLine) {
                        const currentLineText = document.lineAt(issue.line).text;
                        const lineRange = new vscode.Range(issue.line, 0, issue.line, currentLineText.length);
                        editBuilder.replace(lineRange, issue.suggestedFix);
                    }
                    else {
                        const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
                        editBuilder.replace(range, issue.suggestedFix);
                    }
                });
                if (!success) {
                    console.log(`❌ Failed to apply fix for ${issue.id}, continuing with remaining fixes`);
                    continue;
                }
                // Small delay between edits
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            catch (error) {
                console.error(`❌ Error applying fix for ${issue.id}:`, error);
                continue;
            }
        }
        // Clear issues and update decorations
        codeSuggestionsProvider.currentIssues.set(documentUri, []);
        setTimeout(() => {
            codeSuggestionsProvider.applyDecorations(editor, []);
            codeSuggestionsProvider.updateDiagnostics(document, []);
        }, 200);
        console.log(`✅ Successfully fixed all ${language} issues`);
        return true;
    });
    context.subscriptions.push(fixAllCommand);
    // ========== COMMUNICATION COMMANDS ==========
    // Command: Send to chat
    const sendToChatCommand = vscode.commands.registerCommand('jarvis.sendToChat', (message) => {
        jarvisSidebar.addAnalysisMessage(message);
    });
    context.subscriptions.push(sendToChatCommand);
    // Command: Streaming explanation commands
    const startStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.startStreamingExplanation', (initialMessage) => {
        jarvisSidebar.startStreamingMessage(initialMessage);
    });
    context.subscriptions.push(startStreamingExplanationCommand);
    const updateStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.updateStreamingExplanation', (chunk) => {
        jarvisSidebar.updateStreamingMessage(chunk);
    });
    context.subscriptions.push(updateStreamingExplanationCommand);
    const finishStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.finishStreamingExplanation', () => {
        jarvisSidebar.finishStreamingMessage();
    });
    context.subscriptions.push(finishStreamingExplanationCommand);
    // ========== MODEL MANAGEMENT COMMANDS ==========
    // Command: Show current model
    const showCurrentModelCommand = vscode.commands.registerCommand('jarvis.showCurrentModel', async () => {
        try {
            const currentModel = await llmClient_1.LLMConfig.getCurrentModel();
            const availableModels = await llmClient_1.LLMConfig.getAvailableModels();
            let message = `🤖 Current Model: **${currentModel}**`;
            if (availableModels.length > 0) {
                message += `\n\n📋 Available Models:\n${availableModels.map(m => `• ${m}`).join('\n')}`;
            }
            else {
                message += '\n\n⚠️ No models detected in LM Studio. Using fallback model.';
            }
            vscode.window.showInformationMessage(message);
        }
        catch (error) {
            vscode.window.showErrorMessage(`Failed to get model info: ${error}`);
        }
    });
    context.subscriptions.push(showCurrentModelCommand);
    // Command: Refresh model
    const refreshModelCommand = vscode.commands.registerCommand('jarvis.refreshModel', async () => {
        try {
            llmClient_1.LLMConfig.clearModelCache();
            const newModel = await llmClient_1.LLMConfig.getCurrentModel();
            await modelStatusBar.forceUpdate();
            vscode.window.showInformationMessage(`🔄 Model refreshed: ${newModel}`);
        }
        catch (error) {
            vscode.window.showErrorMessage(`Failed to refresh model: ${error}`);
        }
    });
    context.subscriptions.push(refreshModelCommand);
    // Command: Select model
    const selectModelCommand = vscode.commands.registerCommand('jarvis.selectModel', async () => {
        try {
            const availableModels = await llmClient_1.LLMConfig.getAvailableModels();
            if (availableModels.length === 0) {
                vscode.window.showWarningMessage('No models available in LM Studio. Please load a model first.');
                return;
            }
            const currentModel = await llmClient_1.LLMConfig.getCurrentModel();
            const selectedModel = await vscode.window.showQuickPick(availableModels.map(model => ({
                label: model,
                description: model === currentModel ? '(Currently active)' : ''
            })), {
                placeHolder: 'Select a model to use',
                title: 'JARVIS Model Selection'
            });
            if (selectedModel) {
                await vscode.workspace.getConfiguration('jarvis').update('fallbackModel', selectedModel.label, true);
                llmClient_1.LLMConfig.clearModelCache();
                await modelStatusBar.forceUpdate();
                vscode.window.showInformationMessage(`✅ Model set to: ${selectedModel.label}`);
            }
        }
        catch (error) {
            vscode.window.showErrorMessage(`Failed to select model: ${error}`);
        }
    });
    context.subscriptions.push(selectModelCommand);
    // Command: Clear cache
    const clearCacheCommand = vscode.commands.registerCommand('jarvis.clearCache', async () => {
        try {
            const storage = storageManager_1.StorageManager.getInstance();
            storage.clearCache();
            vscode.window.showInformationMessage('🗑️ JARVIS cache cleared successfully!');
        }
        catch (error) {
            vscode.window.showErrorMessage(`Failed to clear cache: ${error}`);
        }
    });
    context.subscriptions.push(clearCacheCommand);
    // Command: Show cache stats
    const showCacheStatsCommand = vscode.commands.registerCommand('jarvis.showCacheStats', async () => {
        try {
            const storage = storageManager_1.StorageManager.getInstance();
            const stats = storage.getCacheStats();
            const message = `📊 JARVIS Cache Statistics:
      
• Cache Size: ${stats.size} items
• Hit Rate: ${(stats.hitRate * 100).toFixed(1)}%
• Total Hits: ${stats.hits}
• Total Misses: ${stats.misses}
• Evictions: ${stats.evictions}`;
            vscode.window.showInformationMessage(message);
        }
        catch (error) {
            vscode.window.showErrorMessage(`Failed to get cache stats: ${error}`);
        }
    });
    context.subscriptions.push(showCacheStatsCommand);
    // ========== UTILITY COMMANDS ==========
    // Command: Cleanup after fix
    const cleanupAfterFixCommand = vscode.commands.registerCommand('jarvis.cleanupAfterFix', async (documentUri, issueId) => {
        const issues = codeSuggestionsProvider.currentIssues.get(documentUri) || [];
        const updatedIssues = issues.filter(issue => issue.id !== issueId);
        codeSuggestionsProvider.currentIssues.set(documentUri, updatedIssues);
        await new Promise(resolve => setTimeout(resolve, 200));
        const editor = vscode.window.activeTextEditor;
        if (editor && editor.document.uri.toString() === documentUri) {
            codeSuggestionsProvider.applyDecorations(editor, updatedIssues);
            codeSuggestionsProvider.updateDiagnostics(editor.document, updatedIssues);
        }
        vscode.window.showInformationMessage('🛠️ JARVIS fix applied successfully!');
    });
    context.subscriptions.push(cleanupAfterFixCommand);
    // Command: Apply suggestion
    const applySuggestionCommand = vscode.commands.registerCommand('jarvis.applySuggestion', async (uri, range) => {
        const document = await vscode.workspace.openTextDocument(uri);
        const success = await codeSuggestionsProvider.applySuggestion(document, range);
        if (!success) {
            vscode.window.showWarningMessage('Could not apply JARVIS suggestion.');
        }
    });
    context.subscriptions.push(applySuggestionCommand);
    // ========== USER-FACING COMMANDS ==========
    // Command: Chat with JARVIS
    const chatCommand = vscode.commands.registerCommand('jarvis.chat', () => {
        vscode.commands.executeCommand('workbench.view.extension.jarvis-ai');
    });
    context.subscriptions.push(chatCommand);
    // Command: Fix current file
    const fixFileCommand = vscode.commands.registerCommand('jarvis.fixCurrentFile', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor. Please open a file first.');
            return;
        }
        const document = editor.document;
        const code = document.getText();
        const filePath = document.fileName;
        const language = document.languageId;
        const purpose = await vscode.window.showInputBox({
            prompt: `What should this ${language} code do?`,
            placeHolder: 'e.g., Parse JSON data and return user names'
        });
        if (!purpose)
            return;
        const issue = await vscode.window.showInputBox({
            prompt: 'What problem are you experiencing?',
            placeHolder: 'e.g., Getting undefined error, logic not working correctly'
        });
        if (!issue)
            return;
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `🤖 JARVIS is fixing your ${language} code...`,
            cancellable: true
        }, async (progress, token) => {
            try {
                progress.report({ increment: 30, message: `Analyzing ${language} code...` });
                if (token.isCancellationRequested)
                    return;
                const fixed = await (0, llmClient_1.getFixFromLLM)(code, filePath, purpose, issue);
                progress.report({ increment: 60, message: 'Applying fixes...' });
                if (fixed && fixed !== code && !token.isCancellationRequested) {
                    const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(code.length));
                    await editor.edit(editBuilder => {
                        editBuilder.replace(fullRange, fixed);
                    });
                    progress.report({ increment: 100, message: 'Complete!' });
                    vscode.window.showInformationMessage(`🛠️ JARVIS has fixed your ${language} code!`);
                }
                else if (!token.isCancellationRequested) {
                    vscode.window.showWarningMessage(`JARVIS couldn't improve the ${language} code or no changes were needed.`);
                }
            }
            catch (error) {
                vscode.window.showErrorMessage(`JARVIS encountered an error: ${error}`);
            }
        });
    });
    context.subscriptions.push(fixFileCommand);
    // Command: Explain code
    const explainCodeCommand = vscode.commands.registerCommand('jarvis.explainCode', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor. Please open a file and select some code.');
            return;
        }
        const selection = editor.selection;
        if (selection.isEmpty) {
            vscode.window.showInformationMessage('Please select some code to explain.');
            return;
        }
        const selectedText = editor.document.getText(selection);
        const filePath = editor.document.fileName;
        const language = editor.document.languageId;
        const initialMessage = `**📄 File:** ${filePath} (${language.toUpperCase()})

\`\`\`${language}
${selectedText}
\`\`\`

🧠 *Analyzing ${language} code...*`;
        jarvisSidebar.startStreamingMessage(initialMessage);
        let fullContent = initialMessage + '\n\n';
        try {
            await (0, llmClient_1.getExplainStream)(selectedText, filePath, (chunk) => {
                fullContent += chunk;
                jarvisSidebar.updateStreamingMessage(fullContent);
            });
            jarvisSidebar.finishStreamingMessage();
        }
        catch (error) {
            jarvisSidebar.finishStreamingMessage();
            vscode.window.showErrorMessage('Failed to get explanation: ' + error);
        }
    });
    context.subscriptions.push(explainCodeCommand);
    // Command: Generate code
    const generateCodeCommand = vscode.commands.registerCommand('jarvis.generateCode', async () => {
        const description = await vscode.window.showInputBox({
            prompt: 'Describe what code you want JARVIS to generate',
            placeHolder: 'e.g., Create a React component for a user profile card',
            ignoreFocusOut: true
        });
        if (!description)
            return;
        const language = await vscode.window.showQuickPick([
            'JavaScript', 'TypeScript', 'Python', 'Java', 'C++', 'C#', 'Go', 'Rust', 'PHP', 'Ruby'
        ], {
            placeHolder: 'Select programming language'
        });
        if (!language)
            return;
        try {
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `🤖 JARVIS is generating ${language} code...`
            }, async () => {
                const prompt = `Generate ${language} code for: ${description}\n\nProvide clean, well-commented, production-ready code with proper error handling.`;
                const generatedCode = await (0, llmClient_1.getChatResponse)(prompt);
                const doc = await vscode.workspace.openTextDocument({
                    content: generatedCode,
                    language: language.toLowerCase()
                });
                await vscode.window.showTextDocument(doc);
                vscode.window.showInformationMessage(`🚀 JARVIS has generated your ${language} code!`);
            });
        }
        catch (error) {
            vscode.window.showErrorMessage(`JARVIS couldn't generate code: ${error}`);
        }
    });
    context.subscriptions.push(generateCodeCommand);
    // Command: Analyze project
    const analyzeProjectCommand = vscode.commands.registerCommand('jarvis.analyzeProject', async () => {
        try {
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: '🔍 JARVIS is analyzing your multi-language project...'
            }, async () => {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                const analysisPrompt = `
Analyze this multi-language project structure and provide insights:

${projectStructure.summary}

Main files and directories:
${projectStructure.files.slice(0, 20).map(f => `- ${f.relativePath || f.name} (${f.type})`).join('\n')}

Please provide:
1. Overall project assessment
2. Language-specific code quality insights
3. Cross-language integration considerations
4. Security considerations for each language
5. Performance suggestions per language
6. Missing files or configurations
7. Recommended improvements
8. Development best practices for this polyglot project
        `;
                const analysis = await (0, llmClient_1.getChatResponse)(analysisPrompt);
                const doc = await vscode.workspace.openTextDocument({
                    content: `JARVIS Multi-Language Project Analysis\n${'='.repeat(40)}\n\n${analysis}`,
                    language: 'markdown'
                });
                await vscode.window.showTextDocument(doc);
                vscode.window.showInformationMessage('📊 JARVIS has completed the multi-language project analysis!');
            });
        }
        catch (error) {
            vscode.window.showErrorMessage(`JARVIS couldn't analyze the project: ${error}`);
        }
    });
    context.subscriptions.push(analyzeProjectCommand);
    // Command: Explain selected code live
    const explainLiveToSidebar = vscode.commands.registerCommand('jarvis.explainSelectedCodeLive', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return vscode.window.showErrorMessage('No active editor');
        const selection = editor.selection;
        const selectedText = editor.document.getText(selection);
        if (!selectedText)
            return vscode.window.showInformationMessage('Please select some code');
        const filePath = editor.document.fileName;
        const language = editor.document.languageId;
        const initialMessage = `**📄 File:** ${filePath} (${language.toUpperCase()})

\`\`\`${language}
${selectedText}
\`\`\`

🧠 *Analyzing ${language} code...*`;
        jarvisSidebar.startStreamingMessage(initialMessage);
        let fullContent = initialMessage + '\n\n';
        try {
            await (0, llmClient_1.getExplainStream)(selectedText, filePath, (chunk) => {
                fullContent += chunk;
                jarvisSidebar.updateStreamingMessage(fullContent);
            });
            jarvisSidebar.finishStreamingMessage();
        }
        catch (error) {
            jarvisSidebar.finishStreamingMessage();
            vscode.window.showErrorMessage('Failed to get explanation: ' + error);
        }
    });
    context.subscriptions.push(explainLiveToSidebar);
    console.log('🎉 JARVIS Multi-Language Assistant: All commands registered successfully!');
    console.log('🔧 Supported languages: Python, JavaScript, TypeScript, Java, C#, C++, PHP, Go, Rust');
}
function deactivate() {
    console.log('🤖 JARVIS AI Assistant is now deactivated.');
}
