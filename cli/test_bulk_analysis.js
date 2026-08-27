// Test the bulk code analysis system directly
const fs = require('fs');

console.log('🔍 Testing Bulk Code Analysis System\n');

// Read the sample Python code
const sampleCode = fs.readFileSync('sample_code.py', 'utf8');

console.log('📄 Sample Python Code:');
console.log('─'.repeat(50));
console.log(sampleCode);
console.log('─'.repeat(50));

// Test the detectCodePasteMode function logic
function detectCodePasteMode(input) {
    const codeIndicators = [
        // Markdown code blocks
        input.includes('```') && input.split('\n').length > 3,
        
        // Multi-line input with programming patterns
        input.split('\n').length > 10,
        
        // Function/class definitions
        /^(function|class|def|interface|type|const|let|var)\s+\w+/m.test(input),
        
        // Import statements
        /^(import|from|#include|using|require)\s+/m.test(input),
        
        // Multiple brackets/braces patterns
        (input.match(/[{}()[\]]/g) || []).length > 5,
        
        // Code indentation patterns
        /^[ \t]{2,}/m.test(input) && input.split('\n').filter(line => /^[ \t]{2,}/.test(line)).length > 3,
        
        // Common programming keywords
        ['function', 'class', 'interface', 'component', 'export', 'import'].filter(keyword => 
            input.toLowerCase().includes(keyword)).length > 2
    ];
    
    return codeIndicators.filter(Boolean).length >= 3;
}

// Test detection
const isPasteMode = detectCodePasteMode(sampleCode);
console.log(`\n🎯 Code Paste Mode Detection: ${isPasteMode ? '✅ DETECTED' : '❌ NOT DETECTED'}`);

// Show which indicators triggered
const indicators = [
    { name: 'Markdown blocks', test: sampleCode.includes('```') && sampleCode.split('\n').length > 3 },
    { name: 'Multi-line (>10)', test: sampleCode.split('\n').length > 10 },
    { name: 'Function/class defs', test: /^(function|class|def|interface|type|const|let|var)\s+\w+/m.test(sampleCode) },
    { name: 'Import statements', test: /^(import|from|#include|using|require)\s+/m.test(sampleCode) },
    { name: 'Multiple brackets (>5)', test: (sampleCode.match(/[{}()[\]]/g) || []).length > 5 },
    { name: 'Code indentation', test: /^[ \t]{2,}/m.test(sampleCode) && sampleCode.split('\n').filter(line => /^[ \t]{2,}/.test(line)).length > 3 },
    { name: 'Programming keywords', test: ['function', 'class', 'interface', 'component', 'export', 'import'].filter(keyword => sampleCode.toLowerCase().includes(keyword)).length > 2 }
];

console.log('\n📊 Detection Indicators:');
indicators.forEach(indicator => {
    console.log(`  ${indicator.test ? '✅' : '❌'} ${indicator.name}`);
});

const triggeredCount = indicators.filter(i => i.test).length;
console.log(`\n🔢 Triggered: ${triggeredCount}/7 indicators (need 3+ for detection)`);

console.log('\n✨ Bulk Code Analysis System is ready for testing!');
console.log('\nNext: Test with JARVIS CLI:');
console.log('  echo "[paste large code]" | node dist/jarvis-cli.js');