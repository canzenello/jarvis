// Test the fixed web search pattern matching
console.log('🔍 Testing Web Search Pattern Fixes\n');

// Test the regex pattern directly
const webSearchPattern = /(search\s+(the\s+)?web\s+for|search\s+for|look\s+up|find\s+info|web\s+search|google|find\s+on\s+web)/i;

const testCases = [
    "search the web for n64 roms",
    "search for cats", 
    "web search dogs",
    "look up javascript tutorials",
    "google best practices",
    "find info about python",
    "find on web react components"
];

testCases.forEach(testCase => {
    const matches = webSearchPattern.test(testCase);
    console.log(`"${testCase}" → ${matches ? '✅ MATCHES' : '❌ NO MATCH'}`);
});

// Test the search query extraction
function extractSearchQuery(input) {
    let query = input
        .replace(/^(search\s+(the\s+)?web\s+for|web\s+search|search\s+for|search\s+web|search)\s*:?\s*/i, '')
        .replace(/^(find|look\s+up|google|find\s+on\s+web)\s*/i, '')
        .trim();
    
    return query || input;
}

console.log('\n🔧 Testing Search Query Extraction:\n');

testCases.forEach(testCase => {
    const extracted = extractSearchQuery(testCase);
    console.log(`"${testCase}" → "${extracted}"`);
});

console.log('\n✅ Web search pattern fixes ready for testing!');