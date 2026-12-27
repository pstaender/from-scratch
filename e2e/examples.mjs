// Opens every project in sb3-examples/ in the built app, runs it and reports what went wrong.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const DIR = 'sb3-examples';
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.sb3')) : [];
mkdirSync('e2e/shots', { recursive: true });
const server = await preview({ preview: { port: 4318, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
let failed = 0;
try {
  await Promise.all(files.map(async (file) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    try {
      await page.goto('http://localhost:4318/');
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'File' }).click();
      await page.getByRole('menuitem', { name: 'Open project file…' }).click();
      const t0 = Date.now();
      await (await chooser).setFiles(`${DIR}/${file}`);
      await page.waitForFunction((n) => document.querySelector('.top-bar input').value === n, file.replace(/\.sb3$/, ''), { timeout: 15000 });
      const opened = Date.now() - t0;
      const ok = page.getByRole('dialog').getByRole('button', { name: 'OK' });
      await page.waitForTimeout(500);
      if (await ok.isVisible()) {
        console.log(`     ${file}: ${(await page.locator('.warnings').innerText()).slice(0, 300)}`);
        await ok.click();
      }
      const name = file.replace(/\W+/g, '-');
      await page.getByRole('button', { name: 'Green flag' }).click();
      const stage = await page.locator('.stage').boundingBox();
      for (let i = 1; i <= 3; i++) {
        await page.waitForTimeout(2500);
        await page.screenshot({ path: `e2e/shots/example-${name}-${i}.png` });
        await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
      }
      // Frames drawn by the browser in one second, as a measure of how busy the page is.
      const fps = await page.evaluate(() => new Promise((done) => { let n = 0; const end = performance.now() + 1000; const f = () => (performance.now() < end ? (n++, requestAnimationFrame(f)) : done(n)); f(); }));
      console.log(`     ${file}: opened in ${opened} ms, ${fps} browser frames/s while running`);
    } catch (e) {
      problems.push(e.message);
    }
    if (problems.length) failed++;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${file}${problems.length ? `\n     ${[...new Set(problems)].slice(0, 4).join('\n     ').slice(0, 1500)}` : ''}`);
  }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
