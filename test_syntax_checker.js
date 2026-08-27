// Quick test of the syntax checker functionality
const fs = require('fs');

// Simulate the syntax checker function
function performBasicSyntaxCheck(content, language) {
    const issues = [];
    const lines = content.split('\n');
    
    lines.forEach((line, index) => {
        const lineNum = index + 1;
        const trimmed = line.trim();
        
        // Universal checks
        if (trimmed.length > 150) {
            issues.push({
                line: lineNum,
                message: 'Line exceeds recommended length (150 characters)',
                severity: 'warning',
                type: 'style',
                suggestion: 'Break long lines into multiple lines'
            });
        }
        
        if (language === 'Python') {
            // Indentation check (basic)
            const indent = line.length - line.trimStart().length;
            if (indent % 4 !== 0 && trimmed.length > 0 && !trimmed.startsWith('#')) {
                issues.push({
                    line: lineNum,
                    message: 'Inconsistent indentation (should be multiple of 4)',
                    severity: 'error',
                    type: 'syntax',
                    suggestion: 'Use 4 spaces for indentation'
                });
            }
            
            // Missing colon
            if (trimmed.match(/^(if|elif|else|for|while|def|class|try|except|finally|with)\s+.*[^:]$/) && !trimmed.includes('#')) {
                issues.push({
                    line: lineNum,
                    message: 'Missing colon at end of statement',
                    severity: 'error',
                    type: 'syntax',
                    suggestion: 'Add colon (:) at end of statement'
                });
            }
        }
    });
    
    return issues;
}

// Test the syntax checker
try {
    const content = fs.readFileSync('test_syntax.py', 'utf8');
    console.log('🔍 **Testing Syntax Checker on test_syntax.py**\n');
    
    const issues = performBasicSyntaxCheck(content, 'Python');
    
    console.log(`📊 **Found ${issues.length} issues:**\n`);
    
    issues.forEach(issue => {
        const emoji = issue.severity === 'error' ? '🔴' : '🟡';
        console.log(`  ${emoji} **Line ${issue.line}:** ${issue.message}`);
        if (issue.suggestion) {
            console.log(`    💡 *Suggestion:* ${issue.suggestion}`);
        }
    });
    
    console.log('\n✅ **Syntax checker test completed successfully!**');
    
} catch (error) {
    console.log(`❌ **Test failed:** ${error.message}`);
}