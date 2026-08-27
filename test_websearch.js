// Test web search function directly
const axios = require('axios');
const cheerio = require('cheerio');

async function testWebSearch() {
    try {
        const query = "weather Vancouver BC";
        console.log(`Testing web search for: ${query}`);
        
        // Use DuckDuckGo search (no API key required)
        const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
        console.log(`Search URL: ${searchUrl}`);
        
        const response = await axios.get(searchUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            },
            timeout: 10000
        });
        
        const $ = cheerio.load(response.data);
        const results = [];
        
        $('.result').each((i, elem) => {
            if (i >= 3) return; // Limit to top 3 results
            
            const titleLink = $(elem).find('.result__title a');
            const snippet = $(elem).find('.result__snippet').text().trim();
            const title = titleLink.text().trim();
            const url = titleLink.attr('href');
            
            if (title && url) {
                results.push({
                    title,
                    url: url.startsWith('/') ? `https://duckduckgo.com${url}` : url,
                    snippet: snippet || 'No description available'
                });
            }
        });
        
        if (results.length === 0) {
            console.log('No search results found');
            return;
        }
        
        console.log('\n=== SEARCH RESULTS ===');
        results.forEach((result, index) => {
            console.log(`${index + 1}. ${result.title}`);
            console.log(`   ${result.url}`);
            console.log(`   ${result.snippet}\n`);
        });
        
        console.log(`✅ Web search working! Found ${results.length} results`);
        
    } catch (error) {
        console.error('❌ Web search failed:', error.message);
    }
}

testWebSearch();