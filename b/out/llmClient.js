"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getFixFromLLM = getFixFromLLM;
exports.getLineFix = getLineFix;
exports.getChatResponse = getChatResponse;
exports.getCodeAnalysis = getCodeAnalysis;
exports.getExplainStream = getExplainStream;
exports.getFixStream = getFixStream;
const node_fetch_1 = __importDefault(require("node-fetch"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const stream_1 = require("stream");
const LM_STUDIO_URL = 'http://localhost:1234/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-4'; // or your preferred model
function injectMemoryContext(maxChars = 2000) {
    try {
        const memoryPath = path.join(__dirname, '..', 'data', 'memory.json');
        if (!fs.existsSync(memoryPath)) {
            return '';
        }
        const raw = fs.readFileSync(memoryPath, 'utf-8');
        const data = JSON.parse(raw);
        const facts = Object.entries(data.facts || {}).map(([k, v]) => `${k}: ${v}`);
        const history = (data.history || [])
            .slice(-5)
            .map((h) => `[${h.timestamp}]: ${h.summary}`);
        return [...facts, ...history].join('\n').slice(0, maxChars);
    }
    catch {
        return '';
    }
}
async function getFixFromLLM(code, filePath, purpose, issue) {
    const memory = injectMemoryContext();
    // Detect the programming language from file extension
    const fileExtension = filePath.split('.').pop()?.toLowerCase() || '';
    const language = getLanguageFromExtension(fileExtension);
    const commentSyntax = getCommentSyntax(language);
    const prompt = `Fix this ${language} code and add explanatory comments above each fix.

File: ${filePath}
Purpose: ${purpose}
Issue: ${issue}

🧠 Assistant Memory:
${memory}

Original code:
${code}

CRITICAL REQUIREMENTS:
- Fix the reported issue
- Add helpful comments above each fix using ${commentSyntax} syntax
- Explain what the error was and how you fixed it
- Keep existing functionality
- Remove any syntax errors
- Use clean, working ${language} code
- Use ONLY ${commentSyntax} for comments
- DO NOT use markdown code blocks (no \`\`\`python or \`\`\`)
- DO NOT use any backticks (\`)
- DO NOT use template literals or curly braces
- Return ONLY raw ${language} code with ${commentSyntax} comments
- Start directly with the fixed code, no formatting

Example of correct output format:
${commentSyntax} Missing colon after if statement - Python requires colons to start code blocks
if True:
    print("fixed")

${commentSyntax} Another fix explanation
some_variable = 5

Return the fixed code now (no backticks, no markdown):`;
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    {
                        role: 'system',
                        content: `You are JARVIS, a code fixer. Return ONLY raw ${language} code with ${commentSyntax} comments. NEVER use markdown formatting, backticks, or code blocks. Start your response directly with the code, no additional formatting.`
                    },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.2, // Even lower temperature for consistent formatting
                max_tokens: 4000
            })
        });
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const json = (await response.json());
        let result = json.choices?.[0]?.message?.content?.trim() || '';
        // Post-process to remove any markdown formatting that might slip through
        result = result
            .replace(/```python\s*/gi, '') // Remove ```python
            .replace(/```\s*$/gi, '') // Remove trailing ```
            .replace(/```.*?\n/gi, '') // Remove any other code block markers
            .replace(/`([^`]+)`/g, '$1') // Remove inline backticks
            .trim();
        return result;
    }
    catch (error) {
        console.error('LLM API error:', error);
        throw new Error(`Failed to connect to LM Studio: ${error}`);
    }
}
async function getLineFix(lineText, lineNumber, filePath, context) {
    // Detect the programming language from file extension
    const fileExtension = filePath.split('.').pop()?.toLowerCase() || '';
    const language = getLanguageFromExtension(fileExtension);
    const prompt = `Fix this single line of ${language} code. Return ONLY the corrected line, no explanations, no markdown, no backticks.

File: ${filePath}
Line ${lineNumber + 1}: ${lineText.trim()}

Context:
${context}

Requirements:
- Return ONLY the fixed line
- NO explanations
- NO markdown formatting  
- NO backticks
- NO code blocks
- Just the corrected ${language} code

Fixed line:`;
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    {
                        role: 'system',
                        content: `You are a code fixer. Return ONLY the corrected line of code. No explanations, no markdown, no backticks, no formatting. Just the fixed code.`
                    },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.1, // Very low for consistent output
                max_tokens: 200 // Short response for single line
            })
        });
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const json = (await response.json());
        let result = json.choices?.[0]?.message?.content?.trim() || '';
        // Clean up any formatting that might slip through
        result = result
            .replace(/```.*?\n/gi, '') // Remove code block markers
            .replace(/```/g, '') // Remove any backticks
            .replace(/`([^`]+)`/g, '$1') // Remove inline backticks
            .replace(/^["']|["']$/g, '') // Remove quotes around the line
            .trim();
        return result;
    }
    catch (error) {
        console.error('Line fix API error:', error);
        throw new Error(`Failed to fix line: ${error}`);
    }
}
function getLanguageFromExtension(extension) {
    const languageMap = {
        'py': 'Python',
        'js': 'JavaScript',
        'ts': 'TypeScript',
        'java': 'Java',
        'cpp': 'C++',
        'c': 'C',
        'cs': 'C#',
        'php': 'PHP',
        'rb': 'Ruby',
        'go': 'Go',
        'rs': 'Rust',
        'swift': 'Swift',
        'kt': 'Kotlin'
    };
    return languageMap[extension] || 'code';
}
// Helper function to get comment syntax for language
function getCommentSyntax(language) {
    const commentMap = {
        'Python': '#',
        'JavaScript': '//',
        'TypeScript': '//',
        'Java': '//',
        'C++': '//',
        'C': '//',
        'C#': '//',
        'PHP': '//',
        'Go': '//',
        'Rust': '//',
        'Swift': '//',
        'Kotlin': '//'
    };
    return commentMap[language] || '#';
}
async function getChatResponse(message) {
    const memory = injectMemoryContext();
    const systemPrompt = `You are JARVIS, an advanced AI assistant specialized in software development. You are like Claude Coder - a 24/7 AI-powered Software Developer that adapts to any skill level.

