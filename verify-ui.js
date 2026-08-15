/**
 * Final UI Verification Script
 * Verifies that all UI components are rendering correctly
 */

import puppeteer from 'puppeteer';

const URL = 'http://localhost:5173/';

async function verifyUI() {
  console.log('🔍 Final UI Verification...\n');
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Track console errors
    const consoleErrors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    
    console.log(`📄 Loading ${URL}...`);
    await page.goto(URL, { 
      waitUntil: 'networkidle2',
      timeout: 30000 
    });
    
    // Wait for app initialization
    try {
      await page.waitForFunction(() => {
        return typeof window.iptvApp !== 'undefined';
      }, { timeout: 10000 });
      console.log('✅ App initialized');
    } catch (e) {
      console.log('⚠️  App initialization timeout');
    }
    
    // Wait for content to load
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Verify critical components
    const verification = await page.evaluate(() => {
      const results = {
        criticalElements: {},
        contentLoaded: {},
        errors: []
      };
      
      // Check critical elements exist
      const criticalSelectors = {
        topNav: '#top-nav',
        sidebar: '#sidebar',
        heroBanner: '#hero-banner',
        contentRows: '#content-rows',
        main: '.main'
      };
      
      Object.entries(criticalSelectors).forEach(([name, selector]) => {
        const element = document.querySelector(selector);
        results.criticalElements[name] = {
          exists: !!element,
          visible: element ? window.getComputedStyle(element).display !== 'none' : false
        };
      });
      
      // Check content rows
      const contentRows = document.querySelector('#content-rows');
      if (contentRows) {
        results.contentLoaded = {
          hasChildren: contentRows.children.length > 0,
          childCount: contentRows.children.length,
          isVisible: window.getComputedStyle(contentRows).display !== 'none'
        };
      }
      
      // Check hero banner content
      const heroTitle = document.querySelector('#hero-title');
      if (heroTitle) {
        results.heroContent = {
          hasTitle: heroTitle.textContent.trim().length > 0,
          title: heroTitle.textContent.trim()
        };
      }
      
      // Check sidebar content
      const channelList = document.querySelector('#channel-list');
      if (channelList) {
        results.sidebarContent = {
          hasItems: channelList.children.length > 0,
          itemCount: channelList.children.length
        };
      }
      
      return results;
    });
    
    console.log('\n📊 Verification Results:\n');
    console.log('Critical Elements:');
    Object.entries(verification.criticalElements).forEach(([name, data]) => {
      const status = data.exists && data.visible ? '✅' : '❌';
      console.log(`  ${status} ${name}: exists=${data.exists}, visible=${data.visible}`);
    });
    
    console.log('\nContent Loading:');
    if (verification.contentLoaded.hasChildren) {
      console.log(`  ✅ Content rows: ${verification.contentLoaded.childCount} rows loaded`);
    } else {
      console.log('  ⚠️  Content rows: No content loaded yet');
    }
    
    if (verification.heroContent) {
      console.log(`  ✅ Hero banner: "${verification.heroContent.title}"`);
    }
    
    if (verification.sidebarContent) {
      console.log(`  ✅ Sidebar: ${verification.sidebarContent.itemCount} items`);
    }
    
    if (consoleErrors.length > 0) {
      console.log('\n⚠️  Console Errors:');
      consoleErrors.forEach(err => console.log(`  - ${err}`));
    } else {
      console.log('\n✅ No console errors');
    }
    
    // Take screenshot for visual verification
    await page.screenshot({ 
      path: 'ui-verification.png',
      fullPage: true 
    });
    console.log('\n📸 Screenshot saved to ui-verification.png');
    
    // Final assessment
    const allCriticalExist = Object.values(verification.criticalElements).every(e => e.exists);
    const allCriticalVisible = Object.values(verification.criticalElements).every(e => e.visible);
    const hasContent = verification.contentLoaded.hasChildren || verification.sidebarContent?.hasItems;
    const noErrors = consoleErrors.length === 0;
    
    const allGood = allCriticalExist && allCriticalVisible && hasContent && noErrors;
    
    console.log('\n' + '='.repeat(60));
    if (allGood) {
      console.log('✅ All UI components verified and working correctly!');
    } else {
      console.log('⚠️  Some issues detected - see details above');
    }
    console.log('='.repeat(60));
    
    await browser.close();
    return allGood;
    
  } catch (error) {
    console.error('❌ Verification failed:', error);
    await browser.close();
    return false;
  }
}

verifyUI().then(success => {
  process.exit(success ? 0 : 1);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

