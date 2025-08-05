import * as vscode from 'vscode';
import { getFixFromLLM } from './llmClient';

export class AssistantBot {
    context: vscode.ExtensionContext;

    constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.registerCommands();
    }

    registerCommands() {
        this.context.subscriptions.push(
            vscode.commands.registerCommand('assistant.fixFile', this.fixCurrentFile.bind(this)),
            vscode.commands.registerCommand('assistant.explainSelection', this.explainSelection.bind(this)),
        );
    }

    async fixCurrentFile() {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return vscode.window.showErrorMessage("No active editor.");

        const code = editor.document.getText();
        const filePath = editor.document.uri.fsPath;

        const purpose = await vscode.window.showInputBox({ prompt: "What is this file supposed to do?" });
        const issue = await vscode.window.showInputBox({ prompt: "What problem are you seeing?" });
        if (!purpose || !issue) return;

        vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Fixing file..." }, async () => {
            const fixed = await getFixFromLLM(code, filePath, purpose, issue);
            if (fixed && fixed !== code) {
                const fullRange = new vscode.Range(
                    editor.document.positionAt(0),
                    editor.document.positionAt(code.length)
                );
                editor.edit(builder => builder.replace(fullRange, fixed));
                vscode.window.showInformationMessage("🛠️ Fix applied.");
            } else {
                vscode.window.showWarningMessage("No changes were necessary.");
            }
        });
    }

    async explainSelection() {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return vscode.window.showErrorMessage("No active editor.");

        const selection = editor.document.getText(editor.selection);
        if (!selection) return vscode.window.showInformationMessage("Please select some code to explain.");

        const prompt = `Explain what the following code does:\n\n${selection}`;
        const explanation = await getFixFromLLM(prompt, "selection", "explain", "none");
        vscode.window.showInformationMessage("🧠 " + explanation.slice(0, 200));
    }
}

export function activate(context: vscode.ExtensionContext) {
    new AssistantBot(context);
}
