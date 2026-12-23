import puppeteer from '/app/applet/node_modules/puppeteer/lib/esm/puppeteer/puppeteer.js';

const errors = [];
const consoleErrors = [];

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
});

async function runScenario(name, setupFn, interactFn) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', err => errors.push({ scenario: name, type: 'pageerror', msg: err.message, stack: err.stack }));
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.text().includes('Maximum update depth')) {
      consoleErrors.push({ scenario: name, type: msg.type(), text: msg.text() });
    }
  });

  if (setupFn) {
    await page.evaluateOnNewDocument(setupFn);
  }

  try {
    await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await new Promise(r => setTimeout(r, 2500));
    if (interactFn) {
      await interactFn(page);
    }
    await new Promise(r => setTimeout(r, 2000));
  } catch (e) {
    errors.push({ scenario: name, type: 'naverror', msg: e.message });
  }
  const htmlLen = await page.evaluate(() => document.body.innerText.length).catch(() => 0);
  console.log(`Scenario [${name}] bodyTextLen=${htmlLen}`);
  await page.close();
}

// Scenario 1: Clean load (likely login or warm terminal)
await runScenario('clean_boot', null, null);

// Scenario 2: Hold Firebase auth loading via intercept? Wait: let's test warm cached session + blocking identitytoolkit to keep terminal visible!
{
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', err => errors.push({ scenario: 'warm_terminal', type: 'pageerror', msg: err.message, stack: err.stack }));
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.text().includes('Maximum update depth')) {
      consoleErrors.push({ scenario: 'warm_terminal', type: msg.type(), text: msg.text() });
    }
  });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = req.url();
    if (url.includes('identitytoolkit') || url.includes('securetoken') || url.includes('firestore.googleapis.com')) {
      // keep pending briefly or fail? wait: if we stall identitytoolkit, does auth loading stay true or resolve cached?
      req.abort();
      return;
    }
    req.continue();
  });
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('almoharif_user_uid', 'test-uid-123');
    localStorage.setItem('almoharif_cached_session', JSON.stringify({ uid: 'test-uid-123', isOwner: true }));
    localStorage.setItem('almoharif_lang', 'ar');
    localStorage.setItem('almoharif_advisor_targets_v1', JSON.stringify({
      BTCUSDT: {
        symbol: 'BTC/USDT',
        cleanSymbol: 'BTCUSDT',
        side: 'BUY',
        tp1: 99000,
        tp2: 102000,
        tp3: 105000,
        stopLoss: 85000,
        source: 'GEMINI_ANALYSIS',
        horizon: 'SHORT_TERM',
        updatedAt: Date.now()
      }
    }));
  });
  await page.goto('http://localhost:3000', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await new Promise(r => setTimeout(r, 3000));
  const txt = await page.evaluate(() => document.body.innerText.slice(0, 200));
  console.log('Scenario [warm_terminal] text sample:', txt.replace(/\n/g, ' | '));
  await page.close();
}

console.log('PAGEERRORS:', JSON.stringify(errors, null, 2));
console.log('CONSOLE_ERRORS:', JSON.stringify(consoleErrors, null, 2));

await browser.close();
