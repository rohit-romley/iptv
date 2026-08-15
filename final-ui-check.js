/**
 * Final Comprehensive UI Check
 * Checks all aspects of the UI including responsive design
 */

import puppeteer from 'puppeteer';

const URL = 'http://localhost:5173/';

async function finalCheck() {
  console.log('🔍 Final Comprehensive UI Check...\n');
  
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  
  const results = {
    desktop: {},
    mobile: {},
    tablet: {},
    errors: []
  };
  
  try {
    // Test desktop viewport
    const desktopPage = await browser.newPage();
    await desktopPage.setViewport({ width: 1920, height: 1080 });
    
    const desktopErrors = [];
    desktopPage.on('console', msg => {
      if (msg.type() === 'error') desktopErrors.push(msg.text());
    });
    
    await desktopPage.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await desktopPage.waitForFunction(() => typeof window.iptvApp !== 'undefined', { timeout: 10000 }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    results.desktop = await desktopPage.evaluate(() => {
      const contentRows = document.querySelector('#content-rows');
      const heroBanner = document.querySelector('#hero-banner');
      const sidebar = document.querySelector('#sidebar');
      const topNav = document.querySelector('#top-nav');
      
      return {
        contentRowsExists: !!contentRows,
        contentRowsVisible: contentRows ? window.getComputedStyle(contentRows).display !== 'none' : false,
        contentRowsHasChildren: contentRows ? contentRows.children.length > 0 : false,
        heroBannerExists: !!heroBanner,
        heroBannerVisible: heroBanner ? window.getComputedStyle(heroBanner).display !== 'none' : false,
        sidebarExists: !!sidebar,
        topNavExists: !!topNav,
        topNavVisible: topNav ? window.getComputedStyle(topNav).display !== 'none' : false,
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth
      };
    });
    results.desktop.errors = desktopErrors;
    await desktopPage.close();
    
    // Test mobile viewport
    const mobilePage = await browser.newPage();
    await mobilePage.setViewport({ width: 375, height: 667 });
    
    const mobileErrors = [];
    mobilePage.on('console', msg => {
      if (msg.type() === 'error') mobileErrors.push(msg.text());
    });
    
    await mobilePage.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await mobilePage.waitForFunction(() => typeof window.iptvApp !== 'undefined', { timeout: 10000 }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    results.mobile = await mobilePage.evaluate(() => {
      const contentRows = document.querySelector('#content-rows');
      const heroBanner = document.querySelector('#hero-banner');
      const sidebar = document.querySelector('#sidebar');
      const topNav = document.querySelector('#top-nav');
      
      return {
        contentRowsExists: !!contentRows,
        contentRowsVisible: contentRows ? window.getComputedStyle(contentRows).display !== 'none' : false,
        contentRowsHasChildren: contentRows ? contentRows.children.length > 0 : false,
        heroBannerExists: !!heroBanner,
        heroBannerVisible: heroBanner ? window.getComputedStyle(heroBanner).display !== 'none' : false,
        sidebarExists: !!sidebar,
        topNavExists: !!topNav,
        topNavVisible: topNav ? window.getComputedStyle(topNav).display !== 'none' : false,
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth
      };
    });
    results.mobile.errors = mobileErrors;
    await mobilePage.close();
    
    // Test tablet viewport
    const tabletPage = await browser.newPage();
    await tabletPage.setViewport({ width: 768, height: 1024 });
    
    const tabletErrors = [];
    tabletPage.on('console', msg => {
      if (msg.type() === 'error') tabletErrors.push(msg.text());
    });
    
    await tabletPage.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
    await tabletPage.waitForFunction(() => typeof window.iptvApp !== 'undefined', { timeout: 10000 }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    results.tablet = await tabletPage.evaluate(() => {
      const contentRows = document.querySelector('#content-rows');
      const heroBanner = document.querySelector('#hero-banner');
      const sidebar = document.querySelector('#sidebar');
      const topNav = document.querySelector('#top-nav');
      
      return {
        contentRowsExists: !!contentRows,
        contentRowsVisible: contentRows ? window.getComputedStyle(contentRows).display !== 'none' : false,
        contentRowsHasChildren: contentRows ? contentRows.children.length > 0 : false,
        heroBannerExists: !!heroBanner,
        heroBannerVisible: heroBanner ? window.getComputedStyle(heroBanner).display !== 'none' : false,
        sidebarExists: !!sidebar,
        topNavExists: !!topNav,
        topNavVisible: topNav ? window.getComputedStyle(topNav).display !== 'none' : false,
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth
      };
    });
    results.tablet.errors = tabletErrors;
    await tabletPage.close();
    
    // Print results
    console.log('📊 Results:\n');
    
    ['desktop', 'mobile', 'tablet'].forEach(device => {
      console.log(`${device.toUpperCase()} (${device === 'desktop' ? '1920x1080' : device === 'mobile' ? '375x667' : '768x1024'}):`);
      const data = results[device];
      console.log(`  ✅ Content rows exist: ${data.contentRowsExists}`);
      console.log(`  ✅ Content rows visible: ${data.contentRowsVisible}`);
      console.log(`  ✅ Content rows have children: ${data.contentRowsHasChildren}`);
      console.log(`  ✅ Hero banner exists: ${data.heroBannerExists}`);
      console.log(`  ✅ Hero banner visible: ${data.heroBannerVisible}`);
      console.log(`  ✅ Sidebar exists: ${data.sidebarExists}`);
      console.log(`  ✅ Top nav exists: ${data.topNavExists}`);
      console.log(`  ✅ Top nav visible: ${data.topNavVisible}`);
      console.log(`  ✅ No horizontal scroll: ${data.noHorizontalScroll}`);
      if (data.errors.length > 0) {
        console.log(`  ⚠️  Console errors: ${data.errors.length}`);
      } else {
        console.log(`  ✅ No console errors`);
      }
      console.log('');
    });
    
    // Final assessment
    const allGood = 
      results.desktop.contentRowsExists && results.desktop.contentRowsVisible && results.desktop.contentRowsHasChildren &&
      results.desktop.heroBannerExists && results.desktop.heroBannerVisible &&
      results.desktop.topNavExists && results.desktop.topNavVisible &&
      results.desktop.noHorizontalScroll &&
      results.desktop.errors.length === 0 &&
      results.mobile.contentRowsExists && results.mobile.contentRowsVisible && results.mobile.contentRowsHasChildren &&
      results.mobile.heroBannerExists && results.mobile.heroBannerVisible &&
      results.mobile.topNavExists && results.mobile.topNavVisible &&
      results.mobile.noHorizontalScroll &&
      results.mobile.errors.length === 0 &&
      results.tablet.contentRowsExists && results.tablet.contentRowsVisible && results.tablet.contentRowsHasChildren &&
      results.tablet.heroBannerExists && results.tablet.heroBannerVisible &&
      results.tablet.topNavExists && results.tablet.topNavVisible &&
      results.tablet.noHorizontalScroll &&
      results.tablet.errors.length === 0;
    
    console.log('='.repeat(60));
    if (allGood) {
      console.log('✅ ALL UI COMPONENTS WORKING CORRECTLY ACROSS ALL DEVICES!');
    } else {
      console.log('⚠️  Some issues detected');
    }
    console.log('='.repeat(60));
    
    await browser.close();
    return allGood;
    
  } catch (error) {
    console.error('❌ Check failed:', error);
    await browser.close();
    return false;
  }
}

finalCheck().then(success => {
  process.exit(success ? 0 : 1);
}).catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});

