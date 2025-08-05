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
exports.JarvisSidebar = void 0;
const vscode = __importStar(require("vscode"));
const llmClient_1 = require("./llmClient");
const fileSystemUtils_1 = require("./fileSystemUtils");
class JarvisSidebar {
    constructor(context) {
        this.context = context;
    }
    addAnalysisMessage(message) {
        this._view?.webview.postMessage({
            type: 'addAnalysisMessage',
            text: message
        });
    }
    addMessage(sender, text) {
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: sender,
            text: text
        });
    }
    clearOldFixSuggestions() {
        this._view?.webview.postMessage({
            type: 'clearFixSuggestions'
        });
    }
    startStreamingMessage(initialMessage) {
        console.log('🔵 Starting streaming message:', initialMessage.substring(0, 100) + '...');
        this.streamingMessageId = Date.now().toString();
        if (!this._view) {
            console.log('❌ No webview available!');
            return;
        }
        this._view.webview.postMessage({
            type: 'startStreamingMessage',
            messageId: this.streamingMessageId,
            text: initialMessage
        });
        console.log('✅ Sent startStreamingMessage to webview');
    }
    updateStreamingMessage(additionalContent) {
        console.log('🟡 Updating streaming message, length:', additionalContent.length);
        if (!this.streamingMessageId) {
            console.log('❌ No streaming message ID!');
            return;
        }
        if (!this._view) {
            console.log('❌ No webview available for update!');
            return;
        }
        this._view.webview.postMessage({
            type: 'updateStreamingMessage',
            messageId: this.streamingMessageId,
            text: additionalContent
        });
        console.log('✅ Sent updateStreamingMessage to webview');
    }
    finishStreamingMessage() {
        console.log('🟢 Finishing streaming message');
        if (!this.streamingMessageId) {
            console.log('❌ No streaming message ID to finish!');
            return;
        }
        if (!this._view) {
            console.log('❌ No webview available to finish!');
            return;
        }
        this._view.webview.postMessage({
            type: 'finishStreamingMessage',
            messageId: this.streamingMessageId
        });
        this.streamingMessageId = undefined;
        console.log('✅ Sent finishStreamingMessage to webview');
    }
    resolveWebviewView(webviewView, context, _token) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                this.context.extensionUri
            ]
        };
        webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(async (data) => {
            try {
                switch (data.type) {
                    case 'chat': {
                        await this.handleChatMessage(data.value);
                        break;
                    }
                    case 'quickAction': {
                        await this.handleQuickAction(data.action);
                        break;
                    }
                    case 'deleteMessage': {
                        // Message deletion is handled in the frontend
                        break;
                    }
                }
            }
            catch (error) {
                console.error('Error handling webview message:', error);
            }
        });
    }
    async handleChatMessage(userPrompt) {
        // Show user message
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'user',
            text: userPrompt
        });
        // Check if there's a custom handler (for line fixing)
        if (this.onChatMessage) {
            try {
                const handled = await this.onChatMessage(userPrompt);
                if (handled === true) {
                    return; // Message was handled by custom handler, don't send to regular chat
                }
            }
            catch (error) {
                console.error('Error in custom chat handler:', error);
                this._view?.webview.postMessage({
                    type: 'addMessage',
                    sender: 'assistant',
                    text: '❌ Error processing your request. Please try again.'
                });
                return;
            }
        }
        // Show thinking indicator for regular chat
        this._view?.webview.postMessage({
            type: 'addMessage',
            sender: 'assistant',
            text: '🤖 JARVIS is thinking...'
        });
        try {
            // Enhanced prompt with context awareness
            let enhancedPrompt = await this.buildContextualPrompt(userPrompt);
            // Get response from LLM
            const reply = await (0, llmClient_1.getChatResponse)(enhancedPrompt);
            // Replace the thinking message with the actual response
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: reply
            });
        }
        catch (error) {
            this._view?.webview.postMessage({
                type: 'replaceLastMessage',
                text: '❌ Sorry, I encountered an error. Please make sure LM Studio is running on localhost:1234 or check your LLM configuration.'
            });
        }
    }
    async handleQuickAction(action) {
        switch (action) {
            case 'fixBug':
                vscode.commands.executeCommand('jarvis.fixCurrentFile');
                break;
            case 'optimize':
                await this.handleChatMessage('Analyze the current file and suggest optimizations for better performance and code quality');
                break;
            case 'explain':
                vscode.commands.executeCommand('jarvis.explainCode');
                break;
            case 'generate':
                vscode.commands.executeCommand('jarvis.generateCode');
                break;
            case 'analyze':
                vscode.commands.executeCommand('jarvis.analyzeProject');
                break;
            case 'analyzeCode':
                vscode.commands.executeCommand('jarvis.analyzeCode');
                break;
        }
    }
    async buildContextualPrompt(userPrompt) {
        let enhancedPrompt = userPrompt;
        try {
            // Get workspace context
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (workspaceFolders) {
                const projectStructure = await fileSystemUtils_1.FileSystemUtils.getProjectStructure();
                enhancedPrompt = `Project Context:\n${projectStructure.summary}\n\nUser Request: ${userPrompt}`;
            }
            // Get current file context if there's an active editor
            const activeEditor = vscode.window.activeTextEditor;
            if (activeEditor) {
                const currentFile = activeEditor.document;
                const fileName = currentFile.fileName;
                const language = currentFile.languageId;
                enhancedPrompt += `\n\nCurrently viewing: ${fileName} (${language})`;
                // Add selection context if text is selected
                const selection = activeEditor.selection;
                if (!selection.isEmpty) {
                    const selectedText = currentFile.getText(selection);
                    enhancedPrompt += `\n\nSelected code:\n\`\`\`${language}\n${selectedText}\n\`\`\``;
                }
                else {
                    // Add a snippet of the current file for context
                    const text = currentFile.getText();
                    const snippet = text.length > 500 ? text.substring(0, 500) + '...' : text;
                    enhancedPrompt += `\n\nCurrent file content (snippet):\n\`\`\`${language}\n${snippet}\n\`\`\``;
                }
            }
        }
        catch (error) {
            console.error('Error building contextual prompt:', error);
            // Fall back to original prompt if context building fails
        }
        return enhancedPrompt;
    }
    getHtmlForWebview(webview) {
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>JARVIS AI Assistant</title>
    <style>
        * { box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            padding: 0; margin: 0;
            background-color: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
            height: 100vh; overflow: hidden;
        }
        .container { display: flex; flex-direction: column; height: 100vh; padding: 12px; }
        .header {
            text-align: center; margin-bottom: 16px; padding: 16px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            border-radius: 12px; color: white;
        }
        .header h2 { margin: 0 0 8px 0; font-size: 18px; }
        .header p { margin: 0; font-size: 12px; opacity: 0.9; }
        .quick-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; }
        .action-btn {
            padding: 10px 8px; background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground); border: none; border-radius: 6px;
            cursor: pointer; font-size: 11px; text-align: center;
        }
        .action-btn:hover { background-color: var(--vscode-button-hoverBackground); }
        #chat { display: flex; flex-direction: column; flex: 1; min-height: 0; }
        #messages {
            flex: 1; overflow-y: auto; margin-bottom: 12px; padding: 12px;
            border: 1px solid var(--vscode-widget-border); border-radius: 8px;
            background-color: var(--vscode-input-background);
        }
        .message {
            margin-bottom: 16px; padding: 12px; border-radius: 8px;
            word-wrap: break-word; line-height: 1.4; position: relative;
        }
        .user-message {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground); margin-left: 20px;
        }
        .assistant-message {
            background-color: var(--vscode-textBlockQuote-background);
            margin-right: 20px; border-left: 3px solid #667eea;
        }
        .streaming-cursor {
            display: inline-block; width: 2px; height: 1em;
            background-color: var(--vscode-editor-foreground);
            animation: blink 1s infinite; margin-left: 2px;
        }
        @keyframes blink { 0%, 50% { opacity: 1; } 51%, 100% { opacity: 0; } }
        #input-container { display: flex; gap: 8px; align-items: flex-end; }
        #input {
            flex: 1; padding: 12px; border: 1px solid var(--vscode-input-border);
            border-radius: 8px; background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground); font-family: inherit;
            resize: vertical; min-height: 40px; outline: none;
        }
        #send-btn {
            padding: 12px 16px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white; border: none; border-radius: 8px; cursor: pointer;
        }
        .empty-state { text-align: center; padding: 40px 20px; }
        .empty-state h3 { margin: 0 0 8px 0; font-size: 16px; }
        .help-text {
            background: rgba(255,255,255,0.05); padding: 12px; border-radius: 6px;
            margin-bottom: 16px; font-size: 12px; line-height: 1.4;
        }
        code {
            background: rgba(255,255,255,0.1); padding: 2px 4px; border-radius: 3px;
            font-family: 'Courier New', monospace;
        }
        pre {
            background: rgba(255,255,255,0.1); padding: 8px; border-radius: 4px;
            margin: 8px 0; overflow-x: auto; font-family: 'Courier New', monospace;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>🤖 JARVIS AI</h2>
            <p>Your 24/7 AI-powered Software Developer</p>
        </div>
        <div class="help-text">
            💡 <strong>Try saying:</strong> "fix line 7" or right-click → "Fix This Line" for code previews you can accept/reject!
        </div>
        <div class="quick-actions">
            <button class="action-btn" onclick="quickAction('fixBug')">🐛 Fix Bug</button>
            <button class="action-btn" onclick="quickAction('optimize')">⚡ Optimize</button>
            <button class="action-btn" onclick="quickAction('explain')">📚 Explain</button>
            <button class="action-btn" onclick="quickAction('generate')">💡 Generate</button>
            <button class="action-btn" onclick="quickAction('analyzeCode')">👁️ Scan File</button>
            <button class="action-btn" onclick="quickAction('analyze')">🔍 Project</button>
        </div>
        <div id="chat">
            <div id="messages">
                <div class="empty-state">
                    <h3>👋 Hello!</h3>
                    <p>I'm JARVIS, your AI development assistant. Try "fix line 7" or use the 📚 Explain button for code analysis!</p>
                </div>
            </div>
            <div id="input-container">
                <textarea id="input" placeholder="Try: 'fix line 7' or ask me anything..." rows="2"></textarea>
                <button id="send-btn" onclick="sendMessage()">Send</button>
            </div>
        </div>
    </div>
    <script>
        const vscode = acquireVsCodeApi();
        let messageCount = 0;
        let streamingMessages = new Map();
        
        function sendMessage() {
            const input = document.getElementById('input');
            const message = input.value.trim();
            if (!message) return;
            
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            vscode.postMessage({ type: 'chat', value: message });
            input.value = '';
        }
        
        function quickAction(action) {
            console.log('🔴 Quick action clicked:', action);
            vscode.postMessage({ type: 'quickAction', action: action });
        }
        
        function addMessage(sender, text) {
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            const messages = document.getElementById('messages');
            const message = document.createElement('div');
            message.className = 'message ' + sender + '-message';
            message.innerHTML = formatText(text);
            
            messages.appendChild(message);
            messages.scrollTop = messages.scrollHeight;
            messageCount++;
            return message;
        }
        
        function startStreamingMessage(messageId, initialText) {
            console.log('🔵 Starting streaming in webview:', messageId, 'Text length:', initialText.length);
            
            if (messageCount === 0) {
                document.querySelector('.empty-state').style.display = 'none';
            }
            
            const messages = document.getElementById('messages');
            const message = document.createElement('div');
            message.className = 'message assistant-message';
            message.dataset.messageId = messageId;
            
            const contentDiv = document.createElement('div');
            contentDiv.innerHTML = formatText(initialText) + '<span class="streaming-cursor"></span>';
            message.appendChild(contentDiv);
            
            messages.appendChild(message);
            messages.scrollTop = messages.scrollHeight;
            messageCount++;
            
            streamingMessages.set(messageId, { element: message, contentDiv: contentDiv });
            console.log('✅ Streaming message created in DOM');
            return message;
        }
        
        function updateStreamingMessage(messageId, fullText) {
            console.log('🟡 Updating streaming in webview:', messageId, 'Text length:', fullText.length);
            
            const streamingData = streamingMessages.get(messageId);
            if (streamingData) {
                const { contentDiv } = streamingData;
                contentDiv.innerHTML = formatText(fullText) + '<span class="streaming-cursor"></span>';
                
                const messages = document.getElementById('messages');
                messages.scrollTop = messages.scrollHeight;
                console.log('✅ Streaming message updated');
            } else {
                console.log('❌ No streaming data found for messageId:', messageId);
            }
        }
        
        function finishStreamingMessage(messageId) {
            console.log('🟢 Finishing streaming in webview:', messageId);
            
            const streamingData = streamingMessages.get(messageId);
            if (streamingData) {
                const { contentDiv } = streamingData;
                const cursor = contentDiv.querySelector('.streaming-cursor');
                if (cursor) cursor.remove();
                streamingMessages.delete(messageId);
                console.log('✅ Streaming finished and cursor removed');
            } else {
                console.log('❌ No streaming data found to finish for messageId:', messageId);
            }
        }
        
        function clearFixSuggestions() {
            const messages = document.getElementById('messages');
            const assistantMessages = messages.querySelectorAll('.assistant-message');
            
            assistantMessages.forEach(message => {
                const messageText = message.textContent || message.innerHTML;
                
                // Remove messages that contain old fix suggestions or JSON analysis
                if (messageText.includes('fix line') || 
                    messageText.includes('"line":') || 
                    messageText.includes('"error_type":') ||
                    messageText.includes('suggested_fix') ||
                    messageText.includes('corrected_line')) {
                    message.remove();
                }
            });
        }
        
        function formatText(text) {
            return text
                .replace(/\\*\\*(.*?)\\*\\*/g, '<strong>$1</strong>')
                .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
                .replace(/\`\`\`([\\s\\S]*?)\`\`\`/g, '<pre><code>$1</code></pre>')
                .replace(/\\n/g, '<br>');
        }
        
        function replaceLastMessage(text) {
            const messages = document.getElementById('messages');
            const lastMessage = messages.lastElementChild;
            if (lastMessage && lastMessage.classList.contains('assistant-message')) {
                lastMessage.innerHTML = formatText(text);
            }
        }
        
        document.getElementById('input').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });
        
        window.addEventListener('message', event => {
            const message = event.data;
            console.log('🔴 Webview received message:', message.type, message);
            
            switch (message.type) {
                case 'addMessage':
                    addMessage(message.sender, message.text);
                    break;
                case 'addAnalysisMessage':
                    addMessage('assistant', message.text);
                    break;
                case 'startStreamingMessage':
                    startStreamingMessage(message.messageId, message.text);
                    break;
                case 'updateStreamingMessage':
                    updateStreamingMessage(message.messageId, message.text);
                    break;
                case 'finishStreamingMessage':
                    finishStreamingMessage(message.messageId);
                    break;
                case 'replaceLastMessage':
                    replaceLastMessage(message.text);
                    break;
                case 'clearFixSuggestions':
                    clearFixSuggestions();
                    break;
                default:
                    console.log('❌ Unknown message type:', message.type);
            }
        });
    </script>
</body>
</html>`;
        return html;
    }
}
exports.JarvisSidebar = JarvisSidebar;
JarvisSidebar.viewType = 'jarvis.chat';
