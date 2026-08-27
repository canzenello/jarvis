// Direct test of memory detection function
const fs = require('fs');

// Simulate the direct detection function
async function testMemoryDetection() {
    console.log('🧪 Testing executeDirectToolDetection for memory queries...\n');
    
    // Test inputs that should trigger memory detection
    const testInputs = [
        "what do you remember",
        "what can you remember", 
        "what have you learned",
        "show me what you learned",
        "what do you know about me"
    ];
    
    for (const input of testInputs) {
        console.log(`Testing: "${input}"`);
        
        const userInputLower = input.toLowerCase();
        
        // Check if it matches our pattern
        if (userInputLower.includes('remember') || userInputLower.includes('what do you') || 
            userInputLower.includes('what can you') || userInputLower.includes('learning') || 
            userInputLower.includes('learned') || userInputLower.includes('what have you')) {
            
            console.log('✅ Pattern matched! Would execute show_learning_data tool');
            
            // Check if learning file exists
            if (fs.existsSync('./jarvis_adaptive_learning.json')) {
                const data = JSON.parse(fs.readFileSync('./jarvis_adaptive_learning.json', 'utf8'));
                const commandCount = Object.keys(data.userBehavior?.commandSuccess || {}).length;
                console.log(`📊 Found ${commandCount} learned commands in memory`);
            }
        } else {
            console.log('❌ No pattern match');
        }
        console.log('');
    }
}

testMemoryDetection().catch(console.error);