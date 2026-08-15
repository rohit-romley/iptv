/**
 * UI Inspection Script using Puppeteer
 * Opens http://localhost:5173/ and identifies UI issues
 */

import puppeteer from 'puppeteer';

const URL = 'http://localhost:5173/';
const ISSUES = [];

function addIssue(type, severity, description, selector = null, screenshot = null) {
  ISSUES.push({
    type,
    severity,
    description,
    selector,
    screenshot,
    timestamp: new Date().toISOString()
  });
}

async function inspectUI() {
  console.log('🔍 Starting UI inspection...\n');
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  
  try {
    const page = await browser.newPage();
    
    // Set viewport
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Listen for console errors
    page.on('console', msg => {
      const type = msg.type();
      if (type === 'error') {
        const text = msg.text();
        addIssue('console-error', 'high', `Console error: ${text}`);
      }
    });
    
    // Listen for page errors
    page.on('pageerror', error => {
      addIssue('page-error', 'critical', `Page error: ${error.message}`);
    });
    
    // Listen for failed requests
    page.on('requestfailed', request => {
      const url = request.url();
      if (!url.includes('data:') && !url.includes('blob:')) {
        addIssue('failed-request', 'medium', `Failed to load: ${url}`, null, null);
      }
    });
    
    console.log(`📄 Navigating to ${URL}...`);
    await page.goto(URL, { 
      waitUntil: 'networkidle2',
      timeout: 30000 
    });
    
    // Wait for initial content to load - wait for app initialization
    console.log('⏳ Waiting for content to load...');
    try {
      await page.waitForFunction(() => {
        return typeof window.iptvApp !== 'undefined';
      }, { timeout: 10000 });
      console.log('✅ App initialized');
    } catch (e) {
      console.log('⚠️  App initialization timeout');
    }
    
    // Wait additional time for content to load
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Take full page screenshot
    await page.screenshot({ 
      path: 'ui-inspection-full.png',
      fullPage: true 
    });
    
    // Check for common UI issues
    console.log('🔎 Checking for UI issues...\n');
    
    // 1. Check for missing elements
    const missingElements = await page.evaluate(() => {
      const issues = [];
      
      // Check critical elements
      const criticalSelectors = [
        '#top-nav',
        '#sidebar',
        '#hero-banner',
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
      addIssue('missing-element', 'critical', issue);
    });
    
    // 2. Check for layout issues (overflow, positioning)
    const layoutIssues = await page.evaluate(() => {
      const issues = [];
      const allElements = document.querySelectorAll('*');
      
      allElements.forEach(el => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        
        // Skip hidden elements (display: none or visibility: hidden)
        if (style.display === 'none' || style.visibility === 'hidden') {
          return;
        }
        
        // Skip elements inside hidden parents
        let parent = el.parentElement;
        let isHidden = false;
        while (parent && parent !== document.body) {
          const parentStyle = window.getComputedStyle(parent);
          if (parentStyle.display === 'none' || parentStyle.visibility === 'hidden') {
            isHidden = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (isHidden) return;
        
        // Check for elements outside viewport (but allow for scrollable containers)
        const isScrollable = style.overflow === 'auto' || style.overflow === 'scroll' || 
                           style.overflowY === 'auto' || style.overflowY === 'scroll';
        if (!isScrollable && (rect.left < -1000 || rect.top < -1000)) {
          issues.push(`Element ${el.tagName}${el.id ? '#' + el.id : ''}${el.className ? '.' + el.className.split(' ')[0] : ''} is positioned far outside viewport`);
        }
        
        // Check for extremely large elements (but allow scrollable containers to be tall)
        if (rect.width > window.innerWidth * 2) {
          issues.push(`Element ${el.tagName}${el.id ? '#' + el.id : ''} has unusual width: ${rect.width}px`);
        }
        // Only flag height if it's not a scrollable container and not inside a scrollable parent
        const parentIsScrollable = el.parentElement && 
          (window.getComputedStyle(el.parentElement).overflow === 'auto' || 
           window.getComputedStyle(el.parentElement).overflow === 'scroll' ||
           window.getComputedStyle(el.parentElement).overflowY === 'auto' || 
           window.getComputedStyle(el.parentElement).overflowY === 'scroll');
        if (!isScrollable && !parentIsScrollable && rect.height > window.innerHeight * 5) {
          issues.push(`Element ${el.tagName}${el.id ? '#' + el.id : ''} has unusual height: ${rect.height}px`);
        }
        
        // Check for z-index stacking issues
        if (parseInt(style.zIndex) > 10000) {
          issues.push(`Element ${el.tagName}${el.id ? '#' + el.id : ''} has extremely high z-index: ${style.zIndex}`);
        }
      });
      
      return issues;
    });
    
    layoutIssues.forEach(issue => {
      addIssue('layout', 'medium', issue);
    });
    
    // 3. Check for CSS issues
    const cssIssues = await page.evaluate(() => {
      const issues = [];
      const allElements = document.querySelectorAll('*');
      
      // Known hidden elements that should have zero dimensions
      const hiddenSelectors = [
        '.video-overlay:not(.active)',
        '.search-overlay:not(.active)',
        '.subtitle-modal:not(.active)',
        '.episode-modal:not(.active)',
        '.mini-player:not(.active)',
        '[style*="display: none"]',
        '[style*="display:none"]'
      ];
      
      allElements.forEach(el => {
        const style = window.getComputedStyle(el);
        
        // Skip elements that are intentionally hidden
        if (style.display === 'none' || style.visibility === 'hidden') {
          return;
        }
        
        // Skip elements inside hidden modals/overlays
        const isInHiddenModal = el.closest('.video-overlay:not(.active)') ||
                               el.closest('.search-overlay:not(.active)') ||
                               el.closest('.subtitle-modal:not(.active)') ||
                               el.closest('.episode-modal:not(.active)') ||
                               el.closest('.mini-player:not(.active)');
        if (isInHiddenModal) {
          return;
        }
        
        // Check for elements with no dimensions but should have content
        if (el.children.length > 0 && style.display !== 'none') {
          const rect = el.getBoundingClientRect();
          // Only flag if element is visible and has no dimensions
          if (rect.width === 0 && rect.height === 0 && el.offsetParent !== null) {
            issues.push(`Element ${el.tagName}${el.id ? '#' + el.id : ''}${el.className ? '.' + el.className.split(' ')[0] : ''} has children but zero dimensions`);
          }
        }
      });
      
      return issues;
    });
    
    cssIssues.forEach(issue => {
      addIssue('css', 'low', issue);
    });
    
    // 4. Check for accessibility issues
    const a11yIssues = await page.evaluate(() => {
      const issues = [];
      
      // Check for images without alt text
      const images = document.querySelectorAll('img');
      images.forEach(img => {
        if (!img.alt && img.src && !img.src.includes('data:')) {
          issues.push(`Image without alt text: ${img.src.substring(0, 50)}`);
        }
      });
      
      // Check for buttons without aria-labels
      const buttons = document.querySelectorAll('button');
      buttons.forEach(btn => {
        if (!btn.textContent.trim() && !btn.getAttribute('aria-label') && !btn.getAttribute('title')) {
          issues.push(`Button without accessible label: ${btn.className || btn.id || 'unknown'}`);
        }
      });
      
      return issues;
    });
    
    a11yIssues.forEach(issue => {
      addIssue('accessibility', 'medium', issue);
    });
    
    // 5. Check for broken images
    const brokenImages = await page.evaluate(() => {
      const issues = [];
      const images = document.querySelectorAll('img');
      
      images.forEach(img => {
        if (img.complete && img.naturalWidth === 0 && img.src && !img.src.includes('data:')) {
          issues.push(`Broken image: ${img.src.substring(0, 100)}`);
        }
      });
      
      return issues;
    });
    
    brokenImages.forEach(issue => {
      addIssue('broken-image', 'low', issue);
    });
    
    // 6. Check for console errors in the page
    const pageErrors = await page.evaluate(() => {
      // This will be caught by the console listener above
      return [];
    });
    
    // 7. Check for responsive design issues
    const responsiveIssues = await page.evaluate(() => {
      const issues = [];
      
      // Check if viewport meta tag exists
      const viewport = document.querySelector('meta[name="viewport"]');
      if (!viewport) {
        issues.push('Missing viewport meta tag');
      }
      
      // Check for horizontal scroll
      if (document.documentElement.scrollWidth > window.innerWidth) {
        issues.push(`Horizontal scroll detected: ${document.documentElement.scrollWidth}px > ${window.innerWidth}px`);
      }
      
      return issues;
    });
    
    responsiveIssues.forEach(issue => {
      addIssue('responsive', 'medium', issue);
    });
    
    // 8. Check for JavaScript errors in execution
    const jsErrors = await page.evaluate(() => {
      const issues = [];
      
      // Check if main app initialized
      if (typeof window.iptvApp === 'undefined') {
        issues.push('Main app (window.iptvApp) not initialized');
      }
      
      return issues;
    });
    
    jsErrors.forEach(issue => {
      addIssue('javascript', 'high', issue);
    });
    
    // 9. Check for specific UI component issues
    const componentIssues = await page.evaluate(() => {
      const issues = [];
      
      // Check sidebar
      const sidebar = document.querySelector('#sidebar');
      if (sidebar) {
        const sidebarStyle = window.getComputedStyle(sidebar);
        if (sidebarStyle.display === 'none' && sidebar.classList.contains('open')) {
          issues.push('Sidebar has "open" class but is still hidden');
        }
      }
      
      // Check hero banner
      const heroBanner = document.querySelector('#hero-banner');
      if (heroBanner) {
        const heroStyle = window.getComputedStyle(heroBanner);
        if (heroStyle.display === 'none') {
          issues.push('Hero banner is hidden on initial load');
        }
        // Check if hero has content
        const heroTitle = heroBanner.querySelector('#hero-title');
        if (heroTitle && !heroTitle.textContent.trim()) {
          issues.push('Hero banner title is empty');
        }
      }
      
      // Check content rows - more detailed check
      const contentRows = document.querySelector('#content-rows');
      if (contentRows) {
        const contentRowsStyle = window.getComputedStyle(contentRows);
        if (contentRows.children.length === 0) {
          issues.push('Content rows container is empty (no children)');
        } else {
          // Check if rows are visible
          let visibleRows = 0;
          Array.from(contentRows.children).forEach(child => {
            const childStyle = window.getComputedStyle(child);
            if (childStyle.display !== 'none' && childStyle.visibility !== 'hidden') {
              visibleRows++;
            }
          });
          if (visibleRows === 0) {
            issues.push(`Content rows has ${contentRows.children.length} children but none are visible`);
          }
        }
        // Check if content rows is hidden
        if (contentRowsStyle.display === 'none') {
          issues.push('Content rows container has display:none');
        }
      } else {
        issues.push('Content rows element not found');
      }
      
      // Check status text
      const statusText = document.querySelector('#status-text');
      if (statusText) {
        const status = statusText.textContent.trim();
        if (status.toLowerCase().includes('error') || status.toLowerCase().includes('failed')) {
          issues.push(`Status text indicates error: "${status}"`);
        }
      }
      
      // Check video overlay
      const videoOverlay = document.querySelector('#video-overlay');
      if (videoOverlay) {
        const overlayStyle = window.getComputedStyle(videoOverlay);
        if (overlayStyle.display === 'none' && videoOverlay.classList.contains('active')) {
          issues.push('Video overlay has "active" class but is still hidden');
        }
      }
      
      // Check for loading states that might be stuck
      const loadingElements = document.querySelectorAll('.loading, [class*="skeleton"]');
      if (loadingElements.length > 10) {
        issues.push(`Many loading elements still present (${loadingElements.length}) - might be stuck in loading state`);
      }
      
      return issues;
    });
    
    componentIssues.forEach(issue => {
      addIssue('component', 'high', issue);
    });
    
    // 10. Check for CSS loading issues
    const cssLoadingIssues = await page.evaluate(() => {
      const issues = [];
      const stylesheets = Array.from(document.styleSheets);
      
      stylesheets.forEach((sheet, index) => {
        try {
          const rules = sheet.cssRules || sheet.rules;
          if (rules && rules.length === 0 && sheet.href) {
            issues.push(`Stylesheet appears empty: ${sheet.href}`);
          }
        } catch (e) {
          // Cross-origin stylesheets will throw, ignore
        }
      });
      
      return issues;
    });
    
    cssLoadingIssues.forEach(issue => {
      addIssue('css-loading', 'medium', issue);
    });
    
    // Generate report
    console.log('\n📊 UI Inspection Report\n');
    console.log('='.repeat(60));
    
    const issuesBySeverity = {
      critical: ISSUES.filter(i => i.severity === 'critical'),
      high: ISSUES.filter(i => i.severity === 'high'),
      medium: ISSUES.filter(i => i.severity === 'medium'),
      low: ISSUES.filter(i => i.severity === 'low')
    };
    
    console.log(`\nTotal Issues Found: ${ISSUES.length}`);
    console.log(`  Critical: ${issuesBySeverity.critical.length}`);
    console.log(`  High: ${issuesBySeverity.high.length}`);
    console.log(`  Medium: ${issuesBySeverity.medium.length}`);
    console.log(`  Low: ${issuesBySeverity.low.length}`);
    
    if (ISSUES.length > 0) {
      console.log('\n📋 Detailed Issues:\n');
      
      ['critical', 'high', 'medium', 'low'].forEach(severity => {
        if (issuesBySeverity[severity].length > 0) {
          console.log(`\n${severity.toUpperCase()} SEVERITY:`);
          issuesBySeverity[severity].forEach((issue, index) => {
            console.log(`  ${index + 1}. [${issue.type}] ${issue.description}`);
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
    
    // Save report to file
    const report = {
      timestamp: new Date().toISOString(),
      url: URL,
      totalIssues: ISSUES.length,
      issuesBySeverity,
      allIssues: ISSUES
    };
    
    const fs = await import('fs');
    fs.writeFileSync('ui-inspection-report.json', JSON.stringify(report, null, 2));
    console.log('\n💾 Report saved to ui-inspection-report.json');
    
  } catch (error) {
    console.error('❌ Inspection failed:', error);
    addIssue('inspection-error', 'critical', `Inspection script error: ${error.message}`);
  } finally {
    await browser.close();
  }
  
  return ISSUES;
}

// Run inspection
inspectUI().then(issues => {
  process.exit(issues.length > 0 ? 1 : 0);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

