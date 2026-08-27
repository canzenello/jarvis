// Test file creation with typo
const fs = require('fs');

// Test the regex pattern
function testFileCreation() {
    const testInput = "crate file newers.py";
    
    console.log(`Testing: "${testInput}"`);
    
    // Test the regex pattern
    const fileNameMatch = testInput.match(/(create|crate)\s+file\s+([^\s]+)/i);
    console.log('Regex match:', fileNameMatch);
    
    if (fileNameMatch) {
        const fileName = fileNameMatch[2];
        console.log(`✅ Extracted filename: ${fileName}`);
        
        // Test if it would trigger detection
        const userInputLower = testInput.toLowerCase();
        if ((userInputLower.includes('create') || userInputLower.includes('crate')) && 
            userInputLower.includes('file')) {
            console.log('✅ Pattern detection would trigger!');
            
            // Test file type detection
            if (fileName.endsWith('.py')) {
                console.log('✅ Python file detected - would use Python template');
            }
        }
    } else {
        console.log('❌ No regex match');
    }
}

testFileCreation();