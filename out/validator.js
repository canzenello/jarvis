"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InputValidator = void 0;
class InputValidator {
    /**
     * Validates and sanitizes user input
     */
    static validateUserInput(input) {
        const errors = [];
        const warnings = [];
        // Check length
        if (!input || input.trim().length === 0) {
            errors.push('Input cannot be empty');
            return { isValid: false, errors, warnings };
        }
        if (input.length > this.MAX_INPUT_LENGTH) {
            errors.push(`Input too long. Maximum ${this.MAX_INPUT_LENGTH} characters allowed`);
            return { isValid: false, errors, warnings };
        }
        // Check for dangerous patterns
        for (const pattern of this.DANGEROUS_PATTERNS) {
            if (pattern.test(input)) {
                errors.push('Input contains potentially dangerous code patterns');
                return { isValid: false, errors, warnings };
            }
        }
        // Check for suspicious keywords
        const lowerInput = input.toLowerCase();
        for (const keyword of this.SUSPICIOUS_KEYWORDS) {
            if (lowerInput.includes(keyword.toLowerCase())) {
                warnings.push(`Input contains suspicious keyword: ${keyword}`);
            }
        }
        // Sanitize input
        const sanitized = this.sanitizeInput(input);
        return {
            isValid: true,
            errors,
            warnings,
            sanitized
        };
    }
    /**
     * Validates chat messages
     */
    static validateChatMessages(messages) {
        const errors = [];
        const warnings = [];
        if (!Array.isArray(messages) || messages.length === 0) {
            errors.push('Messages array cannot be empty');
            return { isValid: false, errors, warnings };
        }
        if (messages.length > 50) {
            errors.push('Too many messages in conversation');
            return { isValid: false, errors, warnings };
        }
        const sanitizedMessages = [];
        for (let i = 0; i < messages.length; i++) {
            const message = messages[i];
            // Validate message structure
            if (!message || typeof message !== 'object') {
                errors.push(`Invalid message at index ${i}`);
                continue;
            }
            if (!message.role || !['system', 'user', 'assistant'].includes(message.role)) {
                errors.push(`Invalid role at message ${i}: ${message.role}`);
                continue;
            }
            if (!message.content || typeof message.content !== 'string') {
                errors.push(`Invalid content at message ${i}`);
                continue;
            }
            if (message.content.length > this.MAX_MESSAGE_LENGTH) {
                errors.push(`Message ${i} too long. Maximum ${this.MAX_MESSAGE_LENGTH} characters`);
                continue;
            }
            // Validate content
            const contentValidation = this.validateUserInput(message.content);
            if (!contentValidation.isValid) {
                errors.push(`Message ${i} content validation failed: ${contentValidation.errors.join(', ')}`);
                continue;
            }
            warnings.push(...contentValidation.warnings.map(w => `Message ${i}: ${w}`));
            sanitizedMessages.push({
                role: message.role,
                content: contentValidation.sanitized || message.content
            });
        }
        if (errors.length > 0) {
            return { isValid: false, errors, warnings };
        }
        return {
            isValid: true,
            errors,
            warnings,
            sanitized: sanitizedMessages
        };
    }
    /**
     * Validates API request options
     */
    static validateApiOptions(options) {
        const errors = [];
        const warnings = [];
        if (options.temperature !== undefined) {
            if (typeof options.temperature !== 'number' || options.temperature < 0 || options.temperature > 2) {
                errors.push('Temperature must be a number between 0 and 2');
            }
        }
        if (options.maxTokens !== undefined) {
            if (typeof options.maxTokens !== 'number' || options.maxTokens < 1 || options.maxTokens > 32000) {
                errors.push('Max tokens must be a number between 1 and 32000');
            }
        }
        if (options.timeoutMs !== undefined) {
            if (typeof options.timeoutMs !== 'number' || options.timeoutMs < 1000 || options.timeoutMs > 600000) {
                errors.push('Timeout must be between 1000ms and 600000ms (10 minutes)');
            }
        }
        if (options.model !== undefined) {
            if (typeof options.model !== 'string' || options.model.trim().length === 0) {
                errors.push('Model must be a non-empty string');
            }
        }
        // Sanitize and normalize
        const sanitized = {
            temperature: options.temperature !== undefined ? Math.max(0, Math.min(2, options.temperature)) : undefined,
            maxTokens: options.maxTokens !== undefined ? Math.max(1, Math.min(32000, Math.floor(options.maxTokens))) : undefined,
            timeoutMs: options.timeoutMs !== undefined ? Math.max(1000, Math.min(600000, Math.floor(options.timeoutMs))) : undefined,
            stream: Boolean(options.stream),
            model: options.model?.trim()
        };
        return {
            isValid: errors.length === 0,
            errors,
            warnings,
            sanitized
        };
    }
    /**
     * Validates configuration
     */
    static validateConfig(config) {
        const errors = [];
        const warnings = [];
        if (config.apiUrl) {
            try {
                new URL(config.apiUrl);
            }
            catch {
                errors.push('Invalid API URL format');
            }
        }
        if (config.baseTimeout !== undefined) {
            if (typeof config.baseTimeout !== 'number' || config.baseTimeout < 1000) {
                errors.push('Base timeout must be at least 1000ms');
            }
        }
        if (config.maxTimeout !== undefined) {
            if (typeof config.maxTimeout !== 'number' || config.maxTimeout < config.baseTimeout) {
                errors.push('Max timeout must be greater than base timeout');
            }
        }
        if (config.maxCacheSize !== undefined) {
            if (typeof config.maxCacheSize !== 'number' || config.maxCacheSize < 0 || config.maxCacheSize > 1000) {
                errors.push('Max cache size must be between 0 and 1000');
            }
        }
        if (config.securityLevel && !['strict', 'normal', 'permissive'].includes(config.securityLevel)) {
            errors.push('Security level must be strict, normal, or permissive');
        }
        return {
            isValid: errors.length === 0,
            errors,
            warnings
        };
    }
    /**
     * Checks if code content is safe to analyze
     */
    static validateCodeContent(code) {
        const errors = [];
        const warnings = [];
        if (code.length > this.MAX_INPUT_LENGTH * 2) { // Allow larger code files
            errors.push('Code file too large for analysis');
            return { isValid: false, errors, warnings };
        }
        // Check for potentially malicious code patterns
        const maliciousPatterns = [
            /require\s*\(\s*['"`]child_process['"`]\s*\)/gi,
            /import\s+.*\s+from\s+['"`]child_process['"`]/gi,
            /exec\s*\(/gi,
            /spawn\s*\(/gi,
            /eval\s*\(/gi,
            /new\s+Function\s*\(/gi,
            /process\.env/gi,
            /fs\.unlink/gi,
            /fs\.rmdir/gi,
            /__import__\s*\(/gi,
            /subprocess\./gi,
            /os\.system/gi,
            /shell\s*=/gi
        ];
        for (const pattern of maliciousPatterns) {
            if (pattern.test(code)) {
                warnings.push('Code contains potentially dangerous operations');
                break;
            }
        }
        return {
            isValid: true,
            errors,
            warnings,
            sanitized: code
        };
    }
    /**
     * Sanitizes input by removing/escaping dangerous characters
     */
    static sanitizeInput(input) {
        return input
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '') // Remove control characters
            .replace(/\r\n/g, '\n') // Normalize line endings
            .replace(/\r/g, '\n')
            .trim();
    }
    /**
     * Checks if a string contains only safe characters
     */
    static isSafeString(str) {
        const unsafeChars = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/;
        return !unsafeChars.test(str);
    }
    /**
     * Validates file path for security
     */
    static validateFilePath(filePath) {
        const errors = [];
        if (!filePath || typeof filePath !== 'string') {
            errors.push('File path must be a valid string');
            return { isValid: false, errors, warnings: [] };
        }
        // Check for path traversal attempts
        if (filePath.includes('..') || filePath.includes('~')) {
            errors.push('File path contains invalid characters');
            return { isValid: false, errors, warnings: [] };
        }
        // Check for absolute paths that might be dangerous
        const dangerousPaths = ['/etc', '/usr', '/bin', '/sbin', '/root', 'C:\\Windows', 'C:\\Program Files'];
        for (const dangerous of dangerousPaths) {
            if (filePath.toLowerCase().startsWith(dangerous.toLowerCase())) {
                errors.push('Access to system directories not allowed');
                return { isValid: false, errors, warnings: [] };
            }
        }
        return {
            isValid: true,
            errors: [],
            warnings: []
        };
    }
}
exports.InputValidator = InputValidator;
InputValidator.MAX_INPUT_LENGTH = 50000; // 50KB
InputValidator.MAX_MESSAGE_LENGTH = 10000;
InputValidator.DANGEROUS_PATTERNS = [
    /eval\s*\(/gi,
    /function\s*\(\s*\)\s*\{.*new\s+Function/gi,
    /document\.write/gi,
    /innerHTML\s*=/gi,
    /outerHTML\s*=/gi,
    /<script[^>]*>.*?<\/script>/gis,
    /javascript:/gi,
    /vbscript:/gi,
    /data:text\/html/gi,
    /base64[,;]/gi
];
InputValidator.SUSPICIOUS_KEYWORDS = [
    'rm -rf', 'del /f', 'format c:', 'DROP TABLE', 'DELETE FROM',
    'eval(', 'exec(', 'system(', 'shell_exec(', 'passthru(',
    'proc_open(', 'popen(', '__import__', 'subprocess.',
    'os.system', 'os.exec', 'child_process'
];
