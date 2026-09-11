/**
 * Comprehensive Logging System
 * Provides structured logging with multiple levels, contexts, and performance tracking
 */

const LOG_LEVELS = {
  TRACE: 0,
  DEBUG: 1,
  INFO: 2,
  WARN: 3,
  ERROR: 4,
  NONE: 5
};

const LOG_CONTEXTS = {
  API: 'API',
  VIDEO: 'VIDEO',
  UI: 'UI',
  STATE: 'STATE',
  NETWORK: 'NETWORK',
  GENERAL: 'GENERAL'
};

class Logger {
  constructor() {
    this.level = LOG_LEVELS.DEBUG; // Default to DEBUG for comprehensive logging
    this.logs = [];
    this.maxLogs = 1000; // Keep last 1000 logs in memory
    this.storageKey = 'iptv_logs';
    this.enableConsole = true;
    this.enableStorage = true;
    // Persisted logs are for post-mortem only: keep a small, debounced
    // WARN+ tail so every debug line does not re-serialise 100 entries
    // (was ~49 KB written synchronously on each log call).
    this.maxStoredLogs = 50;
    this.persistDebounceMs = 1500;
    this.persistTimer = null;
    this.persistDirty = false;
    window.addEventListener('pagehide', () => this.flushLogs());
    
    // Load persisted logs
    this.loadLogs();
    
    // Setup global error handlers
    this.setupGlobalErrorHandlers();
  }

  setupGlobalErrorHandlers() {
    // Catch unhandled errors
    window.addEventListener('error', (event) => {
      this.error('Unhandled error', {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        error: event.error ? {
          message: event.error.message,
          stack: event.error.stack
        } : null
      }, LOG_CONTEXTS.GENERAL);
    });

    // Catch unhandled promise rejections
    window.addEventListener('unhandledrejection', (event) => {
      this.error('Unhandled promise rejection', {
        reason: event.reason,
        promise: event.promise
      }, LOG_CONTEXTS.GENERAL);
    });
  }

  setLevel(level) {
    this.level = level;
    this.info('Log level changed', { level: Object.keys(LOG_LEVELS)[level] }, LOG_CONTEXTS.GENERAL);
  }

  shouldLog(level) {
    return level >= this.level;
  }

  formatTimestamp() {
    const now = new Date();
    return now.toISOString();
  }

  createLogEntry(level, message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    const entry = {
      timestamp: this.formatTimestamp(),
      level: Object.keys(LOG_LEVELS)[level],
      context,
      message,
      data: this.sanitizeData(data),
      url: window.location.href,
      userAgent: navigator.userAgent
    };

    // Add to in-memory logs
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift(); // Remove oldest log
    }

    // Persist to localStorage (debounced, WARN+ only)
    if (this.enableStorage && level >= LOG_LEVELS.WARN) {
      this.schedulePersist();
    }

