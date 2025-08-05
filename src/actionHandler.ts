import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Intent } from './intentClassifier';
import { getChatResponse } from './llmClient';

export interface ActionResult {
  success: boolean;
  message: string;
  data?: any;
  followUp?: string[];
}

export class ActionHandler {
  
  static async executeIntent(intent: Intent, workspaceRoot?: string): Promise<ActionResult> {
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

  private static async handleFileAnalysis(params: any, workspaceRoot?: string): Promise<ActionResult> {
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

      const analysis = await getChatResponse(prompt);
      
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
    } catch (error) {
      return {
        success: false,
        message: `❌ Analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  }

  private static async scanProject(rootPath: string, params: any): Promise<any> {
    const result: any = {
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
    const scanDirectory = (dirPath: string, maxDepth = 3, currentDepth = 0): any => {
      if (currentDepth > maxDepth) return null;
      
      try {
        const items = fs.readdirSync(dirPath);
        const structure: any = {};
        
        for (const item of items) {
          // Skip common ignore patterns
          if (this.shouldIgnoreFile(item)) continue;
          
          const itemPath = path.join(dirPath, item);
          const stats = fs.statSync(itemPath);
          
          if (stats.isDirectory()) {
            result.stats.totalDirectories++;
            if (params.recursive !== false) {
              structure[item] = scanDirectory(itemPath, maxDepth, currentDepth + 1);
            }
          } else {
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
      } catch (error) {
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
      } catch (error) {
        console.warn('Failed to read package.json:', error);
      }
    }

    return result;
  }

  private static shouldIgnoreFile(filename: string): boolean {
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

  private static isKeyFile(filename: string): boolean {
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

  private static getFileType(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    const typeMap: Record<string, string> = {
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

  private static async handleFileCreation(params: any, workspaceRoot?: string): Promise<ActionResult> {
    return {
      success: false,
      message: "File creation feature not yet implemented. Use VS Code's file explorer or ask me to help with specific file content.",
      followUp: ["What type of file do you want to create?", "Do you need a template for a specific framework?"]
    };
  }

  private static async handleCodeFix(params: any): Promise<ActionResult> {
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

  private static async handleCodeExplanation(params: any): Promise<ActionResult> {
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

  private static async handleSearch(params: any, workspaceRoot?: string): Promise<ActionResult> {
    return {
      success: false,
      message: "Advanced search feature coming soon. Use VS Code's built-in search (Ctrl+Shift+F) for now.",
      followUp: ["What are you trying to find?", "Do you need help with VS Code's search features?"]
    };
  }

  private static async handleGeneralChat(params: any): Promise<ActionResult> {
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