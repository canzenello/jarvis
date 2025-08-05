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
exports.InlineSuggestionsProvider = void 0;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
class InlineSuggestionsProvider {
    constructor(context) {
        this.context = context;
        this.triggerCharacters = ['\n', ' ', '\t', ':', '(', ')', '{', '}'];
    }
    async provideInlineCompletionItems(document, position, context, token) {
        // Only trigger on specific conditions to avoid too many requests
        if (!this.shouldTrigger(document, position, context)) {
            return undefined;
        }
        try {
            const suggestion = await this.getSuggestion(document, position);
            if (suggestion && !token.isCancellationRequested) {
                return [
                    new vscode.InlineCompletionItem(suggestion, new vscode.Range(position, position))
                ];
            }
        }
        catch (error) {
            console.error('Error getting inline suggestion:', error);
        }
        return undefined;
    }
    shouldTrigger(document, position, context) {
        // Don't trigger too frequently
        if (context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic) {
            const line = document.lineAt(position);
            const lineText = line.text.substring(0, position.character);
            // Trigger on new lines or after certain characters
            return lineText.trim().length === 0 ||
                this.triggerCharacters.some(char => lineText.endsWith(char));
        }
        return context.triggerKind === vscode.InlineCompletionTriggerKind.Invoke;
    }
    async getSuggestion(document, position) {
        const lineText = document.lineAt(position).text;
        const textBeforeCursor = lineText.substring(0, position.character);
        // Get context around the cursor
        const startLine = Math.max(0, position.line - 5);
        const endLine = Math.min(document.lineCount - 1, position.line + 2);
        const contextRange = new vscode.Range(startLine, 0, endLine, 0);
        const context = document.getText(contextRange);
        const prompt = `
You are an AI code completion assistant. Complete the following ${document.languageId} code.

Context:
${context}

Current line (cursor at |): ${textBeforeCursor}|

Provide ONLY the completion text that should be inserted after the cursor. No explanations, no markdown, just the code completion.

Rules:
- If the line looks complete, suggest the next logical line(s)
- Follow proper indentation
- Don't repeat existing code
- Keep suggestions concise and relevant
- For syntax errors, suggest the fix
`;
        try {
            const response = await (0, llmClient_1.getChatResponse)(prompt);
            // Clean up the response - remove any explanations or markdown
            let suggestion = response
                .replace(/```[\s\S]*?```/g, '') // Remove code blocks
                .replace(/^[^a-zA-Z0-9\s]*/, '') // Remove leading special chars
                .trim();
            // Limit suggestion length to avoid overwhelming the user
            if (suggestion.length > 100) {
                suggestion = suggestion.substring(0, 100) + '...';
            }
            return suggestion || undefined;
        }
        catch (error) {
            console.error('Failed to get suggestion:', error);
            return undefined;
        }
    }
}
exports.InlineSuggestionsProvider = InlineSuggestionsProvider;