    return entry;
  }

  sanitizeData(data) {
    // Clone and sanitize sensitive data
    try {
      const sanitized = JSON.parse(JSON.stringify(data));
      // Remove any sensitive fields
      if (sanitized.password) delete sanitized.password;
      if (sanitized.token) sanitized.token = '***';
      if (sanitized.apiKey) sanitized.apiKey = '***';
      return sanitized;
    } catch (e) {
      return { error: 'Could not sanitize data', original: String(data) };
    }
  }

  log(level, message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    if (!this.shouldLog(level)) return;

    const entry = this.createLogEntry(level, message, data, context);

    if (this.enableConsole) {
      const levelName = entry.level;
      const prefix = `[${entry.timestamp}] [${context}] [${levelName}]`;
      const style = this.getConsoleStyle(level);

      switch (level) {
        case LOG_LEVELS.TRACE:
        case LOG_LEVELS.DEBUG:
          console.debug(prefix, message, data);
          break;
        case LOG_LEVELS.INFO:
          console.info(prefix, message, data);
          break;
        case LOG_LEVELS.WARN:
          console.warn(prefix, message, data);
          break;
        case LOG_LEVELS.ERROR:
          console.error(prefix, message, data);
          if (data.error && data.error.stack) {
            console.error('Stack trace:', data.error.stack);
          }
          break;
      }
    }
  }

  getConsoleStyle(level) {
    const styles = {
      [LOG_LEVELS.TRACE]: 'color: #999',
      [LOG_LEVELS.DEBUG]: 'color: #0066cc',
      [LOG_LEVELS.INFO]: 'color: #00aa00',
      [LOG_LEVELS.WARN]: 'color: #ff8800',
      [LOG_LEVELS.ERROR]: 'color: #ff0000; font-weight: bold'
    };
    return styles[level] || '';
  }

  trace(message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    this.log(LOG_LEVELS.TRACE, message, data, context);
  }

  debug(message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    this.log(LOG_LEVELS.DEBUG, message, data, context);
  }

  info(message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    this.log(LOG_LEVELS.INFO, message, data, context);
  }

  warn(message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    this.log(LOG_LEVELS.WARN, message, data, context);
  }

  error(message, data = {}, context = LOG_CONTEXTS.GENERAL) {
    // Capture stack trace
    if (data.error instanceof Error) {
      data.error = {
        message: data.error.message,
        stack: data.error.stack,
        name: data.error.name
      };
    }
    this.log(LOG_LEVELS.ERROR, message, data, context);
  }

  // Context-specific logging methods
  get api() {
    return {
      trace: (msg, data) => this.trace(msg, data, LOG_CONTEXTS.API),
      debug: (msg, data) => this.debug(msg, data, LOG_CONTEXTS.API),
      info: (msg, data) => this.info(msg, data, LOG_CONTEXTS.API),
      warn: (msg, data) => this.warn(msg, data, LOG_CONTEXTS.API),
      error: (msg, data) => this.error(msg, data, LOG_CONTEXTS.API)
    };
  }

  get video() {
    return {
      trace: (msg, data) => this.trace(msg, data, LOG_CONTEXTS.VIDEO),
      debug: (msg, data) => this.debug(msg, data, LOG_CONTEXTS.VIDEO),
      info: (msg, data) => this.info(msg, data, LOG_CONTEXTS.VIDEO),
      warn: (msg, data) => this.warn(msg, data, LOG_CONTEXTS.VIDEO),
      error: (msg, data) => this.error(msg, data, LOG_CONTEXTS.VIDEO)
    };
  }

  get ui() {
    return {
      trace: (msg, data) => this.trace(msg, data, LOG_CONTEXTS.UI),
      debug: (msg, data) => this.debug(msg, data, LOG_CONTEXTS.UI),
      info: (msg, data) => this.info(msg, data, LOG_CONTEXTS.UI),
      warn: (msg, data) => this.warn(msg, data, LOG_CONTEXTS.UI),
      error: (msg, data) => this.error(msg, data, LOG_CONTEXTS.UI)
    };
  }

  get state() {
    return {
      trace: (msg, data) => this.trace(msg, data, LOG_CONTEXTS.STATE),
      debug: (msg, data) => this.debug(msg, data, LOG_CONTEXTS.STATE),
      info: (msg, data) => this.info(msg, data, LOG_CONTEXTS.STATE),
      warn: (msg, data) => this.warn(msg, data, LOG_CONTEXTS.STATE),
      error: (msg, data) => this.error(msg, data, LOG_CONTEXTS.STATE)
    };
  }

  get network() {
    return {
      trace: (msg, data) => this.trace(msg, data, LOG_CONTEXTS.NETWORK),
      debug: (msg, data) => this.debug(msg, data, LOG_CONTEXTS.NETWORK),
      info: (msg, data) => this.info(msg, data, LOG_CONTEXTS.NETWORK),
      warn: (msg, data) => this.warn(msg, data, LOG_CONTEXTS.NETWORK),
      error: (msg, data) => this.error(msg, data, LOG_CONTEXTS.NETWORK)
    };
  }

  // Performance tracking
  startTimer(label) {
    const startTime = performance.now();
    const startTimestamp = this.formatTimestamp();
    
    this.debug(`Timer started: ${label}`, { startTime }, LOG_CONTEXTS.GENERAL);

    return {
      end: (data = {}) => {
        const endTime = performance.now();
        const duration = endTime - startTime;
        this.info(`Timer ended: ${label}`, {
          duration: `${duration.toFixed(2)}ms`,
          startTime: startTimestamp,
          endTime: this.formatTimestamp(),
          ...data
        }, LOG_CONTEXTS.GENERAL);
        return duration;
      }
    };
  }

  // Network request logging wrapper
  async logRequest(url, options = {}, context = LOG_CONTEXTS.NETWORK) {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const timer = this.startTimer(`Request: ${url}`);

    this.debug(`→ ${options.method || 'GET'} ${url}`, {
      requestId,
      method: options.method || 'GET',
      headers: options.headers,
      body: options.body ? 'present' : 'none'
    }, context);

    try {
      const response = await fetch(url, options);
      const duration = timer.end();

      this.info(`← ${response.status} ${url}`, {
        requestId,
        status: response.status,
        statusText: response.statusText,
        duration: `${duration.toFixed(2)}ms`,
        headers: Object.fromEntries(response.headers.entries())
      }, context);

      return response;
    } catch (error) {
      timer.end();
      this.error(`✖ Request failed: ${url}`, {
        requestId,
        error: {
          message: error.message,
          stack: error.stack
        }
      }, context);
      throw error;
    }
  }

  // Log persistence
  schedulePersist() {
    this.persistDirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushLogs();
    }, this.persistDebounceMs);
  }

  flushLogs() {
    if (!this.persistDirty) return;
    this.persistDirty = false;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistLogs();
  }

  persistLogs() {
    try {
      const warnLevel = Object.keys(LOG_LEVELS)[LOG_LEVELS.WARN];
      const errorLevel = Object.keys(LOG_LEVELS)[LOG_LEVELS.ERROR];
      const logsToStore = this.logs
        .filter((entry) => entry.level === warnLevel || entry.level === errorLevel)
        .slice(-this.maxStoredLogs)
        // url/userAgent are identical for every entry in a session; drop them
        // from storage to keep the payload small.
        .map(({ userAgent, url, ...rest }) => rest);
      localStorage.setItem(this.storageKey, JSON.stringify(logsToStore));
    } catch (e) {
      // localStorage might be full or unavailable
      console.warn('Could not persist logs to localStorage:', e);
    }
  }

  loadLogs() {
    try {
      const stored = localStorage.getItem(this.storageKey);
      if (stored) {
        this.logs = JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Could not load logs from localStorage:', e);
      this.logs = [];
    }
  }

  // Export logs
  exportLogs() {
    const blob = new Blob([JSON.stringify(this.logs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `iptv-logs-${new Date().toISOString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    
    this.info('Logs exported', { count: this.logs.length }, LOG_CONTEXTS.GENERAL);
  }

  // Get logs
  getLogs(filter = {}) {
    let filtered = [...this.logs];

    if (filter.level) {
      filtered = filtered.filter(log => log.level === filter.level);
    }

    if (filter.context) {
      filtered = filtered.filter(log => log.context === filter.context);
    }

    if (filter.search) {
      const search = filter.search.toLowerCase();
      filtered = filtered.filter(log => 
        log.message.toLowerCase().includes(search) ||
        JSON.stringify(log.data).toLowerCase().includes(search)
      );
    }

    return filtered;
  }

  // Clear logs
  clearLogs() {
    this.logs = [];
    localStorage.removeItem(this.storageKey);
    this.info('Logs cleared', {}, LOG_CONTEXTS.GENERAL);
  }

  // Get statistics
  getStats() {
    const stats = {
      total: this.logs.length,
      byLevel: {},
      byContext: {},
      errors: this.logs.filter(log => log.level === 'ERROR').length,
      warnings: this.logs.filter(log => log.level === 'WARN').length
    };

    this.logs.forEach(log => {
      stats.byLevel[log.level] = (stats.byLevel[log.level] || 0) + 1;
      stats.byContext[log.context] = (stats.byContext[log.context] || 0) + 1;
    });

    return stats;
  }
}

// Create singleton instance
const logger = new Logger();

// Expose to window for debugging
if (typeof window !== 'undefined') {
  window.iptvLogger = logger;
}

export { logger, LOG_LEVELS, LOG_CONTEXTS };
export default logger;

