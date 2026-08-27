// Test the critical tools detection for command listing
console.log('🔧 **Testing Critical Tools Detection for Command Listing**\n');

// Simulate the detectCriticalTools function
function detectCriticalTools(userInput) {
    const userLower = userInput.toLowerCase().trim();
    
    // Command listing - FORCE execution to bypass slow LLM
    if (/\b(list commands|show commands|all commands|command list|available commands)\b/i.test(userInput)) {
        return { toolName: 'list_commands', args: {} };
    }
    
    // Command search - FORCE execution 
    if (/\b(find command|search command|command search)\b/i.test(userInput)) {
        const searchMatch = userInput.match(/(?:find|search).*command.*?([a-zA-Z]+)/i);
        return { 
            toolName: 'list_commands', 
            args: { search: searchMatch ? searchMatch[1] : '' } 
        };
    }
    
    // Category commands - FORCE execution
    if (/\b(system commands|sysadmin commands|code commands|coding commands|file commands|filesystem commands)\b/i.test(userInput)) {
        let category = 'system';
        if (/\b(code|coding)\b/i.test(userInput)) category = 'code';
        else if (/\b(file|filesystem)\b/i.test(userInput)) category = 'files';
        
        return { toolName: 'list_commands', args: { category } };
    }
    
    return null;
}

// Test cases
const testCases = [
    'list commands',
    'show commands', 
    'all commands',
    'find command weather',
    'search command syntax',
    'system commands',
    'code commands',
    'file commands'
];

testCases.forEach(testCase => {
    const result = detectCriticalTools(testCase);
    if (result) {
        console.log(`✅ "${testCase}" → FORCE EXECUTE: ${result.toolName} with args:`, result.args);
    } else {
        console.log(`❌ "${testCase}" → No forced execution detected`);
    }
});

console.log('\n🎉 **Critical Tools Detection Test Complete**');
console.log('\n💡 **Expected Result**: All command listing queries should now bypass the slow LLM and execute instantly!');
console.log('\n🚀 **Try: `list commands` in JARVIS - it should work instantly now**');