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
exports.AssistantBot = void 0;
exports.activate = activate;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
class AssistantBot {
    constructor(context) {
        this.context = context;
        this.registerCommands();
    }
    registerCommands() {
        this.context.subscriptions.push(vscode.commands.registerCommand('assistant.fixFile', this.fixCurrentFile.bind(this)), vscode.commands.registerCommand('assistant.explainSelection', this.explainSelection.bind(this)));
    }
    async fixCurrentFile() {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return vscode.window.showErrorMessage("No active editor.");
        const code = editor.document.getText();
        const filePath = editor.document.uri.fsPath;
        const purpose = await vscode.window.showInputBox({ prompt: "What is this file supposed to do?" });
        const issue = await vscode.window.showInputBox({ prompt: "What problem are you seeing?" });
        if (!purpose || !issue)
            return;
        vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Fixing file..." }, async () => {
            const fixed = await (0, llmClient_1.getFixFromLLM)(code, filePath, purpose, issue);
            if (fixed && fixed !== code) {
                const fullRange = new vscode.Range(editor.document.positionAt(0), editor.document.positionAt(code.length));
                editor.edit(builder => builder.replace(fullRange, fixed));
                vscode.window.showInformationMessage("🛠️ Fix applied.");
            }
            else {
                vscode.window.showWarningMessage("No changes were necessary.");
            }
        });
    }
    async explainSelection() {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return vscode.window.showErrorMessage("No active editor.");
        const selection = editor.document.getText(editor.selection);
        if (!selection)
            return vscode.window.showInformationMessage("Please select some code to explain.");
        const prompt = `Explain what the following code does:\n\n${selection}`;
        const explanation = await (0, llmClient_1.getFixFromLLM)(prompt, "selection", "explain", "none");
        vscode.window.showInformationMessage("🧠 " + explanation.slice(0, 200));
    }
}
exports.AssistantBot = AssistantBot;
function activate(context) {
    new AssistantBot(context);
}
