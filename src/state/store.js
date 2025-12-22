/**
 * Centralized State Management
 * Observable state pattern with logging
 */

import { logger } from '../utils/logger.js';

class Store {
  constructor(initialState = {}) {
    this.state = { ...initialState };
    this.listeners = new Map();
    this.history = [];
    this.maxHistory = 50;
    
    logger.state.info('Store initialized', { initialState });
  }

  getState() {
    return { ...this.state };
  }

  setState(updates, context = 'unknown') {
    const previousState = { ...this.state };
    const changedKeys = [];

    // Apply updates
    for (const [key, value] of Object.entries(updates)) {
      if (this.state[key] !== value) {
        changedKeys.push(key);
        this.state[key] = value;
      }
    }

    if (changedKeys.length === 0) {
      logger.state.trace('setState called but no changes', { context }, 'STATE');
      return;
    }

    // Log state change
    logger.state.debug('State updated', {
      context,
      changedKeys,
      updates,
      previousValues: Object.fromEntries(
        changedKeys.map(key => [key, previousState[key]])
      )
    });

    // Add to history
    this.history.push({
      timestamp: Date.now(),
      context,
      changes: updates,
      previousState: Object.fromEntries(
        changedKeys.map(key => [key, previousState[key]])
      )
    });

    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    // Notify listeners
    this.notifyListeners(changedKeys, updates);
  }

  subscribe(keys, callback) {
    const id = `listener_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const keysArray = Array.isArray(keys) ? keys : [keys];
    
    this.listeners.set(id, {
      keys: keysArray,
      callback
    });

    logger.state.debug('Listener subscribed', {
      id,
      keys: keysArray
    });

    // Return unsubscribe function
    return () => {
      this.listeners.delete(id);
      logger.state.debug('Listener unsubscribed', { id });
    };
  }

  notifyListeners(changedKeys, updates) {
    let notified = 0;

    for (const [id, listener] of this.listeners.entries()) {
      // Check if any of the changed keys match the listener's interest
      const shouldNotify = listener.keys.some(key => changedKeys.includes(key));

      if (shouldNotify) {
        try {
          listener.callback(updates, this.state);
          notified++;
        } catch (error) {
          logger.state.error('Listener callback error', {
            id,
            error: {
              message: error.message,
              stack: error.stack
            }
          });
        }
      }
    }

    if (notified > 0) {
      logger.state.trace('Listeners notified', {
        changedKeys,
        notified,
        total: this.listeners.size
      });
    }
  }

  getHistory(limit = 10) {
    return this.history.slice(-limit);
  }

  clearHistory() {
    this.history = [];
    logger.state.info('State history cleared');
  }

  reset() {
    const previousState = { ...this.state };
    this.state = {};
    this.listeners.clear();
    this.history = [];
    
    logger.state.warn('Store reset', { previousState });
  }
}

// Create singleton instance
const store = new Store({
  // Initialize with empty state
  channels: [],
  categories: [],
  vodCategories: [],
  vodMovies: [],
  currentChannel: null,
  currentVodCategory: null,
  currentTab: 'live',
  searchQuery: '',
  isHttps: window.location.protocol === 'https:'
});

export { Store, store };
export default store;

