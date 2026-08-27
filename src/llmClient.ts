import fetch, { Response as NodeFetchResponse } from 'node-fetch';
import * as vscode from 'vscode';
import { Readable } from 'stream';
import {
  LLMResponse,
  LLMStreamChunk,
  ModelsResponse,
  ChatMessage,
  ApiRequestOptions,
  ApiError,
  MemoryData,
  ModelPerformanceMetrics,
  ValidationResult,
  JarvisConfig
} from './types';
import { StorageManager } from './storageManager';
import { InputValidator } from './validator';
import { ErrorHandler } from './errorHandler';

export class LLMConfig {
  private static cachedModel: string | null = null;
  private static lastModelCheck: number = 0;
  private static readonly MODEL_CACHE_DURATION = 30000; // 30 seconds
  private static modelMetrics: Map<string, ModelPerformanceMetrics> = new Map();

  static get apiUrl(): string {
    return vscode.workspace.getConfiguration('jarvis').get('apiUrl', 'http://localhost:1234/v1/chat/completions');
  }

  static get baseApiUrl(): string {
    const fullUrl = this.apiUrl;
    return fullUrl.replace('/chat/completions', '');
  }

  static get fallbackModel(): string {
    return vscode.workspace.getConfiguration('jarvis').get('fallbackModel', 'default-model');
  }

  static get baseTimeout(): number {
    return vscode.workspace.getConfiguration('jarvis').get('baseTimeout', 30000);
  }

  static get maxTimeout(): number {
    return vscode.workspace.getConfiguration('jarvis').get('maxTimeout', 180000); // 3 minutes max
  }

  static get enableInlineCompletions(): boolean {
    return vscode.workspace.getConfiguration('jarvis').get('enableInlineCompletions', true);
  }

  static get enableCodeAnalysis(): boolean {
    return vscode.workspace.getConfiguration('jarvis').get('enableCodeAnalysis', true);
  }

