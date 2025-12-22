/**
 * DOM Utility Functions
 * Helper functions for DOM manipulation and HTML handling
 */

import { logger } from './logger.js';

// Escape HTML to prevent XSS
export function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Create element with properties
export function createElement(tag, props = {}, children = []) {
  const element = document.createElement(tag);
  
  // Set properties
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') {
      element.className = value;
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        element.dataset[dataKey] = dataValue;
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      const eventName = key.substring(2).toLowerCase();
      element.addEventListener(eventName, value);
    } else {
      element[key] = value;
    }
  }
  
  // Add children
  for (const child of children) {
    if (typeof child === 'string') {
      element.appendChild(document.createTextNode(child));
    } else if (child instanceof HTMLElement) {
      element.appendChild(child);
    }
  }
  
  return element;
}

// Query selector with error handling
export function qs(selector, parent = document) {
  try {
    return parent.querySelector(selector);
  } catch (error) {
    logger.error('querySelector failed', {
      selector,
      error: error.message
    }, 'GENERAL');
    return null;
  }
}

// Query selector all with error handling
export function qsa(selector, parent = document) {
  try {
    return Array.from(parent.querySelectorAll(selector));
  } catch (error) {
    logger.error('querySelectorAll failed', {
      selector,
      error: error.message
    }, 'GENERAL');
    return [];
  }
}

// Add class with logging
export function addClass(element, className) {
  if (!element) return;
  element.classList.add(className);
  logger.trace('Class added', { className }, 'UI');
}

// Remove class with logging
export function removeClass(element, className) {
  if (!element) return;
  element.classList.remove(className);
  logger.trace('Class removed', { className }, 'UI');
}

// Toggle class with logging
export function toggleClass(element, className, force) {
  if (!element) return;
  const result = element.classList.toggle(className, force);
  logger.trace('Class toggled', { className, added: result }, 'UI');
  return result;
}

// Copy to clipboard
export function copyToClipboard(text) {
  logger.debug('Copying to clipboard', { textLength: text.length }, 'UI');
  
  return navigator.clipboard.writeText(text)
    .then(() => {
      logger.info('Copied to clipboard', { textLength: text.length }, 'UI');
      return true;
    })
    .catch(err => {
      // Fallback for older browsers
      logger.warn('Clipboard API failed, using fallback', { error: err.message }, 'UI');
      
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      
      try {
        const successful = document.execCommand('copy');
        document.body.removeChild(textarea);
        
        if (successful) {
          logger.info('Copied to clipboard (fallback)', { textLength: text.length }, 'UI');
          return true;
        } else {
          logger.error('Clipboard copy failed', {}, 'UI');
          return false;
        }
      } catch (error) {
        document.body.removeChild(textarea);
        logger.error('Clipboard fallback failed', { error: error.message }, 'UI');
        return false;
      }
    });
}

// Wait for element to exist
export function waitForElement(selector, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const element = qs(selector);
    if (element) {
      resolve(element);
      return;
    }

    const observer = new MutationObserver(() => {
      const element = qs(selector);
      if (element) {
        observer.disconnect();
        clearTimeout(timeoutId);
        resolve(element);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    const timeoutId = setTimeout(() => {
      observer.disconnect();
      reject(new Error(`Element ${selector} not found within ${timeout}ms`));
    }, timeout);
  });
}

// Debounce function
export function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// Throttle function
export function throttle(func, limit) {
  let inThrottle;
  return function executedFunction(...args) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => inThrottle = false, limit);
    }
  };
}

// Smooth scroll to element
export function smoothScrollTo(element, options = {}) {
  if (!element) return;
  
  logger.debug('Smooth scrolling to element', { options }, 'UI');
  
  element.scrollIntoView({
    behavior: 'smooth',
    block: 'center',
    ...options
  });
}

// Check if element is in viewport
export function isInViewport(element) {
  const rect = element.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
    rect.right <= (window.innerWidth || document.documentElement.clientWidth)
  );
}

export default {
  escapeHtml,
  createElement,
  qs,
  qsa,
  addClass,
  removeClass,
  toggleClass,
  copyToClipboard,
  waitForElement,
  debounce,
  throttle,
  smoothScrollTo,
  isInViewport
};