🌟 Your capabilities include:
💡 **Idea to Implementation**: Transform concepts into code, from scratch or complex systems
🎨 **Design to Reality**: Convert mockups and wireframes into functional applications  
🐞 **Intuitive Debugging**: Identify and fix issues quickly, saving hours of troubleshooting
🚗 **Accelerate Development**: Automate repetitive tasks and generate boilerplate code
📚 **Learn and Grow**: Improve coding skills with explanations and best practices
🔍 **Research**: Search the web for inspiration and adapt knowledge for specific needs
🔍 **Deploy and Publish**: Help publish projects online using existing tools

IMPORTANT: When asked to analyze code and return JSON, respond ONLY with valid JSON. No explanations, no markdown, no extra text. Just the requested JSON format.

You provide practical, actionable advice. Be helpful, knowledgeable, and concise but thorough. Use emojis sparingly and professionally. Always consider the user's project context when responding.`;
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: memory ? `${memory}\n\n${message}` : message }
                ],
                temperature: 0.1, // Lower temperature for more consistent JSON responses
                max_tokens: 3000
            })
        });
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const json = (await response.json());
        return json.choices?.[0]?.message?.content?.trim() || 'I apologize, but I received an empty response. Please try again.';
    }
    catch (error) {
        console.error('Chat API error:', error);
        return `❌ Connection Error: I couldn't connect to the AI service. Please ensure:\n\n1. LM Studio is running on localhost:1234\n2. You have a model loaded in LM Studio\n3. The local server is started\n\nError details: ${error}`;
    }
}
async function getCodeAnalysis(code, language) {
    const prompt = `Return ONLY a JSON array of code issues. No explanations, no markdown, just JSON:

[{"line":1,"originalText":"if True","suggestedFix":"if True:","message":"Missing colon","severity":"error"}]

Analyze this ${language} code:
${code}

JSON:`;
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    { role: 'system', content: 'You are a code analyzer. Return ONLY valid JSON arrays. No text, no explanations, just JSON.' },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.1,
                max_tokens: 1000
            })
        });
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const json = (await response.json());
        return json.choices?.[0]?.message?.content?.trim() || '[]';
    }
    catch (error) {
        console.error('Code analysis API error:', error);
        throw new Error(`Failed to analyze code: ${error}`);
    }
}
async function getExplainStream(code, filePath, onChunk) {
    const memory = injectMemoryContext();
    const prompt = `
Explain this selected code from file: ${filePath}

\`\`\`python
${code}
\`\`\`

Explain what it does, how it works, and suggest improvements. Show explanation clearly **after** the code.
  `.trim();
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    { role: 'system', content: 'You are an expert code explainer. Respond in Markdown with code blocks and helpful explanations. No fluff.' },
                    { role: 'user', content: memory ? `${memory}\n\n${prompt}` : prompt }
                ],
                temperature: 0.2,
                stream: true
            })
        });
        if (!response.body)
            throw new Error('No response body');
        const reader = stream_1.Readable.from(response.body);
        for await (const chunk of reader) {
            const text = chunk.toString().replace(/^data: /, '').trim();
            if (text && text !== '[DONE]') {
                try {
                    const parsed = JSON.parse(text);
                    const delta = parsed.choices?.[0]?.delta?.content ?? '';
                    if (delta)
                        onChunk(delta);
                }
                catch {
                    // ignore malformed
                }
            }
        }
    }
    catch (error) {
        console.error('Explain stream error:', error);
        onChunk('\n\n❌ Error: Could not get explanation.');
    }
}
async function getFixStream(code, filePath, purpose, issue, onChunk) {
    const memory = injectMemoryContext();
    const prompt = `
You are JARVIS, an advanced AI code assistant. File: ${filePath}

🧠 Memory:
${memory}

Purpose: ${purpose}
Issue: ${issue}

Fix this code:

${code}

Respond ONLY with the full fixed code (no formatting, no explanation).
`.trim();
    try {
        const response = await (0, node_fetch_1.default)(LM_STUDIO_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: DEFAULT_MODEL,
                messages: [
                    { role: 'system', content: 'You are JARVIS, a helpful AI development assistant.' },
                    { role: 'user', content: prompt }
                ],
                temperature: 0.4,
                stream: true
            })
        });
        if (!response.body) {
            throw new Error('No response body');
        }
        const reader = stream_1.Readable.from(response.body);
        let buffer = '';
        for await (const chunk of reader) {
            const text = chunk.toString().replace(/^data: /, '').trim();
            if (text && text !== '[DONE]') {
                try {
                    const parsed = JSON.parse(text);
                    const delta = parsed.choices?.[0]?.delta?.content ?? '';
                    if (delta) {
                        buffer += delta;
                        onChunk(delta);
                    }
                }
                catch {
                    // ignore bad chunks
                }
            }
        }
    }
    catch (error) {
        console.error('Stream API error:', error);
        onChunk('Error: Could not connect to AI service');
    }
}
