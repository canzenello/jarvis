import * as vscode from 'vscode';
import { ApiError } from './types';
import { StorageManager } from './storageManager';

export class ErrorHandler {
  private static errorCounts = new Map<string, number>();
  private static lastErrorTime = new Map<string, number>();
  private static readonly MAX_ERRORS_PER_HOUR = 10;
  private static readonly ERROR_RESET_TIME = 3600000; // 1 hour

  /**
   * Creates a standardized API error
   */
  static createApiError(
    message: string,
    type: ApiError['type'],
    code?: string | number,
    details?: any
  ): ApiError {
    return {
      message,
      type,
      code,
      details,
    };
  }

  /**
   * Handles and logs errors with user-friendly messages
   */
  static async handleError(error: unknown, context: string): Promise<ApiError> {
    const apiError = this.normalizeError(error);
    
    // Log error for debugging
    console.error(`[${context}] Error:`, {
      message: apiError.message,
      type: apiError.type,
      code: apiError.code,
      details: apiError.details
    });

    // Track error frequency
    this.trackError(apiError.type);

    // Store error for telemetry (if enabled)
    await this.logErrorForTelemetry(apiError, context);

    return apiError;
  }

  /**
   * Shows user-friendly error message in VS Code
   */
  static async showUserError(error: ApiError, context?: string): Promise<void> {
    const userMessage = this.getUserFriendlyMessage(error);
    const fullMessage = context ? `${context}: ${userMessage}` : userMessage;

    // Check if we should show error or suppress due to frequency
    if (this.shouldSuppressError(error.type)) {
      console.warn('Suppressing error due to frequency:', error.type);
      return;
    }

    switch (error.type) {
      case 'connection':
        const retry = await vscode.window.showErrorMessage(
          fullMessage,
          'Retry',
          'Check Settings',
          'Dismiss'
        );
        
        if (retry === 'Retry') {
          // Could trigger a retry mechanism
          console.log('User requested retry');
        } else if (retry === 'Check Settings') {
          vscode.commands.executeCommand('workbench.action.openSettings', 'jarvis');
        }
        break;

      case 'timeout':
        const timeoutAction = await vscode.window.showWarningMessage(
          fullMessage,
          'Increase Timeout',
          'Try Again',
          'Dismiss'
        );
        
        if (timeoutAction === 'Increase Timeout') {
          const config = vscode.workspace.getConfiguration('jarvis');
          const currentTimeout = config.get('maxTimeout', 180000);
          await config.update('maxTimeout', Math.min(currentTimeout * 1.5, 600000), true);
          vscode.window.showInformationMessage('Timeout increased. Please try again.');
        }
        break;

      case 'validation':
        vscode.window.showWarningMessage(fullMessage);
        break;

      case 'api':
      case 'parsing':
      default:
        vscode.window.showErrorMessage(fullMessage);
        break;
    }
  }

  /**
   * Normalizes different error types into ApiError
   */
  private static normalizeError(error: unknown): ApiError {
    if (this.isApiError(error)) {
      return error;
    }

    if (error instanceof Error) {
      // Network errors
      if (error.message.includes('ECONNREFUSED') || error.message.includes('ENOTFOUND')) {
        return this.createApiError(
          'Cannot connect to AI service. Please check if LM Studio is running.',
          'connection',
          'NETWORK_ERROR',
          { originalMessage: error.message }
        );
      }

      // Timeout errors
      if (error.message.includes('timeout') || error.message.includes('Request timeout')) {
        return this.createApiError(
          'Request timed out. The AI model might be slow or overloaded.',
          'timeout',
          'TIMEOUT',
          { originalMessage: error.message }
        );
      }

      // Parsing errors
      if (error.message.includes('JSON') || error.message.includes('parse')) {
        return this.createApiError(
          'Invalid response from AI service. Please try again.',
          'parsing',
          'PARSE_ERROR',
          { originalMessage: error.message }
        );
      }

      // Generic error
      return this.createApiError(
        error.message,
        'api',
        'UNKNOWN_ERROR',
        { originalMessage: error.message, stack: error.stack }
      );
    }

    // Handle string errors
    if (typeof error === 'string') {
      return this.createApiError(error, 'api', 'STRING_ERROR');
    }

    // Handle unknown errors
    return this.createApiError(
      'An unexpected error occurred. Please try again.',
      'api',
      'UNKNOWN_ERROR',
      { error: String(error) }
    );
  }

