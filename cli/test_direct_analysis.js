// Direct test of code analysis without LLM
const fs = require('fs');
const sampleCode = fs.readFileSync('sample_code.py', 'utf8');

console.log('🔍 Direct Code Analysis Test\n');

// Test command that should trigger code analysis with high confidence
const testCommand = `analyze this code: ${sampleCode}`;

// Run JARVIS with the analysis command
const { exec } = require('child_process');

exec(`echo "${testCommand.replace(/"/g, '\\"')}" | timeout 10 node dist/jarvis-cli.js`, {
    cwd: process.cwd(),
    timeout: 15000,
    maxBuffer: 10 * 1024 * 1024 // 10MB buffer for large output
}, (error, stdout, stderr) => {
    console.log('=== JARVIS Analysis Output ===');
    console.log(stdout);
    
    if (stderr) {
        console.log('\n=== Errors ===');
        console.log(stderr);
    }
    
    // Check for expected analysis components
    const expectedComponents = [
        'Comprehensive Code Analysis',
        'Code Structure:',
        'Language:', 
        'Functions:',
        'Classes:',
        'Quality Metrics:',
        'Overall Assessment'
    ];
    
    console.log('\n=== Analysis Component Check ===');
    expectedComponents.forEach(component => {
        if (stdout.includes(component)) {
            console.log(`✅ ${component}`);
        } else {
            console.log(`❌ Missing: ${component}`);
        }
    });
    
    if (stdout.includes('Python') && stdout.includes('Functions: 2') && stdout.includes('Classes: 1')) {
        console.log('\n🎉 Code analysis working correctly!');
    } else {
        console.log('\n⚠️ Analysis may need adjustments');
    }
});

console.log('Running analysis test...');