import * as vscode from 'vscode';
import { 
  MemoryData, 
  UserFact, 
  MemoryEntry, 
  CacheEntry, 
  CacheStats,
  JarvisConfig,
  ModelPerformanceMetrics 
} from './types';

export class StorageManager {
  private static instance: StorageManager;
  private context: vscode.ExtensionContext;
  private cache = new Map<string, CacheEntry<any>>();
  private cacheStats: CacheStats = {
    hits: 0,
    misses: 0,
    evictions: 0,
    size: 0,
    hitRate: 0
  };

  private constructor(context: vscode.ExtensionContext) {
    this.context = context;
  }

  public static initialize(context: vscode.ExtensionContext): void {
    if (!StorageManager.instance) {
      StorageManager.instance = new StorageManager(context);
    }
  }

  public static getInstance(): StorageManager {
    if (!StorageManager.instance) {
      throw new Error('StorageManager must be initialized first');
    }
    return StorageManager.instance;
  }

  // ========== MEMORY DATA MANAGEMENT ==========
  
  async getMemoryData(): Promise<MemoryData | null> {
    try {
      const stored = this.context.globalState.get<MemoryData>('jarvis.memory');
      if (!stored) {
        return this.createDefaultMemoryData();
      }
      
      // Migrate old format if needed
      if (!stored.version || stored.version !== '1.0') {
        return this.migrateMemoryData(stored);
      }
      
      return stored;
    } catch (error) {
      console.error('Failed to get memory data:', error);
      return this.createDefaultMemoryData();
    }
  }

  async saveMemoryData(data: MemoryData): Promise<void> {
    try {
      data.version = '1.0';
      await this.context.globalState.update('jarvis.memory', data);
    } catch (error) {
      console.error('Failed to save memory data:', error);
      throw new Error('Failed to save memory data');
    }
  }

  async addMemoryEntry(summary: string, context?: string): Promise<void> {
    const memoryData = await this.getMemoryData();
    if (!memoryData) return;

    const entry: MemoryEntry = {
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

  async updateUserFact(key: string, value: string, confidence = 1.0): Promise<void> {
    const memoryData = await this.getMemoryData();
    if (!memoryData) return;

    memoryData.facts[key] = {
      key,
      value,
      confidence: Math.max(0, Math.min(1, confidence)),
      lastUpdated: new Date().toISOString()
    };

    await this.saveMemoryData(memoryData);
  }

  private createDefaultMemoryData(): MemoryData {
    return {
      facts: {},
      history: [],
      preferences: {},
      version: '1.0'
    };
  }

  private migrateMemoryData(oldData: any): MemoryData {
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
      newData.history = oldData.history.filter((h: any) => 
        h && typeof h.timestamp === 'string' && typeof h.summary === 'string'
      );
    }

    return newData;
  }

  // ========== SECURE SECRETS MANAGEMENT ==========
  
  async getSecret(key: string): Promise<string | undefined> {
    try {
      return await this.context.secrets.get(`jarvis.${key}`);
    } catch (error) {
      console.error(`Failed to get secret ${key}:`, error);
      return undefined;
    }
  }

  async setSecret(key: string, value: string): Promise<void> {
    try {
      await this.context.secrets.store(`jarvis.${key}`, value);
    } catch (error) {
      console.error(`Failed to store secret ${key}:`, error);
      throw new Error(`Failed to store secret: ${key}`);
    }
  }

  async deleteSecret(key: string): Promise<void> {
    try {
      await this.context.secrets.delete(`jarvis.${key}`);
    } catch (error) {
      console.error(`Failed to delete secret ${key}:`, error);
    }
  }

  // ========== WORKSPACE STATE ==========

  async getWorkspaceData<T>(key: string): Promise<T | undefined> {
    return this.context.workspaceState.get<T>(`jarvis.${key}`);
  }

  async setWorkspaceData<T>(key: string, value: T): Promise<void> {
    await this.context.workspaceState.update(`jarvis.${key}`, value);
  }

  // ========== PERFORMANCE METRICS ==========

  async getModelMetrics(): Promise<Map<string, ModelPerformanceMetrics>> {
    const stored = this.context.globalState.get<Record<string, ModelPerformanceMetrics>>('jarvis.modelMetrics');
    return new Map(Object.entries(stored || {}));
  }

  async saveModelMetrics(metrics: Map<string, ModelPerformanceMetrics>): Promise<void> {
    const obj = Object.fromEntries(metrics);
    await this.context.globalState.update('jarvis.modelMetrics', obj);
  }

  async updateModelMetrics(modelName: string, metrics: ModelPerformanceMetrics): Promise<void> {
    const allMetrics = await this.getModelMetrics();
    allMetrics.set(modelName, metrics);
    await this.saveModelMetrics(allMetrics);
  }

  // ========== CACHING SYSTEM ==========

  getCached<T>(key: string): T | null {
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

  setCache<T>(key: string, data: T, ttlMs = 300000): void { // 5 minutes default
    const config = this.getConfig();
    
    // Check cache size limit
    if (this.cache.size >= config.maxCacheSize) {
      this.evictOldest();
    }

    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      expiresAt: Date.now() + Math.min(ttlMs, config.cacheExpiryMs),
      accessCount: 1,
      lastAccessed: Date.now()
    };

    this.cache.set(key, entry);
    this.cacheStats.size = this.cache.size;
  }

  clearCache(): void {
    this.cache.clear();
    this.cacheStats = {
      hits: 0,
      misses: 0,
      evictions: 0,
      size: 0,
      hitRate: 0
    };
  }

  getCacheStats(): CacheStats {
    return { ...this.cacheStats };
  }

  private evictOldest(): void {
    let oldestKey: string | null = null;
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

  private updateHitRate(): void {
    const total = this.cacheStats.hits + this.cacheStats.misses;
    this.cacheStats.hitRate = total > 0 ? this.cacheStats.hits / total : 0;
  }

  // ========== CONFIGURATION ==========

  getConfig(): JarvisConfig {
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

  async cleanup(): Promise<void> {
    this.clearCache();
    
    // Clean old memory entries
    const memoryData = await this.getMemoryData();
    if (memoryData && memoryData.history.length > 100) {
      memoryData.history = memoryData.history.slice(-50);
      await this.saveMemoryData(memoryData);
    }
  }

  dispose(): void {
    this.clearCache();
  }
}