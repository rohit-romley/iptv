/**
 * Comprehensive UI Testing Script
 * Explores all categories and subcategories, takes screenshots, and identifies issues
 */

import puppeteer from 'puppeteer';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const URL = 'http://localhost:5173/';
const SCREENSHOT_DIR = 'ui-screenshots';
const ISSUES = [];
const NAVIGATION_LOG = [];

// Ensure screenshot directory exists
try {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
} catch (e) {
  // Directory might already exist
}

function addIssue(type, severity, description, selector = null, screenshot = null, page = null) {
  ISSUES.push({
    type,
    severity,
    description,
    selector,
    screenshot,
    page,
    timestamp: new Date().toISOString()
  });
}

function logNavigation(action, details = {}) {
  NAVIGATION_LOG.push({
    action,
    details,
    timestamp: new Date().toISOString()
  });
}

async function takeScreenshot(page, name, fullPage = false) {
  const filename = `${SCREENSHOT_DIR}/${name}.png`;
  await page.screenshot({ 
    path: filename,
    fullPage 
  });
  return filename;
}

async function waitForContent(page, timeout = 10000) {
  try {
    // Wait for app initialization
    await page.waitForFunction(() => {
      return typeof window.iptvApp !== 'undefined';
    }, { timeout });
    
    // Wait for content to load
    await page.waitForFunction(() => {
      const contentRows = document.querySelector('#content-rows');
      return contentRows && contentRows.children.length > 0;
    }, { timeout }).catch(() => {
      // Content might not load immediately, continue anyway
    });
    
    // Additional wait for animations/transitions
    await new Promise(resolve => setTimeout(resolve, 2000));
  } catch (e) {
    console.log(`⚠️  Content wait timeout: ${e.message}`);
  }
}

