// Test the dynamic learning system capabilities
const fs = require('fs');

console.log('🧠 JARVIS Dynamic Learning System Demo\n');

// Simulate learning scenarios
const learningScenarios = [
    {
        title: "Learning Browser Search Commands",
        examples: [
            {
                user_says: "websearch cats",
                learns: "This should open Google with 'cats' search",
                command: "browser_search_google"
            },
            {
                user_says: "duckduckgo search dogs",
                learns: "This should open DuckDuckGo with 'dogs' search", 
                command: "browser_search_duckduckgo"
            }
        ]
    },
    {
        title: "Learning Custom Aliases",
        examples: [
            {
                user_says: "gg javascript tutorials",
                learns: "gg = Google search shortcut",
                command: "browser_search_google"
            },
            {
                user_says: "ddg react components", 
                learns: "ddg = DuckDuckGo search shortcut",
                command: "browser_search_duckduckgo"
            }
        ]
    },
    {
        title: "Learning File Operations",
        examples: [
            {
                user_says: "mkfile test.py",
                learns: "mkfile = create file shortcut",
                command: "create_file"
            },
            {
                user_says: "new script main.js",
                learns: "new script = create JavaScript file",
                command: "create_file"
            }
        ]
    }
];

// Display learning scenarios
learningScenarios.forEach((scenario, index) => {
    console.log(`${index + 1}. 🎯 ${scenario.title}`);
    console.log('─'.repeat(50));
    
    scenario.examples.forEach((example, exIndex) => {
        console.log(`   ${String.fromCharCode(97 + exIndex)}. User: "${example.user_says}"`);
        console.log(`      🧠 JARVIS learns: ${example.learns}`);
        console.log(`      ⚡ Maps to: ${example.command}`);
        console.log('');
    });
    console.log('');
});

console.log('🚀 How to Use the Learning System:\n');

const usageExamples = [
    {
        step: 1,
        action: 'Teach JARVIS a new command',
        command: 'learn that "websearch cats" means "browser_search_google"',
        result: 'JARVIS stores: websearch cats → open Google search'
    },
    {
        step: 2,
        action: 'Use your new command',
        command: 'websearch cats',
        result: 'JARVIS opens Google.com with search for "cats"'
    },
    {
        step: 3,
        action: 'JARVIS reinforces the learning',
        command: 'websearch dogs',
        result: 'Pattern confidence increases, faster execution'
    },
    {
        step: 4,
        action: 'Teach engine preferences',
        command: 'can you learn to use duckduckgo instead?',
        result: 'JARVIS adapts search engine based on success rates'
    }
];

usageExamples.forEach(example => {
    console.log(`${example.step}. ${example.action}`);
    console.log(`   💬 You: ${example.command}`);
    console.log(`   🤖 Result: ${example.result}`);
    console.log('');
});

console.log('✨ Key Features:');
console.log('• 🧠 Learns from every interaction');
console.log('• 🔄 Adapts based on success rates');
console.log('• 📊 Tracks usage patterns and preferences');
console.log('• ⚡ Immediately available after learning');
console.log('• 🎯 Higher confidence for user-taught commands');

console.log('\n🎉 Ready to test! Try teaching JARVIS new commands!');