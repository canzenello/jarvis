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
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
const jarvisSidebar_1 = require("./jarvisSidebar");
const fileSystemUtils_1 = require("./fileSystemUtils");
const codeSuggestionsProvider_1 = require("./codeSuggestionsProvider");
const inlineSuggestionsProvider_1 = require("./inlineSuggestionsProvider");
function activate(context) {
    console.log('🤖 JARVIS AI Assistant is now active!');
    // Show activation notification
    vscode.window.showInformationMessage('🤖 JARVIS AI Assistant activated! Press Ctrl+Shift+J to chat.');
    // Initialize code suggestions provider
    const codeSuggestionsProvider = new codeSuggestionsProvider_1.CodeSuggestionsProvider(context);
    // Initialize inline suggestions provider
    const inlineSuggestionsProvider = new inlineSuggestionsProvider_1.InlineSuggestionsProvider(context);
    const inlineProvider = vscode.languages.registerInlineCompletionItemProvider({ scheme: 'file' }, inlineSuggestionsProvider);
    context.subscriptions.push(inlineProvider);
    // Register the JARVIS sidebar webview provider
    console.log('🔄 Registering JARVIS sidebar...');
    const jarvisSidebar = new jarvisSidebar_1.JarvisSidebar(context);
    // Register the webview provider with the correct view type
    const sidebarProvider = vscode.window.registerWebviewViewProvider('jarvis.chat', // This must match the view id in package.json
    jarvisSidebar, {
        webviewOptions: {
            retainContextWhenHidden: true
        }
    });
    context.subscriptions.push(sidebarProvider);
    console.log('✅ JARVIS sidebar registered successfully!');
    // Command: Fix Current Line (Context Menu)
    const fixCurrentLineCommand = vscode.commands.registerCommand('jarvis.fixCurrentLine', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor found.');
            return;
        }
        const position = editor.selection.active;
        const lineNumber = position.line;
        const line = editor.document.lineAt(lineNumber);
        const lineText = line.text;
        if (!lineText.trim()) {
            vscode.window.showInformationMessage('No code to fix on this line.');
            return;
        }
        // Show preview of the fix
        await showCodeFixPreview(editor, lineNumber, lineText, `Fix line ${lineNumber + 1}`, codeSuggestionsProvider);
    });
    context.subscriptions.push(fixCurrentLineCommand);
    // Enhanced chat handling with line fixing
    jarvisSidebar.onChatMessage = async (message) => {
        const editor = vscode.window.activeTextEditor;
        // Check if user wants to fix a specific line
        const lineFixMatch = message.match(/fix\s+line\s+(\d+)/i);
        if (lineFixMatch && editor) {
            const lineNumber = parseInt(lineFixMatch[1]) - 1; // Convert to 0-based
            if (lineNumber >= 0 && lineNumber < editor.document.lineCount) {
                const line = editor.document.lineAt(lineNumber);
                const lineText = line.text;
                if (lineText.trim()) {
                    await showCodeFixPreview(editor, lineNumber, lineText, `Fix line ${lineNumber + 1}`, codeSuggestionsProvider);
                    return true; // Message was handled, don't send to regular chat
                }
                else {
                    jarvisSidebar.addMessage('assistant', `❌ Line ${lineNumber + 1} appears to be empty or whitespace only.`);
                    return true; // Message was handled
                }
            }
            else {
                jarvisSidebar.addMessage('assistant', `❌ Line ${lineFixMatch[1]} doesn't exist. This file has ${editor.document.lineCount} lines.`);
                return true; // Message was handled
            }
        }
        // Check for other code-related commands that should be handled directly
        const codeCommands = [
            /scan\s+(file|code|for\s+errors)/i,
            /analyze\s+(file|code)/i,
            /find\s+(errors|issues|bugs)/i,
            /check\s+(file|code)/i
        ];
        for (const pattern of codeCommands) {
            if (pattern.test(message)) {
                vscode.commands.executeCommand('jarvis.analyzeCode');
                jarvisSidebar.addMessage('assistant', '🔍 Scanning your file for issues...');
                return true; // Message was handled
            }
        }
        // Regular chat handling for non-fix requests
        return null; // Let normal chat handling continue
    };
    async function showCodeFixPreview(editor, lineNumber, lineText, title, suggestionProvider) {
        try {
            // Show progress
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: '🤖 JARVIS is analyzing the code...',
                cancellable: true
            }, async (progress, token) => {
                progress.report({ increment: 50, message: 'Generating fix...' });
                if (token.isCancellationRequested)
                    return;
                // Get context around the line
                const startLine = Math.max(0, lineNumber - 3);
                const endLine = Math.min(editor.document.lineCount - 1, lineNumber + 3);
                const contextRange = new vscode.Range(startLine, 0, endLine, editor.document.lineAt(endLine).text.length);
                const context = editor.document.getText(contextRange);
                // Use the new getLineFix function for cleaner output
                const fixedLine = await (0, llmClient_1.getLineFix)(lineText, lineNumber, editor.document.fileName, context);
                if (token.isCancellationRequested)
                    return;
                progress.report({ increment: 100, message: 'Complete!' });
                // Show preview dialog
                const choice = await vscode.window.showInformationMessage(`🛠️ ${title}`, {
                    modal: true,
                    detail: `Original:\n${lineText}\n\nFixed:\n${fixedLine}\n\nApply this fix?`
                }, 'Apply Fix', 'Cancel');
                if (choice === 'Apply Fix') {
                    const lineRange = new vscode.Range(lineNumber, 0, lineNumber, lineText.length);
                    const success = await editor.edit(editBuilder => {
                        editBuilder.replace(lineRange, fixedLine);
                    });
                    if (success) {
                        vscode.window.showInformationMessage('✅ Fix applied successfully!');
                        // Clear any old fix suggestions from chat
                        jarvisSidebar.clearOldFixSuggestions();
                        // Add confirmation to chat
                        jarvisSidebar.addMessage('assistant', `✅ Applied fix to line ${lineNumber + 1}: \`${fixedLine.trim()}\``);
                        // Re-scan the file to update error highlights
                        setTimeout(async () => {
                            await suggestionProvider.analyzeCurrentFile();
                        }, 500);
                    }
                    else {
                        vscode.window.showErrorMessage('❌ Failed to apply fix.');
                    }
                }
            });
        }
        catch (error) {
            vscode.window.showErrorMessage(`❌ Fix failed: ${error}`);
        }
    }
    // Command: Analyze and Show Code Suggestions
    const analyzeCodeCommand = vscode.commands.registerCommand('jarvis.analyzeCode', async () => {
        await codeSuggestionsProvider.analyzeCurrentFile();
    });
    context.subscriptions.push(analyzeCodeCommand);
    // Command: Clear Code Suggestions
    const clearSuggestionsCommand = vscode.commands.registerCommand('jarvis.clearSuggestions', () => {
        codeSuggestionsProvider.clearDecorations();
        vscode.window.showInformationMessage('🧹 JARVIS suggestions cleared.');
    });
    context.subscriptions.push(clearSuggestionsCommand);
    // Command: Send message to JARVIS chat
    const sendToChatCommand = vscode.commands.registerCommand('jarvis.sendToChat', (message) => {
        jarvisSidebar.addAnalysisMessage(message);
    });
    context.subscriptions.push(sendToChatCommand);
    // Command: Start streaming explanation to sidebar
    const startStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.startStreamingExplanation', (initialMessage) => {
        jarvisSidebar.startStreamingMessage(initialMessage);
    });
    context.subscriptions.push(startStreamingExplanationCommand);
    // Command: Update streaming explanation
    const updateStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.updateStreamingExplanation', (chunk) => {
        jarvisSidebar.updateStreamingMessage(chunk);
    });
    context.subscriptions.push(updateStreamingExplanationCommand);
    // Command: Finish streaming explanation
    const finishStreamingExplanationCommand = vscode.commands.registerCommand('jarvis.finishStreamingExplanation', () => {
        jarvisSidebar.finishStreamingMessage();
    });
    context.subscriptions.push(finishStreamingExplanationCommand);
    // Command: Cleanup after fix (removes yellow highlight)
    const cleanupAfterFixCommand = vscode.commands.registerCommand('jarvis.cleanupAfterFix', async (documentUri, issueId) => {
        const issues = codeSuggestionsProvider.currentIssues.get(documentUri) || [];
        const updatedIssues = issues.filter(issue => issue.id !== issueId);
        codeSuggestionsProvider.currentIssues.set(documentUri, updatedIssues);
        // Wait a moment for the edit to complete
        await new Promise(resolve => setTimeout(resolve, 200));
        // Refresh decorations to remove the yellow highlight
        const editor = vscode.window.activeTextEditor;
        if (editor && editor.document.uri.toString() === documentUri) {
            codeSuggestionsProvider.applyDecorations(editor, updatedIssues);
            codeSuggestionsProvider.updateDiagnostics(editor.document, updatedIssues);
        }
        vscode.window.showInformationMessage('🛠️ JARVIS fix applied successfully!');
    });
    context.subscriptions.push(cleanupAfterFixCommand);
    // Command: Apply Suggestion (used by code actions)
    const applySuggestionCommand = vscode.commands.registerCommand('jarvis.applySuggestion', async (uri, range) => {
        const document = await vscode.workspace.openTextDocument(uri);
        const success = await codeSuggestionsProvider.applySuggestion(document, range);
        if (!success) {
            vscode.window.showWarningMessage('Could not apply JARVIS suggestion.');
        }
    });
    context.subscriptions.push(applySuggestionCommand);
    const explainLiveToSidebar = vscode.commands.registerCommand('jarvis.explainSelectedCodeLive', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return vscode.window.showErrorMessage('No active editor');
        const selection = editor.selection;
        const selectedText = editor.document.getText(selection);
        if (!selectedText)
            return vscode.window.showInformationMessage('Please select some code');
        const filePath = editor.document.fileName;
        // Start a streaming message
        const initialMessage = `**📄 File:** ${filePath}

\`\`\`${editor.document.languageId}
${selectedText}
\`\`\`

🧠 *Analyzing...*`;
        jarvisSidebar.startStreamingMessage(initialMessage);
        let fullContent = initialMessage + '\n\n';
        try {
            await (0, llmClient_1.getExplainStream)(selectedText, filePath, (chunk) => {
                fullContent += chunk;
                jarvisSidebar.updateStreamingMessage(fullContent);
            });
            // Finish the streaming message
            jarvisSidebar.finishStreamingMessage();
        }
        catch (error) {
            // If there's an error, still finish the streaming
            jarvisSidebar.finishStreamingMessage();
            vscode.window.showErrorMessage('Failed to get explanation: ' + error);
        }
    });
    context.subscriptions.push(explainLiveToSidebar);
    // Command: Chat with JARVIS (opens the sidebar)
    const chatCommand = vscode.commands.registerCommand('jarvis.chat', () => {
        // Execute command to show the JARVIS activity bar
        vscode.commands.executeCommand('workbench.view.extension.jarvis-ai');
    });
    context.subscriptions.push(chatCommand);
    // Command: Fix Current File
    const fixFileCommand = vscode.commands.registerCommand('jarvis.fixCurrentFile', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor. Please open a file first.');
            return;
        }
        const document = editor.document;
        const code = document.getText();
        const filePath = document.fileName;
        const purpose = await vscode.window.showInputBox({
            prompt: 'What should this code do?',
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
            title: '🤖 JARVIS is fixing your code...',
            cancellable: true
        }, async (progress, token) => {
            try {
                progress.report({ increment: 30, message: 'Analyzing code...' });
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
                    vscode.window.showInformationMessage('🛠️ JARVIS has fixed your code!');
                }
                else if (!token.isCancellationRequested) {
                    vscode.window.showWarningMessage('JARVIS couldn\'t improve the code or no changes were needed.');
                }
            }
            catch (error) {
                vscode.window.showErrorMessage(`JARVIS encountered an error: ${error}`);
            }
        });
    });
    context.subscriptions.push(fixFileCommand);
    // Command: Explain Selected Code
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
        // Start a streaming message
        const initialMessage = `**📄 File:** ${filePath}

\`\`\`${language}
${selectedText}
\`\`\`

🧠 *Analyzing...*`;
        jarvisSidebar.startStreamingMessage(initialMessage);
        let fullContent = initialMessage + '\n\n';
        try {
            await (0, llmClient_1.getExplainStream)(selectedText, filePath, (chunk) => {
                fullContent += chunk;
                jarvisSidebar.updateStreamingMessage(fullContent);
            });
            // Finish the streaming message
            jarvisSidebar.finishStreamingMessage();
        }
        catch (error) {
            // If there's an error, still finish the streaming
            jarvisSidebar.finishStreamingMessage();
            vscode.window.showErrorMessage('Failed to get explanation: ' + error);
        }
    });
    context.subscriptions.push(explainCodeCommand);
    // Command: Generate Code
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
                title: '🤖 JARVIS is generating code...'
            }, async () => {
                const prompt = `Generate ${language} code for: ${description}\n\nProvide clean, well-commented, production-ready code with proper error handling.`;
                const generatedCode = await (0, llmClient_1.getChatResponse)(prompt);
                // Create new document with generated code
                const doc = await vscode.workspace.openTextDocument({
                    content: generatedCode,
                    language: language.toLowerCase()
                });
                await vscode.window.showTextDocument(doc);
                vscode.window.showInformationMessage('🚀 JARVIS has generated your code!');
            });
        }
        catch (error) {
            vscode.window.showErrorMessage(`JARVIS couldn't generate code: ${error}`);
        }
    });
    context.subscriptions.push(generateCodeCommand);
    // Command: Analyze Project
    const analyzeProjectCommand = vscode.commands.registerCommand('jarvis.analyzeProject', async () => {
        try {
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: '🔍 JARVIS is analyzing your project...'
            }, async () => {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                const analysisPrompt = `
Analyze this project structure and provide insights:

${projectStructure.summary}

Main files and directories:
${projectStructure.files.slice(0, 20).map(f => `- ${f.relativePath || f.name} (${f.type})`).join('\n')}

Please provide:
1. Overall project assessment
2. Code quality insights  
3. Security considerations
4. Performance suggestions
5. Missing files or configurations
6. Recommended improvements
7. Development best practices for this type of project
        `;
                const analysis = await (0, llmClient_1.getChatResponse)(analysisPrompt);
                // Show analysis in new document
                const doc = await vscode.workspace.openTextDocument({
                    content: `JARVIS Project Analysis\n${'='.repeat(25)}\n\n${analysis}`,
                    language: 'markdown'
                });
                await vscode.window.showTextDocument(doc);
                vscode.window.showInformationMessage('📊 JARVIS has completed the project analysis!');
            });
        }
        catch (error) {
            vscode.window.showErrorMessage(`JARVIS couldn't analyze the project: ${error}`);
        }
    });
    context.subscriptions.push(analyzeProjectCommand);
    console.log('🎉 All JARVIS commands registered successfully!');
}
function deactivate() {
    console.log('🤖 JARVIS AI Assistant is now deactivated.');
}