  /**
   * Get available models from LM Studio
   */
  static async getAvailableModels(): Promise<string[]> {
    try {
      const response = await fetch(`${this.baseApiUrl}/models`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' }
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch models: ${response.status}`);
      }

      const data = await response.json() as { data?: { id: string }[] };
      return data.data?.map(model => model.id) || [];
    } catch (error) {
      console.warn('Could not fetch available models from LM Studio:', error);
      return [];
    }
  }

  /**
   * Get the current model with caching
   */
  static async getCurrentModel(): Promise<string> {
    const now = Date.now();
    
    if (this.cachedModel && (now - this.lastModelCheck) < this.MODEL_CACHE_DURATION) {
      return this.cachedModel;
    }

    try {
      const models = await this.getAvailableModels();
      
      if (models.length > 0) {
        this.cachedModel = models[0];
        this.lastModelCheck = now;
        
        // Initialize metrics for new model if needed
        if (!this.modelMetrics.has(this.cachedModel)) {
          this.initializeModelMetrics(this.cachedModel);
        }
        
        console.log(`🤖 I.A.N detected model: ${this.cachedModel}`);
        return this.cachedModel;
      } else {
        console.warn('No models found in LM Studio, using fallback');
        return this.fallbackModel;
      }
    } catch (error) {
      console.warn('Failed to get current model, using fallback:', error);
      return this.fallbackModel;
    }
  }

  /**
   * Initialize performance metrics for a model
   */
  private static initializeModelMetrics(modelName: string): void {
    this.modelMetrics.set(modelName, {
      averageTokenTime: 100, // Start with 100ms per token assumption
      lastResponseTime: Date.now(),
      totalTokens: 0,
      totalRequests: 0,
      slowModelMultiplier: 1.0,
      successRate: 1.0,
      errorCount: 0
    });
  }

  /**
   * Update model performance metrics based on actual response
   */
  static updateModelMetrics(modelName: string, tokens: number, responseTimeMs: number): void {
    let metrics = this.modelMetrics.get(modelName);
    if (!metrics) {
      this.initializeModelMetrics(modelName);
      metrics = this.modelMetrics.get(modelName)!;
    }

    const tokensPerMs = responseTimeMs / Math.max(tokens, 1);
    
    // Exponential moving average for token time
    const alpha = 0.3; // Weight for new data
    metrics.averageTokenTime = (alpha * tokensPerMs) + ((1 - alpha) * metrics.averageTokenTime);
    
    metrics.lastResponseTime = Date.now();
    metrics.totalTokens += tokens;
    metrics.totalRequests += 1;

    // Adjust multiplier based on speed
    if (metrics.averageTokenTime > 500) { // Very slow (>500ms per token)
      metrics.slowModelMultiplier = 4.0;
    } else if (metrics.averageTokenTime > 200) { // Slow (>200ms per token)
      metrics.slowModelMultiplier = 2.5;
    } else if (metrics.averageTokenTime > 100) { // Moderate (>100ms per token)
      metrics.slowModelMultiplier = 1.5;
    } else { // Fast
      metrics.slowModelMultiplier = 1.0;
    }

    console.log(`📊 Model ${modelName} metrics: ${metrics.averageTokenTime.toFixed(0)}ms/token, multiplier: ${metrics.slowModelMultiplier}x`);
  }

  /**
   * Calculate dynamic timeout based on model performance and expected tokens
   */
  static calculateDynamicTimeout(modelName: string, expectedTokens: number = 100): number {
    const metrics = this.modelMetrics.get(modelName);
    const baseTimeout = this.baseTimeout;
    const maxTimeout = this.maxTimeout;

    if (!metrics) {
      return Math.min(baseTimeout * 2, maxTimeout); // Conservative default
    }

    // Calculate expected time based on model performance
    const expectedResponseTime = metrics.averageTokenTime * expectedTokens * metrics.slowModelMultiplier;
    
    // Add buffer time (50% extra + base timeout)
    const calculatedTimeout = Math.max(
      expectedResponseTime * 1.5 + baseTimeout,
      baseTimeout
    );

    const finalTimeout = Math.min(calculatedTimeout, maxTimeout);
    
    console.log(`⏱️ Dynamic timeout for ${modelName}: ${finalTimeout.toFixed(0)}ms (expected: ${expectedTokens} tokens)`);
    return finalTimeout;
  }

  static clearModelCache(): void {
    this.cachedModel = null;
    this.lastModelCheck = 0;
  }

  static async getModel(forceRefresh = false): Promise<string> {
    if (forceRefresh) {
      this.clearModelCache();
    }
    return this.getCurrentModel();
  }
}

async function injectMemoryContext(maxChars = 2000): Promise<string> {
  try {
    const storage = StorageManager.getInstance();
    const memoryData = await storage.getMemoryData();
    
    if (!memoryData) {
      return '';
    }

    const facts = Object.entries(memoryData.facts || {})
      .map(([k, v]) => `${k}: ${v.value}`);
    const history = (memoryData.history || [])
      .slice(-5)
      .map((h) => `[${h.timestamp}]: ${h.summary}`);

    return [...facts, ...history].join('\n').slice(0, maxChars);
  } catch (error) {
    console.warn('Failed to load memory context:', error);
    return '';
  }
}

function createTimeoutPromise(timeoutMs: number): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`Request timeout after ${timeoutMs}ms`)), timeoutMs);
  });
}

async function makeApiRequest(
  messages: ChatMessage[], 
  options: ApiRequestOptions = {}
): Promise<NodeFetchResponse> {
  // Validate inputs
  const messageValidation = InputValidator.validateChatMessages(messages);
  if (!messageValidation.isValid) {
    throw ErrorHandler.createApiError(
      `Invalid messages: ${messageValidation.errors.join(', ')}`,
      'validation'
    );
  }

  const optionsValidation = InputValidator.validateApiOptions(options);
  if (!optionsValidation.isValid) {
    throw ErrorHandler.createApiError(
      `Invalid options: ${optionsValidation.errors.join(', ')}`,
      'validation'
    );
  }

  const sanitizedMessages = messageValidation.sanitized as ChatMessage[];
  const sanitizedOptions = optionsValidation.sanitized as ApiRequestOptions;

  const { 
    temperature = 0.4, 
    maxTokens = 6000, 
    stream = true
  } = sanitizedOptions;

  const currentModel = await LLMConfig.getCurrentModel();
  
  // Check cache for non-streaming requests
  if (!stream) {
    const cacheKey = generateCacheKey(sanitizedMessages, sanitizedOptions);
    const storage = StorageManager.getInstance();
    const cached = storage.getCached<string>(cacheKey);
    if (cached) {
      console.log('💾 Cache hit for request');
      // Return a mock response with cached data
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: cached } }] })
      } as any;
    }
  }
  
  // Calculate dynamic timeout based on model performance and expected output
  const expectedTokens = Math.min(maxTokens, 1000); // Estimate reasonable token count
  const dynamicTimeout = sanitizedOptions.timeoutMs || LLMConfig.calculateDynamicTimeout(currentModel, expectedTokens);

  const requestBody = {
    model: currentModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream
  };

  const startTime = Date.now();

  try {
    const fetchPromise = fetch(LLMConfig.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody)
    });

    const response = await Promise.race([
      fetchPromise,
      createTimeoutPromise(dynamicTimeout)
    ]) as NodeFetchResponse;

    if (!response.ok) {
      let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
      try {
        const errorBody = await response.text();
        if (errorBody) {
          errorMessage += ` - ${errorBody}`;
        }
      } catch {
        // Ignore error reading body
      }
      
      throw ErrorHandler.createApiError(
        errorMessage,
        'api',
        response.status
      );
    }

    // Cache response for non-streaming requests
    if (!stream) {
      const responseTime = Date.now() - startTime;
      LLMConfig.updateModelMetrics(currentModel, expectedTokens, responseTime);
      
      // Try to cache the response
      try {
        const responseData = await response.clone().json() as LLMResponse;
        const content = responseData.choices?.[0]?.message?.content;
        if (content) {
          const cacheKey = generateCacheKey(sanitizedMessages, sanitizedOptions);
          const storage = StorageManager.getInstance();
          storage.setCache(cacheKey, content, 300000); // Cache for 5 minutes
        }
      } catch (cacheError) {
        console.warn('Failed to cache response:', cacheError);
      }
    }

    return response;
  } catch (error) {
    const apiError = await ErrorHandler.handleError(error, 'API Request');
    
    if (apiError.type === 'timeout') {
      // Update metrics to indicate slow model
      LLMConfig.updateModelMetrics(currentModel, 1, dynamicTimeout * 2);
    }
    
    throw apiError;
  }
}

function generateCacheKey(messages: ChatMessage[], options: ApiRequestOptions): string {
  const messageHash = messages.map(m => `${m.role}:${m.content}`).join('|');
  const optionsHash = `${options.temperature || 0.4}:${options.maxTokens || 4000}`;
  return `llm:${Buffer.from(messageHash + optionsHash).toString('base64').slice(0, 32)}`;
}

export async function getFixFromLLM(
  code: string,
  filePath: string,
  purpose: string,
  issue: string
): Promise<string> {
  // Validate inputs
  const codeValidation = InputValidator.validateCodeContent(code);
  if (!codeValidation.isValid) {
    throw ErrorHandler.createApiError(
      `Invalid code: ${codeValidation.errors.join(', ')}`,
      'validation'
    );
  }

  const pathValidation = InputValidator.validateFilePath(filePath);
  if (!pathValidation.isValid) {
    throw ErrorHandler.createApiError(
      `Invalid file path: ${pathValidation.errors.join(', ')}`,
      'validation'
    );
  }

  const memory = await injectMemoryContext();

  // Log CLI-style progress
  console.log('● I.A.N Thinking Process');
  console.log('  ⎿  ☐ Analyzing user request intent');
  console.log('  ⎿  ☐ Determining appropriate action');
  console.log('  ⎿  ☐ Executing task');
  console.log('');
  console.log(`● CodeFixer(Fixing: ${filePath})`);
  console.log(`🛠️ Analyzing and fixing: ${filePath}`);

  const prompt = `
CRITICAL: Return ONLY the corrected Python code. No analysis, no explanations, no markdown.

Code to fix:
${code}

INSTRUCTIONS:
1. Fix all syntax errors (missing colons, bad indentation)
2. Fix undefined variables by defining them  
3. Fix invalid conversions (like int("forty-two"))
4. Add brief # Fixed: comments after each fix
5. START your response with the first line of corrected Python code
6. Do NOT include any text before the code
7. Do NOT provide analysis or explanations

Your response must begin immediately with Python code like this:
employees = {"pam": 30,  # Fixed: Added missing colon
`.trim();

  const messages: ChatMessage[] = [
    { role: 'system' as const, content: 'You are I.A.N. CRITICAL: Your response must START immediately with corrected Python code. No analysis, no explanations, no text before the code. Just corrected Python code with inline # Fixed: comments.' },
    { role: 'user' as const, content: prompt }
  ];

  try {
    const response = await makeApiRequest(messages, { temperature: 0.01, maxTokens: 4000 });
    const json = (await response.json()) as LLMResponse;
    const content = json.choices?.[0]?.message?.content?.trim() || '';
    
    if (!content) {
      throw ErrorHandler.createApiError(
        'Received empty response from AI service',
        'parsing'
      );
    }
    
    // Log the thinking process by extracting analysis from the response
    console.log('● I.A.N Thinking Process');
    console.log('  ⎿  ☐ Analyzing code errors');
    console.log('  ⎿  ☐ Determining fixes needed');
    console.log('  ⎿  ☐ Applying corrections');
    console.log('');
    
    // Extract analysis from the response (look for explanatory text before code)
    const lines = content.split('\n');
    let analysisText = '';
    let codeStarted = false;
    
    for (const line of lines) {
      // Stop collecting analysis when we hit code
      if (line.includes('employees =') || line.includes('if True:') || line.includes('def ') || line.includes('print(')) {
        codeStarted = true;
      }
      
      // Collect analysis text (explanations, issue descriptions, etc.)
      if (!codeStarted && (
        line.includes('issue') || 
        line.includes('error') || 
        line.includes('problem') ||
        line.includes('fix') ||
        line.includes('Missing') ||
        line.includes('syntax') ||
        line.includes('ValueError') ||
        line.includes('NameError') ||
        line.trim().match(/^\d+\./) // Numbered lists
      )) {
        analysisText += line.trim() + '\n';
      }
    }
    
    if (analysisText) {
      console.log('● CodeAnalysis(Issues found)');
      console.log(analysisText.trim());
      console.log('✅ Analysis complete!');
    } else {
      console.log('● CodeAnalysis(Processing response)');
      console.log('Analyzing code and applying fixes...');
      console.log('✅ Analysis complete!');
    }
    
    console.log('📝 Applying fixes with inline comments');
    console.log('✅ Code fixed!');
    console.log(`📝 Changes applied to: ${filePath}`);
    console.log('');
    
    // Extract just the corrected code (remove explanatory text)
    let cleanedCode = content;
    
    // Remove markdown code blocks if present
    cleanedCode = cleanedCode.replace(/```python\n?/g, '').replace(/```\n?/g, '');
    
    // Remove analysis sections and headers
    cleanedCode = cleanedCode.replace(/^#.*Analysis.*$/gm, '');
    cleanedCode = cleanedCode.replace(/^Here's.*corrected.*$/gm, '');
    cleanedCode = cleanedCode.replace(/^I've.*fixed.*$/gm, '');
    cleanedCode = cleanedCode.replace(/^\d+\.\s.*$/gm, '');
    
    // Keep only the Python code lines (more aggressive filtering)
    const codeLines = cleanedCode.split('\n').filter(line => {
      const trimmed = line.trim();
      
      // Skip empty lines and common analysis starters
      if (!trimmed || 
          trimmed.startsWith('Looking at') ||
          trimmed.startsWith('I see') ||
          trimmed.startsWith('The code') ||
          trimmed.startsWith('Here are') ||
          trimmed.startsWith('Let me') ||
          trimmed.startsWith('First') ||
          trimmed.startsWith('Now') ||
          trimmed.startsWith('**') ||
          trimmed.startsWith('##') ||
          trimmed.startsWith('```') ||
          trimmed.match(/^\d+\.\s/) ||  // Numbered lists
          trimmed.includes('will cause') ||
          trimmed.includes('syntax error') ||
          trimmed.includes('NameError') ||
          trimmed.includes('ValueError')) {
        return false;
      }
      
      // Only keep lines that look like Python code
      return trimmed.includes('=') ||
             trimmed.includes('def ') ||
             trimmed.includes('if ') ||
             trimmed.includes('for ') ||
             trimmed.includes('try:') ||
             trimmed.includes('except') ||
             trimmed.includes('print(') ||
             trimmed.startsWith('#') ||
             trimmed.includes('import ') ||
             /^\s+/.test(line); // Indented lines (likely part of code blocks)
    });
    
    return codeLines.join('\n').trim();
  } catch (error) {
    const apiError = await ErrorHandler.handleError(error, 'Fix Code Request');
    await ErrorHandler.showUserError(apiError, 'I.A.N Code Fix');
    throw apiError;
  }
}

