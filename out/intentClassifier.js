"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IntentClassifier = void 0;
const llmClient_1 = require("./llmClient");
class IntentClassifier {
    static async classifyIntent(userInput) {
        // First try pattern matching for quick classification
        const quickMatch = this.quickPatternMatch(userInput);
        if (quickMatch.confidence > 0.8) {
            return quickMatch;
        }
        // Use LLM for complex intent classification
        return this.llmIntentClassification(userInput);
    }
    static quickPatternMatch(input) {
        const lowerInput = input.toLowerCase();
        let bestMatch = {
            action: 'general_chat',
            parameters: {},
            confidence: 0,
            description: 'General conversation'
        };
        for (const mapping of this.COMMAND_MAPPINGS) {
            for (const pattern of mapping.patterns) {
                if (lowerInput.includes(pattern)) {
                    const confidence = this.calculatePatternConfidence(lowerInput, pattern, mapping);
                    if (confidence > bestMatch.confidence) {
                        bestMatch = {
                            action: mapping.action,
                            parameters: this.extractParameters(lowerInput, mapping),
                            confidence,
                            description: `Detected ${mapping.action} intent`
                        };
                    }
                }
            }
        }
        return bestMatch;
    }
    static calculatePatternConfidence(input, pattern, mapping) {
        let confidence = 0.5; // Base confidence
        // Exact pattern match
        if (input.includes(pattern)) {
            confidence += 0.3;
        }
        // Context clues
        const contextWords = ['all', 'files', 'project', 'code', 'everything'];
        const matchedContext = contextWords.filter(word => input.includes(word)).length;
        confidence += matchedContext * 0.1;
        // Length penalty for very short inputs
        if (input.length < 10) {
            confidence -= 0.2;
        }
        return Math.min(confidence, 1.0);
    }
    static extractParameters(input, mapping) {
        const params = { ...(mapping.parameters || {}) };
        // Extract common parameters
        if (input.includes('all')) {
            params.scope = 'all';
            params.recursive = true;
        }
        if (input.includes('file') || input.includes('files')) {
            params.target = 'files';
        }
        if (input.includes('project') || input.includes('codebase')) {
            params.target = 'project';
            params.recursive = true;
        }
        // Extract file patterns
        const fileExtensions = input.match(/\.(js|ts|py|java|cpp|h|css|html|json|md)\b/g);
        if (fileExtensions) {
            params.extensions = fileExtensions;
        }
        return params;
    }
    static async llmIntentClassification(input) {
        const prompt = `Classify this user request into one of these intents. Return ONLY valid JSON:

Available intents:
- file_analysis: Scanning, analyzing, examining files or project structure
- file_creation: Creating, making, building new files or components  
- code_fix: Fixing bugs, debugging, solving problems
- code_explanation: Explaining code, describing functionality
- search: Finding, searching, locating specific content
- general_chat: General conversation, questions, help

User request: "${input}"

Return JSON format:
{
  "action": "intent_name",
  "parameters": {"key": "value"},
  "confidence": 0.9,
  "description": "Brief description"
}`;
        try {
            const response = await (0, llmClient_1.getChatResponse)(prompt);
            const cleanResponse = response.replace(/```json|```/g, '').trim();
            const parsed = JSON.parse(cleanResponse);
            return {
                action: parsed.action || 'general_chat',
                parameters: parsed.parameters || {},
                confidence: Math.min(parsed.confidence || 0.5, 1.0),
                description: parsed.description || 'LLM classified intent'
            };
        }
        catch (error) {
            console.warn('LLM intent classification failed:', error);
            return {
                action: 'general_chat',
                parameters: {},
                confidence: 0.3,
                description: 'Fallback to general chat'
            };
        }
    }
    static getExamplesForAction(action) {
        const mapping = this.COMMAND_MAPPINGS.find(m => m.action === action);
        return mapping?.examples || [];
    }
}
exports.IntentClassifier = IntentClassifier;
IntentClassifier.COMMAND_MAPPINGS = [
    {
        patterns: ['scan', 'analyze', 'examine', 'look at', 'check', 'review'],
        action: 'file_analysis',
        parameters: { recursive: true, include_content: true },
        examples: [
            'scan all files',
            'analyze the project',
            'examine the codebase',
            'look at all my files',
            'check the project structure'
        ]
    },
    {
        patterns: ['create', 'make', 'build', 'generate', 'write'],
        action: 'file_creation',
        examples: [
            'create a new component',
            'make a utils file',
            'generate a test file',
            'write a README'
        ]
    },
    {
        patterns: ['fix', 'repair', 'debug', 'solve', 'correct'],
        action: 'code_fix',
        examples: [
            'fix this error',
            'repair the bug',
            'debug the issue',
            'solve this problem'
        ]
    },
    {
        patterns: ['explain', 'describe', 'tell me about', 'what does', 'how does'],
        action: 'code_explanation',
        examples: [
            'explain this function',
            'what does this code do',
            'describe the architecture',
            'tell me about this file'
        ]
    },
    {
        patterns: ['search', 'find', 'locate', 'grep', 'look for'],
        action: 'search',
        examples: [
            'search for TODO comments',
            'find all imports',
            'locate the main function',
            'grep for error handling'
        ]
    }
];
