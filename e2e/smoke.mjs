// Drives the built app in a real browser. Needs `npm run build` first.
// Each suite has its own browser profile, so they run side by side.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { sampleSb3 } from '../tests/sample-sb3.mjs';

const URL = 'http://localhost:4317/';
mkdirSync('e2e/shots', { recursive: true });
const server = await preview({ preview: { port: 4317, strictPort: true }, logLevel: 'error' });
// Falls back to an installed Chrome when Playwright's own browser is not downloaded.
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));

let failed = 0;
const expect = (ok, message) => { if (!ok) throw new Error(message); };

async function suite(title, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const problems = [];
  const outside = [];
  let offline = false;
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  page.on('console', (m) => m.type() === 'error' && !offline && problems.push(m.text()));
  page.on('dialog', (d) => d.accept());
  page.on('request', (r) => /^https?:/.test(r.url()) && !r.url().startsWith(URL) && outside.push(r.url()));
  const step = async (name, act) => {
    try {
      await act();
      console.log(`ok   ${title}: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${title}: ${name}\n     ${String(e.message).split('\n').slice(0, 5).join('\n     ')}`);
      await page.screenshot({ path: `e2e/shots/fail-${title}.png` });
    }
  };
  const until = async (read, message) => {
    for (let i = 0; i < 80; i++) {
      if (await read()) return;
      await page.waitForTimeout(50);
    }
    throw new Error(typeof message === 'function' ? await message() : message);
  };
  const shot = (name) => page.screenshot({ path: `e2e/shots/${name}.png` });
  const view = (name) => page.getByRole('group', { name: 'Show scripts as' }).getByRole('button', { name, exact: true }).click();
  const text = async () => (await page.locator('.cm-line').allInnerTexts()).map((l) => (l === '\n' ? '' : l)).join('\n');
  const type = (code) => page.locator('.cm-content').fill(code);
  const field = (label) => page.locator('.sprite-info').getByLabel(label, { exact: true });
  const goOffline = async (on) => { offline = on; await context.setOffline(on); };
  // Counts writes of whole projects to IndexedDB.
  await page.addInitScript(() => {
    window.projectWrites = 0;
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'projects') window.projectWrites++;
      return put.apply(this, args);
    };
  });
  await page.goto(URL);
  await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
  await run({ page, step, until, shot, view, text, type, field, goOffline });
  await step('no page errors, no outside requests', async () => expect(!problems.length && !outside.length, [...problems, ...outside].slice(0, 4).join('\n')));
  await context.close();
}

