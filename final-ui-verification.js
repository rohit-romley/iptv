/**
 * Final UI Verification Script
 * Explores multiple categories and subcategories, verifies navigation, and checks for issues
 */

import puppeteer from 'puppeteer';
import { writeFileSync, mkdirSync } from 'fs';

const URL = 'http://localhost:5173/';
const SCREENSHOT_DIR = 'ui-screenshots-final';
const ISSUES = [];
const VERIFIED_CATEGORIES = [];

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
    await new Promise(resolve => setTimeout(resolve, 2000));
  } catch (e) {
    console.log(`⚠️  App wait: ${e.message}`);
  }
}

async function checkPageHealth(page, pageName) {
  // Check accessibility
  const a11yIssues = await page.evaluate(() => {
    const issues = [];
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
      issues.push(`accessibility: ${unlabeled} unlabeled buttons`);
    }
    return issues;
  });
  
  // Check layout
  const layoutIssues = await page.evaluate(() => {
    const issues = [];
    const scrollWidth = document.documentElement.scrollWidth;
    const clientWidth = window.innerWidth;
    if (scrollWidth > clientWidth + 10) {
      issues.push(`layout: horizontal scroll ${scrollWidth - clientWidth}px`);
    }
    
    const contentRows = document.querySelector('#content-rows');
    if (contentRows && contentRows.children.length > 0) {
      const visible = Array.from(contentRows.children).filter(child => {
        const style = window.getComputedStyle(child);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (visible.length === 0) {
        issues.push('layout: content rows empty but has children');
      }
    }
    
    return issues;
  });
  
  [...a11yIssues, ...layoutIssues].forEach(issue => {
    const [type, ...descParts] = issue.split(':');
    addIssue(type, 'medium', descParts.join(':'), null, pageName);
  });
}

async function exploreCategory(page, categoryId, categoryTitle, index, total) {
  console.log(`\n[${index}/${total}] 📂 ${categoryTitle}`);
  
  try {
    // Click category
    const clicked = await page.evaluate((id) => {
      const item = document.querySelector(`.channel-item[data-category-id="${id}"]`);
      if (item) {
        item.click();
        return true;
      }
      return false;
    }, categoryId);
    
    if (!clicked) {
      console.log('  ⚠️  Category not clickable');
      return false;
    }
    
    await waitForApp(page, 10000);
    
    // Verify content loaded
    const hasContent = await page.evaluate(() => {
      const rows = document.querySelector('#content-rows');
      const grid = document.querySelector('.content-grid');
      return (rows && rows.children.length > 0) || (grid && grid.children.length > 0);
    });
    
    if (!hasContent) {
      console.log('  ⚠️  No content loaded');
      addIssue('content', 'high', `Category "${categoryTitle}" loaded but no content visible`, null, `Category: ${categoryTitle}`);
      return false;
    }
    
    await takeScreenshot(page, `cat-${index}-${categoryId}`, true);
    await checkPageHealth(page, `Category: ${categoryTitle}`);
    
    VERIFIED_CATEGORIES.push({ id: categoryId, title: categoryTitle, index });
    
    // Try clicking first movie if available
    const movieClicked = await page.evaluate(() => {
      const card = document.querySelector('.content-card[data-id]');
      if (card) {
        card.click();
        return true;
      }
      return false;
    });
    
    if (movieClicked) {
      await waitForApp(page, 8000);
      await takeScreenshot(page, `cat-${index}-${categoryId}-detail`, true);
      await checkPageHealth(page, `Movie Detail: ${categoryTitle}`);
      
      // Check if it's a series
      const isSeries = await page.evaluate(() => {
        return document.querySelector('.seasons-list, [data-season-id]') !== null;
      });
      
      if (isSeries) {
        console.log('    📺 Series detected, testing seasons...');
        await page.evaluate(() => {
          const seasonItem = document.querySelector('.season-item, [data-season-id]');
          if (seasonItem) seasonItem.click();
        });
        
        await waitForApp(page, 8000);
        await takeScreenshot(page, `cat-${index}-${categoryId}-season`, true);
        await checkPageHealth(page, `Season View: ${categoryTitle}`);
      }
      
      // Go back
      await page.evaluate(() => {
        const backBtn = document.querySelector('.back-button, [data-back]');
        if (backBtn) backBtn.click();
      });
      await waitForApp(page, 3000);
    }
    
    console.log('  ✅ Category verified');
    return true;
    
  } catch (error) {
    console.log(`  ❌ Error: ${error.message}`);
    addIssue('navigation', 'high', `Error exploring category "${categoryTitle}": ${error.message}`, null, `Category: ${categoryTitle}`);
    return false;
  }
}

async function runFinalVerification() {
  console.log('🚀 Final UI Verification\n');
  console.log(`Target: ${URL}\n`);
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Capture console errors (filter expected ones)
    await page.evaluate(() => {
      window.__consoleErrors = [];
      const originalError = console.error;
      console.error = function(...args) {
        const msg = args.join(' ');
        // Only track unexpected errors
        if (!msg.includes('404') && !msg.includes('rating') && !msg.includes('Failed to fetch')) {
          window.__consoleErrors.push(msg);
        }
        originalError.apply(console, args);
      };
    });
    
    page.on('pageerror', error => {
      addIssue('page-error', 'critical', `Page error: ${error.message}`, null, 'global');
    });
    
    console.log('📄 Loading page...');
    await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await waitForApp(page);
    
    await takeScreenshot(page, '00-initial', true);
    await checkPageHealth(page, 'Initial Load');
    
    // Test all tabs
    console.log('\n📑 Testing tabs...');
    const tabs = await page.evaluate(() => {
      const tabElements = document.querySelectorAll('.top-nav-tab, [data-tab]');
      return Array.from(tabElements).map(tab => ({
        id: tab.dataset.tab || tab.id || tab.textContent.trim(),
        title: tab.textContent.trim()
      }));
    });
    
    for (const tab of tabs) {
      console.log(`  Testing: ${tab.title}`);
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
      await checkPageHealth(page, `Tab: ${tab.title}`);
    }
    
    // Switch to VOD and explore categories
    console.log('\n📁 Exploring VOD categories...');
    await page.evaluate(() => {
      const vodTab = document.querySelector('.tab-btn[data-tab="vod"], button[data-tab="vod"]');
      if (vodTab) vodTab.click();
    });
    await waitForApp(page, 8000);
    
    // Open sidebar
    await page.evaluate(() => {
      const menuBtn = document.querySelector('#menu-toggle-btn');
      if (menuBtn) menuBtn.click();
    });
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Get all categories
    const allCategories = await page.evaluate(() => {
      const items = document.querySelectorAll('.channel-item[data-category-id]');
      return Array.from(items).map(item => ({
        id: item.dataset.categoryId,
        title: item.querySelector('.channel-name')?.textContent || 'Unknown'
      }));
    });
    
    console.log(`Found ${allCategories.length} total categories`);
    
    // Explore a representative sample (every 5th category + first 10)
    const categoriesToTest = [
      ...allCategories.slice(0, 10), // First 10
      ...allCategories.filter((_, i) => i % 5 === 0 && i >= 10) // Every 5th after that
    ];
    
    console.log(`Testing ${categoriesToTest.length} representative categories...\n`);
    
    let successCount = 0;
    for (let i = 0; i < categoriesToTest.length; i++) {
      const cat = categoriesToTest[i];
      const success = await exploreCategory(page, cat.id, cat.title, i + 1, categoriesToTest.length);
      if (success) successCount++;
      
      // Reopen sidebar if needed
      const sidebarOpen = await page.evaluate(() => {
        const sidebar = document.querySelector('#sidebar');
        return sidebar && sidebar.classList.contains('open');
      });
      
      if (!sidebarOpen) {
        await page.evaluate(() => {
          const menuBtn = document.querySelector('#menu-toggle-btn');
          if (menuBtn) menuBtn.click();
        });
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    
    // Test search
    console.log('\n🔍 Testing search...');
    await page.evaluate(() => {
      const searchBtn = document.querySelector('#search-toggle-btn');
      if (searchBtn) searchBtn.click();
    });
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const searchInput = await page.$('#search-input, #search-overlay-input');
    if (searchInput) {
      await searchInput.type('test');
      await new Promise(resolve => setTimeout(resolve, 2000));
      await takeScreenshot(page, 'search-test', true);
      await checkPageHealth(page, 'Search');
    }
    
    // Generate final report
    console.log('\n' + '='.repeat(60));
    console.log('📊 FINAL VERIFICATION REPORT');
    console.log('='.repeat(60));
    
    const bySeverity = {
      critical: ISSUES.filter(i => i.severity === 'critical'),
      high: ISSUES.filter(i => i.severity === 'high'),
      medium: ISSUES.filter(i => i.severity === 'medium'),
      low: ISSUES.filter(i => i.severity === 'low')
    };
    
    console.log(`\n✅ Categories Verified: ${successCount}/${categoriesToTest.length}`);
    console.log(`📋 Total Categories Available: ${allCategories.length}`);
    console.log(`\n📊 Issues Found: ${ISSUES.length}`);
    console.log(`  Critical: ${bySeverity.critical.length}`);
    console.log(`  High: ${bySeverity.high.length}`);
    console.log(`  Medium: ${bySeverity.medium.length}`);
    console.log(`  Low: ${bySeverity.low.length}`);
    
    if (ISSUES.length > 0) {
      console.log('\n📋 Issue Details:\n');
      ['critical', 'high', 'medium', 'low'].forEach(severity => {
        if (bySeverity[severity].length > 0) {
          console.log(`${severity.toUpperCase()}:`);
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
      totalCategories: allCategories.length,
      categoriesTested: categoriesToTest.length,
      categoriesVerified: successCount,
      verifiedCategories: VERIFIED_CATEGORIES,
      totalIssues: ISSUES.length,
      issuesBySeverity: bySeverity,
      allIssues: ISSUES
    };
    
    writeFileSync('ui-test-final-report.json', JSON.stringify(report, null, 2));
    console.log('\n💾 Report saved to ui-test-final-report.json');
    console.log(`📸 Screenshots saved to ${SCREENSHOT_DIR}/`);
    
  } catch (error) {
    console.error('❌ Verification failed:', error);
    addIssue('test-error', 'critical', `Verification error: ${error.message}`, null, 'global');
  } finally {
    await browser.close();
  }
  
  return { issues: ISSUES, verified: VERIFIED_CATEGORIES.length };
}

runFinalVerification().then(({ issues, verified }) => {
  const criticalOrHigh = issues.filter(i => i.severity === 'critical' || i.severity === 'high').length;
  console.log(`\n✅ Verification completed. Verified ${verified} categories.`);
  process.exit(criticalOrHigh > 0 ? 1 : 0);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

