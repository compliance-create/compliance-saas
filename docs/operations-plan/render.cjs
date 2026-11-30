// Puppeteer + Edge renderer for plan.html -> plan.pdf
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const HTML_PATH = 'C:\\Users\\Administrator\\.minimax-agent-cn\\projects\\compliance-saas\\docs\\operations-plan\\plan.html';
const PDF_PATH = 'C:\\Users\\Administrator\\.minimax-agent-cn\\projects\\compliance-saas\\docs\\operations-plan\\plan.pdf';

(async () => {
  console.log('[render] launching Edge...');
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--font-render-hinting=medium',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 2 });

  console.log('[render] loading HTML...');
  await page.goto('file:///' + HTML_PATH.replace(/\\/g, '/'), { waitUntil: 'networkidle0', timeout: 60000 });

  // Wait for fonts (Chinese fonts)
  await page.evaluateHandle('document.fonts.ready');

  console.log('[render] generating PDF (A4)...');
  await page.pdf({
    path: PDF_PATH,
    format: 'A4',
    printBackground: true,
    margin: { top: 0, bottom: 0, left: 0, right: 0 },
    preferCSSPageSize: true,
  });

  await browser.close();
  console.log('[render] done -> ' + PDF_PATH);
})().catch(e => { console.error('[render] FAIL:', e); process.exit(1); });
