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
exports.StorageManager = void 0;
const vscode = __importStar(require("vscode"));
class StorageManager {
    constructor(context) {
        this.cache = new Map();
        this.cacheStats = {
            hits: 0,
            misses: 0,
            evictions: 0,
            size: 0,
            hitRate: 0
        };
        this.context = context;
    }
    static initialize(context) {
        if (!StorageManager.instance) {
            StorageManager.instance = new StorageManager(context);
        }
    }
    static getInstance() {
        if (!StorageManager.instance) {
            throw new Error('StorageManager must be initialized first');
        }
        return StorageManager.instance;
    }
    // ========== MEMORY DATA MANAGEMENT ==========
    async getMemoryData() {
        try {
            const stored = this.context.globalState.get('jarvis.memory');
            if (!stored) {
                return this.createDefaultMemoryData();
            }
            // Migrate old format if needed
            if (!stored.version || stored.version !== '1.0') {
                return this.migrateMemoryData(stored);
            }
            return stored;
        }
        catch (error) {
            console.error('Failed to get memory data:', error);
            return this.createDefaultMemoryData();
        }
    }
    async saveMemoryData(data) {
        try {
            data.version = '1.0';
            await this.context.globalState.update('jarvis.memory', data);
        }
        catch (error) {
            console.error('Failed to save memory data:', error);
            throw new Error('Failed to save memory data');
        }
    }
    async addMemoryEntry(summary, context) {
        const memoryData = await this.getMemoryData();
        if (!memoryData)
            return;
        const entry = {
            timestamp: new Date().toISOString(),
            summary: summary.substring(0, 200), // Limit length
            context
        };
        memoryData.history.push(entry);
        // Keep only last 50 entries
        if (memoryData.history.length > 50) {
            memoryData.history = memoryData.history.slice(-50);
        }
        await this.saveMemoryData(memoryData);
    }
    async updateUserFact(key, value, confidence = 1.0) {
        const memoryData = await this.getMemoryData();
        if (!memoryData)
            return;
        memoryData.facts[key] = {
            key,
            value,
            confidence: Math.max(0, Math.min(1, confidence)),
            lastUpdated: new Date().toISOString()
        };
        await this.saveMemoryData(memoryData);
    }
    createDefaultMemoryData() {
        return {
            facts: {},
            history: [],
            preferences: {},
            version: '1.0'
        };
    }
    migrateMemoryData(oldData) {
        const newData = this.createDefaultMemoryData();
        // Migrate old facts format
        if (oldData.facts && typeof oldData.facts === 'object') {
            for (const [key, value] of Object.entries(oldData.facts)) {
                if (typeof value === 'string') {
                    newData.facts[key] = {
                        key,
                        value,
                        confidence: 1.0,
                        lastUpdated: new Date().toISOString()
                    };
                }
            }
        }
        // Migrate old history format
        if (Array.isArray(oldData.history)) {
            newData.history = oldData.history.filter((h) => h && typeof h.timestamp === 'string' && typeof h.summary === 'string');
        }
        return newData;
    }
    // ========== SECURE SECRETS MANAGEMENT ==========
    async getSecret(key) {
        try {
            return await this.context.secrets.get(`jarvis.${key}`);
        }
        catch (error) {
            console.error(`Failed to get secret ${key}:`, error);
            return undefined;
        }
    }
    async setSecret(key, value) {
        try {
            await this.context.secrets.store(`jarvis.${key}`, value);
        }
        catch (error) {
            console.error(`Failed to store secret ${key}:`, error);
            throw new Error(`Failed to store secret: ${key}`);
        }
    }
    async deleteSecret(key) {
        try {
            await this.context.secrets.delete(`jarvis.${key}`);
        }
        catch (error) {
            console.error(`Failed to delete secret ${key}:`, error);
        }
    }
    // ========== WORKSPACE STATE ==========
    async getWorkspaceData(key) {
        return this.context.workspaceState.get(`jarvis.${key}`);
    }
    async setWorkspaceData(key, value) {
        await this.context.workspaceState.update(`jarvis.${key}`, value);
    }
    // ========== PERFORMANCE METRICS ==========
    async getModelMetrics() {
        const stored = this.context.globalState.get('jarvis.modelMetrics');
        return new Map(Object.entries(stored || {}));
    }
    async saveModelMetrics(metrics) {
        const obj = Object.fromEntries(metrics);
        await this.context.globalState.update('jarvis.modelMetrics', obj);
    }
    async updateModelMetrics(modelName, metrics) {
        const allMetrics = await this.getModelMetrics();
        allMetrics.set(modelName, metrics);
        await this.saveModelMetrics(allMetrics);
    }
    // ========== CACHING SYSTEM ==========
    getCached(key) {
        const entry = this.cache.get(key);
        if (!entry) {
            this.cacheStats.misses++;
            this.updateHitRate();
            return null;
        }
        if (Date.now() > entry.expiresAt) {
            this.cache.delete(key);
            this.cacheStats.evictions++;
            this.cacheStats.misses++;
            this.updateHitRate();
            return null;
        }
        entry.accessCount++;
        entry.lastAccessed = Date.now();
        this.cacheStats.hits++;
        this.updateHitRate();
        return entry.data;
    }
    setCache(key, data, ttlMs = 300000) {
        const config = this.getConfig();
        // Check cache size limit
        if (this.cache.size >= config.maxCacheSize) {
            this.evictOldest();
        }
        const entry = {
            data,
            timestamp: Date.now(),
            expiresAt: Date.now() + Math.min(ttlMs, config.cacheExpiryMs),
            accessCount: 1,
            lastAccessed: Date.now()
        };
        this.cache.set(key, entry);
        this.cacheStats.size = this.cache.size;
    }
    clearCache() {
        this.cache.clear();
        this.cacheStats = {
            hits: 0,
            misses: 0,
            evictions: 0,
            size: 0,
            hitRate: 0
        };
    }
    getCacheStats() {
        return { ...this.cacheStats };
    }
    evictOldest() {
        let oldestKey = null;
        let oldestTime = Date.now();
        for (const [key, entry] of this.cache.entries()) {
            if (entry.lastAccessed < oldestTime) {
                oldestTime = entry.lastAccessed;
                oldestKey = key;
            }
        }
        if (oldestKey) {
            this.cache.delete(oldestKey);
            this.cacheStats.evictions++;
            this.cacheStats.size = this.cache.size;
        }
    }
    updateHitRate() {
        const total = this.cacheStats.hits + this.cacheStats.misses;
        this.cacheStats.hitRate = total > 0 ? this.cacheStats.hits / total : 0;
    }
    // ========== CONFIGURATION ==========
    getConfig() {
        const config = vscode.workspace.getConfiguration('jarvis');
        return {
            apiUrl: config.get('apiUrl', 'http://localhost:1234/v1/chat/completions'),
            fallbackModel: config.get('fallbackModel', 'gpt-4'),
            baseTimeout: config.get('baseTimeout', 30000),
            maxTimeout: config.get('maxTimeout', 180000),
            enableInlineCompletions: config.get('enableInlineCompletions', true),
            enableCodeAnalysis: config.get('enableCodeAnalysis', true),
            maxCacheSize: config.get('maxCacheSize', 100),
            cacheExpiryMs: config.get('cacheExpiryMs', 900000), // 15 minutes
            enableTelemetry: config.get('enableTelemetry', false),
            securityLevel: config.get('securityLevel', 'normal')
        };
    }
    // ========== CLEANUP ==========
    async cleanup() {
        this.clearCache();
        // Clean old memory entries
        const memoryData = await this.getMemoryData();
        if (memoryData && memoryData.history.length > 100) {
            memoryData.history = memoryData.history.slice(-50);
            await this.saveMemoryData(memoryData);
        }
    }
    dispose() {
        this.clearCache();
    }
}
exports.StorageManager = StorageManager;
