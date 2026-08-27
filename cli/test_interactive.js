// Quick test for the new JARVIS implementation
const { spawn } = require('child_process');

const jarvis = spawn('node', ['dist/jarvis-cli.js'], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe']
});

let output = '';

jarvis.stdout.on('data', (data) => {
    const text = data.toString();
    output += text;
    console.log('JARVIS OUTPUT:', text);
    
    // When JARVIS is ready for input, send our test command
    if (text.includes('> ') || text.includes('🤖 JARVIS >')) {
        console.log('Sending test command: what can you remember');
        jarvis.stdin.write('what can you remember\n');
        
        // Wait a bit then exit
        setTimeout(() => {
            jarvis.stdin.write('exit\n');
        }, 5000);
    }
});

jarvis.stderr.on('data', (data) => {
    console.log('JARVIS ERROR:', data.toString());
});

jarvis.on('close', (code) => {
    console.log(`JARVIS exited with code ${code}`);
    console.log('=== FULL OUTPUT ===');
    console.log(output);
});

// Exit after 10 seconds max
setTimeout(() => {
    console.log('Timeout - killing process');
    jarvis.kill();
}, 10000);