export interface ITokenCount {
    user: number;
    assistant: number;
    total: number;
}
export declare class TokenCounter {
    private sessionTokens;
    estimateTokenCount(text: string): number;
    updateCount(userInput: string, assistantResponse: string): string;
    getSessionStats(): ITokenCount;
    resetSession(): void;
}
export declare const tokenCounter: TokenCounter;
//# sourceMappingURL=new_features.d.ts.map