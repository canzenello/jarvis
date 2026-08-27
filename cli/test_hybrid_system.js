// Test the new hybrid confidence-based detection system
const { exec } = require('child_process');

function testCommand(command, description) {
    return new Promise((resolve) => {
        console.log(`\n🧪 Testing: ${description}`);
        console.log(`Command: "${command}"`);
        
        exec(`echo "${command}" | timeout 10 node dist/jarvis-cli.js`, { 
            cwd: process.cwd(),
            timeout: 12000 
        }, (error, stdout, stderr) => {
            console.log('--- Output ---');
            console.log(stdout);
            
            if (stderr) {
                console.log('--- Errors ---');
                console.log(stderr);
            }
            
            // Analyze results
            if (stdout.includes('Detected') && stdout.includes('tool matches')) {
                console.log('✅ Tool detection working');
            }
            if (stdout.includes('Executing critical tools')) {
                console.log('✅ Critical tool execution triggered');
            }
            if (stdout.includes('confidence')) {
                console.log('✅ Confidence levels displayed');
            }
            
            console.log('='.repeat(60));
            resolve();
        });
    });
}

async function runAllTests() {
    console.log('🚀 Testing JARVIS Hybrid Confidence-Based System\n');
    
    const tests = [
        {
            command: "crate file test.py",
            description: "Critical tool - File creation with typo"
        },
        {
            command: "what time is it", 
            description: "Critical tool - System time"
        },
        {
            command: "what do you remember",
            description: "Contextual tool - Memory access"
        },
        {
            command: "tell me a story",
            description: "Interpretive - LLM only creative request"
        }
    ];
    
    for (const test of tests) {
        await testCommand(test.command, test.description);
        
        // Wait between tests
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    console.log('\n🎉 All hybrid system tests completed!');
}

runAllTests().catch(console.error);