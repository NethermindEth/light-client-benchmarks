import puppeteer from 'puppeteer-core';
const ROOT = process.env.LCB_CAPTURE_DIR ?? 'C:/Temp/lcb-browser';
export async function connect() {
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + (process.env.CDP_PORT ?? '9333'), defaultViewport: null, targetFilter: () => true });
  await new Promise(r => setTimeout(r, 1500));
  const targets = browser.targets();
  const sw = targets.find(t => t.url().startsWith('chrome-extension://'));
  const extId = sw ? new URL(sw.url()).host : null;
  return { browser, extId, targets };
}
export async function mmPage(browser, extId, hash = '') {
  const pages = await browser.pages();
  let p = pages.find(p => p.url().startsWith(`chrome-extension://${extId}/home.html`));
  if (!p) { p = await browser.newPage(); await p.goto(`chrome-extension://${extId}/home.html${hash}`); }
  else if (hash) await p.goto(`chrome-extension://${extId}/home.html${hash}`);
  await p.bringToFront();
  return p;
}
export async function shot(p, name) { await p.screenshot({ path: `${ROOT}/${name}.png` }); }
export async function testids(p) {
  return p.$$eval('[data-testid]', els => els.filter(e => e.offsetParent !== null).map(e => e.getAttribute('data-testid') + (e.innerText ? ' :: ' + e.innerText.slice(0, 40).replace(/\n/g, ' ') : '')));
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
