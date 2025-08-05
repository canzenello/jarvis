# 🚀 JARVIS AI Assistant - Quick Setup Guide

## ✅ Setup Complete!

Your JARVIS AI Assistant is now ready to use with Claude Code-like features, optimized for slower models.

## 📋 How to Run

### 🔌 VS Code Extension
1. **Build the extension:**
   ```bash
   npm run build
   ```

2. **Package the extension:**
   ```bash
   npm run package
   ```

3. **Install in VS Code:**
   - Install the generated `.vsix` file via VS Code
   - Or press F5 to run in Extension Development Host

4. **Open JARVIS sidebar:**
   - Press `Ctrl+Shift+J` (Windows/Linux) or `Cmd+Shift+J` (Mac)
   - Or use the activity bar icon

### ⚡ Command Line Interface

#### Option 1: Global Command (Recommended)
```bash
# From anywhere in your system:
jarvis
```

#### Option 2: Development Mode
```bash
# From the cli directory:
cd cli
npm run dev
```

#### Option 3: Built Version
```bash
# From the cli directory:
cd cli
npm run build
npm start
```

## 🎯 Quick Test Commands

Try these in either the VS Code extension or CLI:

### VS Code Extension Chat:
```
"analyze project"
"create src/test.ts"
"git status"
"read package.json"
"search TODO"
```

### CLI Natural Language:
```
help
ls
"what files are in this project?"
git status
"analyze my project structure"
pwd
```

## ⚙️ Configuration

### VS Code Settings
Go to VS Code Settings and configure:

```json
{
  "jarvis.apiUrl": "http://localhost:1234/v1/chat/completions",
  "jarvis.model": "gpt-4",
  "jarvis.baseTimeout": 90000,
  "jarvis.maxTimeout": 300000,
  "jarvis.maxCacheSize": 100
}
```

### LM Studio Setup
1. **Download LM Studio** from https://lmstudio.ai/
2. **Load a model** (e.g., Llama 2, Code Llama, Mistral)
3. **Start local server** on `http://localhost:1234`
4. **Test the connection** - JARVIS will show connection status

## 🐛 Troubleshooting

### CLI Issues
- **"jarvis command not found"**: Run `cd cli && npm link` to reinstall globally
- **TypeScript errors**: Run `npm run build` in the cli directory
- **Permission errors**: Try running with administrator privileges

### Extension Issues
- **Extension not loading**: Reload VS Code window (Ctrl+Shift+P → "Reload Window")
- **Chat not working**: Check VS Code Output panel for error messages
- **LM Studio connection failed**: Ensure LM Studio is running on port 1234

### Performance with Slower Models
- **Long response times**: This is normal! JARVIS is configured for slower models
- **Timeouts**: Increase timeout settings in VS Code preferences
- **Use caching**: Repeated queries will be faster due to built-in caching

## 🎉 You're All Set!

Your JARVIS AI Assistant now provides:
- ✅ **Claude Code-like interface** with visual progress tracking
- ✅ **Optimized for slower models** with extended timeouts
- ✅ **Advanced file operations** with smart templates
- ✅ **Git integration** with AI-generated commit messages
- ✅ **Project analysis** capabilities
- ✅ **Natural language commands** in both VS Code and CLI

**Next Steps:**
1. Start LM Studio with your preferred model
2. Open VS Code and try the sidebar chat
3. Test the CLI with `jarvis` command
4. Explore the natural language commands

Happy coding with JARVIS! 🤖✨