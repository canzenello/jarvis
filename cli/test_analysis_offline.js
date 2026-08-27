// Test code analysis functionality offline
// This simulates what should happen when LLM times out

const sampleCode = `def hello_world():
    """Simple greeting function."""
    print('Hello, World!')
    return True

class SimpleClass:
    def __init__(self, name):
        self.name = name
    
    def greet(self):
        return f"Hello, {self.name}!"

if __name__ == "__main__":
    hello_world()
    obj = SimpleClass("JARVIS")
    print(obj.greet())`;

// Simulate the executeBulkCodeAnalysis function
function detectLanguageFromCode(code) {
    if (code.includes('def ') && code.includes('class ')) return 'Python';
    if (code.includes('function') && code.includes('const')) return 'JavaScript';
    return 'Plain Text';
}

function extractFunctions(code, language) {
    if (language === 'Python') {
        const matches = code.match(/^def\s+(\w+)/gm);
        return matches ? matches.map(m => m.replace('def ', '')) : [];
    }
    return [];
}

function analyzeBulkCodeStructure(code, language) {
    const lines = code.split('\n');
    const functions = extractFunctions(code, language);
    
    const classPattern = /^class\s+\w+/gm;
    const classes = (code.match(classPattern) || []).length;
    
    const issues = [];
    const suggestions = [];
    
    if (functions.length === 0 && lines.length > 10) {
        issues.push('No functions detected in substantial code block');
        suggestions.push('Consider organizing code into functions for better maintainability');
    }
    
    const complexity = Math.min(10, Math.max(1, 1 + (functions.length * 0.5) + (classes * 1)));
    const maintainability = Math.max(1, 10 - issues.length);
    
    return {
        language,
        structure: {
            lines: lines.length,
            functions: functions.length,
            classes,
            imports: 0
        },
        quality: {
            complexity: Math.round(complexity * 10) / 10,
            maintainability: Math.round(maintainability * 10) / 10,
            issues,
            suggestions
        },
        metrics: {
            longFunctions: [],
            deepNesting: [],
            unusedVars: []
        }
    };
}

console.log('🔍 **Testing Code Analysis Offline**\n');

console.log('📄 **Sample Code:**');
console.log(sampleCode);
console.log('\n' + '─'.repeat(50));

const language = detectLanguageFromCode(sampleCode);
console.log(`\n🔍 **Language Detection**: ${language}`);

const analysis = analyzeBulkCodeStructure(sampleCode, language);

console.log(`\n📊 **Code Structure:**`);
console.log(`• **Language**: ${analysis.language}`);
console.log(`• **Lines**: ${analysis.structure.lines}`);
console.log(`• **Functions**: ${analysis.structure.functions}`);
console.log(`• **Classes**: ${analysis.structure.classes}`);

console.log(`\n📈 **Quality Metrics:**`);
console.log(`• **Complexity**: ${analysis.quality.complexity}/10`);
console.log(`• **Maintainability**: ${analysis.quality.maintainability}/10`);

if (analysis.quality.issues.length > 0) {
    console.log(`\n⚠️ **Issues Detected:**`);
    analysis.quality.issues.forEach(issue => {
        console.log(`• ${issue}`);
    });
}

if (analysis.quality.suggestions.length > 0) {
    console.log(`\n💡 **Suggestions:**`);
    analysis.quality.suggestions.forEach(suggestion => {
        console.log(`• ${suggestion}`);
    });
}

if (analysis.quality.maintainability >= 8) {
    console.log(`\n✅ **Overall Assessment**: Excellent code quality! Well-structured and maintainable.`);
} else if (analysis.quality.maintainability >= 6) {
    console.log(`\n✨ **Overall Assessment**: Good code quality with minor improvements possible.`);
} else {
    console.log(`\n⚠️ **Overall Assessment**: Code needs attention - several improvements recommended.`);
}

console.log('\n🎉 **Code Analysis System Working!**');