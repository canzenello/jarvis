"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isLLMResponse = isLLMResponse;
exports.isApiError = isApiError;
exports.isCodeIssue = isCodeIssue;
exports.isValidSeverity = isValidSeverity;
exports.isValidCategory = isValidCategory;
// ========== TYPE GUARDS ==========
function isLLMResponse(obj) {
    return obj && typeof obj === 'object' && Array.isArray(obj.choices);
}
function isApiError(obj) {
    return obj && typeof obj === 'object' && typeof obj.message === 'string' && typeof obj.type === 'string';
}
function isCodeIssue(obj) {
    return obj &&
        typeof obj === 'object' &&
        typeof obj.line === 'number' &&
        typeof obj.message === 'string' &&
        typeof obj.severity === 'string';
}
function isValidSeverity(severity) {
    return ['error', 'warning', 'info', 'hint'].includes(severity);
}
function isValidCategory(category) {
    return ['syntax', 'logic', 'style', 'performance', 'security', 'ai-detected'].includes(category);
}
