'use strict';

const fs = require('fs');
const puppeteer = require('puppeteer-core');


const CHROME_CANDIDATES = [
  process.env.CHROME_BINARY,
  process.env.GOOGLE_CHROME_BINARY,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chrome/Chromium binary found; set CHROME_BINARY to its path.');
}

async function openIde(baseUrl, pageCount = 2, options = {}) {
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: process.env.SHOW_BROWSER ? false : 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  try {
    const pages = await Promise.all(Array.from({ length: pageCount }, () => browser.newPage()));
    // Loading two 40 MB Pyret runtimes concurrently creates substantial
    // compilation/memory pressure. Initialize the pages sequentially.
    for (const page of pages) {
      if (options.configurePage) { await options.configurePage(page); }
      page.setDefaultTimeout(180000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('requestfailed', (r) => errors.push(`${r.url()}: ${r.failure().errorText}`));
      try {
        await page.goto(`${baseUrl}/editor/${options.compiler === 'ts' ? '?compiler=ts' : ''}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const loader = document.getElementById('loader');
          return loader && getComputedStyle(loader).display === 'none'
            && window.CPO && CPO.editor && window.replWidget
            && !document.querySelector("#runButton").disabled;
        }, { timeout: options.timeout || 180000, polling: 100 });
      } catch (e) {
        throw new Error(`IDE readiness failed: ${e.message}\n${errors.slice(-10).join('\n')}`);
      }
    }
    return { browser, page: pages[0], decoder: pages[1] };
  } catch (e) {
    await browser.close();
    throw e;
  }
}

module.exports = { openIde, findChrome };
