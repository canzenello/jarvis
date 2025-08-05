# 🤖 JARVIS CLI - Terminal Edition

Your AI-powered terminal assistant with advanced capabilities!

## ✨ Features

- 🖥️ **Interactive Terminal Interface** - Just like chatting with Claude/ChatGPT
- 🔧 **Code Analysis & Fixing** - AI-powered code review and automatic fixes
- 📁 **File Operations** - Read, analyze, and manipulate files
- 🗂️ **Project Navigation** - Browse directories and search files
- 🚀 **Command Execution** - Run any terminal command
- 🧠 **Smart AI Chat** - Context-aware responses with LLM integration
- 🌍 **Multi-language Support** - Python, JavaScript, TypeScript, Java, C#, C++, PHP, Go, Rust, etc.

## 🚀 Quick Start

### Prerequisites

1. **Node.js** (version 16 or higher)
2. **LM Studio** running on `localhost:1234` (for AI features)

### Installation

#### Windows:
```cmd
cd cli
setup.bat
```

#### Linux/macOS:
```bash
cd cli
chmod +x setup.sh
./setup.sh
```

#### Manual Installation:
```bash
cd cli
npm install
npm run build
npm link
```

### Usage

Start JARVIS CLI:
```bash
jarvis
```

## 📖 Available Commands

### 📁 File & Directory Operations
- `pwd` - Show current directory
- `cd <directory>` - Change directory  
- `ls [directory]` - List files and folders
- `cat <file>` - Display file contents
- `read <file>` - Read file with syntax highlighting

### 🔍 Analysis & Search  
- `analyze <file>` - AI-powered file analysis
- `search <text>` - Search for text in project files
- `fix <file>` - Analyze and fix code issues

### 🖥️ System Commands
- `run <command>` - Execute any system command
- `config [set|show]` - Manage JARVIS configuration

### 💬 Chat & Utilities
- `help` - Show help message
- `clear` - Clear terminal screen  
- `exit|quit|bye` - Exit JARVIS

### 💡 Natural Language Chat
Just type anything to chat with JARVIS:
- "What does this function do?"
- "How can I optimize my Python code?"
- "Explain this error message"
- "Show me the project structure"

## 🎯 Example Usage

```bash
# Start JARVIS
jarvis

# Navigate and explore
jarvis:myproject$ ls
jarvis:myproject$ cd src
jarvis:src$ read main.py

# Analyze and fix code
jarvis:src$ analyze main.py
jarvis:src$ fix main.py

# Execute commands
jarvis:src$ run npm install
jarvis:src$ run git status

# Search project
jarvis:src$ search "TODO"
jarvis:src$ search "function"

# Chat with AI
jarvis:src$ How can I improve the performance of this Python script?
jarvis:src$ What's the best way to handle errors in JavaScript?

# Get help
jarvis:src$ help
```

## ⚙️ Configuration

JARVIS CLI connects to LM Studio by default:
- **API URL**: `http://localhost:1234/v1/chat/completions`  
- **Model**: `gpt-4`
- **Timeout**: 30 seconds

To modify settings, edit the config in `jarvis-cli.ts` or use:
```bash
jarvis:~$ config show
```

## 🔧 Troubleshooting

### "LLM connection failed"
1. Make sure LM Studio is running
2. Check if a model is loaded in LM Studio
3. Verify the API is accessible at `localhost:1234`

### "Command not found: jarvis"
1. Run the setup script again
2. Make sure `npm link` completed successfully
3. Restart your terminal

### Permission errors
On Linux/macOS, you might need to run:
```bash
sudo npm link
```

## 🌟 Features Showcase

### Smart Code Analysis
```bash
jarvis:project$ analyze src/calculator.py
📊 File Statistics:
   Size: 2.1 KB
   Lines: 67
   Type: py
   Modified: 12/20/2023, 3:45:00 PM

🤖 AI Analysis:
This Python calculator module implements basic arithmetic operations...
[Detailed AI insights about code structure, potential improvements, etc.]
```

### Interactive File Operations
```bash
jarvis:project$ read config.json
📖 File: config.json
────────────────────────────────────────────
{
  "name": "my-project",
  "version": "1.0.0",
  "dependencies": {...}
}
────────────────────────────────────────────
```

### Terminal Integration
```bash
jarvis:project$ run npm test
🖥️ Executing: npm test

📤 Output:
> test
> jest

✅ All tests passed!
```

## 🤝 Contributing

JARVIS CLI is part of the JARVIS AI Assistant project. Feel free to submit issues and enhancement requests!

## 📜 License

MIT License - see LICENSE file for details.