"use strict";
// Auto-generated new features by JARVIS self-modification
// This file is automatically loaded when you run npm build
Object.defineProperty(exports, "__esModule", { value: true });
exports.tokenCounter = exports.TokenCounter = void 0;
class TokenCounter {
    constructor() {
        this.sessionTokens = { user: 0, assistant: 0, total: 0 };
    }
    estimateTokenCount(text) {
        // Simple token estimation (roughly 4 characters per token)
        // In production, this would use a proper tokenizer like tiktoken
        return Math.ceil(text.length / 4);
    }
    updateCount(userInput, assistantResponse) {
        const userTokens = this.estimateTokenCount(userInput);
        const assistantTokens = this.estimateTokenCount(assistantResponse);
        this.sessionTokens.user += userTokens;
        this.sessionTokens.assistant += assistantTokens;
        this.sessionTokens.total += userTokens + assistantTokens;
        return `📊 Tokens: User=${userTokens}, Assistant=${assistantTokens}, Total=${this.sessionTokens.total}`;
    }
    getSessionStats() {
        return { ...this.sessionTokens };
    }
    resetSession() {
        this.sessionTokens = { user: 0, assistant: 0, total: 0 };
    }
}
exports.TokenCounter = TokenCounter;
// Export the token counter instance
exports.tokenCounter = new TokenCounter();
// Additional features can be added here by JARVIS
// Each time JARVIS creates a new feature, it will append to this file
//# sourceMappingURL=new_features.js.map