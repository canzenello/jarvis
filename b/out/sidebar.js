"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantSidebar = void 0;
const llmClient_1 = require("./llmClient");
class AssistantSidebar {
    constructor(context) {
        this.context = context;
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
                        const userPrompt = data.value;
                        // Show user message
                        this._view?.webview.postMessage({
                            type: 'addMessage',
                            sender: 'user',
                            text: userPrompt
                        });
                        // Show thinking indicator
                        this._view?.webview.postMessage({
                            type: 'addMessage',
                            sender: 'assistant',
                            text: '🧠 Thinking...'
                        });
                        try {
                            // Get actual response from LLM
                            const reply = await (0, llmClient_1.getChatResponse)(userPrompt);
                            // Replace the thinking message with the actual response
                            this._view?.webview.postMessage({
                                type: 'replaceLastMessage',
                                text: reply
                            });
                        }
                        catch (error) {
                            this._view?.webview.postMessage({
                                type: 'replaceLastMessage',
                                text: '❌ Sorry, I encountered an error. Please make sure LM Studio is running on localhost:1234.'
                            });
                        }
                        break;
                    }
                }
            }
            catch (error) {
                console.error('Error handling webview message:', error);
            }
        });
    }
    getHtmlForWebview(webview) {
        return `<!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Claude Assistant</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              padding: 10px;
              margin: 0;
              background-color: var(--vscode-editor-background);
              color: var(--vscode-editor-foreground);
            }
            #chat {
              display: flex;
              flex-direction: column;
              height: 100vh;
            }
            #messages {
              flex: 1;
              overflow-y: auto;
              margin-bottom: 10px;
              padding: 10px;
              border: 1px solid var(--vscode-widget-border);
              border-radius: 4px;
              background-color: var(--vscode-input-background);
            }
            .message {
              margin-bottom: 15px;
              padding: 8px;
              border-radius: 6px;
              word-wrap: break-word;
            }
            .user-message {
              background-color: var(--vscode-button-background);
              color: var(--vscode-button-foreground);
              margin-left: 20px;
            }
            .assistant-message {
              background-color: var(--vscode-textBlockQuote-background);
              margin-right: 20px;
            }
            #input-container {
              display: flex;
              gap: 8px;
            }
            #input {
              flex: 1;
              padding: 8px;
              border: 1px solid var(--vscode-input-border);
              border-radius: 4px;
              background-color: var(--vscode-input-background);
              color: var(--vscode-input-foreground);
              font-family: inherit;
              resize: vertical;
              min-height: 60px;
            }
            #send-btn {
              padding: 8px 16px;
              background-color: var(--vscode-button-background);
              color: var(--vscode-button-foreground);
              border: none;
              border-radius: 4px;
              cursor: pointer;
              font-family: inherit;
            }
            #send-btn:hover {
              background-color: var(--vscode-button-hoverBackground);
            }
            #send-btn:disabled {
              opacity: 0.5;
              cursor: not-allowed;
            }
            h2 {
              margin: 0 0 15px 0;
              color: var(--vscode-titleBar-activeForeground);
            }
          </style>
        </head>
        <body>
          <div id="chat">
            <h2>🤖 Claude Assistant</h2>
            <div id="messages"></div>
            <div id="input-container">
              <textarea id="input" placeholder="Ask me anything..." rows="3"></textarea>
              <button id="send-btn" onclick="sendMessage()">Send</button>
            </div>
          </div>
          <script>
            const vscode = acquireVsCodeApi();
            
            function sendMessage() {
              const input = document.getElementById('input');
              const sendBtn = document.getElementById('send-btn');
              
              const message = input.value.trim();
              if (!message) return;
              
              sendBtn.disabled = true;
              vscode.postMessage({ type: 'chat', value: message });
              input.value = '';
            }
            
            function addMessage(sender, text) {
              const messages = document.getElementById('messages');
              const message = document.createElement('div');
              message.className = 'message ' + sender + '-message';
              message.textContent = text;
              messages.appendChild(message);
              messages.scrollTop = messages.scrollHeight;
              return message;
            }
            
            function replaceLastMessage(text) {
              const messages = document.getElementById('messages');
              const lastMessage = messages.lastElementChild;
              if (lastMessage && lastMessage.classList.contains('assistant-message')) {
                lastMessage.textContent = text;
              }
            }
            
            // Handle Enter key (with Shift+Enter for new line)
            document.getElementById('input').addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            });
            
            window.addEventListener('message', event => {
              const message = event.data;
              const sendBtn = document.getElementById('send-btn');
              
              switch (message.type) {
                case 'addMessage':
                  addMessage(message.sender, message.text);
                  break;
                case 'replaceLastMessage':
                  replaceLastMessage(message.text);
                  sendBtn.disabled = false;
                  break;
              }
            });
          </script>
        </body>
      </html>`;
    }
}
exports.AssistantSidebar = AssistantSidebar;
AssistantSidebar.viewType = 'assistant.chat';
