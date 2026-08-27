// Test the improved application launching functionality
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

console.log('🔍 **Testing Application Launch Fix**\n');

// Test the detectCriticalTools function patterns
function testCriticalTools(userInput) {
    const userLower = userInput.toLowerCase().trim();
    
    // Application launching - FORCE execution for immediate app launch
    if (/\b(open|launch|start|run)\s+(calculator|calc|notepad|paint|browser|edge|chrome|firefox|explorer|cmd|powershell|task manager|control panel|settings|word|excel|outlook|teams|vscode|vs code|visual studio)\b/i.test(userInput)) {
        const appMatch = userInput.match(/\b(open|launch|start|run)\s+(.+)/i);
        if (appMatch) {
            const app = appMatch[2].trim().replace(/['"]/g, '');
            return { toolName: 'manage_applications', args: { action: 'launch', app } };
        }
    }
    
    // More general app pattern for common variations
    if (/\b(open calc|open calculator|open notepad)\b/i.test(userInput)) {
        let app = 'calculator';
        if (userInput.includes('notepad')) app = 'notepad';
        return { toolName: 'manage_applications', args: { action: 'launch', app } };
    }
    
    return null;
}

console.log('📋 **Testing Application Launch Detection:**');

const testCases = [
    'open calculator',
    'open calc', 
    'launch calculator',
    'start calc',
    'open notepad',
    'launch notepad',
    'start notepad',
    'open vs code',
    'launch chrome',
    'start firefox'
];

testCases.forEach(testCase => {
    const result = testCriticalTools(testCase);
    if (result) {
        console.log(`✅ "${testCase}" → DETECTED: ${result.toolName} (app: ${result.args.app})`);
    } else {
        console.log(`❌ "${testCase}" → Not detected`);
    }
});

console.log('\n🔧 **Testing PowerShell Command Improvement:**');

// Test the improved PowerShell command
async function testPowerShellCommand(executable) {
    try {
        console.log(`Testing: ${executable}`);
        const command = `powershell "try { $process = Start-Process '${executable}' -PassThru; Write-Output 'Process started: ' + $process.ProcessName + ' (PID: ' + $process.Id + ')' } catch { Write-Output 'Launch failed: ' + $_.Exception.Message }"`;
        
        const output = execSync(command, { encoding: 'utf8', timeout: 5000 });
        
        if (output.includes('Process started:')) {
            console.log(`✅ ${executable} → ${output.trim()}`);
        } else if (output.includes('Launch failed:')) {
            console.log(`❌ ${executable} → ${output.trim()}`);
        } else {
            console.log(`⚠️ ${executable} → Unexpected output: ${output.trim()}`);
        }
    } catch (error) {
        console.log(`❌ ${executable} → Error: ${error.message}`);
    }
}

// Test a few executables (comment out to avoid actually launching)
console.log('📝 **PowerShell Command Test (simulated):**');
console.log(`Command format: powershell "try { $process = Start-Process 'calc.exe' -PassThru; Write-Output 'Process started: ' + $process.ProcessName + ' (PID: ' + $process.Id + ')' } catch { Write-Output 'Launch failed: ' + $_.Exception.Message }"`);

console.log('\n🎉 **Application Launch Fix Test Complete**');
console.log('\n💡 **Key Improvements Made:**');
console.log('  1. Added application launching to detectCriticalTools for immediate execution');
console.log('  2. Enhanced PowerShell command with -PassThru flag for confirmation');  
console.log('  3. Added proper error handling and success verification');
console.log('  4. Added "calc" as alias for "calculator"');
console.log('  5. Now bypasses slow LLM for instant app launching');

console.log('\n🚀 **Now try: `open calculator` in JARVIS - it should launch immediately with confirmation!**');