  /**
   * Type guard for ApiError
   */
  private static isApiError(obj: any): obj is ApiError {
    return obj && 
           typeof obj === 'object' && 
           typeof obj.message === 'string' && 
           typeof obj.type === 'string';
  }

  /**
   * Gets user-friendly error message
   */
  private static getUserFriendlyMessage(error: ApiError): string {
    switch (error.type) {
      case 'connection':
        return 'Unable to connect to the AI service. Please ensure LM Studio is running and accessible.';
      
      case 'timeout':
        return 'The AI service is taking too long to respond. This might be due to a slow model or heavy load.';
      
      case 'validation':
        return `Input validation failed: ${error.message}`;
      
      case 'parsing':
        return 'Received an invalid response from the AI service. Please try again.';
      
      case 'api':
        // Try to extract useful info from API errors
        if (error.code === 404) {
          return 'AI model not found. Please check your model configuration.';
        }
        if (error.code === 401 || error.code === 403) {
          return 'Authentication failed. Please check your API credentials.';
        }
        if (error.code === 429) {
          return 'Rate limit exceeded. Please wait a moment before trying again.';
        }
        if (error.code === 500) {
          return 'AI service error. Please try again later.';
        }
        return error.message || 'An error occurred while communicating with the AI service.';
      
      default:
        return error.message || 'An unexpected error occurred.';
    }
  }

  /**
   * Tracks error frequency to prevent spam
   */
  private static trackError(errorType: string): void {
    const now = Date.now();
    const lastTime = this.lastErrorTime.get(errorType) || 0;
    
    // Reset count if enough time has passed
    if (now - lastTime > this.ERROR_RESET_TIME) {
      this.errorCounts.set(errorType, 1);
    } else {
      const count = this.errorCounts.get(errorType) || 0;
      this.errorCounts.set(errorType, count + 1);
    }
    
    this.lastErrorTime.set(errorType, now);
  }

  /**
   * Determines if error should be suppressed due to frequency
   */
  private static shouldSuppressError(errorType: string): boolean {
    const count = this.errorCounts.get(errorType) || 0;
    return count > this.MAX_ERRORS_PER_HOUR;
  }

  /**
   * Logs error for telemetry if enabled
   */
  private static async logErrorForTelemetry(error: ApiError, context: string): Promise<void> {
    try {
      const storage = StorageManager.getInstance();
      const config = storage.getConfig();
      
      if (!config.enableTelemetry) {
        return;
      }

      // Store anonymized error data
      const errorData = {
        type: error.type,
        context,
        timestamp: new Date().toISOString(),
        code: error.code,
        // Don't store the actual message for privacy
        hasMessage: Boolean(error.message)
      };

      // This would be sent to telemetry service in a real implementation
      console.log('Telemetry:', errorData);
      
    } catch (telemetryError) {
      console.warn('Failed to log telemetry:', telemetryError);
    }
  }

  /**
   * Creates recovery suggestions based on error type
   */
  static getRecoverySuggestions(error: ApiError): string[] {
    const suggestions: string[] = [];

    switch (error.type) {
      case 'connection':
        suggestions.push(
          'Ensure LM Studio is running and accessible',
          'Check your network connection',
          'Verify the API URL in settings',
          'Try restarting LM Studio'
        );
        break;

      case 'timeout':
        suggestions.push(
          'Try a faster AI model',
          'Reduce the input size',
          'Increase timeout in settings',
          'Check if the model is overloaded'
        );
        break;

      case 'validation':
        suggestions.push(
          'Check your input for invalid characters',
          'Reduce input length',
          'Avoid suspicious code patterns'
        );
        break;

      case 'api':
        suggestions.push(
          'Check model availability in LM Studio',
          'Verify API credentials',
          'Try a different model',
          'Check service status'
        );
        break;

      case 'parsing':
        suggestions.push(
          'Try again with a different request',
          'Check if the model supports the requested format',
          'Restart the AI service'
        );
        break;
    }

    return suggestions;
  }

  /**
   * Clears error tracking data
   */
  static clearErrorTracking(): void {
    this.errorCounts.clear();
    this.lastErrorTime.clear();
  }
}