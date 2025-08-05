import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface FileInfo {
  path: string;
  name: string;
  type: 'file' | 'directory';
  extension?: string;
  size?: number;
  content?: string;
  relativePath?: string;
}

export interface ProjectStructure {
  files: FileInfo[];
  directories: string[];
  totalFiles: number;
  languages: string[];
  packageInfo?: any;
  summary: string;
}

export class FileSystemUtils {
  
  static async getWorkspaceFiles(): Promise<FileInfo[]> {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders) {
      return [];
    }

    const files: FileInfo[] = [];
    const rootPath = workspaceFolders[0].uri.fsPath;
    
    await this.scanDirectory(rootPath, files, 0, rootPath);
    return files;
  }

  private static async scanDirectory(dirPath: string, files: FileInfo[], depth: number, rootPath: string): Promise<void> {
    if (depth > 4) return; // Limit depth to avoid performance issues

    try {
      const items = await fs.promises.readdir(dirPath, { withFileTypes: true });
      
      for (const item of items) {
        const fullPath = path.join(dirPath, item.name);
        const relativePath = path.relative(rootPath, fullPath);
        
        // Skip common directories we don't want to scan
        if (item.isDirectory() && this.shouldSkipDirectory(item.name)) {
          continue;
        }

        if (item.isDirectory()) {
          files.push({
            path: fullPath,
            name: item.name,
            type: 'directory',
            relativePath: relativePath
          });
          
          await this.scanDirectory(fullPath, files, depth + 1, rootPath);
        } else {
          const stats = await fs.promises.stat(fullPath);
          const extension = path.extname(item.name);
          
          // Only read content for text files under 1MB
          let content: string | undefined;
          if (this.isTextFile(extension) && stats.size < 1024 * 1024) {
            try {
              content = await fs.promises.readFile(fullPath, 'utf-8');
            } catch (error) {
              // Skip binary files or files we can't read
            }
          }

          files.push({
            path: fullPath,
            name: item.name,
            type: 'file',
            extension: extension,
            size: stats.size,
            content: content,
            relativePath: relativePath
          });
        }
      }
    } catch (error) {
      console.error(`Error scanning directory ${dirPath}:`, error);
    }
  }

  private static shouldSkipDirectory(name: string): boolean {
    const skipDirs = [
      'node_modules', '.git', '.vscode', 'dist', 'build', 'out',
      '.next', '.nuxt', 'coverage', '.nyc_output', 'logs',
      '.cache', 'tmp', 'temp', '.DS_Store', 'Thumbs.db'
    ];
    return skipDirs.includes(name) || name.startsWith('.');
  }

  private static isTextFile(extension: string): boolean {
    const textExtensions = [
      '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.cpp', '.c', '.h',
      '.css', '.scss', '.sass', '.html', '.htm', '.xml', '.json',
      '.md', '.txt', '.yml', '.yaml', '.toml', '.ini', '.cfg',
      '.php', '.rb', '.go', '.rs', '.swift', '.kt', '.scala',
      '.sh', '.bat', '.ps1', '.sql', '.r', '.m', '.dart',
      '.vue', '.svelte', '.astro', '.ejs', '.hbs', '.pug'
    ];
    return textExtensions.includes(extension.toLowerCase());
  }

  static async getProjectStructure(): Promise<ProjectStructure> {
    const files = await this.getWorkspaceFiles();
    const directories = files
      .filter(f => f.type === 'directory')
      .map(f => f.relativePath || f.name);
    
    const fileExtensions = files
      .filter(f => f.type === 'file' && f.extension)
      .map(f => f.extension!);
    
    const languages = [...new Set(fileExtensions)].sort();
    const totalFiles = files.filter(f => f.type === 'file').length;

    // Try to get package.json info
    let packageInfo: any = undefined;
    const packageFile = files.find(f => f.name === 'package.json' && f.content);
    if (packageFile?.content) {
      try {
        packageInfo = JSON.parse(packageFile.content);
      } catch (error) {
        // Invalid JSON, skip
      }
    }

    // Generate project summary
    const summary = this.generateProjectSummary(files, packageInfo, languages, totalFiles);

    return {
      files,
      directories,
      totalFiles,
      languages,
      packageInfo,
      summary
    };
  }

  private static generateProjectSummary(files: FileInfo[], packageInfo: any, languages: string[], totalFiles: number): string {
    let summary = `📁 Project Overview:\n`;
    summary += `• Total files: ${totalFiles}\n`;
    summary += `• Languages detected: ${languages.join(', ')}\n`;
    
    if (packageInfo) {
      summary += `• Project name: ${packageInfo.name || 'Unknown'}\n`;
      summary += `• Description: ${packageInfo.description || 'No description'}\n`;
      if (packageInfo.dependencies) {
        const depCount = Object.keys(packageInfo.dependencies).length;
        summary += `• Dependencies: ${depCount}\n`;
      }
    }

    // Detect project type
    const projectType = this.detectProjectType(files, packageInfo);
    if (projectType) {
      summary += `• Project type: ${projectType}\n`;
    }

    return summary;
  }

  private static detectProjectType(files: FileInfo[], packageInfo: any): string | null {
    const hasFile = (name: string) => files.some(f => f.name === name);
    const hasExtension = (ext: string) => files.some(f => f.extension === ext);

    if (packageInfo) {
      const deps = { ...packageInfo.dependencies, ...packageInfo.devDependencies };
      if (deps.react || deps['@types/react']) return 'React Application';
      if (deps.vue) return 'Vue.js Application';
      if (deps.angular || deps['@angular/core']) return 'Angular Application';
      if (deps.next) return 'Next.js Application';
      if (deps.nuxt) return 'Nuxt.js Application';
      if (deps.express) return 'Express.js Server';
      if (deps.electron) return 'Electron Application';
    }

    if (hasFile('requirements.txt') || hasExtension('.py')) return 'Python Project';
    if (hasFile('Cargo.toml')) return 'Rust Project';
    if (hasFile('go.mod')) return 'Go Project';
    if (hasFile('pom.xml') || hasFile('build.gradle')) return 'Java Project';
    if (hasFile('Gemfile')) return 'Ruby Project';
    if (hasFile('composer.json')) return 'PHP Project';
    if (hasExtension('.cs') && hasFile('*.csproj')) return 'C# Project';

    return null;
  }

  static async readFileContent(filePath: string): Promise<string | null> {
    try {
      return await fs.promises.readFile(filePath, 'utf-8');
    } catch (error) {
      return null;
    }
  }

  static async writeFileContent(filePath: string, content: string): Promise<boolean> {
    try {
      await fs.promises.writeFile(filePath, content, 'utf-8');
      return true;
    } catch (error) {
      console.error('Error writing file:', error);
      return false;
    }
  }

  static async createFile(filePath: string, content: string = ''): Promise<boolean> {
    try {
      // Create directory if it doesn't exist
      const dir = path.dirname(filePath);
      await fs.promises.mkdir(dir, { recursive: true });
      
      await fs.promises.writeFile(filePath, content, 'utf-8');
      return true;
    } catch (error) {
      console.error('Error creating file:', error);
      return false;
    }
  }
}