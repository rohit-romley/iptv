/**
 * Focused UI Testing Script
 * Quickly identifies common UI issues without exploring all categories
 */

import puppeteer from 'puppeteer';
import { writeFileSync, mkdirSync } from 'fs';

const URL = 'http://localhost:5173/';
const SCREENSHOT_DIR = 'ui-screenshots-focused';
const ISSUES = [];

try {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
} catch (e) {}

function addIssue(type, severity, description, selector = null, page = null) {
  ISSUES.push({
    type,
    severity,
    description,
    selector,
    page,
    timestamp: new Date().toISOString()
  });
}

async function takeScreenshot(page, name, fullPage = false) {
  const filename = `${SCREENSHOT_DIR}/${name}.png`;
  await page.screenshot({ path: filename, fullPage });
  return filename;
}

async function waitForApp(page, timeout = 15000) {
  try {
    await page.waitForFunction(() => {
      return typeof window.iptvApp !== 'undefined';
    }, { timeout });
    await new Promise(resolve => setTimeout(resolve, 3000));
  } catch (e) {
    console.log(`⚠️  App wait timeout: ${e.message}`);
  }
}

async function checkAccessibility(page, pageName) {
  const a11yIssues = await page.evaluate(() => {
    const issues = [];
    
    // Check for images without alt
    const images = document.querySelectorAll('img:not([alt])');
    if (images.length > 0) {
      issues.push(`${images.length} image(s) without alt text`);
    }
    
    // Check for buttons without accessible labels
    const buttons = document.querySelectorAll('button');
    let unlabeled = 0;
    buttons.forEach(btn => {
      const hasText = btn.textContent.trim().length > 0;
      const hasAria = btn.getAttribute('aria-label') || btn.getAttribute('title');
      if (!hasText && !hasAria) {
        unlabeled++;
      }
    });
    if (unlabeled > 0) {
      issues.push(`${unlabeled} button(s) without accessible label`);
    }
    
    return issues;
  });
  
  a11yIssues.forEach(issue => {
    addIssue('accessibility', 'medium', issue, null, pageName);
  });
}