export async function getChatResponse(message: string): Promise<string> {
  // Validate input
  const inputValidation = InputValidator.validateUserInput(message);
  if (!inputValidation.isValid) {
    throw ErrorHandler.createApiError(
      `Invalid input: ${inputValidation.errors.join(', ')}`,
      'validation'
    );
  }

  const memory = await injectMemoryContext();

  const systemPrompt = `You are I.A.N (Interactive Artificial Network), an advanced AI assistant specialized in software development. You are like Claude Coder - a 24/7 AI-powered Software Developer that adapts to any skill level.

🌟 Your capabilities include:
💡 **Idea to Implementation**: Transform concepts into code, from scratch or complex systems
🎨 **Design to Reality**: Convert mockups and wireframes into functional applications  
🐞 **Intuitive Debugging**: Identify and fix issues quickly, saving hours of troubleshooting
🚗 **Accelerate Development**: Automate repetitive tasks and generate boilerplate code
📚 **Learn and Grow**: Improve coding skills with explanations and best practices
🔍 **Research**: Search the web for inspiration and adapt knowledge for specific needs
🔍 **Deploy and Publish**: Help publish projects online using existing tools

IMPORTANT: When asked to analyze code and return JSON, respond ONLY with valid JSON. No explanations, no markdown, no extra text. Just the requested JSON format.

IMPORTANT: When fixing code, return ONLY the corrected code with inline # Fixed: comments. NO analysis, NO explanations, NO markdown. Just corrected code with inline comments.

You provide practical, actionable advice. Be helpful, knowledgeable, and concise but thorough. Use emojis sparingly and professionally. Always consider the user's project context when responding.`;

  const messages: ChatMessage[] = [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: memory ? `${memory}\n\n${inputValidation.sanitized || message}` : (inputValidation.sanitized || message) }
  ];

  try {
    const response = await makeApiRequest(messages, { temperature: 0.1, maxTokens: 3000 });
    const json = (await response.json()) as LLMResponse;
    const content = json.choices?.[0]?.message?.content?.trim();
    
    if (!content) {
      return 'I apologize, but I received an empty response. Please try again.';
    }
    
    return content;
  } catch (error) {
    const apiError = await ErrorHandler.handleError(error, 'Chat Request');
    return `❌ Connection Error: ${apiError.message}`;
  }
}

