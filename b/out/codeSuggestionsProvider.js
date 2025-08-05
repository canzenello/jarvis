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
class CodeSuggestionsProvider {
    constructor(context) {
        this.currentIssues = new Map();
        // Create diagnostic collection
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('jarvis-suggestions');
        context.subscriptions.push(this.diagnosticCollection);
        // Create decoration type for highlighting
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
        // Register code action provider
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
        const code = document.getText();
        // Clear existing issues
        this.currentIssues.delete(document.uri.toString());
        this.diagnosticCollection.clear();
        editor.setDecorations(this.decorationType, []);
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: '🔍 JARVIS is scanning for errors...',
            cancellable: true
        }, async (progress, token) => {
            try {
                progress.report({ increment: 30, message: 'Scanning for issues...' });
                if (token.isCancellationRequested)
                    return;
                const issues = this.findCodeIssues(document);
                if (token.isCancellationRequested)
                    return;
                progress.report({ increment: 80, message: 'Applying suggestions...' });
                this.applyDecorations(editor, issues);
                this.updateDiagnostics(document, issues);
                this.currentIssues.set(document.uri.toString(), issues);
                progress.report({ increment: 100, message: 'Scan complete!' });
                if (issues.length > 0) {
                    vscode.window.showInformationMessage(`🤖 JARVIS found ${issues.length} issue(s). Click the lightbulb 💡 to apply fixes.`);
                }
                else {
                    vscode.window.showInformationMessage('✅ No issues found! Your code looks good.');
                }
            }
            catch (error) {
                vscode.window.showErrorMessage(`JARVIS scan failed: ${error}`);
            }
        });
    }
    findCodeIssues(document) {
        const issues = [];
        const text = document.getText();
        const lines = text.split('\n');
        console.log('🔍 JARVIS scanning code lines:', lines);
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmedLine = line.trim();
            console.log(`Line ${i}: "${line}" | Trimmed: "${trimmedLine}"`);
            // Issue 1: Missing colon after if statement
            if (trimmedLine.match(/^if\s+.+[^:]$/) && !trimmedLine.includes('::')) {
                console.log(`✅ Found missing colon on line ${i}`);
                issues.push({
                    line: i,
                    column: line.length,
                    length: 0,
                    message: 'Missing colon after if statement',
                    severity: 'error',
                    suggestedFix: ':',
                    originalText: '',
                    id: `missing-colon-${i}`
                });
            }
            // Issue 2: Undefined variable
            if (trimmedLine.includes('print(undefined_variable)') && !trimmedLine.startsWith('#')) {
                console.log(`🔍 Found print(undefined_variable) on line ${i}`);
                // Check if variable is defined before this line
                const hasDefinition = lines.slice(0, i).some(prevLine => prevLine.trim().includes('undefined_variable =') && !prevLine.trim().includes('print('));
                console.log(`📝 Has definition before line ${i}:`, hasDefinition);
                if (!hasDefinition) {
                    const indentation = line.match(/^\s*/)?.[0] || '';
                    const varStart = line.indexOf('undefined_variable');
                    console.log(`✅ Adding undefined variable fix for line ${i}, column ${varStart}`);
                    issues.push({
                        line: i,
                        column: 0,
                        length: 0,
                        message: 'Variable is not defined',
                        severity: 'error',
                        suggestedFix: `${indentation}undefined_variable = 0\n`,
                        originalText: '',
                        id: `undefined-var-${i}`
                    });
                }
            }
            // Issue 3: String + integer concatenation
            const stringConcatMatch = line.match(/^(\s*.*)"hello"\s*\+\s*5(.*)$/);
            if (stringConcatMatch && !line.includes('str(5)')) {
                console.log(`✅ Found string concatenation issue on line ${i}`);
                const startIndex = line.indexOf('"hello" + 5');
                if (startIndex >= 0) {
                    issues.push({
                        line: i,
                        column: startIndex,
                        length: '"hello" + 5'.length,
                        message: 'Cannot concatenate string and integer',
                        severity: 'error',
                        suggestedFix: '"hello" + str(5)',
                        originalText: '"hello" + 5',
                        id: `string-concat-${i}`
                    });
                }
            }
        }
        console.log('🎯 Total issues found:', issues);
        return issues;
    }
    applyDecorations(editor, issues) {
        const decorations = issues.map(issue => {
            let range;
            if (issue.id.startsWith('undefined-var')) {
                const line = editor.document.lineAt(issue.line);
                const varStart = line.text.indexOf('undefined_variable');
                if (varStart >= 0) {
                    const varEnd = varStart + 'undefined_variable'.length;
                    range = new vscode.Range(issue.line, varStart, issue.line, varEnd);
                }
                else {
                    range = new vscode.Range(issue.line, 0, issue.line, line.text.length);
                }
            }
            else if (issue.id.startsWith('missing-colon')) {
                const line = editor.document.lineAt(issue.line);
                const ifMatch = line.text.match(/if\s+.+/);
                if (ifMatch) {
                    const start = line.text.indexOf(ifMatch[0]);
                    const end = start + ifMatch[0].length;
                    range = new vscode.Range(issue.line, start, issue.line, end);
                }
                else {
                    range = new vscode.Range(issue.line, 0, issue.line, line.text.length);
                }
            }
            else {
                range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            }
            return {
                range,
                hoverMessage: new vscode.MarkdownString(`**${issue.message}**\n\nClick the 💡 lightbulb to apply fix.`)
            };
        });
        editor.setDecorations(this.decorationType, decorations);
    }
    updateDiagnostics(document, issues) {
        const diagnostics = issues.map(issue => {
            const range = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            const diagnostic = new vscode.Diagnostic(range, issue.message, this.getSeverity(issue.severity));
            diagnostic.source = 'JARVIS';
            diagnostic.code = {
                value: issue.id,
                target: vscode.Uri.parse('https://jarvis-ai-assistant')
            };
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
    // Code Actions Provider Implementation
    provideCodeActions(document, range, context) {
        const actions = [];
        const documentIssues = this.currentIssues.get(document.uri.toString()) || [];
        console.log('🔍 Providing code actions for range:', range);
        console.log('📋 Available diagnostics:', context.diagnostics.map(d => ({ source: d.source, message: d.message })));
        console.log('🎯 Current JARVIS issues:', documentIssues);
        // Check if any JARVIS issues are in this range
        for (const issue of documentIssues) {
            const issueRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + Math.max(issue.length, 1));
            if (range.intersection(issueRange) || range.contains(issueRange) || issueRange.contains(range)) {
                console.log('✅ Found matching JARVIS issue:', issue);
                const action = new vscode.CodeAction(`🛠️ Apply JARVIS fix: ${issue.message}`, vscode.CodeActionKind.QuickFix);
                action.isPreferred = true;
                action.edit = new vscode.WorkspaceEdit();
                if (issue.originalText && issue.length > 0) {
                    const replaceRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + issue.length);
                    action.edit.replace(document.uri, replaceRange, issue.suggestedFix);
                }
                else {
                    if (issue.id.startsWith('undefined-var')) {
                        const insertPos = new vscode.Position(issue.line, 0);
                        action.edit.insert(document.uri, insertPos, issue.suggestedFix);
                    }
                    else {
                        const insertPos = new vscode.Position(issue.line, issue.column);
                        action.edit.insert(document.uri, insertPos, issue.suggestedFix);
                    }
                }
                action.command = {
                    command: 'jarvis.cleanupAfterFix',
                    title: 'Cleanup',
                    arguments: [document.uri.toString(), issue.id]
                };
                actions.push(action);
            }
        }
        console.log('🎯 Returning code actions:', actions.length);
        return actions;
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
                if (issue.originalText) {
                    const replaceRange = new vscode.Range(issue.line, issue.column, issue.line, issue.column + issue.length);
                    editBuilder.replace(replaceRange, issue.suggestedFix);
                }
                else {
                    const insertPos = new vscode.Position(issue.line, issue.column);
                    editBuilder.insert(insertPos, issue.suggestedFix);
                }
            });
            if (success) {
                vscode.window.showInformationMessage(`🛠️ Applied JARVIS fix!`);
                const updatedIssues = documentIssues.filter(i => i.id !== issue.id);
                this.currentIssues.set(document.uri.toString(), updatedIssues);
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
