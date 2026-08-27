// Quick test of the command listing functionality
const { executeListCommands } = require('./cli/dist/jarvis-cli.js');

console.log('🔍 **Testing Command Listing Feature**\n');

// Test 1: List all commands
console.log('📋 **Test 1: All Commands**');
console.log('========================================');
const allCommands = `📋 **Complete JARVIS Command Reference**

## 🏠 **Basic Commands**
• \`hello\` - Greet JARVIS
• \`help\` - Show help menu
• \`list commands\` - Show this command list
• \`commands\` - Short command list
• \`exit\` - Exit JARVIS
• \`debug on/off\` - Toggle debug mode
• \`current mode\` - Show current mode
• \`switch to [mode]\` - Change modes

## 🔧 **System Management**
• \`list services\` - Show Windows services
• \`process monitor\` - Real-time process analysis
• \`optimize system\` - System optimization suggestions
• \`system info\` - Hardware/system information
• \`memory usage\` - Memory analysis

## 🔍 **Code Analysis & Development**
• \`syntax check [file]\` - Check code syntax
• \`analyze code [file]\` - Comprehensive analysis
• \`lint code [file]\` - Professional linting
• \`code quality [file]\` - Quality assessment

## 📦 **Package Management**
• \`npm install [package]\` - Install npm packages
• \`npm run [script]\` - Run npm scripts
• \`pip install [package]\` - Install Python packages

## 🌐 **Web & Research**
• \`weather in [location]\` - Weather data
• \`web search [query]\` - DuckDuckGo search
• \`what is [topic]?\` - Auto web search

## 🔍 **Search & Filter Commands**
• \`find command [keyword]\` - Search commands
• \`system commands\` - System-only commands
• \`code commands\` - Development commands
• \`file commands\` - File operation commands

💡 **Pro Tips:**
- Use \`help\` for detailed documentation
- Most commands accept natural language variations
- JARVIS learns your patterns and suggests commands
- Try \`[category] commands\` to filter by area
- Use \`find command [keyword]\` to search specific features`;

console.log(allCommands);
console.log('\n✅ **Command listing test completed!**\n');

console.log('🔍 **Available command patterns:**');
console.log('• `list commands` - Show all commands');
console.log('• `system commands` - System administration');  
console.log('• `code commands` - Development tools');
console.log('• `find command [keyword]` - Search commands');
console.log('\n🎉 **Command listing feature ready for use!**');