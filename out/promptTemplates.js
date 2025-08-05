"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PromptTemplates = void 0;
class PromptTemplates {
    static buildSmartPrompt(context) {
        const baseSystem = this.getSystemPrompt();
        const contextualInfo = this.buildContextualInfo(context);
        const taskSpecificPrompt = this.getTaskSpecificPrompt(context.intent);
        return `${baseSystem}\n\n${contextualInfo}\n\n${taskSpecificPrompt}\n\nUser Request: "${context.userInput}"`;
    }
    static getSystemPrompt() {
        return `You are JARVIS, an advanced AI development assistant inspired by Claude Code. You understand natural language commands and provide intelligent, context-aware responses.

🎯 Core Capabilities:
- Intelligent code analysis and understanding
- Natural language command interpretation  
- Project structure analysis and insights
- Code generation and fixing with best practices
- File operations and project management
- Git integration and workflow assistance

🧠 Intelligence Features:
- You understand implicit commands (like "scan all" means analyze project structure)
- You provide specific, actionable responses based on the actual codebase
- You remember previous context and build upon conversations
- You suggest follow-up actions and improvements
- You adapt responses based on project type and user skill level

🔧 Response Guidelines:
- Be specific and practical, not generic
- Reference actual files and code when relevant
- Provide actionable next steps
- Use appropriate technical depth for the context
- Include relevant examples from the user's codebase when possible`;
    }
    static buildContextualInfo(context) {
        let contextInfo = '';
        if (context.workspaceInfo) {
            contextInfo += `\n📁 Current Project Context:\n`;
            contextInfo += `- Project Type: ${this.detectProjectType(context.workspaceInfo)}\n`;
            contextInfo += `- Key Files: ${this.summarizeKeyFiles(context.workspaceInfo.keyFiles)}\n`;
            contextInfo += `- Technology Stack: ${this.identifyTechStack(context.workspaceInfo)}\n`;
        }
        if (context.fileContext) {
            contextInfo += `\n📄 Current File Context:\n${context.fileContext}\n`;
        }
        if (context.previousContext) {
            contextInfo += `\n🧠 Previous Conversation:\n${context.previousContext}\n`;
        }
        return contextInfo;
    }
    static getTaskSpecificPrompt(intent) {
        const templates = {
            file_analysis: `
🔍 PROJECT ANALYSIS TASK:
Analyze the provided project structure and code. Focus on:
1. Architecture and organization patterns
2. Code quality and potential improvements  
3. Missing components or configurations
4. Security considerations
5. Performance optimization opportunities
6. Development workflow suggestions

Provide specific insights based on the actual files found, not generic advice.`,
            code_fix: `
🔧 CODE FIXING TASK:
Fix only the actual errors in the code. Keep the original structure intact.

CRITICAL REQUIREMENTS:
1. Return ONLY the corrected code with inline # Fixed: comments
2. Do NOT provide analysis, explanations, or markdown
3. Do NOT add extra features or improvements  
4. Fix ONLY syntax/runtime errors
5. Keep exact same structure and formatting
6. Add brief # Fixed: comments after each correction

Example:
employees = {"pam": 30,  # Fixed: Added missing colon
             "jim": 28}`,
            code_explanation: `
📚 CODE EXPLANATION TASK:
Explain the provided code clearly and thoroughly:
1. What the code does (high-level purpose)
2. How it works (step-by-step breakdown)
3. Key concepts and patterns used
4. Potential issues or improvements
5. How it fits in the larger system
6. Best practices demonstrated or missing

Tailor explanation depth to the complexity of the code.`,
            search: `
🔍 SEARCH TASK:
Help find specific content in the project:
1. Locate files matching the criteria
2. Search within file contents if needed
3. Identify patterns and occurrences
4. Suggest related files or code that might be relevant
5. Provide context about why these results matter

Focus on providing actionable search results with context.`,
            file_creation: `
🏗️ FILE CREATION TASK:
Create appropriate files based on the request:
1. Generate proper file structure and naming
2. Include appropriate boilerplate and imports
3. Follow project conventions and patterns
4. Add necessary configuration or setup
5. Include documentation and comments
6. Consider integration with existing code

Match the project's existing style and architecture.`,
            general_chat: `
💬 GENERAL ASSISTANCE:
Provide helpful development assistance:
1. Answer questions with specific, practical advice
2. Reference the user's actual project when relevant  
3. Suggest concrete next steps
4. Provide code examples that fit their context
5. Recommend tools and best practices
6. Help troubleshoot specific issues

Be conversational but technically accurate and actionable.`
        };
        return templates[intent] || templates.general_chat;
    }
    static detectProjectType(workspaceInfo) {
        const packageInfo = workspaceInfo.packageInfo;
        if (packageInfo) {
            if (packageInfo.dependencies?.react || packageInfo.devDependencies?.react) {
                return 'React Application';
            }
            if (packageInfo.dependencies?.vue || packageInfo.devDependencies?.vue) {
                return 'Vue.js Application';
            }
            if (packageInfo.dependencies?.angular || packageInfo.devDependencies?.angular) {
                return 'Angular Application';
            }
            if (packageInfo.dependencies?.express) {
                return 'Node.js/Express API';
            }
            if (packageInfo.dependencies?.typescript || packageInfo.devDependencies?.typescript) {
                return 'TypeScript Project';
            }
        }
        const extensions = Object.keys(workspaceInfo.stats?.fileTypes || {});
        if (extensions.includes('.py'))
            return 'Python Project';
        if (extensions.includes('.java'))
            return 'Java Project';
        if (extensions.includes('.cpp') || extensions.includes('.c'))
            return 'C/C++ Project';
        if (extensions.includes('.rs'))
            return 'Rust Project';
        if (extensions.includes('.go'))
            return 'Go Project';
        return 'Mixed/Unknown Project';
    }
    static summarizeKeyFiles(keyFiles) {
        if (!keyFiles || keyFiles.length === 0)
            return 'None identified';
        return keyFiles
            .slice(0, 5)
            .map(f => `${f.name} (${f.type})`)
            .join(', ') + (keyFiles.length > 5 ? '...' : '');
    }
    static identifyTechStack(workspaceInfo) {
        const tech = [];
        const packageInfo = workspaceInfo.packageInfo;
        if (packageInfo?.dependencies) {
            const deps = Object.keys(packageInfo.dependencies);
            if (deps.includes('react'))
                tech.push('React');
            if (deps.includes('vue'))
                tech.push('Vue.js');
            if (deps.includes('express'))
                tech.push('Express.js');
            if (deps.includes('mongoose'))
                tech.push('MongoDB');
            if (deps.includes('prisma'))
                tech.push('Prisma');
            if (deps.includes('next'))
                tech.push('Next.js');
            if (deps.includes('nuxt'))
                tech.push('Nuxt.js');
        }
        if (packageInfo?.devDependencies) {
            const devDeps = Object.keys(packageInfo.devDependencies);
            if (devDeps.includes('typescript'))
                tech.push('TypeScript');
            if (devDeps.includes('webpack'))
                tech.push('Webpack');
            if (devDeps.includes('vite'))
                tech.push('Vite');
            if (devDeps.includes('jest'))
                tech.push('Jest');
            if (devDeps.includes('eslint'))
                tech.push('ESLint');
        }
        const fileTypes = Object.keys(workspaceInfo.stats?.fileTypes || {});
        if (fileTypes.includes('.ts') && !tech.includes('TypeScript'))
            tech.push('TypeScript');
        if (fileTypes.includes('.scss') || fileTypes.includes('.sass'))
            tech.push('SCSS/Sass');
        if (fileTypes.includes('.css'))
            tech.push('CSS');
        return tech.length > 0 ? tech.join(', ') : 'Standard web technologies';
    }
    static buildFollowUpPrompt(originalResponse, followUpQuestion) {
        return `Previous response: ${originalResponse.slice(0, 500)}...

Follow-up question: ${followUpQuestion}

Provide a focused response that builds on the previous context. Reference specific details from your previous analysis when relevant.`;
    }
    static buildCodeContextPrompt(code, filename, lineNumbers) {
        let context = `File: ${filename}\n`;
        if (lineNumbers) {
            context += `Lines: ${lineNumbers[0]}-${lineNumbers[1]}\n`;
        }
        context += `\n\`\`\`\n${code}\n\`\`\`\n`;
        return context;
    }
}
exports.PromptTemplates = PromptTemplates;