try {
  await Promise.all([
    suite('code', async ({ page, step, until, shot, view, text, type, field }) => {
  await step('starts with palette and stage', async () => {
    await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
    expect((await page.locator('.blocklyToolboxCategory').count()) === 9, 'expected 9 categories');
    await shot('1-blocks');
  });
  await step('drags a block out of the palette', async () => {
    const box = await page.locator('.blocklyFlyout .blocklyDraggable').first().boundingBox();
    await page.mouse.move(box.x + 12, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 100, { steps: 8 });
    await page.mouse.up();
    await view('JavaScript');
    await until(async () => (await text()).includes('move(10);'), `code was: ${await text()}`);
  });
  await step('JavaScript becomes blocks and Python', async () => {
    await type(`// Start\nwhenFlagClicked(() => {\n  goToXY(0, 0);\n  score = 0; // reset\n  for (let i = 0; i < 5; i++) {\n    move(10);\n    score += 2;\n  }\n  if (score > 5) {\n    say(join("Score ", score));\n  } else {\n    hop(10, true);\n  }\n});\n\nfunction hop(height, fast = false) {\n  if (fast) {\n    changeY(height);\n  }\n}\n`);
    await until(async () => (await page.locator('.code-status').innerText()).includes('match'), await page.locator('.code-status').innerText());
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Side by side' }).click();
    await page.waitForTimeout(600);
    await shot('2-split-js');
    await view('Python');
    await until(async () => (await text()).includes('@when_flag_clicked'), await text());
    expect((await text()).includes('# reset\n    score = 0'), await text());
    await shot('3-split-python');
  });
  await step('runs the program', async () => {
    await page.getByRole('button', { name: 'Green flag' }).click();
    await until(async () => (await field('x').inputValue()) === '50', `x is ${await field('x').inputValue()}`);
    await shot('4-ran');
  });
  await step('reports mistakes and locks the blocks', async () => {
    await type('fly(3)\n');
    await until(async () => (await page.locator('.code-status').innerText()).includes('no block called'), 'no error shown');
    expect(await page.locator('.blocks-locked').isVisible(), 'blocks not locked');
    await page.getByRole('button', { name: 'Undo to last working code' }).click();
    expect((await text()).includes('@when_flag_clicked'), 'code not restored');
  });
  await step('opening and closing blocks keeps the program', async () => {
    const before = await text();
    await view('Blocks');
    await page.waitForTimeout(400);
    await shot('5-blocks-program');
    await view('Python');
    await until(async () => (await text()) === before, `changed to:\n${await text()}`);
    await view('Blocks');
  });
    }),
    suite('assets', async ({ page, step, until, shot }) => {
  await step('adds a sprite', async () => {
    await page.getByRole('button', { name: 'Choose a Sprite' }).click();
    await page.getByRole('button', { name: 'Submarine' }).click();
    await until(async () => (await page.locator('.sprite-list li').count()) === 2, 'no second sprite');
  });
  await step('draws a vector costume', async () => {
    await page.getByRole('tab', { name: 'Costumes' }).click();
    await page.waitForTimeout(300);
    const size = () => page.locator('.assets li.selected small').innerText();
    const before = await size();
    await page.locator('.tools').getByRole('button', { name: 'Rectangle' }).click();
    const b = await page.locator('.board').boundingBox();
    await page.mouse.move(b.x + 60, b.y + 60);
    await page.mouse.down();
    await page.mouse.move(b.x + 200, b.y + 160, { steps: 6 });
    await page.mouse.up();
    await until(async () => (await size()) !== before, 'costume did not change');
    const drawn = await size();
    await page.locator('.tools').getByRole('button', { name: 'Eraser' }).click();
    await page.mouse.move(b.x + 40, b.y + 110);
    await page.mouse.down();
    await page.mouse.move(b.x + 230, b.y + 110, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await shot('6-vector');
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    // Undo ends at the original drawing, trimmed to its visible edges.
    await until(async () => parseInt(await size()) <= parseInt(before) && (await size()) !== drawn, `undo: ${before} / ${drawn} / ${await size()}`);
  });
  await step('converts to bitmap and paints', async () => {
    await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
    await page.getByRole('button', { name: 'Convert to Vector' }).waitFor();
    const b = await page.locator('.bitmap').boundingBox();
    await page.mouse.move(b.x + 80, b.y + 80);
    await page.mouse.down();
    await page.mouse.move(b.x + 220, b.y + 120, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await shot('7-bitmap');
  });
  await step('edits a sound', async () => {
    await page.getByRole('tab', { name: 'Sounds' }).click();
    await page.getByRole('button', { name: 'Choose a Sound' }).click();
    await page.getByRole('button', { name: 'Chime', exact: true }).click();
    const length = () => page.locator('.assets li.selected small').innerText();
    await until(async () => (await length()) === '1.20 s', 'sound not added');
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Faster' }).click();
    await until(async () => (await length()) === '0.96 s', `length ${await length()}`);
    await shot('8-sound');
    // The other sprite has none, but shows the way.
    await page.locator('.sprite-list .tile').first().click();
    await shot('13-no-sounds');
    await page.locator('.other-sounds').getByRole('button', { name: /Submarine/ }).click();
    await until(async () => (await length()) === '0.96 s', 'did not jump to the sprite with sounds');
  });
    }),
    suite('blocks', async ({ page, step, until, shot, view, text, field }) => {
      const palette = (name) => page.locator('.blocklyToolboxCategory', { hasText: name }).click();
      const drag = async (from, x, y) => {
        const b = await from.boundingBox();
        await page.mouse.move(b.x + 9, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(x - 20, y - 20, { steps: 5 });
        await page.mouse.move(x, y, { steps: 5 });
        await page.mouse.up();
      };
      await step('makes a variable with a monitor and slider', async () => {
        await palette('Variables');
        await page.waitForTimeout(500);
        await page.locator('.blocklyFlyoutButton', { hasText: 'Make a Variable' }).click();
        await page.getByLabel('Variable name').fill('speed');
        await page.getByRole('button', { name: 'Create' }).click();
        await page.locator('.monitor', { hasText: 'speed' }).waitFor();
        const monitor = page.locator('.monitor');
        await monitor.dblclick();
        await monitor.dblclick();
        await monitor.locator('input').fill('40');
        await until(async () => (await monitor.locator('output').innerText()) === '40', 'slider had no effect');
      });
      await step('tick boxes show values on the stage', async () => {
        await palette('Variables');
        await page.waitForTimeout(500);
        const tick = () => page.locator('.blocklyDraggable.data_variable > .fsTick').last();
        // A real click at its position, so a hidden box would fail.
        const press = async () => { const b = await tick().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
        await shot('11-ticks');
        await press();
        await until(async () => (await page.locator('.monitor').count()) === 0, 'monitor still there');
        await page.waitForTimeout(300);
        await press();
        await until(async () => (await page.locator('.monitor').count()) === 1, 'monitor did not come back');
      });
      await step('zooming leaves the palette alone', async () => {
        const size = async () => (await page.locator('.blocklyFlyout .blocklyDraggable').first().boundingBox()).width;
        const grid = () => page.locator('.blocklyGridPattern, [id^=blocklyGridPattern]').first().getAttribute('width');
        const [before, spacing] = [await size(), await grid()];
        // Playwright does not see these SVG buttons as clickable, so click by position.
        const press = async (name) => { const b = await page.locator(`${name} rect`).first().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
        const tickLeft = async () => (await page.locator('.fsTick').first().boundingBox()).x;
        const left = await tickLeft();
        await press('.blocklyZoomIn');
        await press('.blocklyZoomIn');
        await until(async () => (await grid()) !== spacing, 'workspace did not zoom');
        expect(Math.abs((await size()) - before) < 0.5, `palette went from ${before} to ${await size()}`);
        await page.waitForTimeout(400);
        expect(Math.abs((await tickLeft()) - left) < 0.5, `tick boxes moved from ${left} to ${await tickLeft()}`);
        await shot('12-zoomed');
        await press('.blocklyZoomReset');
        await until(async () => (await grid()) === spacing, 'zoom did not reset');
      });
      await step('makes a custom block and drags its input into the script', async () => {
        await palette('My Blocks');
        await page.waitForTimeout(500);
        await page.locator('.blocklyFlyoutButton', { hasText: 'Make a Block' }).click();
        await page.getByLabel('Label').fill('climb');
        await page.getByRole('button', { name: 'Add input (number or text)' }).click();
        await page.getByLabel('Input name').fill('metres');
        await page.getByRole('button', { name: 'Create' }).click();
        const define = page.locator('.blocklyBlockCanvas .blocklyDraggable', { hasText: 'define' }).first();
        await define.waitFor();
        await palette('Motion');
        await page.waitForTimeout(500);
        const at = await define.boundingBox();
        await drag(page.locator('.blocklyFlyout .blocklyDraggable', { hasText: 'change y by' }).first(), at.x + 12, at.y + at.height + 14);
        await page.waitForTimeout(200);
        const slot = page.locator('.blocklySvg > g .blocklyBlockCanvas .blocklyDraggable.slot_num').first();
        const to = await slot.boundingBox();
        await drag(define.locator('.blocklyDraggable.argument_string').first(), to.x + 12, to.y + to.height / 2);
        await page.waitForTimeout(200);
        await shot('10-define');
        await view('JavaScript');
        await until(async () => (await text()).includes('function climb(metres) {\n  changeY(metres);\n}'), text);
        await view('Blocks');
      });
      await step('runs a block that is clicked in the palette', async () => {
        await palette('Motion');
        await page.waitForTimeout(500);
        const move = page.locator('.blocklyFlyout .blocklyDraggable', { hasText: 'move' }).first();
        const b = await move.boundingBox();
        await page.mouse.click(b.x + 12, b.y + b.height / 2);
        await until(async () => (await field('x').inputValue()) === '10', async () => `x is ${await field('x').inputValue()}`);
      });
      await step('drags the sprite on the stage', async () => {
        const c = await page.locator('.stage').boundingBox();
        await page.mouse.move(c.x + c.width / 2 + 10, c.y + c.height / 2 - 14);
        await page.mouse.down();
        await page.mouse.move(c.x + c.width / 2 + 90, c.y + c.height / 2 + 40, { steps: 5 });
        await page.mouse.up();
        await until(async () => Number(await field('x').inputValue()) > 80, 'sprite did not move');
      });
    }),
    suite('autosave', async ({ page, step, until, view, type, field }) => {
      const writes = () => page.evaluate(() => window.projectWrites);
      const status = () => page.locator('.saved').innerText();
      await step('does not save while a program runs, then saves once', async () => {
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  while (true) {\n    changeX(1);\n    count += 1;\n  }\n});\n\ncount = 0;\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => (await status()) === '', status);
        const before = await writes();
        const x = await field('x').inputValue();
        await page.waitForTimeout(2000);
        expect((await field('x').inputValue()) !== x, 'program is not running');
        expect((await writes()) === before, `${(await writes()) - before} saves while running`);
        await page.getByRole('button', { name: 'Stop all' }).click();
        await until(async () => (await status()) === 'Saved in this browser', status);
        await page.waitForTimeout(900);
        expect((await writes()) === before + 1, `${(await writes()) - before} saves after stopping`);
        const end = await field('x').inputValue();
        await page.reload();
        await until(async () => (await field('x').inputValue()) === end, 'last position was not kept');
      });
    }),
    suite('storage', async ({ page, step, until, shot, view, text, type, goOffline }) => {
  await step('opens an .sb3 file', async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: /Open a file/ }).click();
    await (await chooser).setFiles({ name: 'Sample.sb3', mimeType: 'application/zip', buffer: Buffer.from(sampleSb3()) });
    await page.getByRole('dialog').getByText('music_playDrumForBeats').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
    await page.locator('.sprite-list').getByText('Walker').waitFor();
    await view('JavaScript');
    await until(async () => (await text()).includes('leap(5, mouseDown());'), text);
    await page.getByRole('button', { name: 'Side by side' }).click();
    await page.waitForTimeout(300);
    await shot('9-sb3');
  });
  await step('keeps everything after a reload, offline', async () => {
    await type('// kept\nshow();\n');
    await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
    await until(async () => (await page.locator('.saved').innerText()) === 'Saved in this browser', 'not saved');
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The worker fills its cache after the first visit; wait until the script is in.
    await until(() => page.evaluate(async () => (await (await caches.open('from-scratch-v1')).keys()).some((r) => r.url.endsWith('.js'))), 'nothing cached');
    await goOffline(true);
    await page.reload();
    await page.locator('.sprite-list').getByText('Walker').waitFor();
    await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
    await view('Python');
    await until(async () => (await text()).includes('# kept\nshow()'), text);
    await goOffline(false);
  });
    }),
  ]);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
