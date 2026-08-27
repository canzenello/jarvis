// Test the file scanner functionality
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

console.log('🔍 **Testing File Scanner Functionality**\n');

// Test basic file scanning patterns
function testCriticalTools(userInput) {
    const userLower = userInput.toLowerCase().trim();
    
    // File scanning - FORCE execution to bypass slow LLM
    if (/\b(scan files|scan my files|analyze files|file scan|scan directory|scan folder)\b/i.test(userInput)) {
        return { toolName: 'file_scanner', args: { path: process.cwd() } };
    }
    
    return null;
}

console.log('📋 **Testing File Scan Detection:**');

const testCases = [
    'scan my files',
    'scan files', 
    'analyze files',
    'file scan',
    'scan directory',
    'scan folder'
];

testCases.forEach(testCase => {
    const result = testCriticalTools(testCase);
    if (result) {
        console.log(`✅ "${testCase}" → DETECTED: ${result.toolName}`);
    } else {
        console.log(`❌ "${testCase}" → Not detected`);
    }
});

console.log('\n🔍 **Basic File Stats for Current Directory:**');

try {
    // Simple file count test
    const files = fs.readdirSync(process.cwd());
    const directories = files.filter(file => {
        try {
            return fs.statSync(path.join(process.cwd(), file)).isDirectory();
        } catch {
            return false;
        }
    });
    const regularFiles = files.filter(file => {
        try {
            return fs.statSync(path.join(process.cwd(), file)).isFile();
        } catch {
            return false;
        }
    });
    
    console.log(`📁 Current directory: ${path.basename(process.cwd())}`);
    console.log(`📊 Total items: ${files.length}`);
    console.log(`📂 Directories: ${directories.length}`);
    console.log(`📄 Files: ${regularFiles.length}`);
    
    // Show some example files
    console.log('\n📋 **Example files found:**');
    regularFiles.slice(0, 5).forEach((file, index) => {
        console.log(`  ${index + 1}. ${file}`);
    });
    
} catch (error) {
    console.log(`❌ Error scanning directory: ${error.message}`);
}

console.log('\n🎉 **File Scanner Test Complete**');
console.log('\n💡 **Now try: `scan my files` in JARVIS - it should show real file system data!**');