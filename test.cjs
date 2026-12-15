const puppeteer = require('puppeteer');
(async () => {
  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await browser.newPage();
  
  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.log('BROWSER ERROR:', msg.text());
    }
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle0' }).catch(() => {});
  
  // Login
  await page.evaluate(() => {
    localStorage.setItem('has_seen_welcome', 'true');
    localStorage.setItem('auth_token', 'test');
    localStorage.setItem('user_email', 'test@test.com');
  });
  await page.reload({ waitUntil: 'networkidle0' }).catch(() => {});
  
  // Go to Futures Tab (where BotTrading is rendered!)
  await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('button'));
    const futuresTab = tabs.find(b => b.textContent && b.textContent.includes('العقود الآجلة'));
    if (futuresTab) futuresTab.click();
  });
  await new Promise(r => setTimeout(r, 1000));
  
  // Click the Bots panel (in FuturesTrading)
  await page.evaluate(() => {
     const btns = Array.from(document.querySelectorAll('button'));
     const botPanel = btns.find(b => b.textContent && b.textContent.includes('البوتات النشطة'));
     if (botPanel) botPanel.click();
  });
  await new Promise(r => setTimeout(r, 1000));
  
  // Click the ALL button
  const didClick = await page.evaluate(() => {
     const btns = Array.from(document.querySelectorAll('button'));
     const allBtn = btns.find(b => b.textContent && b.textContent.includes('جميع الأقسام والعملات كاملة'));
     if (allBtn) {
        allBtn.click();
        return true;
     }
     return false;
  });
  console.log("Did click ALL?", didClick);
  
  await new Promise(r => setTimeout(r, 5000));
  
  await browser.close();
})();
