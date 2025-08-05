import * as vscode from 'vscode';

// ========== AI SERVICE INTERFACES ==========
export interface LLMChoice {
  message?: {
    content?: string;
    role?: string;
  };
  delta?: {
    content?: string;
  };
  finish_reason?: string;
}

export interface LLMResponse {
  choices?: LLMChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  model?: string;
  id?: string;
}

export interface LLMStreamChunk {
  choices?: {
    delta?: {
      content?: string;
    };
    finish_reason?: string;
  }[];
}

export interface ModelInfo {
  id: string;
  object: string;
  created?: number;
  owned_by?: string;
}

export interface ModelsResponse {
  data?: ModelInfo[];
  object?: string;
}

// ========== REQUEST/RESPONSE INTERFACES ==========
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ApiRequestOptions {
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  timeoutMs?: number;
  model?: string;
}

export interface ApiError {
  message: string;
  type: 'connection' | 'timeout' | 'api' | 'parsing' | 'validation';
  code?: string | number;
  details?: any;
}

// ========== MEMORY AND STORAGE ==========
export interface MemoryEntry {
  timestamp: string;
  summary: string;
  context?: string;
}

export interface UserFact {
  key: string;
  value: string;
  confidence: number;
  lastUpdated: string;
}

export interface MemoryData {
  facts: Record<string, UserFact>;
  history: MemoryEntry[];
  preferences: Record<string, any>;
  version: string;
}

// ========== CODE ANALYSIS ==========
export interface CodeIssue {
  line: number;
  column: number;
  length: number;
  message: string;
  severity: 'error' | 'warning' | 'info' | 'hint';
  suggestedFix: string;
  originalText: string;
  id: string;
  category: 'syntax' | 'logic' | 'style' | 'performance' | 'security' | 'ai-detected';
  isFixed?: boolean;
  replaceWholeLine?: boolean;
  quickFixes?: QuickFix[];
}

export interface QuickFix {
  title: string;
  description: string;
  edit: vscode.WorkspaceEdit;
  kind: vscode.CodeActionKind;
  isPreferred?: boolean;
}

export interface AnalysisResult {
  issues: CodeIssue[];
  metrics: CodeMetrics;
  suggestions: string[];
  analysisTime: number;
}

export interface CodeMetrics {
  linesOfCode: number;
  complexity: number;
  maintainabilityIndex: number;
  technicalDebt: number;
  testCoverage?: number;
}

// ========== PERFORMANCE TRACKING ==========
export interface ModelPerformanceMetrics {
  averageTokenTime: number; // ms per token
  lastResponseTime: number;
  totalTokens: number;
  totalRequests: number;
  slowModelMultiplier: number;
  successRate: number;
  errorCount: number;
}

export interface RequestMetrics {
  startTime: number;
  endTime?: number;
  tokenCount?: number;
  success: boolean;
  error?: ApiError;
}

// ========== CONFIGURATION ==========
export interface JarvisConfig {
  apiUrl: string;
  fallbackModel: string;
  baseTimeout: number;
  maxTimeout: number;
  enableInlineCompletions: boolean;
  enableCodeAnalysis: boolean;
  maxCacheSize: number;
  cacheExpiryMs: number;
  enableTelemetry: boolean;
  securityLevel: 'strict' | 'normal' | 'permissive';
}

// ========== CACHING ==========
export interface CacheEntry<T> {
  data: T;
  timestamp: number;
  expiresAt: number;
  accessCount: number;
  lastAccessed: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
  size: number;
  hitRate: number;
}

// ========== VALIDATION ==========
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  sanitized?: any;
}

// ========== EXTENSION STATE ==========
export interface ExtensionState {
  isActive: boolean;
  currentModel: string | null;
  lastModelCheck: number;
  analysisInProgress: boolean;
  cacheStats: CacheStats;
  sessionMetrics: {
    requestCount: number;
    errorCount: number;
    sessionStart: number;
  };
}

// ========== EVENT TYPES ==========
export type JarvisEventType = 
  | 'model_changed'
  | 'analysis_started'
  | 'analysis_completed'
  | 'error_occurred'
  | 'cache_cleared'
  | 'config_updated';

export interface JarvisEvent {
  type: JarvisEventType;
  timestamp: number;
  data?: any;
  source: string;
}

// ========== UTILITY TYPES ==========
export type SeverityLevel = 'error' | 'warning' | 'info' | 'hint';
export type AnalysisCategory = 'syntax' | 'logic' | 'style' | 'performance' | 'security' | 'ai-detected';
export type ResponseFormat = 'text' | 'json' | 'markdown' | 'code';

// ========== TYPE GUARDS ==========
export function isLLMResponse(obj: any): obj is LLMResponse {
  return obj && typeof obj === 'object' && Array.isArray(obj.choices);
}

export function isApiError(obj: any): obj is ApiError {
  return obj && typeof obj === 'object' && typeof obj.message === 'string' && typeof obj.type === 'string';
}

export function isCodeIssue(obj: any): obj is CodeIssue {
  return obj && 
    typeof obj === 'object' && 
    typeof obj.line === 'number' &&
    typeof obj.message === 'string' &&
    typeof obj.severity === 'string';
}

export function isValidSeverity(severity: string): severity is SeverityLevel {
  return ['error', 'warning', 'info', 'hint'].includes(severity);
}

export function isValidCategory(category: string): category is AnalysisCategory {
  return ['syntax', 'logic', 'style', 'performance', 'security', 'ai-detected'].includes(category);
}