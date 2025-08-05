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
exports.CodeSuggestionsProvider = void 0;
const vscode = __importStar(require("vscode"));
const dynamicCodeAnalyzer_1 = require("./dynamicCodeAnalyzer");
class CodeSuggestionsProvider {
    constructor(context) {
        this.currentIssues = new Map();
        this.codeAnalyzer = new dynamicCodeAnalyzer_1.DynamicCodeAnalyzer();
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('jarvis-suggestions');
        context.subscriptions.push(this.diagnosticCollection);
        this.decorationType = vscode.window.createTextEditorDecorationType({
            backgroundColor: 'rgba(255, 193, 7, 0.2)',
            border: '1px solid #FFC107',
            borderRadius: '3px',
            overviewRulerColor: '#FFC107',
            overviewRulerLane: vscode.OverviewRulerLane.Right,
            after: {
                contentText: ' 💡 JARVIS',
                color: '#FFC107',
                fontStyle: 'italic',
                margin: '0 0 0 1em'
            }
        });
        const codeActionProvider = vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, this);
        context.subscriptions.push(codeActionProvider);
    }
    async analyzeCurrentFile() {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor found.');
            return;
        }
        const document = editor.document;
        const languageId = document.languageId;
        this.currentIssues.delete(document.uri.toString());
        this.diagnosticCollection.clear();
        editor.setDecorations(this.decorationType, []);
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `🔍 JARVIS is analyzing ${languageId} code...`,
            cancellable: true
        }, async (progress, token) => {
            try {
                progress.report({ increment: 20, message: 'Detecting language patterns...' });
                if (token.isCancellationRequested)
                    return;
                progress.report({ increment: 40, message: 'Running static analysis...' });
                let issues = this.codeAnalyzer.analyzeCode(document);
                if (token.isCancellationRequested)
                    return;
                if (issues.length < 3 && this.shouldUseAIAnalysis(document)) {
                    progress.report({ increment: 60, message: 'Running AI-enhanced analysis...' });
                    try {
                        const aiIssues = await this.codeAnalyzer.analyzeWithAI(document);
                        issues = [...issues, ...aiIssues];
                    }
                    catch (error) {
                        console.warn('AI analysis failed, using static analysis only');
                    }
                }
                if (token.isCancellationRequested)
                    return;
                progress.report({ increment: 80, message: 'Applying suggestions...' });
                this.applyDecorations(editor, issues);
                this.updateDiagnostics(document, issues);
                this.currentIssues.set(document.uri.toString(), issues);
                progress.report({ increment: 100, message: 'Analysis complete!' });
                if (issues.length > 0) {
                    const categoryCounts = this.categorizeIssues(issues);
                    const message = `🤖 JARVIS found ${issues.length} issue(s): ${categoryCounts}. Click 💡 to fix.`;
                    vscode.window.showInformationMessage(message);
                }
                else {
                    vscode.window.showInformationMessage(`✅ No issues found in ${languageId} code! Looks good.`);
                }
            }
            catch (error) {
                vscode.window.showErrorMessage(`JARVIS analysis failed: ${error}`);
            }
        });
    }
    shouldUseAIAnalysis(document) {
        const lineCount = document.lineCount;
        const complexLanguages = ['typescript', 'javascript', 'python', 'java', 'csharp'];
        return (lineCount > 50 && complexLanguages.includes(document.languageId)) ||
            document.getText().includes('async') ||
            document.getText().includes('Promise') ||
            document.getText().includes('class ');
    }
    categorizeIssues(issues) {
        const categories = issues.reduce((acc, issue) => {
            acc[issue.category] = (acc[issue.category] || 0) + 1;
            return acc;
        }, {});
        return Object.entries(categories)
            .map(([category, count]) => `${count} ${category}`)
            .join(', ');
    }
    applyDecorations(editor, issues) {
        const decorations = issues.map(issue => {
            // Use the replaceWholeLine flag to determine decoration range
            const range = issue.replaceWholeLine
                ? new vscode.Range(issue.line, 0, issue.line, editor.document.lineAt(issue.line).text.length)
                : new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            let explanation = this.generateExplanation(issue, editor.document);
            return {
                range,
                hoverMessage: new vscode.MarkdownString(explanation)
            };
        });
        editor.setDecorations(this.decorationType, decorations);
    }
    generateExplanation(issue, document) {
        const line = document.lineAt(issue.line).text.trim();
        const languageId = document.languageId;
        let explanation = `**${issue.category.toUpperCase()} ${issue.severity.toUpperCase()}**: ${issue.message}\n\n`;
        explanation += `**Language**: ${languageId}\n`;
        explanation += `**Line ${issue.line + 1}**: \`${line}\`\n\n`;
        switch (issue.category) {
            case 'syntax':
                explanation += `**Cause**: This is a syntax error that will prevent your code from running properly.\n`;
                explanation += `**Impact**: Your code will not compile or execute.\n`;
                break;
            case 'logic':
                explanation += `**Cause**: This is a logical error that may cause unexpected behavior.\n`;
                explanation += `**Impact**: Your code may produce incorrect results or crash at runtime.\n`;
                break;
            case 'style':
                explanation += `**Cause**: This violates coding style conventions.\n`;
                explanation += `**Impact**: Reduces code readability and maintainability.\n`;
                break;
            case 'performance':
                explanation += `**Cause**: This pattern may impact performance.\n`;
                explanation += `**Impact**: Could lead to slower execution or memory issues.\n`;
                break;
            case 'security':
                explanation += `**Cause**: This is a potential security vulnerability.\n`;
                explanation += `**Impact**: Could expose your application to security risks.\n`;
                break;
        }
        if (issue.suggestedFix) {
            explanation += `\n**Suggested Fix**: \`${issue.suggestedFix.replace(/\n/g, '\\n')}\`\n`;
        }
        explanation += `\n**To fix**: Click the 💡 lightbulb or press \`Ctrl+.\` (Windows/Linux) or \`Cmd+.\` (Mac)`;
        return explanation;
    }
    updateDiagnostics(document, issues) {
        const diagnostics = issues.map(issue => {
            // Use replaceWholeLine flag for diagnostic range too
            const range = issue.replaceWholeLine
                ? new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length)
                : new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            const diagnostic = new vscode.Diagnostic(range, issue.message, this.getSeverity(issue.severity));
            diagnostic.source = 'JARVIS';
            diagnostic.code = {
                value: issue.id,
                target: vscode.Uri.parse('https://jarvis-ai-assistant')
            };
            diagnostic.tags = this.getDiagnosticTags(issue);
            return diagnostic;
        });
        this.diagnosticCollection.set(document.uri, diagnostics);
    }
    getSeverity(severity) {
        switch (severity) {
            case 'error': return vscode.DiagnosticSeverity.Error;
            case 'warning': return vscode.DiagnosticSeverity.Warning;
            case 'info': return vscode.DiagnosticSeverity.Information;
            default: return vscode.DiagnosticSeverity.Hint;
        }
    }
    getDiagnosticTags(issue) {
        const tags = [];
        if (issue.category === 'style' && issue.id.includes('unused')) {
            tags.push(vscode.DiagnosticTag.Unnecessary);
        }
        if (issue.category === 'style' && issue.severity === 'info') {
            tags.push(vscode.DiagnosticTag.Deprecated);
        }
        return tags;
    }
    // Code Actions Provider Implementation
    provideCodeActions(document, range, context) {
        const actions = [];
        const documentIssues = this.currentIssues.get(document.uri.toString()) || [];
        console.log('🔍 Providing code actions for range:', range);
        console.log('🎯 Current JARVIS issues:', documentIssues.length);
        // Find issues that intersect with the requested range
        const relevantIssues = documentIssues.filter(issue => {
            const issueRange = issue.replaceWholeLine
                ? new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length)
                : new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            return range.intersection(issueRange) || range.contains(issueRange) || issueRange.contains(range);
        });
        for (const issue of relevantIssues) {
            console.log('✅ Found matching JARVIS issue:', issue.id);
            const action = new vscode.CodeAction(`🛠️ ${this.getActionTitle(issue)}`, vscode.CodeActionKind.QuickFix);
            action.isPreferred = issue.severity === 'error';
            // Create the edit with proper whole-line replacement
            action.edit = new vscode.WorkspaceEdit();
            if (issue.suggestedFix) {
                if (issue.replaceWholeLine) {
                    // Replace the entire line
                    const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                    action.edit.replace(document.uri, lineRange, issue.suggestedFix);
                }
                else {
                    // Replace only the specific part
                    const replaceRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + issue.length);
                    action.edit.replace(document.uri, replaceRange, issue.suggestedFix);
                }
            }
            // Add cleanup command
            action.command = {
                command: 'jarvis.cleanupAfterFix',
                title: 'Cleanup',
                arguments: [document.uri.toString(), issue.id]
            };
            actions.push(action);
            // Add category-specific actions
            if (issue.category === 'style' && issue.id.includes('console-log')) {
                const removeAction = new vscode.CodeAction('🗑️ Remove console.log', vscode.CodeActionKind.QuickFix);
                const lineRange = new vscode.Range(issue.line, 0, issue.line + 1, 0);
                removeAction.edit = new vscode.WorkspaceEdit();
                removeAction.edit.delete(document.uri, lineRange);
                actions.push(removeAction);
            }
            if (issue.category === 'security') {
                const commentAction = new vscode.CodeAction('⚠️ Comment out security risk', vscode.CodeActionKind.QuickFix);
                const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                commentAction.edit = new vscode.WorkspaceEdit();
                commentAction.edit.replace(document.uri, lineRange, `// TODO: Security risk - ${document.lineAt(issue.line).text.trim()}`);
                actions.push(commentAction);
            }
        }
        // Add "Fix All" action if multiple issues
        if (relevantIssues.length > 1) {
            const fixAllAction = new vscode.CodeAction(`🔧 Fix all ${relevantIssues.length} JARVIS issues`, vscode.CodeActionKind.SourceFixAll);
            fixAllAction.edit = new vscode.WorkspaceEdit();
            // Apply all fixes (in reverse order to maintain line numbers)
            const sortedIssues = relevantIssues.sort((a, b) => b.line - a.line);
            for (const issue of sortedIssues) {
                if (issue.suggestedFix) {
                    if (issue.replaceWholeLine) {
                        const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                        fixAllAction.edit.replace(document.uri, lineRange, issue.suggestedFix);
                    }
                    else {
                        const replaceRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + issue.length);
                        fixAllAction.edit.replace(document.uri, replaceRange, issue.suggestedFix);
                    }
                }
            }
            actions.push(fixAllAction);
        }
        console.log('🎯 Returning code actions:', actions.length);
        return actions;
    }
    getActionTitle(issue) {
        switch (issue.category) {
            case 'syntax': return `Fix ${issue.message.toLowerCase()}`;
            case 'logic': return `Resolve ${issue.message.toLowerCase()}`;
            case 'style': return `Improve ${issue.message.toLowerCase()}`;
            case 'performance': return `Optimize ${issue.message.toLowerCase()}`;
            case 'security': return `Secure ${issue.message.toLowerCase()}`;
            default: return `Fix ${issue.message.toLowerCase()}`;
        }
    }
    async applySuggestion(document, range) {
        const documentIssues = this.currentIssues.get(document.uri.toString()) || [];
        const issue = documentIssues.find(issue => issue.line === range.start.line &&
            issue.column >= range.start.character &&
            issue.column <= range.end.character);
        if (!issue) {
            vscode.window.showErrorMessage('Could not find JARVIS suggestion for this location.');
            return false;
        }
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.document.uri.toString() !== document.uri.toString()) {
            vscode.window.showErrorMessage('Please open the file in the editor first.');
            return false;
        }
        try {
            const success = await editor.edit(editBuilder => {
                if (issue.replaceWholeLine) {
                    // Replace the entire line
                    const lineRange = new vscode.Range(issue.line, 0, issue.line, document.lineAt(issue.line).text.length);
                    editBuilder.replace(lineRange, issue.suggestedFix);
                }
                else {
                    // Replace only the specific part
                    const replaceRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + issue.length);
                    editBuilder.replace(replaceRange, issue.suggestedFix);
                }
            });
            if (success) {
                vscode.window.showInformationMessage(`🛠️ Applied JARVIS ${issue.category} fix!`);
                // Remove this issue from stored issues
                const updatedIssues = documentIssues.filter(i => i.id !== issue.id);
                this.currentIssues.set(document.uri.toString(), updatedIssues);
                // Refresh decorations
                setTimeout(() => {
                    this.applyDecorations(editor, updatedIssues);
                    this.updateDiagnostics(document, updatedIssues);
                }, 100);
                return true;
            }
            else {
                vscode.window.showErrorMessage('Failed to apply the suggestion.');
                return false;
            }
        }
        catch (error) {
            vscode.window.showErrorMessage(`Error applying suggestion: ${error}`);
            return false;
        }
    }
    clearDecorations() {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            editor.setDecorations(this.decorationType, []);
            this.currentIssues.delete(editor.document.uri.toString());
        }
        this.diagnosticCollection.clear();
    }
    dispose() {
        this.diagnosticCollection.dispose();
        this.decorationType.dispose();
    }
}
exports.CodeSuggestionsProvider = CodeSuggestionsProvider;