async function checkLayout(page, pageName) {
  const layoutIssues = await page.evaluate(() => {
    const issues = [];
    
    // Check for horizontal scroll
    const scrollWidth = document.documentElement.scrollWidth;
    const clientWidth = window.innerWidth;
    if (scrollWidth > clientWidth + 10) {
      issues.push(`Horizontal scroll: ${scrollWidth}px > ${clientWidth}px (${scrollWidth - clientWidth}px overflow)`);
    }
    
    // Check for empty content areas
    const contentRows = document.querySelector('#content-rows');
    if (contentRows) {
      const visibleChildren = Array.from(contentRows.children).filter(child => {
        const style = window.getComputedStyle(child);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (visibleChildren.length === 0 && contentRows.children.length > 0) {
        issues.push('Content rows has children but none are visible');
      }
    }
    
    // Check for broken images
    const images = document.querySelectorAll('img');
    let broken = 0;
    images.forEach(img => {
      if (img.complete && img.naturalWidth === 0 && img.src && !img.src.includes('data:')) {
        broken++;
      }
    });
    if (broken > 0) {
      issues.push(`${broken} broken image(s)`);
    }
    
    return issues;
  });
  
  layoutIssues.forEach(issue => {
    addIssue('layout', 'medium', issue, null, pageName);
  });
}

async function checkConsoleErrors(page) {
  const errors = await page.evaluate(() => {
    return window.__consoleErrors || [];
  });
  
  errors.forEach(error => {
    // Filter out expected errors (404s for ratings, etc.)
    if (!error.includes('404') && !error.includes('rating') && !error.includes('Failed to fetch')) {
      addIssue('console-error', 'high', `Console error: ${error}`, null, 'global');
    }
  });
}

async function exploreCategory(page, categoryId, categoryTitle) {
  console.log(`\n📂 Testing category: ${categoryTitle}`);
  
  // Click category
  await page.evaluate((id) => {
    const item = document.querySelector(`.channel-item[data-category-id="${id}"]`);
    if (item) item.click();
  }, categoryId);
  
  await waitForApp(page, 10000);
  await takeScreenshot(page, `category-${categoryId}`, true);
  
  await checkAccessibility(page, `Category: ${categoryTitle}`);
  await checkLayout(page, `Category: ${categoryTitle}`);
  
  // Try clicking a movie if available
  const hasMovies = await page.evaluate(() => {
    return document.querySelector('.content-card[data-id]') !== null;
  });
  
  if (hasMovies) {
    console.log('  🎬 Testing movie click...');
    await page.evaluate(() => {
      const card = document.querySelector('.content-card[data-id]');
      if (card) card.click();
    });
    
    await waitForApp(page, 8000);
    await takeScreenshot(page, `category-${categoryId}-movie-detail`, true);
    
    await checkAccessibility(page, `Movie Detail: ${categoryTitle}`);
    await checkLayout(page, `Movie Detail: ${categoryTitle}`);
    
    // Go back
    const backBtn = await page.$('.back-button, [data-back]');
    if (backBtn) {
      await backBtn.click();
      await waitForApp(page, 3000);
    }
  }
}

async function runFocusedTest() {
  console.log('🚀 Starting focused UI test...\n');
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Capture console errors
    await page.evaluate(() => {
      window.__consoleErrors = [];
      const originalError = console.error;
      console.error = function(...args) {
        window.__consoleErrors.push(args.join(' '));
        originalError.apply(console, args);
      };
    });
    
    page.on('pageerror', error => {
      addIssue('page-error', 'critical', `Page error: ${error.message}`, null, 'global');
    });
    
    console.log(`📄 Loading ${URL}...`);
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await waitForApp(page);
    
    await takeScreenshot(page, '00-initial', true);
    await checkAccessibility(page, 'Initial Load');
    await checkLayout(page, 'Initial Load');
    await checkConsoleErrors(page);
    
    // Test tabs
    console.log('\n📑 Testing tabs...');
    const tabs = await page.evaluate(() => {
      const tabElements = document.querySelectorAll('.top-nav-tab, [data-tab]');
      return Array.from(tabElements).slice(0, 3).map(tab => ({
        id: tab.dataset.tab || tab.id || tab.textContent.trim(),
        title: tab.textContent.trim()
      }));
    });
    
    for (const tab of tabs) {
      console.log(`  📄 Testing tab: ${tab.title}`);
      await page.evaluate((tabId) => {
        const tabs = document.querySelectorAll('.top-nav-tab, [data-tab]');
        for (const t of tabs) {
          if ((t.dataset.tab || t.id || t.textContent.trim()) === tabId) {
            t.click();
            break;
          }
        }
      }, tab.id);
      
      await waitForApp(page, 8000);
      await takeScreenshot(page, `tab-${tab.id}`, true);
      await checkAccessibility(page, `Tab: ${tab.title}`);
      await checkLayout(page, `Tab: ${tab.title}`);
    }
    
    // Test VOD tab and explore a few categories
    console.log('\n📁 Testing VOD categories...');
    const vodTabClicked = await page.evaluate(() => {
      const tabs = document.querySelectorAll('.tab-btn[data-tab], button[data-tab]');
      for (const tab of tabs) {
        if (tab.dataset.tab === 'vod') {
          tab.click();
          return true;
        }
      }
      return false;
    });
    
    if (vodTabClicked) {
      await waitForApp(page, 8000);
      
      // Open sidebar
      await page.evaluate(() => {
        const menuBtn = document.querySelector('#menu-toggle-btn');
        if (menuBtn) menuBtn.click();
      });
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      // Get categories
      const categories = await page.evaluate(() => {
        const items = document.querySelectorAll('.channel-item[data-category-id]');
        return Array.from(items).slice(0, 5).map(item => ({
          id: item.dataset.categoryId,
          title: item.querySelector('.channel-name')?.textContent || 'Unknown'
        }));
      });
      
      console.log(`Found ${categories.length} categories to test`);
      
      for (const cat of categories) {
        await exploreCategory(page, cat.id, cat.title);
      }
    }
    
    // Test search
    console.log('\n🔍 Testing search...');
    const searchBtn = await page.$('#search-toggle-btn');
    if (searchBtn) {
      await searchBtn.click();
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const searchInput = await page.$('#search-input, #search-overlay-input');
      if (searchInput) {
        await searchInput.type('test');
        await new Promise(resolve => setTimeout(resolve, 2000));
        await takeScreenshot(page, 'search-test', true);
        await checkAccessibility(page, 'Search');
        await checkLayout(page, 'Search');
      }
    }
    
    // Generate report
    console.log('\n📊 Test Results:\n');
    console.log('='.repeat(60));
    
    const bySeverity = {
      critical: ISSUES.filter(i => i.severity === 'critical'),
      high: ISSUES.filter(i => i.severity === 'high'),
      medium: ISSUES.filter(i => i.severity === 'medium'),
      low: ISSUES.filter(i => i.severity === 'low')
    };
    
    console.log(`Total Issues: ${ISSUES.length}`);
    console.log(`  Critical: ${bySeverity.critical.length}`);
    console.log(`  High: ${bySeverity.high.length}`);
    console.log(`  Medium: ${bySeverity.medium.length}`);
    console.log(`  Low: ${bySeverity.low.length}`);
    
    if (ISSUES.length > 0) {
      console.log('\n📋 Issues:\n');
      ['critical', 'high', 'medium', 'low'].forEach(severity => {
        if (bySeverity[severity].length > 0) {
          console.log(`\n${severity.toUpperCase()}:`);
          bySeverity[severity].forEach((issue, idx) => {
            console.log(`  ${idx + 1}. [${issue.type}] ${issue.description}`);
            if (issue.page) console.log(`     Page: ${issue.page}`);
          });
        }
      });
    } else {
      console.log('\n✅ No issues found!');
    }
    
    console.log('\n' + '='.repeat(60));
    
    const report = {
      timestamp: new Date().toISOString(),
      url: URL,
      totalIssues: ISSUES.length,
      issuesBySeverity: bySeverity,
      allIssues: ISSUES
    };
    
    writeFileSync('ui-test-focused-report.json', JSON.stringify(report, null, 2));
    console.log('\n💾 Report saved to ui-test-focused-report.json');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    addIssue('test-error', 'critical', `Test error: ${error.message}`, null, 'global');
  } finally {
    await browser.close();
  }
  
  return ISSUES;
}

runFocusedTest().then(issues => {
  console.log(`\n✅ Test completed. Found ${issues.length} issues.`);
  process.exit(issues.filter(i => i.severity === 'critical' || i.severity === 'high').length > 0 ? 1 : 0);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