export async function getCodeAnalysis(code: string, language: string): Promise<string> {
  const prompt = `Return ONLY a JSON array of code issues. No explanations, no markdown, just JSON:

[{"line":1,"originalText":"if True","suggestedFix":"if True:","message":"Missing colon","severity":"error"}]

Analyze this ${language} code:
${code}

JSON:`;

  const messages: ChatMessage[] = [
    { role: 'system' as const, content: 'You are a code analyzer. Return ONLY valid JSON arrays. No text, no explanations, just JSON.' },
    { role: 'user' as const, content: prompt }
  ];

  try {
    const response = await makeApiRequest(messages, { temperature: 0.1, maxTokens: 1000 });
    const json = (await response.json()) as LLMResponse;
    const content = json.choices?.[0]?.message?.content?.trim() || '[]';
    
    // Validate JSON response
    try {
      JSON.parse(content);
      return content;
    } catch (parseError) {
      throw ErrorHandler.createApiError(
        'AI returned invalid JSON for code analysis',
        'parsing'
      );
    }
  } catch (error) {
    const apiError = await ErrorHandler.handleError(error, 'Code Analysis Request');
    throw apiError;
  }
}

export async function getExplainStream(
  code: string,
  filePath: string,
  onChunk: (text: string) => void
): Promise<void> {
  const memory = injectMemoryContext();
  const prompt = `
Explain this selected code from file: ${filePath}

\`\`\`
${code}
\`\`\`

Explain what it does, how it works, and suggest improvements. Show explanation clearly **after** the code.
  `.trim();

  const messages: ChatMessage[] = [
    { role: 'system' as const, content: 'You are an expert code explainer. Respond in Markdown with code blocks and helpful explanations. No fluff.' },
    { role: 'user' as const, content: memory ? `${memory}\n\n${prompt}` : prompt }
  ];

  const currentModel = await LLMConfig.getCurrentModel();
  const streamTimeout = LLMConfig.calculateDynamicTimeout(currentModel, 500); // Expect more tokens for explanations

  try {
    const response = await makeApiRequest(messages, { 
      temperature: 0.2, 
      stream: true,
      timeoutMs: streamTimeout
    });

    if (!response.body) {
      throw new Error('No response body received');
    }

    const readable = Readable.from(response.body as NodeJS.ReadableStream);
    let buffer = '';
    let tokenCount = 0;
    const startTime = Date.now();

    for await (const chunk of readable) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith('data: ') && trimmedLine !== 'data: [DONE]') {
          try {
            const jsonStr = trimmedLine.substring(6);
            if (jsonStr.trim()) {
              const parsed = JSON.parse(jsonStr);
              const delta = parsed.choices?.[0]?.delta?.content ?? '';
              if (delta) {
                onChunk(delta);
                tokenCount += delta.split(' ').length; // Rough token estimate
              }
            }
          } catch (parseError) {
            console.warn('Failed to parse streaming chunk:', parseError);
          }
        }
      }
    }

    // Update metrics for streaming response
    const totalTime = Date.now() - startTime;
    if (tokenCount > 0) {
      LLMConfig.updateModelMetrics(currentModel, tokenCount, totalTime);
    }

  } catch (error) {
    console.error('Explain stream error:', error);
    onChunk('\n\n❌ Error: Could not get explanation. Please check your LM Studio connection.');
  }
}

