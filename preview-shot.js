const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1900, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto('file:///' + path.resolve(__dirname, 'preview.html').replace(/\\/g, '/'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.resolve(__dirname, 'preview.png'), fullPage: true });
  await browser.close();
  console.log('saved preview.png');
})();
