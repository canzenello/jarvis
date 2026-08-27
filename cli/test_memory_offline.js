// Test memory access in offline mode by simulating LLM failure
const { exec } = require('child_process');
const fs = require('fs');

// Temporarily modify config to use invalid endpoint
const configPath = './config.json';
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const originalEndpoint = config.llm_endpoint;

// Set invalid endpoint to force offline mode
config.llm_endpoint = 'http://localhost:9999/invalid';
fs.writeFileSync(configPath, JSON.stringify(config, null, 4));

console.log('🧪 Testing memory access in offline mode...');
console.log('📡 LLM endpoint set to invalid URL to force offline detection');

// Run test
exec('echo "what do you remember" | node dist/jarvis-cli.js', { 
    cwd: process.cwd(),
    timeout: 10000 
}, (error, stdout, stderr) => {
    // Restore original config
    config.llm_endpoint = originalEndpoint;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 4));
    
    console.log('\n=== JARVIS Output ===');
    console.log(stdout);
    
    if (stderr) {
        console.log('\n=== Errors ===');
        console.log(stderr);
    }
    
    // Check if memory was accessed
    if (stdout.includes('Direct detection: Accessing memory') || 
        stdout.includes('learning data') || 
        stdout.includes('remember')) {
        console.log('✅ Memory detection working in offline mode!');
    } else {
        console.log('❌ Memory detection not triggered');
    }
});