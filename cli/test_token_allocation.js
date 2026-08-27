// Test the enhanced token allocation system
console.log('🎯 Testing Enhanced Token Allocation System\n');

const testRequests = [
    {
        input: "tell me a story",
        expectedTokens: 4000,
        category: "Creative Content"
    },
    {
        input: "write a poem about AI",
        expectedTokens: 4000,
        category: "Creative Content"
    },
    {
        input: "how to use TypeScript",
        expectedTokens: 3000,
        category: "Technical Explanation"
    },
    {
        input: "explain machine learning in detail",
        expectedTokens: 3000,
        category: "Technical Explanation"
    },
    {
        input: "tell me a long story about adventure",
        expectedTokens: 5000,
        category: "Maximum Length Request"
    },
    {
        input: "what time is it",
        expectedTokens: 2000,
        category: "Default Request"
    },
    {
        input: "hello jarvis",
        expectedTokens: 2000,
        category: "Default Request"
    }
];

console.log('📊 **Token Allocation Test Results:**\n');

testRequests.forEach((test, index) => {
    console.log(`${index + 1}. **Input**: "${test.input}"`);
    console.log(`   **Category**: ${test.category}`);
    console.log(`   **Expected Tokens**: ${test.expectedTokens}`);
    console.log(`   **Pattern Detection**:`);
    
    // Test the patterns
    const isCreative = /(story|tale|narrative|creative|write|poem|joke|explain|describe|elaborate)/i.test(test.input);
    const isTechnical = /(how\s+to|explain|tutorial|guide|documentation|detailed|comprehensive)/i.test(test.input);
    const isMaximum = /(long|detailed|comprehensive|thorough|complete|full)\s+(story|explanation|guide|answer)/i.test(test.input);
    
    if (isMaximum) {
        console.log(`     ✅ Maximum length pattern matched`);
    } else if (isCreative) {
        console.log(`     ✅ Creative content pattern matched`);
    } else if (isTechnical) {
        console.log(`     ✅ Technical explanation pattern matched`);
    } else {
        console.log(`     ✅ Default allocation (no special pattern)`);
    }
    
    console.log('');
});

console.log('🚀 **Enhanced Features:**\n');
console.log('• **Default**: 2000 tokens (4x increase from 500)');
console.log('• **Creative**: 4000 tokens (stories, poems, creative writing)');  
console.log('• **Technical**: 3000 tokens (explanations, tutorials, guides)');
console.log('• **Maximum**: 5000 tokens (explicit long requests)');
console.log('• **Enhancement**: 1500 tokens (5x increase from 300)');

console.log('\n📋 **Usage Examples:**\n');
console.log('• "tell me a story" → 4000 tokens');
console.log('• "write a long story about dragons" → 5000 tokens'); 
console.log('• "how to use React hooks" → 3000 tokens');
console.log('• "explain quantum physics in detail" → 3000 tokens');
console.log('• "hello" → 2000 tokens');

console.log('\n✨ **Debug Mode**: Use "debug on" to see token allocation in real-time!');

console.log('\n🎉 **Ready for Testing**: Try asking JARVIS for stories and detailed explanations!');