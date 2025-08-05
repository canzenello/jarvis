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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActionHandler = void 0;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const llmClient_1 = require("./llmClient");
class ActionHandler {
    static async executeIntent(intent, workspaceRoot) {
        console.log(`🎯 Executing intent: ${intent.action} (confidence: ${intent.confidence})`);
        switch (intent.action) {
            case 'file_analysis':
                return this.handleFileAnalysis(intent.parameters, workspaceRoot);
            case 'file_creation':
                return this.handleFileCreation(intent.parameters, workspaceRoot);
            case 'code_fix':
                return this.handleCodeFix(intent.parameters);
            case 'code_explanation':
                return this.handleCodeExplanation(intent.parameters);
            case 'search':
                return this.handleSearch(intent.parameters, workspaceRoot);
            case 'general_chat':
            default:
                return this.handleGeneralChat(intent.parameters);
        }
    }
    static async handleFileAnalysis(params, workspaceRoot) {
        try {
            const rootPath = workspaceRoot || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (!rootPath) {
                return {
                    success: false,
                    message: "No workspace folder found. Please open a project folder first."
                };
            }
            const analysisData = await this.scanProject(rootPath, params);
            // Generate intelligent summary using LLM
            const prompt = `Analyze this project structure and provide insights:

${JSON.stringify(analysisData, null, 2)}

Provide a comprehensive analysis including:
1. Project type and technology stack
2. Code organization and architecture
3. Key files and their purposes  
4. Potential issues or improvements
5. Development recommendations

Be specific about what you found in the actual files.`;
            const analysis = await (0, llmClient_1.getChatResponse)(prompt);
            return {
                success: true,
                message: `📊 **Project Analysis Complete**\n\n${analysis}`,
                data: analysisData,
                followUp: [
                    "Would you like me to examine specific files?",
                    "Should I check for potential issues?",
                    "Want to see code quality suggestions?"
                ]
            };
        }
        catch (error) {
            return {
                success: false,
                message: `❌ Analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`
            };
        }
    }
    static async scanProject(rootPath, params) {
        const result = {
            projectRoot: rootPath,
            structure: {},
            stats: {
                totalFiles: 0,
                totalDirectories: 0,
                fileTypes: {},
                sizeBytes: 0
            },
            keyFiles: [],
            packageInfo: null
        };
        // Scan directory structure
        const scanDirectory = (dirPath, maxDepth = 3, currentDepth = 0) => {
            if (currentDepth > maxDepth)
                return null;
            try {
                const items = fs.readdirSync(dirPath);
                const structure = {};
                for (const item of items) {
                    // Skip common ignore patterns
                    if (this.shouldIgnoreFile(item))
                        continue;
                    const itemPath = path.join(dirPath, item);
                    const stats = fs.statSync(itemPath);
                    if (stats.isDirectory()) {
                        result.stats.totalDirectories++;
                        if (params.recursive !== false) {
                            structure[item] = scanDirectory(itemPath, maxDepth, currentDepth + 1);
                        }
                    }
                    else {
                        result.stats.totalFiles++;
                        result.stats.sizeBytes += stats.size;
                        const ext = path.extname(item).toLowerCase();
                        result.stats.fileTypes[ext] = (result.stats.fileTypes[ext] || 0) + 1;
                        // Identify key files
                        if (this.isKeyFile(item)) {
                            result.keyFiles.push({
                                name: item,
                                path: path.relative(rootPath, itemPath),
                                size: stats.size,
                                type: this.getFileType(item)
                            });
                        }
                        structure[item] = {
                            size: stats.size,
                            modified: stats.mtime,
                            type: 'file'
                        };
                    }
                }
                return structure;
            }
            catch (error) {
                console.warn(`Failed to scan directory ${dirPath}:`, error);
                return null;
            }
        };
        result.structure = scanDirectory(rootPath);
        // Read package.json if exists
        const packagePath = path.join(rootPath, 'package.json');
        if (fs.existsSync(packagePath)) {
            try {
                const packageContent = fs.readFileSync(packagePath, 'utf8');
                result.packageInfo = JSON.parse(packageContent);
            }
            catch (error) {
                console.warn('Failed to read package.json:', error);
            }
        }
        return result;
    }
    static shouldIgnoreFile(filename) {
        const ignorePatterns = [
            'node_modules', '.git', '.vscode', 'dist', 'build', 'out',
            '.DS_Store', 'Thumbs.db', '*.log', '.env', '.env.local'
        ];
        return ignorePatterns.some(pattern => {
            if (pattern.includes('*')) {
                const regex = new RegExp(pattern.replace('*', '.*'));
                return regex.test(filename);
            }
            return filename === pattern || filename.startsWith(pattern);
        });
    }
    static isKeyFile(filename) {
        const keyFiles = [
            'package.json', 'package-lock.json', 'yarn.lock',
            'tsconfig.json', 'jsconfig.json', 'webpack.config.js',
            'README.md', 'LICENSE', '.gitignore',
            'index.js', 'index.ts', 'main.js', 'main.ts',
            'app.js', 'app.ts', 'server.js', 'server.ts'
        ];
        return keyFiles.includes(filename.toLowerCase()) ||
            filename.toLowerCase().includes('config') ||
            filename.toLowerCase().includes('setup');
    }
    static getFileType(filename) {
        const ext = path.extname(filename).toLowerCase();
        const typeMap = {
            '.js': 'JavaScript',
            '.ts': 'TypeScript',
            '.json': 'JSON Config',
            '.md': 'Documentation',
            '.py': 'Python',
            '.java': 'Java',
            '.cpp': 'C++',
            '.css': 'Stylesheet',
            '.html': 'HTML'
        };
        return typeMap[ext] || 'Unknown';
    }
    static async handleFileCreation(params, workspaceRoot) {
        return {
            success: false,
            message: "File creation feature not yet implemented. Use VS Code's file explorer or ask me to help with specific file content.",
            followUp: ["What type of file do you want to create?", "Do you need a template for a specific framework?"]
        };
    }
    static async handleCodeFix(params) {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            return {
                success: false,
                message: "Please open a file in the editor to fix code issues."
            };
        }
        return {
            success: true,
            message: "Use the 'Fix Current File' command or select code and use 'Explain Selected Code' for detailed help.",
            followUp: ["Select problematic code and I'll help fix it", "What specific issue are you seeing?"]
        };
    }
    static async handleCodeExplanation(params) {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            return {
                success: false,
                message: "Please open a file and select code to explain."
            };
        }
        const selection = editor.selection;
        if (selection.isEmpty) {
            return {
                success: true,
                message: "Select some code and I'll explain how it works!",
                followUp: ["Highlight the code you want explained", "Use Ctrl+Shift+E to explain selected code"]
            };
        }
        return {
            success: true,
            message: "Code explanation feature available! Select code and use Ctrl+Shift+E.",
            followUp: ["What specific part needs explanation?", "Would you like me to suggest improvements?"]
        };
    }
    static async handleSearch(params, workspaceRoot) {
        return {
            success: false,
            message: "Advanced search feature coming soon. Use VS Code's built-in search (Ctrl+Shift+F) for now.",
            followUp: ["What are you trying to find?", "Do you need help with VS Code's search features?"]
        };
    }
    static async handleGeneralChat(params) {
        return {
            success: true,
            message: "I'm here to help! Ask me about code, project structure, debugging, or any development questions.",
            followUp: [
                "Try: 'scan all files' to analyze your project",
                "Or: 'explain this code' while selecting code",
                "Ask: 'how do I...' for development help"
            ]
        };
    }
}
exports.ActionHandler = ActionHandler;
