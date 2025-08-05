import * as vscode from 'vscode';
import { getChatResponse } from './llmClient';

export class InlineSuggestionsProvider implements vscode.InlineCompletionItemProvider {
  private readonly triggerCharacters = ['\n', ' ', '\t', ':', '(', ')', '{', '}'];
  
  constructor(private context: vscode.ExtensionContext) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | vscode.InlineCompletionList | undefined> {

    // Only trigger on specific conditions to avoid too many requests
    if (!this.shouldTrigger(document, position, context)) {
      return undefined;
    }

    try {
      const suggestion = await this.getSuggestion(document, position);
      
      if (suggestion && !token.isCancellationRequested) {
        return [
          new vscode.InlineCompletionItem(
            suggestion,
            new vscode.Range(position, position)
          )
        ];
      }
    } catch (error) {
      console.error('Error getting inline suggestion:', error);
    }

    return undefined;
  }

  private shouldTrigger(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext
  ): boolean {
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

  private async getSuggestion(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<string | undefined> {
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
      const response = await getChatResponse(prompt);
      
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
    } catch (error) {
      console.error('Failed to get suggestion:', error);
      return undefined;
    }
  }
}