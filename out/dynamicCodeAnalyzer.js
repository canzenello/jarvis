"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DynamicCodeAnalyzer = void 0;
const llmClient_1 = require("./llmClient");
class DynamicCodeAnalyzer {
    constructor() {
        this.languageRules = new Map();
        this.initializeLanguageRules();
    }
    initializeLanguageRules() {
        // ========== PYTHON RULES ==========
        this.languageRules.set('python', {
            name: 'Python',
            extensions: ['py', 'pyw', 'pyi'],
            indentSize: 4,
            commentPrefixes: ['#'],
            stringDelimiters: ['"', "'", '"""', "'''"],
            blockKeywords: ['if', 'elif', 'else', 'for', 'while', 'def', 'class', 'try', 'except', 'finally', 'with'],
            rules: [
                {
                    id: 'unindented-after-colon',
                    category: 'syntax',
                    pattern: /^[a-zA-Z_]/,
                    message: 'Missing indentation after colon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match, context) => {
                        if (!context)
                            return line;
                        const content = line.trim();
                        // Find the previous line that ends with a colon
                        for (let i = context.currentLineIndex - 1; i >= 0; i--) {
                            const prevLine = context.lines[i];
                            if (!prevLine.trim())
                                continue;
                            if (prevLine.trim().endsWith(':')) {
                                const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length || 0;
                                const expectedIndent = prevIndent + 4;
                                console.log(`🔧 Indenting line ${context.currentLineIndex + 1} from ${line.length - content.length} to ${expectedIndent} spaces`);
                                return ' '.repeat(expectedIndent) + content + ' # Fixed: Added proper indentation';
                            }
                            break; // Stop at first non-empty line
                        }
                        return line;
                    },
                    validator: (line, context) => {
                        try {
                            if (!context)
                                return false;
                            if (!line.trim() || line.trim().startsWith('#'))
                                return false;
                            if (line.match(/^\s/))
                                return false; // Already indented
                            // Simple check: if previous line ends with colon, this line needs indentation
                            if (context.currentLineIndex > 0) {
                                const prevLine = context.lines[context.currentLineIndex - 1];
                                if (prevLine && prevLine.trim().endsWith(':')) {
                                    console.log(`✅ Indentation needed: line ${context.currentLineIndex + 1} after colon`);
                                    return true;
                                }
                            }
                            return false;
                        }
                        catch (error) {
                            console.error(`❌ Error in indentation validator:`, error);
                            return false;
                        }
                    }
                },
                {
                    id: 'missing-indentation',
                    category: 'syntax',
                    pattern: /^(\s*)([^#\s].*)$/,
                    message: 'Missing indentation after colon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match, context) => {
                        if (!context)
                            return line;
                        const currentIndent = match[1].length;
                        const content = match[2].trim();
                        // Find the previous non-empty line that ends with a colon
                        for (let i = context.currentLineIndex - 1; i >= 0; i--) {
                            const prevLine = context.lines[i];
                            if (!prevLine.trim())
                                continue;
                            if (prevLine.trim().endsWith(':')) {
                                const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length || 0;
                                const expectedIndent = prevIndent + 4;
                                return ' '.repeat(expectedIndent) + content + ' # Fixed: Added proper indentation';
                            }
                            break;
                        }
                        return line;
                    },
                    validator: (line, context) => {
                        if (!context)
                            return false;
                        if (!line.trim() || line.trim().startsWith('#'))
                            return false;
                        const currentIndent = line.match(/^(\s*)/)?.[1]?.length || 0;
                        // Check if the previous non-empty line ends with a colon
                        for (let i = context.currentLineIndex - 1; i >= 0; i--) {
                            const prevLine = context.lines[i];
                            if (!prevLine.trim())
                                continue;
                            if (prevLine.trim().endsWith(':')) {
                                const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length || 0;
                                const expectedIndent = prevIndent + 4;
                                // Only trigger if current indentation is less than expected
                                return currentIndent < expectedIndent;
                            }
                            // If we hit a line that doesn't end with colon, stop checking
                            break;
                        }
                        return false;
                    }
                },
                {
                    id: 'missing-colon',
                    category: 'syntax',
                    pattern: /^(\s*)(if|elif|else|for|while|def|class|try|except|finally|with)\s+(.+[^:])$/,
                    message: 'Missing colon after control statement',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]} ${match[3]}: # Fixed: Added missing colon`,
                    validator: (line, context) => {
                        // Don't trigger if line already contains a colon
                        if (line.includes(':'))
                            return false;
                        // Don't trigger if this is a continuation of a multi-line statement
                        if (context && context.currentLineIndex > 0) {
                            const prevLine = context.lines[context.currentLineIndex - 1];
                            if (prevLine.trim().endsWith(',') || prevLine.trim().endsWith('\\'))
                                return false;
                        }
                        return true;
                    }
                },
                {
                    id: 'undefined-variable',
                    category: 'logic',
                    pattern: /print\s*\(\s*([a-zA-Z_]\w*)\s*\)/,
                    message: 'Variable is not defined',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => line.replace(match[0], `print("${match[1]}") # Fixed: Variable was undefined, converted to string`),
                    validator: (line, context) => {
                        try {
                            const match = line.match(/print\s*\(\s*([a-zA-Z_]\w*)\s*\)/);
                            if (!match)
                                return false;
                            const varName = match[1];
                            // Expanded list of Python builtins and common variables
                            const builtins = ['True', 'False', 'None', '__name__', 'len', 'str', 'int', 'float', 'list', 'dict', 'set', 'tuple', 'range', 'enumerate', 'zip', 'map', 'filter'];
                            if (builtins.includes(varName))
                                return false;
                            // Simplified check for 'name' variable
                            if (varName === 'name') {
                                if (!context)
                                    return true;
                                // Simple scope check: if we're after a for loop with 'name', check if we're still in scope
                                for (let i = 0; i < context.currentLineIndex; i++) {
                                    const checkLine = context.lines[i];
                                    if (checkLine.includes(`for `) && checkLine.includes('name') && checkLine.includes(' in ')) {
                                        // Found loop with name, check if current line is after the loop
                                        const loopIndent = checkLine.match(/^(\s*)/)?.[1]?.length || 0;
                                        // If current line has same or less indentation than loop, we're outside
                                        const currentIndent = context.lines[context.currentLineIndex].match(/^(\s*)/)?.[1]?.length || 0;
                                        if (currentIndent <= loopIndent) {
                                            console.log(`❌ Variable 'name' is out of loop scope`);
                                            return true;
                                        }
                                    }
                                }
                            }
                            // For other variables, use simpler logic
                            const commonVars = ['i', 'j', 'k', 'x', 'y', 'z', 'item', 'value', 'key', 'index', 'element'];
                            if (commonVars.includes(varName))
                                return false;
                            return true; // Assume other variables are undefined
                        }
                        catch (error) {
                            console.error(`❌ Error in undefined-variable validator:`, error);
                            return false;
                        }
                    }
                },
                {
                    id: 'generic-indentation',
                    category: 'syntax',
                    pattern: /^(\s*)(.+)$/,
                    message: 'Incorrect indentation',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match, context) => {
                        if (!context)
                            return line;
                        const currentIndent = match[1].length;
                        const content = match[2].trim();
                        // Skip empty lines and comments
                        if (!content || content.startsWith('#'))
                            return line;
                        // Check if current line should be indented based on context
                        let expectedIndent = 0;
                        let foundColon = false;
                        // Look backwards for the most recent line that would affect indentation
                        for (let i = context.currentLineIndex - 1; i >= 0; i--) {
                            const prevLine = context.lines[i];
                            if (!prevLine.trim())
                                continue;
                            const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length || 0;
                            if (prevLine.trim().endsWith(':')) {
                                expectedIndent = prevIndent + 4;
                                foundColon = true;
                                break;
                            }
                            else if (prevLine.trim() && !prevLine.trim().startsWith('#')) {
                                // Use same indentation as previous non-empty line if no colon found
                                expectedIndent = prevIndent;
                                break;
                            }
                        }
                        // Only fix if we found a colon and current indentation is wrong
                        if (foundColon && currentIndent !== expectedIndent) {
                            return ' '.repeat(expectedIndent) + content + ' # Fixed: Added proper indentation';
                        }
                        return line;
                    },
                    validator: (line, context) => {
                        if (!context)
                            return false;
                        if (!line.trim() || line.trim().startsWith('#'))
                            return false;
                        const currentIndent = line.match(/^(\s*)/)?.[1]?.length || 0;
                        // Look for the most recent colon line
                        for (let i = context.currentLineIndex - 1; i >= 0; i--) {
                            const prevLine = context.lines[i];
                            if (!prevLine.trim())
                                continue;
                            if (prevLine.trim().endsWith(':')) {
                                const prevIndent = prevLine.match(/^(\s*)/)?.[1]?.length || 0;
                                const expectedIndent = prevIndent + 4;
                                return currentIndent !== expectedIndent;
                            }
                            else if (prevLine.trim() && !prevLine.trim().startsWith('#')) {
                                // Stop looking if we hit a non-colon line
                                break;
                            }
                        }
                        return false;
                    }
                },
                {
                    id: 'invalid-int-conversion',
                    category: 'logic',
                    pattern: /\bint\s*\(\s*["']([^"']*?)["']\s*\)/,
                    message: 'Invalid string for integer conversion',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => {
                        const invalidStr = match[1];
                        // Try to extract any numbers from the string or provide a default
                        const numbers = invalidStr.match(/\d+/);
                        const defaultValue = numbers ? numbers[0] : '0';
                        return line.replace(match[0], `${defaultValue} # Fixed: Invalid string "${invalidStr}" replaced with ${defaultValue}`);
                    },
                    validator: (line, context) => {
                        // Only match if the line contains int() function call
                        const match = line.match(/\bint\s*\(\s*["']([^"']*?)["']\s*\)/);
                        if (!match)
                            return false;
                        const str = match[1];
                        // Check if the string is not a valid integer and this is actually an int() call
                        return isNaN(parseInt(str)) && line.includes('int(');
                    }
                },
                {
                    id: 'dict-missing-colon',
                    category: 'syntax',
                    pattern: /"([^"]+)"\s+([^,}\s]+)([,}]?)/,
                    message: 'Missing colon in dictionary',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => line.replace(match[0], `"${match[1]}": ${match[2]}${match[3]}`) + ' # Fixed: Added missing colon in dictionary',
                    validator: (line, context) => {
                        // Only trigger if we're clearly in a dictionary context
                        if (!line.includes('{') && !line.trim().endsWith(','))
                            return false;
                        // Don't trigger if there's already a colon on this line
                        if (line.includes(':'))
                            return false;
                        // Make sure the pattern actually looks like a dictionary entry
                        const pattern = /"([^"]+)"\s+([^,}\s]+)/;
                        const match = pattern.exec(line);
                        if (!match)
                            return false;
                        // Don't fix if the value looks like it might be something else
                        const value = match[2];
                        if (value.includes('(') || value.includes('[') || value.includes('"'))
                            return false;
                        return true;
                    }
                }
            ]
        });
        // ========== JAVASCRIPT RULES ==========
        this.languageRules.set('javascript', {
            name: 'JavaScript',
            extensions: ['js', 'jsx', 'mjs'],
            indentSize: 2,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"', "'", '`'],
            blockKeywords: ['if', 'else', 'for', 'while', 'function', 'class', 'try', 'catch'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'style',
                    pattern: /^(\s*)(.*[^;{}\s])(\s*)$/,
                    message: 'Missing semicolon',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]}; // Fixed: Added missing semicolon${match[3]}`,
                    validator: (line) => {
                        const trimmed = line.trim();
                        return trimmed.length > 0 &&
                            !trimmed.endsWith(';') &&
                            !trimmed.endsWith('{') &&
                            !trimmed.endsWith('}') &&
                            !trimmed.startsWith('//') &&
                            !trimmed.startsWith('/*') &&
                            !/^(if|else|for|while|function|class)\b/.test(trimmed);
                    }
                },
                {
                    id: 'var-declaration',
                    category: 'style',
                    pattern: /^(\s*)var\s+(.+)$/,
                    message: 'Use let or const instead of var',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}let ${match[2]} // Fixed: Replaced var with let`
                },
                {
                    id: 'equality-operator',
                    category: 'logic',
                    pattern: /([^=!])=([^=])/,
                    message: 'Use === for strict equality',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => line.replace(/([^=!])=([^=])/, '$1===$2') + ' // Fixed: Use strict equality'
                },
                {
                    id: 'missing-braces',
                    category: 'style',
                    pattern: /^(\s*)(if|else|for|while)\s*\([^)]*\)\s*([^{].*)$/,
                    message: 'Missing braces around statement',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]}(${match[3]}) {\n${match[1]}  // TODO: Add statement here\n${match[1]}}`
                },
                {
                    id: 'console-log',
                    category: 'style',
                    pattern: /console\.log\(/,
                    message: 'Remove console.log before production',
                    severity: 'info',
                    replaceWholeLine: true,
                    fixFunction: (line) => `// ${line.trim()} // Fixed: Commented out console.log for production`
                }
            ]
        });
        // ========== TYPESCRIPT RULES ==========
        this.languageRules.set('typescript', {
            ...this.languageRules.get('javascript'),
            name: 'TypeScript',
            extensions: ['ts', 'tsx'],
            rules: [
                ...this.languageRules.get('javascript').rules,
                {
                    id: 'any-type',
                    category: 'style',
                    pattern: /:\s*any\b/,
                    message: 'Avoid using "any" type',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line) => line.replace(/:\s*any\b/, ': unknown')
                },
                {
                    id: 'missing-type',
                    category: 'style',
                    pattern: /^(\s*)(let|const|var)\s+([a-zA-Z_]\w*)\s*=\s*(.+)$/,
                    message: 'Consider adding explicit type annotation',
                    severity: 'info',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => {
                        const value = match[4];
                        let type = 'unknown';
                        if (/^\d+$/.test(value))
                            type = 'number';
                        else if (/^["'].*["']$/.test(value))
                            type = 'string';
                        else if (/^(true|false)$/.test(value))
                            type = 'boolean';
                        return `${match[1]}${match[2]} ${match[3]}: ${type} = ${match[4]}`;
                    }
                }
            ]
        });
        // ========== JAVA RULES ==========
        this.languageRules.set('java', {
            name: 'Java',
            extensions: ['java'],
            indentSize: 4,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"'],
            blockKeywords: ['if', 'else', 'for', 'while', 'class', 'try', 'catch'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'syntax',
                    pattern: /^(\s*)(.*[^;{}\s])(\s*)$/,
                    message: 'Missing semicolon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]};${match[3]}`,
                    validator: (line) => {
                        const trimmed = line.trim();
                        return trimmed.length > 0 &&
                            !trimmed.endsWith(';') &&
                            !trimmed.endsWith('{') &&
                            !trimmed.endsWith('}') &&
                            !trimmed.startsWith('//') &&
                            !/^(public|private|protected|class|interface|import|package)\b/.test(trimmed);
                    }
                },
                {
                    id: 'class-name-case',
                    category: 'style',
                    pattern: /^(\s*)(?:public\s+)?class\s+([a-z][a-zA-Z0-9_]*)(\s*.*)$/,
                    message: 'Class names should start with uppercase',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => {
                        const className = match[2].charAt(0).toUpperCase() + match[2].slice(1);
                        return `${match[1]}public class ${className}${match[3]}`;
                    }
                },
                {
                    id: 'missing-access-modifier',
                    category: 'style',
                    pattern: /^(\s*)(class|interface)\s+([A-Z][a-zA-Z0-9_]*)(\s*.*)$/,
                    message: 'Consider adding access modifier',
                    severity: 'info',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}public ${match[2]} ${match[3]}${match[4]}`
                }
            ]
        });
        // ========== C# RULES ==========
        this.languageRules.set('csharp', {
            name: 'C#',
            extensions: ['cs'],
            indentSize: 4,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"'],
            blockKeywords: ['if', 'else', 'for', 'while', 'class', 'try', 'catch'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'syntax',
                    pattern: /^(\s*)(.*[^;{}\s])(\s*)$/,
                    message: 'Missing semicolon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]};${match[3]}`,
                    validator: (line) => {
                        const trimmed = line.trim();
                        return trimmed.length > 0 &&
                            !trimmed.endsWith(';') &&
                            !trimmed.endsWith('{') &&
                            !trimmed.endsWith('}') &&
                            !trimmed.startsWith('//') &&
                            !/^(using|namespace|public|private|protected|class|interface)\b/.test(trimmed);
                    }
                },
                {
                    id: 'var-usage',
                    category: 'style',
                    pattern: /^(\s*)var\s+([a-zA-Z_]\w*)\s*=\s*(.+)$/,
                    message: 'Consider using explicit type instead of var',
                    severity: 'info',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => {
                        const value = match[3];
                        let type = 'object';
                        if (/^\d+$/.test(value))
                            type = 'int';
                        else if (/^\d+\.\d+$/.test(value))
                            type = 'double';
                        else if (/^".*"$/.test(value))
                            type = 'string';
                        else if (/^(true|false)$/.test(value))
                            type = 'bool';
                        return `${match[1]}${type} ${match[2]} = ${match[3]}`;
                    }
                }
            ]
        });
        // ========== C++ RULES ==========
        this.languageRules.set('cpp', {
            name: 'C++',
            extensions: ['cpp', 'cc', 'cxx', 'h', 'hpp'],
            indentSize: 4,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"'],
            blockKeywords: ['if', 'else', 'for', 'while', 'class', 'try', 'catch'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'syntax',
                    pattern: /^(\s*)(.*[^;{}\s])(\s*)$/,
                    message: 'Missing semicolon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]};${match[3]}`,
                    validator: (line) => {
                        const trimmed = line.trim();
                        return trimmed.length > 0 &&
                            !trimmed.endsWith(';') &&
                            !trimmed.endsWith('{') &&
                            !trimmed.endsWith('}') &&
                            !trimmed.startsWith('//') &&
                            !/^(#include|#define|namespace|class|struct)\b/.test(trimmed);
                    }
                },
                {
                    id: 'missing-include',
                    category: 'syntax',
                    pattern: /cout|cin|endl/,
                    message: 'Missing #include <iostream>',
                    severity: 'error',
                    replaceWholeLine: false, // Don't replace the whole line
                    fixFunction: (line, match, context) => {
                        // This rule should suggest adding the include at the top of the file
                        // But since we can't easily do that, we'll just leave the line as is
                        // The user will need to manually add the include
                        return line + ' // TODO: Add #include <iostream> at the top of the file';
                    },
                    validator: (line, context) => {
                        return context !== undefined && !context.lines.some(l => l.includes('#include <iostream>'));
                    }
                }
            ]
        });
        // ========== PHP RULES ==========
        this.languageRules.set('php', {
            name: 'PHP',
            extensions: ['php'],
            indentSize: 4,
            commentPrefixes: ['//', '/*', '#'],
            stringDelimiters: ['"', "'"],
            blockKeywords: ['if', 'else', 'for', 'while', 'class', 'try', 'catch'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'syntax',
                    pattern: /^(\s*)(.*[^;{}\s])(\s*)$/,
                    message: 'Missing semicolon',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]};${match[3]}`,
                    validator: (line) => {
                        const trimmed = line.trim();
                        return trimmed.length > 0 &&
                            !trimmed.endsWith(';') &&
                            !trimmed.endsWith('{') &&
                            !trimmed.endsWith('}') &&
                            !trimmed.startsWith('//') &&
                            !trimmed.startsWith('<?php') &&
                            !/^(class|function|if|else|for|while)\b/.test(trimmed);
                    }
                },
                {
                    id: 'missing-dollar-sign',
                    category: 'syntax',
                    pattern: /^(\s*)([a-zA-Z_]\w*)\s*=\s*(.+)$/,
                    message: 'PHP variables must start with $',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}$${match[2]} = ${match[3]}`
                }
            ]
        });
        // ========== GO RULES ==========
        this.languageRules.set('go', {
            name: 'Go',
            extensions: ['go'],
            indentSize: 4,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"', '`'],
            blockKeywords: ['if', 'else', 'for', 'func', 'type', 'struct'],
            rules: [
                {
                    id: 'missing-package',
                    category: 'syntax',
                    pattern: /^(?!package\s)/,
                    message: 'Go files must start with package declaration',
                    severity: 'error',
                    replaceWholeLine: false,
                    fixFunction: (line) => `package main\n\n${line}`,
                    validator: (line, context) => {
                        return context.currentLineIndex === 0 && !line.startsWith('package');
                    }
                },
                {
                    id: 'unused-import',
                    category: 'style',
                    pattern: /import\s+"(.+)"/,
                    message: 'Unused import (Go will not compile)',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line) => `// ${line.trim()} // TODO: Remove if unused`
                }
            ]
        });
        // ========== RUST RULES ==========
        this.languageRules.set('rust', {
            name: 'Rust',
            extensions: ['rs'],
            indentSize: 4,
            commentPrefixes: ['//', '/*'],
            stringDelimiters: ['"'],
            blockKeywords: ['if', 'else', 'for', 'while', 'fn', 'struct', 'enum'],
            rules: [
                {
                    id: 'missing-semicolon',
                    category: 'syntax',
                    pattern: /^(\s*)(let\s+.+[^;])(\s*)$/,
                    message: 'Missing semicolon after let statement',
                    severity: 'error',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}${match[2]};${match[3]}`
                },
                {
                    id: 'unused-variable',
                    category: 'style',
                    pattern: /^(\s*)let\s+([a-zA-Z_]\w*)\s*=\s*(.+)$/,
                    message: 'Unused variable (prefix with _ to silence)',
                    severity: 'warning',
                    replaceWholeLine: true,
                    fixFunction: (line, match) => `${match[1]}let _${match[2]} = ${match[3]}`
                }
            ]
        });
        // Copy JavaScript rules to JSX/TSX
        this.languageRules.set('javascriptreact', this.languageRules.get('javascript'));
        this.languageRules.set('typescriptreact', this.languageRules.get('typescript'));
    }
    analyzeCode(document) {
        const languageId = document.languageId;
        const text = document.getText();
        const lines = text.split('\n');
        const issues = [];
        console.log(`🔍 Analyzing ${languageId} code with ${lines.length} lines`);
        const rules = this.getLanguageRules(languageId);
        if (!rules) {
            console.log(`⚠️ No specific rules for ${languageId}, using generic analysis`);
            return this.analyzeGenericCode(lines, languageId);
        }
        const context = {
            lines,
            currentLineIndex: 0,
            language: languageId,
            previousLines: [],
            nextLines: lines
        };
        // Analyze each line
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmedLine = line.trim();
            if (!trimmedLine || this.isComment(trimmedLine, rules.commentPrefixes)) {
                continue;
            }
            console.log(`🔍 Processing line ${i + 1}: "${line.trim()}"`);
            context.currentLineIndex = i;
            context.previousLines = lines.slice(0, i);
            context.nextLines = lines.slice(i + 1);
            for (const rule of rules.rules) {
                const match = rule.pattern.exec(line);
                if (match) {
                    console.log(`🔍 Rule ${rule.id} matched line ${i + 1}: "${line.trim()}"`);
                    if (rule.validator && !rule.validator(line, context)) {
                        console.log(`❌ Rule ${rule.id} validator failed for line ${i + 1}`);
                        continue;
                    }
                }
                else if (rule.id === 'unindented-after-colon') {
                    // Special debugging for indentation rule
                    console.log(`🔍 Indentation rule check line ${i + 1}: "${line}" (pattern: ${rule.pattern})`);
                }
                if (match) {
                    try {
                        const fixedLine = rule.fixFunction(line, match, context);
                        if (fixedLine === line) {
                            console.log(`⚠️ Rule ${rule.id} returned same line for line ${i + 1}`);
                            continue;
                        }
                        issues.push({
                            line: i,
                            column: rule.replaceWholeLine ? 0 : (match.index || 0),
                            length: rule.replaceWholeLine ? line.length : match[0].length,
                            message: rule.message,
                            severity: rule.severity,
                            suggestedFix: fixedLine,
                            originalText: line,
                            id: `${rule.id}-${i}`,
                            category: rule.category,
                            replaceWholeLine: rule.replaceWholeLine ?? true
                        });
                        console.log(`✅ ${languageId.toUpperCase()} issue on line ${i + 1}: ${rule.message}`);
                    }
                    catch (error) {
                        console.error(`❌ Error in rule ${rule.id} for line ${i + 1}:`, error);
                    }
                }
            }
        }
        console.log(`🎯 Analysis complete! Processed ${lines.length} lines, found ${issues.length} ${languageId} issues`);
        return issues;
    }
    analyzeGenericCode(lines, languageId) {
        const issues = [];
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (!trimmed)
                continue;
            // Generic rules for all languages
            if (trimmed.toLowerCase().includes('todo') || trimmed.toLowerCase().includes('fixme')) {
                issues.push({
                    line: i,
                    column: 0,
                    length: line.length,
                    message: 'TODO/FIXME comment found',
                    severity: 'info',
                    suggestedFix: line.replace(/todo|fixme/gi, 'COMPLETED'),
                    originalText: line,
                    id: `todo-${i}`,
                    category: 'style',
                    replaceWholeLine: true
                });
            }
            // Security: Hardcoded credentials
            if (/password\s*[=:]\s*["'][^"']+["']|api_?key\s*[=:]\s*["'][^"']+["']/i.test(trimmed)) {
                issues.push({
                    line: i,
                    column: 0,
                    length: line.length,
                    message: 'Hardcoded credential detected - security risk',
                    severity: 'error',
                    suggestedFix: line.replace(/[=:]\s*["'][^"']+["']/, ' = process.env.SECRET_VALUE'),
                    originalText: line,
                    id: `security-${i}`,
                    category: 'security',
                    replaceWholeLine: true
                });
            }
            // Style: Long lines
            if (line.length > 120) {
                issues.push({
                    line: i,
                    column: 0,
                    length: line.length,
                    message: 'Line too long (>120 characters)',
                    severity: 'warning',
                    suggestedFix: line.substring(0, 100) + ' // TODO: Split this line',
                    originalText: line,
                    id: `long-line-${i}`,
                    category: 'style',
                    replaceWholeLine: true
                });
            }
        }
        return issues;
    }
    getLanguageRules(languageId) {
        if (this.languageRules.has(languageId)) {
            return this.languageRules.get(languageId);
        }
        const languageMap = {
            'python': 'python',
            'javascript': 'javascript',
            'typescript': 'typescript',
            'typescriptreact': 'typescript',
            'javascriptreact': 'javascript',
            'java': 'java',
            'csharp': 'csharp',
            'cpp': 'cpp',
            'c': 'cpp',
            'php': 'php',
            'go': 'go',
            'rust': 'rust'
        };
        const mapped = languageMap[languageId.toLowerCase()];
        return mapped ? this.languageRules.get(mapped) || null : null;
    }
    isComment(line, commentPrefixes) {
        return commentPrefixes.some(prefix => line.startsWith(prefix));
    }
    async analyzeWithAI(document) {
        const code = document.getText();
        const language = document.languageId;
        try {
            console.log(`🤖 Running AI analysis for ${language}...`);
            const aiAnalysis = await (0, llmClient_1.getCodeAnalysis)(code, language);
            const aiIssues = JSON.parse(aiAnalysis);
            return aiIssues.map((issue, index) => ({
                line: issue.line || 0,
                column: 0,
                length: issue.length || 1,
                message: issue.message || 'Code issue detected',
                severity: issue.severity || 'warning',
                suggestedFix: issue.suggestedFix || '',
                originalText: issue.originalText || '',
                id: `ai-${index}`,
                category: 'ai-detected',
                replaceWholeLine: true
            }));
        }
        catch (error) {
            console.error('AI analysis failed:', error);
            return [];
        }
    }
}
exports.DynamicCodeAnalyzer = DynamicCodeAnalyzer;