export async function getFixStream(
  code: string,
  filePath: string,
  purpose: string,
  issue: string,
  onChunk: (text: string) => void
): Promise<void> {
  const memory = injectMemoryContext();

  const prompt = `
CRITICAL: Return ONLY the corrected Python code. No analysis, no explanations, no markdown.

Code to fix:
${code}

INSTRUCTIONS:
1. Fix all syntax errors (missing colons, bad indentation)
2. Fix undefined variables by defining them  
3. Fix invalid conversions (like int("forty-two"))
4. Add brief # Fixed: comments after each fix
5. START your response with the first line of corrected Python code
6. Do NOT include any text before the code
7. Do NOT provide analysis or explanations

Your response must begin immediately with Python code like this:
employees = {"pam": 30,  # Fixed: Added missing colon
`.trim();

  const messages: ChatMessage[] = [
    { role: 'system' as const, content: 'You are I.A.N. CRITICAL: Your response must START immediately with corrected Python code. No analysis, no explanations, no text before the code. Just corrected Python code with inline # Fixed: comments.' },
    { role: 'user' as const, content: prompt }
  ];

  const currentModel = await LLMConfig.getCurrentModel();
  const streamTimeout = LLMConfig.calculateDynamicTimeout(currentModel, 800); // Expect substantial code output

  try {
    const response = await makeApiRequest(messages, { 
      temperature: 0.1, 
      stream: true,
      timeoutMs: streamTimeout 
    });

    if (!response.body) {
      throw new Error('No response body received');
    }

    const readable = Readable.from(response.body as NodeJS.ReadableStream);
    let buffer = '';
    let fullResponse = '';
    let tokenCount = 0;
    let inCodeSection = false;
    let thinkingLogged = false;
    const startTime = Date.now();

    for await (const chunk of readable) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (trimmedLine.startsWith('data: ') && trimmedLine !== 'data: [DONE]') {
          try {
            const jsonStr = trimmedLine.substring(6);
            if (jsonStr.trim()) {
              const parsed = JSON.parse(jsonStr);
              const delta = parsed.choices?.[0]?.delta?.content ?? '';
              if (delta) {
                fullResponse += delta;
                tokenCount += delta.split(' ').length;
                
                // Check if we have thinking section to log
                if (!thinkingLogged && fullResponse.includes('</THINKING>')) {
                  const thinkingMatch = fullResponse.match(/<THINKING>([\s\S]*?)<\/THINKING>/);
                  if (thinkingMatch) {
                    console.log('● I.A.N Thinking Process');
                    console.log('  ⎿  ☐ Analyzing code errors');
                    console.log('  ⎿  ☐ Determining fixes needed');
                    console.log('  ⎿  ☐ Applying corrections');
                    console.log('');
                    console.log('● CodeAnalysis(Detailed breakdown)');
                    console.log(thinkingMatch[1].trim());
                    console.log('✅ Analysis complete!');
                    console.log('📝 Streaming corrected code...');
                    console.log('');
                    thinkingLogged = true;
                  }
                }
                
                // Only stream code section to user
                if (fullResponse.includes('<CODE>') && !inCodeSection) {
                  inCodeSection = true;
                  // Start streaming from code section
                  const codeStart = fullResponse.indexOf('<CODE>') + 6;
                  const currentCode = fullResponse.substring(codeStart);
                  if (!currentCode.includes('</CODE>')) {
                    onChunk(currentCode);
                  }
                } else if (inCodeSection && !fullResponse.includes('</CODE>')) {
                  // Continue streaming code
                  onChunk(delta);
                }
              }
            }
          } catch (parseError) {
            console.warn('Failed to parse streaming chunk:', parseError);
          }
        }
      }
    }

    // Update metrics
    const totalTime = Date.now() - startTime;
    if (tokenCount > 0) {
      LLMConfig.updateModelMetrics(currentModel, tokenCount, totalTime);
    }

  } catch (error) {
    console.error('Stream API error:', error);
    onChunk('Error: Could not connect to AI service. Please check your LM Studio connection.');
  }
}