async function checkPageIssues(page, pageName) {
  console.log(`\n🔍 Checking issues on: ${pageName}`);
  
  // Check for console errors
  const consoleErrors = await page.evaluate(() => {
    return window.__consoleErrors || [];
  });
  
  consoleErrors.forEach(error => {
    addIssue('console-error', 'high', `Console error: ${error}`, null, null, pageName);
  });
  
  // Check for missing critical elements
  const missingElements = await page.evaluate(() => {
    const issues = [];
    const criticalSelectors = [
      '#top-nav',
      '#sidebar',
      '#content-rows',
      '.main'
    ];
    
    criticalSelectors.forEach(selector => {
      const element = document.querySelector(selector);
      if (!element) {
        issues.push(`Missing element: ${selector}`);
      }
    });
    
    return issues;
  });
  
  missingElements.forEach(issue => {
    addIssue('missing-element', 'critical', issue, null, null, pageName);
  });
  
  // Check for layout issues
  const layoutIssues = await page.evaluate(() => {
    const issues = [];
    
    // Check for horizontal scroll
    if (document.documentElement.scrollWidth > window.innerWidth + 10) {
      issues.push(`Horizontal scroll detected: ${document.documentElement.scrollWidth}px > ${window.innerWidth}px`);
    }
    
    // Check for empty content rows
    const contentRows = document.querySelector('#content-rows');
    if (contentRows) {
      const visibleRows = Array.from(contentRows.children).filter(child => {
        const style = window.getComputedStyle(child);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (visibleRows.length === 0 && contentRows.children.length > 0) {
        issues.push('Content rows has children but none are visible');
      }
    }
    
    // Check for broken images
    const images = document.querySelectorAll('img');
    let brokenCount = 0;
    images.forEach(img => {
      if (img.complete && img.naturalWidth === 0 && img.src && !img.src.includes('data:')) {
        brokenCount++;
      }
    });
    if (brokenCount > 0) {
      issues.push(`${brokenCount} broken image(s) detected`);
    }
    
    return issues;
  });
  
  layoutIssues.forEach(issue => {
    addIssue('layout', 'medium', issue, null, null, pageName);
  });
  
  // Check for accessibility issues
  const a11yIssues = await page.evaluate(() => {
    const issues = [];
    
    // Check for images without alt text
    const images = document.querySelectorAll('img:not([alt])');
    if (images.length > 0) {
      issues.push(`${images.length} image(s) without alt text`);
    }
    
    // Check for buttons without accessible labels
    const buttons = document.querySelectorAll('button');
    let unlabeledButtons = 0;
    buttons.forEach(btn => {
      if (!btn.textContent.trim() && !btn.getAttribute('aria-label') && !btn.getAttribute('title')) {
        unlabeledButtons++;
      }
    });
    if (unlabeledButtons > 0) {
      issues.push(`${unlabeledButtons} button(s) without accessible label`);
    }
    
    return issues;
  });
  
  a11yIssues.forEach(issue => {
    addIssue('accessibility', 'medium', issue, null, null, pageName);
  });
  
  return ISSUES.filter(i => i.page === pageName);
}

async function exploreCategories(page) {
  console.log('\n📁 Exploring categories...');
  
  // Wait for sidebar to be available
  await page.waitForSelector('#sidebar', { timeout: 5000 }).catch(() => {
    console.log('⚠️  Sidebar not found, trying to open it');
  });
  
  // Try to open sidebar if it's not visible
  const sidebarVisible = await page.evaluate(() => {
    const sidebar = document.querySelector('#sidebar');
    if (!sidebar) return false;
    const style = window.getComputedStyle(sidebar);
    return style.display !== 'none' && style.visibility !== 'visible';
  });
  
  if (!sidebarVisible) {
    console.log('📂 Opening sidebar...');
    const menuToggle = await page.$('#menu-toggle-btn');
    if (menuToggle) {
      await menuToggle.click();
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  
  // Get all category items
  const categories = await page.evaluate(() => {
    const items = document.querySelectorAll('.channel-item[data-category-id]');
    return Array.from(items).map(item => ({
      id: item.dataset.categoryId,
      title: item.querySelector('.channel-name')?.textContent || 'Unknown',
      element: null // Can't serialize DOM elements
    }));
  });
  
  console.log(`Found ${categories.length} categories`);
  
  // Explore each category
  for (let i = 0; i < categories.length; i++) {
    const category = categories[i];
    console.log(`\n📂 Exploring category: ${category.title} (${i + 1}/${categories.length})`);
    
    logNavigation('category-click', { category: category.title, id: category.id });
    
    // Click on the category
    await page.evaluate((categoryId) => {
      const item = document.querySelector(`.channel-item[data-category-id="${categoryId}"]`);
      if (item) {
        item.click();
      }
    }, category.id);
    
    // Wait for content to load
    await waitForContent(page, 15000);
    
    // Take screenshot
    const screenshot = await takeScreenshot(page, `category-${category.id}-${category.title.replace(/[^a-z0-9]/gi, '_')}`, true);
    
    // Check for issues
    await checkPageIssues(page, `Category: ${category.title}`);
    
    // Check if we're in a subcategory view (movies list)
    const isMoviesView = await page.evaluate(() => {
      return document.querySelector('.content-row') !== null;
    });
    
    if (isMoviesView) {
      console.log('  📽️  Found movies view, exploring...');
      
      // Get all movie items
      const movies = await page.evaluate(() => {
        const items = document.querySelectorAll('.content-item, .movie-card, [data-movie-id], [data-content-id]');
        return Array.from(items).slice(0, 10).map((item, idx) => ({
          id: item.dataset.movieId || item.dataset.contentId || idx,
          title: item.querySelector('.movie-title, .content-title, h3, h4')?.textContent || 'Unknown',
          element: null
        }));
      });
      
      console.log(`  Found ${movies.length} movies to explore`);
      
      // Explore first few movies (to check detail views)
      for (let j = 0; j < Math.min(3, movies.length); j++) {
        const movie = movies[j];
        console.log(`    🎬 Clicking movie: ${movie.title}`);
        
        logNavigation('movie-click', { movie: movie.title, id: movie.id, category: category.title });
        
        // Click on movie
        await page.evaluate((movieId, index) => {
          const items = document.querySelectorAll('.content-item, .movie-card, [data-movie-id], [data-content-id]');
          if (items[index]) {
            items[index].click();
          }
        }, movie.id, j);
        
        await waitForContent(page, 10000);
        
        // Take screenshot
        await takeScreenshot(page, `movie-${category.id}-${j}-${movie.title.replace(/[^a-z0-9]/gi, '_')}`, true);
        
        // Check for issues
        await checkPageIssues(page, `Movie: ${movie.title} (Category: ${category.title})`);
        
        // Check if it's a series (has seasons/episodes)
        const isSeries = await page.evaluate(() => {
          return document.querySelector('.seasons-list, .episodes-list, [data-season-id]') !== null;
        });
        
        if (isSeries) {
          console.log('      📺 Found series, exploring seasons...');
          
          // Get seasons
          const seasons = await page.evaluate(() => {
            const items = document.querySelectorAll('.season-item, [data-season-id]');
            return Array.from(items).slice(0, 3).map((item, idx) => ({
              id: item.dataset.seasonId || idx,
              title: item.textContent || `Season ${idx + 1}`,
              element: null
            }));
          });
          
          console.log(`      Found ${seasons.length} seasons`);
          
          // Explore first season
          if (seasons.length > 0) {
            const season = seasons[0];
            console.log(`        📚 Clicking season: ${season.title}`);
            
            logNavigation('season-click', { season: season.title, movie: movie.title });
            
            await page.evaluate((index) => {
              const items = document.querySelectorAll('.season-item, [data-season-id]');
              if (items[index]) {
                items[index].click();
              }
            }, 0);
            
            await waitForContent(page, 10000);
            
            // Take screenshot
            await takeScreenshot(page, `season-${category.id}-${j}-${season.title.replace(/[^a-z0-9]/gi, '_')}`, true);
            
            // Check for issues
            await checkPageIssues(page, `Season: ${season.title} (Movie: ${movie.title})`);
            
            // Go back to movie view
            const backButton = await page.$('.back-button, [data-back], button[aria-label*="back" i]');
            if (backButton) {
              await backButton.click();
              await waitForContent(page, 5000);
            }
          }
        }
        
        // Go back to movies list
        const backButton = await page.$('.back-button, [data-back], button[aria-label*="back" i]');
        if (backButton) {
          await backButton.click();
          await waitForContent(page, 5000);
        } else {
          // Try ESC key or browser back
          await page.keyboard.press('Escape');
          await waitForContent(page, 5000);
        }
      }
    }
    
    // Go back to categories
    const backButton = await page.$('.back-button, [data-back], button[aria-label*="back" i]');
    if (backButton) {
      await backButton.click();
      await waitForContent(page, 5000);
    } else {
      // Try to click sidebar again or use browser navigation
      await page.evaluate(() => {
        const item = document.querySelector('.channel-item[data-category-id]');
        if (item) {
          // Just refresh the sidebar view
          window.location.reload();
        }
      });
      await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
      await waitForContent(page);
    }
  }
}

async function exploreTabs(page) {
  console.log('\n📑 Exploring tabs...');
  
  // Get all tabs
  const tabs = await page.evaluate(() => {
    const tabElements = document.querySelectorAll('.top-nav-tab, [data-tab]');
    return Array.from(tabElements).map(tab => ({
      id: tab.dataset.tab || tab.id || tab.textContent.trim(),
      title: tab.textContent.trim(),
      element: null
    }));
  });
  
  console.log(`Found ${tabs.length} tabs`);
  
  for (const tab of tabs) {
    console.log(`\n📄 Clicking tab: ${tab.title}`);
    
    logNavigation('tab-click', { tab: tab.title, id: tab.id });
    
    // Click tab
    await page.evaluate((tabId) => {
      const tabs = document.querySelectorAll('.top-nav-tab, [data-tab]');
      for (const t of tabs) {
        if ((t.dataset.tab || t.id || t.textContent.trim()) === tabId) {
          t.click();
          break;
        }
      }
    }, tab.id);
    
    await waitForContent(page, 10000);
    
    // Take screenshot
    await takeScreenshot(page, `tab-${tab.id}-${tab.title.replace(/[^a-z0-9]/gi, '_')}`, true);
    
    // Check for issues
    await checkPageIssues(page, `Tab: ${tab.title}`);
    
    // If this tab has categories, explore them
    if (tab.id === 'vod' || tab.title.toLowerCase().includes('vod') || tab.title.toLowerCase().includes('movie')) {
      await exploreCategories(page);
    }
  }
}

async function runComprehensiveTest() {
  console.log('🚀 Starting comprehensive UI test...\n');
  console.log(`Target URL: ${URL}`);
  console.log(`Screenshot directory: ${SCREENSHOT_DIR}\n`);
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });
  
  try {
    const page = await browser.newPage();
    
    // Set viewport
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Capture console errors
    const consoleErrors = [];
    page.on('console', msg => {
      const type = msg.type();
      if (type === 'error') {
        const text = msg.text();
        consoleErrors.push(text);
        console.log(`❌ Console error: ${text}`);
      }
    });
    
    // Store console errors globally
    await page.evaluate(() => {
      window.__consoleErrors = [];
      const originalError = console.error;
      console.error = function(...args) {
        window.__consoleErrors.push(args.join(' '));
        originalError.apply(console, args);
      };
    });
    
    // Listen for page errors
    page.on('pageerror', error => {
      addIssue('page-error', 'critical', `Page error: ${error.message}`, null, null, 'global');
      console.log(`❌ Page error: ${error.message}`);
    });
    
    // Listen for failed requests
    page.on('requestfailed', request => {
      const url = request.url();
      if (!url.includes('data:') && !url.includes('blob:') && !url.includes('chrome-extension:')) {
        addIssue('failed-request', 'medium', `Failed to load: ${url}`, null, null, 'global');
        console.log(`⚠️  Failed request: ${url}`);
      }
    });
    
    console.log(`📄 Navigating to ${URL}...`);
    await page.goto(URL, { 
      waitUntil: 'networkidle2',
      timeout: 30000 
    });
    
    // Wait for initial content
    await waitForContent(page);
    
    // Take initial screenshot
    await takeScreenshot(page, '00-initial-load', true);
    
    // Check initial page issues
    await checkPageIssues(page, 'Initial Load');
    
    // Explore tabs
    await exploreTabs(page);
    
    // Test search functionality
    console.log('\n🔍 Testing search...');
    const searchToggle = await page.$('#search-toggle-btn');
    if (searchToggle) {
      await searchToggle.click();
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const searchInput = await page.$('#search-input, input[type="search"], input[placeholder*="search" i]');
      if (searchInput) {
        await searchInput.type('test');
        await new Promise(resolve => setTimeout(resolve, 2000));
        
        await takeScreenshot(page, 'search-test', true);
        await checkPageIssues(page, 'Search');
      }
    }
    
    // Generate final report
    console.log('\n📊 Generating report...\n');
    console.log('='.repeat(60));
    
    const issuesBySeverity = {
      critical: ISSUES.filter(i => i.severity === 'critical'),
      high: ISSUES.filter(i => i.severity === 'high'),
      medium: ISSUES.filter(i => i.severity === 'medium'),
      low: ISSUES.filter(i => i.severity === 'low')
    };
    
    const issuesByType = {};
    ISSUES.forEach(issue => {
      if (!issuesByType[issue.type]) {
        issuesByType[issue.type] = [];
      }
      issuesByType[issue.type].push(issue);
    });
    
    console.log(`\nTotal Issues Found: ${ISSUES.length}`);
    console.log(`  Critical: ${issuesBySeverity.critical.length}`);
    console.log(`  High: ${issuesBySeverity.high.length}`);
    console.log(`  Medium: ${issuesBySeverity.medium.length}`);
    console.log(`  Low: ${issuesBySeverity.low.length}`);
    
    if (ISSUES.length > 0) {
      console.log('\n📋 Issues by Type:\n');
      Object.keys(issuesByType).forEach(type => {
        console.log(`  ${type}: ${issuesByType[type].length}`);
      });
      
      console.log('\n📋 Detailed Issues:\n');
      
      ['critical', 'high', 'medium', 'low'].forEach(severity => {
        if (issuesBySeverity[severity].length > 0) {
          console.log(`\n${severity.toUpperCase()} SEVERITY:`);
          issuesBySeverity[severity].forEach((issue, index) => {
            console.log(`  ${index + 1}. [${issue.type}] ${issue.description}`);
            if (issue.page) {
              console.log(`     Page: ${issue.page}`);
            }
            if (issue.selector) {
              console.log(`     Selector: ${issue.selector}`);
            }
          });
        }
      });
    } else {
      console.log('\n✅ No issues found!');
    }
    
    console.log('\n' + '='.repeat(60));
    
    // Save report
    const report = {
      timestamp: new Date().toISOString(),
      url: URL,
      totalIssues: ISSUES.length,
      issuesBySeverity,
      issuesByType,
      allIssues: ISSUES,
      navigationLog: NAVIGATION_LOG
    };
    
    writeFileSync('ui-test-report.json', JSON.stringify(report, null, 2));
    console.log('\n💾 Report saved to ui-test-report.json');
    console.log(`📸 Screenshots saved to ${SCREENSHOT_DIR}/`);
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    addIssue('test-error', 'critical', `Test script error: ${error.message}`, null, null, 'global');
  } finally {
    await browser.close();
  }
  
  return ISSUES;
}

// Run test
runComprehensiveTest().then(issues => {
  console.log(`\n✅ Test completed. Found ${issues.length} issues.`);
  process.exit(issues.filter(i => i.severity === 'critical' || i.severity === 'high').length > 0 ? 1 : 0);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

