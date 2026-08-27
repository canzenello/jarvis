// Test with short timeout to force offline mode
const { exec } = require('child_process');

console.log('🧪 Testing with forced LLM timeout...');

exec('echo "what do you remember" | timeout 5 node dist/jarvis-cli.js', { 
    cwd: process.cwd(),
    timeout: 8000 
}, (error, stdout, stderr) => {
    console.log('\n=== JARVIS Output ===');
    console.log(stdout);
    
    if (stderr) {
        console.log('\n=== Errors ===');
        console.log(stderr);
    }
    
    // Check what happened
    if (stdout.includes('Direct detection: Accessing memory')) {
        console.log('✅ Offline memory detection triggered!');
    } else if (stdout.includes('offline mode')) {
        console.log('✅ Offline mode activated!');
    } else if (stdout.includes('learning data') || stdout.includes('remember')) {
        console.log('✅ Memory functionality working!');
    } else {
        console.log('❌ Memory detection not working as expected');
        console.log('Looking for key indicators in output...');
        
        if (stdout.includes('LLM connection failed')) {
            console.log('- ✅ LLM connection failure detected');
        }
        if (stdout.includes('Switching to offline mode')) {
            console.log('- ✅ Offline mode switch triggered');
        }
        if (stdout.includes('Direct detection')) {
            console.log('- ✅ Direct detection called');
        }
    }
});