// Drives the built app in a real browser. Needs `npm run build` first.
// Each suite has its own browser profile, so they run side by side. `node e2e/smoke.mjs backdrops` runs only that one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { unzipSync } from 'fflate';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { sampleSb3 } from '../tests/sample-sb3.mjs';

const URL = 'http://localhost:4317/';
mkdirSync('e2e/shots', { recursive: true });
const server = await preview({ preview: { port: 4317, strictPort: true }, logLevel: 'error' });
// Falls back to an installed Chrome when Playwright's own browser is not downloaded.
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));

let failed = 0;
/** The sprites of the project saved last, the stage first. Saving takes a moment, so wait for what you expect. */
const savedTargets = (page) => page.evaluate(() => new Promise((done, fail) => {
  const open = indexedDB.open('from-scratch');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction('projects').objectStore('projects').getAll();
    all.onerror = () => fail(all.error);
    all.onsuccess = () => { open.result.close(); done(all.result.sort((a, b) => a.updatedAt - b.updatedAt).at(-1).targets); };
  };
}));
const expect = (ok, message) => { if (!ok) throw new Error(message); };

const only = process.argv[2];
// All suites share one browser, which draws in software. Half as many suites as cores leave it room.
let free = Math.max(2, Math.floor((Number(process.env.E2E_CORES) || availableParallelism()) / 2));
// GitHub's machines still stall for seconds now and then. This is only how long a step may wait for what it expects.
const PATIENCE = process.env.CI ? 4 : 1;
const waiting = [];
const turn = () => (free > 0 ? void free-- : new Promise((go) => waiting.push(go)));
const done = () => (waiting.length ? waiting.shift()() : free++);
async function suite(title, run) {
  if (only && title !== only) return;
  await turn();
  try {
    await runSuite(title, run);
  } finally {
    done();
  }
}
async function runSuite(title, run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000 * PATIENCE);
  const problems = [];
  const outside = [];
  let offline = false;
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  page.on('console', (m) => m.type() === 'error' && !offline && problems.push(m.text()));
  const asked = [];
  let accept = true;
  page.on('dialog', (d) => {
    asked.push(d.message());
    return accept ? d.accept() : d.dismiss();
  });
  const answer = (yes) => (accept = yes);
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
    for (let i = 0; i < 80 * PATIENCE; i++) {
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
  await run({ asked, answer, page, step, until, shot, view, text, type, field, goOffline });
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
  await step('the + below the categories shows and hides more', async () => {
    const names = () => page.locator('.blocklyToolboxCategoryLabel').allInnerTexts();
    const plus = page.getByRole('button', { name: 'More categories' });
    const pen = page.getByRole('menuitemcheckbox', { name: /^Pen/ });
    const [last, button] = [await page.locator('.blocklyToolboxCategory').last().boundingBox(), await plus.boundingBox()];
    expect(button.y >= last.y + last.height, 'not below My Blocks');
    await plus.click();
    await pen.click();
    await until(async () => (await names()).at(-1) === 'Pen', names);
    // It jumps to the new blocks.
    await until(async () => (await page.locator('.blocklyToolboxSelected').innerText()).includes('Pen'), 'Pen is not selected');
    await until(() => page.locator('.blocklyFlyout .blocklyFlyoutLabelText', { hasText: /^Pen$/ }).evaluate((l) => { const y = l.getBoundingClientRect().y; return y > 0 && y < innerHeight; }), 'Pen is not in view');
    expect((await pen.getAttribute('aria-checked')) === 'true', 'not checked');
    await shot('41-more-categories');
    await pen.click();
    await until(async () => !(await names()).includes('Pen'), names);
    await page.keyboard.press('Escape');
    await pen.waitFor({ state: 'detached' });
    await page.locator('.blocklyToolboxCategory').first().click();
    await page.waitForTimeout(600);
  });
  await step('blocks that start a script have an arch, also in the palette', async () => {
    await page.locator('.blocklyToolboxCategory').nth(3).click();
    await page.waitForTimeout(600);
    // The arch makes them taller than a plain block, whose text is as high.
    const height = async (text) => (await page.locator('.blocklyFlyout .blocklyDraggable', { hasText: text }).first().boundingBox()).height;
    const plain = await height(/broadcast/);
    for (const text of [/when\s*clicked/, /this.sprite.clicked/, /key.pressed/])
      expect((await height(text)) > plain + 5, `${text} is flat: ${await height(text)}, plain is ${plain}`);
    await page.locator('.blocklyToolboxCategory').first().click();
    await page.waitForTimeout(600);
  });
  await step('the code tab names the sprite, a double click opens its costumes', async () => {
    const coding = page.locator('.view-bar .coding input');
    const tab = (name) => page.getByRole('tab', { name });
    expect((await coding.inputValue()) === 'Sprite1', await coding.inputValue());
    await page.locator('.stage-tile > button').click();
    await until(async () => (await coding.inputValue()) === 'Stage', () => coding.inputValue());
    await page.locator('.sprite-list .tile').first().dblclick();
    await until(async () => (await tab('Costumes').getAttribute('aria-selected')) === 'true', 'costumes not open');
    await tab('Code').click();
    await until(async () => (await coding.inputValue()) === 'Sprite1', () => coding.inputValue());
    await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
  });
  await step('drags a block out of the palette', async () => {
    // The palette has just been opened again and cannot be dragged from in the first moment.
    await page.waitForTimeout(600);
    const box = await page.locator('.blocklyFlyout .blocklyDraggable').first().boundingBox();
    await page.mouse.move(box.x + 12, box.y + 12);
    await page.mouse.down();
    // Well past the palette, which is as wide as its widest block.
    const palette = await page.locator('.blocklyFlyoutBackground').boundingBox();
    await page.mouse.move(palette.x + palette.width + 80, box.y + 100, { steps: 8 });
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
  await step('menus mark the choice, and say so when they are empty', async () => {
    await view('JavaScript');
    await type('whenFlagClicked(() => {\n  startSound("");\n  setRotationStyle("left-right");\n});\n');
    await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'does not match');
    await view('Blocks');
    const word = (w) => page.locator('.blocklySvg .blocklyBlockCanvas .blocklyText', { hasText: w }).first();
    const menu = page.locator('.blocklyDropDownDiv');
    await page.waitForTimeout(400);
    await word('left-right').click();
    const mark = menu.locator('.blocklyMenuItemSelected .blocklyMenuItemCheckbox');
    await mark.waitFor();
    const colors = await mark.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el.parentElement).color, getComputedStyle(el).maskImage]);
    expect(colors[0] === colors[1] && colors[2].includes('svg'), `${colors}`);
    await page.waitForTimeout(300);
    await shot('42-menu');
    await page.keyboard.press('Escape');
    // The empty menu comes right after the words.
    const sound = await word(/start.sound/).boundingBox();
    await page.mouse.click(sound.x + sound.width + 24, sound.y + sound.height / 2);
    await menu.getByText('No sounds yet').waitFor();
    expect((await menu.locator('.blocklyMenuItem').count()) === 0, 'there is something to select');
    await page.waitForTimeout(300);
    await shot('43-empty-menu');
    await page.keyboard.press('Escape');
    await page.locator('.blocklyMainBackground').first().click({ position: { x: 500, y: 500 } });
    await menu.getByText('No sounds yet').waitFor({ state: 'hidden' });
  });
    }),
    suite('assets', async ({ page, step, until, shot }) => {
  await step('starts with Robbi', async () => {
    await page.getByRole('tab', { name: 'Costumes' }).click();
    const names = await page.locator('.assets li').allInnerTexts();
    expect(names.length === 5 && names[0].includes('robbi-walk-a') && names[4].includes('robbi-stand'), names.join());
    await page.waitForTimeout(400);
    await shot('24-robbi');
    await page.getByRole('tab', { name: 'Code' }).click();
  });
  await step('adds a sprite', async () => {
    await page.getByRole('button', { name: 'Choose a Sprite' }).click();
    await page.getByRole('button', { name: 'Gem' }).click();
    await until(async () => (await page.locator('.sprite-list li').count()) === 2, 'no second sprite');
  });
  await step('imports a sprite from a file in the library', async () => {
    await page.getByRole('button', { name: 'Choose a Sprite' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.waitForTimeout(300);
    await shot('75-import-sprite');
    await page.getByRole('dialog').getByRole('button', { name: 'Import from file' }).click();
    await (await chooser).setFiles('tests/fixtures/walk.gif');
    await page.locator('.sprite-list .tile', { hasText: 'walk' }).waitFor();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await until(async () => (await page.locator('.sprite-list li').count()) === 2, 'still there');
    await page.locator('.sprite-list .tile', { hasText: 'Gem' }).click();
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
  await step('pinching zooms, the wheel moves the view', async () => {
    const percent = async () => parseInt(await page.locator('.zoom button').nth(1).innerText());
    const drawing = () => page.locator('.paint canvas').evaluate((c) => c.toDataURL());
    const b = await page.locator('.paint canvas').boundingBox();
    await page.mouse.move(b.x + b.width / 3, b.y + b.height / 3);
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -20);
    await page.keyboard.up('Control');
    await until(async () => (await percent()) > 200, percent);
    await page.waitForTimeout(100);
    const before = await drawing();
    await page.mouse.wheel(0, 40);
    await until(async () => (await drawing()) !== before, 'view did not move');
    await page.locator('.zoom button').nth(1).click();
    await until(async () => (await percent()) === 100, percent);
  });
  await step('converts to bitmap and paints', async () => {
    await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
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
    await page.getByRole('dialog').getByRole('button', { name: 'Add sound', exact: true }).click();
    const length = () => page.locator('.assets li.selected small').innerText();
    await until(async () => (await length()) === '1.20 s', 'sound not added');
    await page.waitForTimeout(400);
    const wave = page.locator('.wave > div');
    const w = await wave.boundingBox();
    await page.mouse.move(w.x + w.width / 4, w.y + 40);
    await page.keyboard.down('Control');
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -20);
    await page.keyboard.up('Control');
    await until(async () => (await wave.boundingBox()).width > w.width * 2.5, 'wave does not zoom');
    await page.waitForTimeout(100);
    const z = await wave.boundingBox();
    expect(Math.abs((w.x + w.width / 4 - z.x) / z.width - 0.25) < 0.01, 'the point under the pointer moved');
    await shot('35-wave');
    await page.getByRole('button', { name: 'Faster' }).click();
    await until(async () => (await length()) === '0.96 s', `length ${await length()}`);
    await shot('8-sound');
    // The other sprite has none, but shows the way.
    await page.locator('.sprite-list .tile').first().click();
    await shot('13-no-sounds');
    await page.locator('.other-sounds').getByRole('button', { name: /Gem/ }).click();
    await until(async () => (await length()) === '0.96 s', 'did not jump to the sprite with sounds');
  });
    }),
    suite('collections', async ({ page, step, until, shot, goOffline }) => {
      const group = () => page.getByRole('dialog').getByLabel('Collection');
      const cards = () => page.locator('.library .card').count();
      const close = () => page.locator('dialog header .icon-button').click();
      const own = {};
      const compare = async (what, scratch) => {
        await group().selectOption('default');
        await until(async () => (await cards()) > 0, 'default is empty');
        own[what] = await cards();
        await group().selectOption('scratch');
        await until(async () => (await cards()) === scratch, async () => `${await cards()} from Scratch`);
        await group().selectOption('all');
        await until(async () => (await cards()) === scratch + own[what], async () => `${await cards()} in all`);
      };
      await step('sprites come with all costumes and sounds', async () => {
        await page.getByRole('button', { name: 'Choose a Sprite' }).click();
        expect((await group().inputValue()) === 'default', 'does not start with default');
        await compare('sprites', 343);
        await group().selectOption('scratch');
        await page.waitForTimeout(500);
        await shot('20-scratch-sprites');
        await page.getByRole('button', { name: 'Abby', exact: true }).click();
        await until(async () => (await page.locator('.sprite-list li').count()) === 2, 'no second sprite');
        await page.getByRole('tab', { name: 'Costumes' }).click();
        await until(async () => (await page.locator('.assets li').count()) === 4, 'costumes missing');
      });
      await step('costumes, with the group kept', async () => {
        await page.getByRole('button', { name: 'Choose a Costume' }).click();
        expect((await group().inputValue()) === 'scratch', 'group forgotten');
        await compare('costumes', 915);
        await close();
      });
      await step('backdrops fill the stage', async () => {
        await page.getByRole('button', { name: 'Choose a Backdrop' }).first().click();
        await compare('backdrops', 85);
        await group().selectOption('default');
        await until(async () => (await page.locator('.library .card').allInnerTexts()).map((x) => x.trim()).join() === 'Plain,Graph Paper,Waterfall,Forest,School,Underwater,Space', 'other default backdrops');
        await page.waitForTimeout(400);
        await shot('21-default-backdrops');
        const size = () => page.locator('.assets li.selected small').innerText();
        for (const [name, wanted] of [['Forest', '1080×360'], ['School', '1080×360'], ['Underwater', '1080×360'], ['Space', '840×420']]) {
          await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
          await until(async () => (await page.locator('.assets li.selected').innerText()).includes(name) && (await size()).replace(/\s/g, '') === wanted, size);
          await page.waitForTimeout(400);
          await shot(`76-backdrop-${name}`);
          await page.locator('.assets').getByRole('button', { name: 'Choose a Backdrop' }).click();
        }
        await group().selectOption('scratch');
        await page.getByRole('button', { name: 'Arctic', exact: true }).click();
        await until(async () => (await page.locator('.assets li.selected small').innerText()).replace(/\s/g, '') === '480×360', () => page.locator('.assets li.selected small').innerText());
        await page.waitForTimeout(400);
        await shot('21-backdrop');
      });
      await step('sounds can be heard and added', async () => {
        await page.getByRole('tab', { name: 'Sounds' }).click();
        await page.getByRole('button', { name: 'Choose a Sound' }).click();
        await compare('sounds', 354);
        await group().selectOption('scratch');
        const add = page.getByRole('dialog').getByRole('button', { name: 'Add sound' });
        expect(await add.isDisabled(), 'can add nothing');
        const card = page.getByRole('button', { name: 'A Bass', exact: true });
        const icon = () => card.locator('path').getAttribute('d');
        const play = await icon();
        // The sound is short, so note the change instead of looking for it.
        await card.evaluate((el) => {
          new MutationObserver(() => (el.dataset.changed = 'yes')).observe(el, { subtree: true, childList: true, attributeFilter: ['d'] });
        });
        await card.click();
        await until(async () => (await card.getAttribute('data-changed')) === 'yes', 'does not play');
        await until(async () => (await icon()) === play, 'does not stop');
        expect((await card.getAttribute('aria-pressed')) === 'true', 'not selected');
        await shot('22-scratch-sounds');
        await add.click();
        await until(async () => (await page.locator('.assets li.selected small').innerText()) === '1.28 s', 'sound not added');
      });
      await step('the whole collection works offline', async () => {
        const kept = () => page.evaluate(async () => (await (await caches.open('from-scratch-v1')).keys()).filter((r) => r.url.includes('/scratch/')).length);
        for (let i = 0; i < 150 && (await kept()) < 1348; i++) await page.waitForTimeout(200);
        expect((await kept()) === 1348, `${await kept()} files kept`);
        await page.waitForTimeout(700);
        await goOffline(true);
        await page.reload();
        await page.getByRole('button', { name: 'Choose a Sprite' }).click();
        await group().selectOption('scratch');
        await page.getByRole('button', { name: 'Zebra', exact: true }).click();
        await until(async () => (await page.locator('.sprite-list li').count()) === 3, 'not added offline');
        await goOffline(false);
      });
    }),
    suite('pixel art', async ({ page, step, until, shot }) => {
      const dialog = page.getByRole('dialog');
      const board = page.locator('.pixel-board');
      const size = () => page.locator('.pixel-board canvas').evaluate((c) => `${c.width}x${c.height}`);
      // The board as text: one letter per pixel, "." where it is transparent.
      const rows = () => page.locator('.pixel-board canvas').evaluate((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const names = { '0,0,0': 'k', '255,0,77': 'r', '41,173,255': 'b' };
        return Array.from({ length: c.height }, (_, y) => Array.from({ length: c.width }, (_, x) => {
          const i = (y * c.width + x) * 4;
          return d[i + 3] ? names[[...d.slice(i, i + 3)].join()] ?? '?' : '.';
        }).join(''));
      });
      const at = async (x, y) => {
        const [b, n] = [await board.boundingBox(), await size()];
        const [w, h] = n.split('x').map(Number);
        return [b.x + ((x + 0.5) * b.width) / w, b.y + ((y + 0.5) * b.height) / h];
      };
      const draw = async (x0, y0, x1 = x0, y1 = y0, button = 'left') => {
        await page.mouse.move(...(await at(x0, y0)));
        await page.mouse.down({ button });
        await page.mouse.move(...(await at(x1, y1)), { steps: 5 });
        await page.mouse.up({ button });
      };
      const is = (want) => until(async () => JSON.stringify(await rows()) === JSON.stringify(want), async () => `\n${(await rows()).join('\n')}`);
      const color = (hex, button = 'left') => page.locator('.palette').getByRole('button', { name: hex }).last().click({ button });
      const key = (k) => page.keyboard.press(k);
      const menu = async (name) => {
        await page.locator('.assets .add-menu').hover();
        await page.locator('.assets').getByRole('button', { name, exact: true }).click();
      };
      const wipe = async () => { await key('m'); await key('s'); await draw(0, 0, 7, 7); await key('Delete'); await key('Escape'); };
      const empty = Array(8).fill('........');

      await step('starts a small costume', async () => {
        await page.getByRole('tab', { name: 'Costumes' }).click();
        await menu('Pixel art');
        await shot('31-pixel-size');
        await dialog.getByRole('button', { name: '8 × 8', exact: true }).click();
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => (await size()) === '8x8', size);
        await is(empty);
      });
      await step('pen, eraser, right button and undo', async () => {
        await color('#ff004d');
        await color('#29adff', 'right');
        await draw(1, 1, 4, 1);
        await draw(1, 2, 3, 2, 'right');
        await is(['........', '.rrrr...', '.bbb....', ...Array(5).fill('........')]);
        await key('e');
        await draw(2, 1);
        await is(['........', '.r.rr...', '.bbb....', ...Array(5).fill('........')]);
        await key('ControlOrMeta+z');
        await key('ControlOrMeta+z');
        await is(['........', '.rrrr...', ...Array(6).fill('........')]);
        await key('ControlOrMeta+Shift+z');
        await is(['........', '.rrrr...', '.bbb....', ...Array(5).fill('........')]);
        await wipe();
        await is(empty);
      });
      await step('mirror pen, shapes and fill', async () => {
        await key('v');
        await draw(0, 0, 1, 1);
        await is(['r......r', '.r....r.', ...Array(6).fill('........')]);
        await wipe();
        await key('r');
        await draw(1, 1, 5, 4);
        await key('b');
        await draw(2, 2, 2, 2, 'right');
        await is(['........', '.rrrrr..', '.rbbbr..', '.rbbbr..', '.rrrrr..', ...Array(3).fill('........')]);
        await key('a');
        await key('x');
        await draw(1, 1);
        await is(['........', '.bbbbb..', '.bbbbb..', '.bbbbb..', '.bbbbb..', ...Array(3).fill('........')]);
        await key('x');
        await wipe();
        await key('t');
        await draw(0, 0, 7, 0);
        await is(['rbrbrbrb', ...Array(7).fill('........')]);
        await wipe();
      });
      await step('selects, moves, turns and pastes', async () => {
        await key('p');
        await draw(1, 1, 3, 1);
        await key('s');
        await draw(1, 1, 3, 1);
        await draw(2, 1, 4, 3);
        await is([...Array(3).fill('........'), '...rrr..', ...Array(4).fill('........')]);
        await page.getByRole('button', { name: 'Turn by 90°' }).click();
        await is([...Array(2).fill('........'), '....r...', '....r...', '....r...', ...Array(3).fill('........')]);
        await key('ControlOrMeta+c');
        await key('Escape');
        await key('ControlOrMeta+v');
        await draw(3, 3, 0, 3);
        await is([...Array(2).fill('........'), 'r...r...', 'r...r...', 'r...r...', ...Array(3).fill('........')]);
        await key('Escape');
        await page.getByRole('button', { name: 'Flip left to right' }).click();
        await is([...Array(2).fill('........'), '...r...r', '...r...r', '...r...r', ...Array(3).fill('........')]);
      });
      await step('changes the size and plays frames', async () => {
        await page.getByRole('button', { name: 'Change the size' }).click();
        await dialog.getByRole('button', { name: '16 × 16', exact: true }).click();
        await dialog.getByLabel('Scale the picture, too').check();
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => (await size()) === '16x16' && (await rows())[4] === '......rr......rr', async () => (await rows()).join('\n'));
        await page.getByRole('button', { name: 'New frame' }).click();
        await until(async () => (await page.locator('.assets li').count()) === 7, 'no new frame');
        await until(async () => (await rows()).every((r) => /^\.{16}$/.test(r)), 'frame is not empty');
        await key('p');
        await page.getByRole('button', { name: 'Show the previous frame' }).click();
        await draw(2, 2, 12, 6);
        await page.locator('.pixel-onion').waitFor();
        const preview = () => page.locator('.pixel-preview').evaluate((c) => c.toDataURL());
        const now = await preview();
        await until(async () => (await preview()) !== now, 'preview stands still');
        await shot('32-pixel-editor');
      });
      await step('stays pixel art after a reload, sharp on the stage', async () => {
        await until(async () => (await page.getByText('Saved in this browser').count()) > 0, 'not saved');
        await page.reload();
        await page.getByRole('tab', { name: 'Costumes' }).click();
        await until(async () => (await size()) === '16x16', size);
        await page.locator('.sprite-info').getByLabel('Size', { exact: true }).fill('230');
        await key('Enter');
        await page.waitForTimeout(400);
        const colors = await page.getByRole('img', { name: 'Project output' }).evaluate((c) => {
          const d = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
          return new Set(d).size;
        });
        expect(colors === 2, `${colors} colors on the stage`);
      });
      await step('redraws other pictures with fewer pixels', async () => {
        await page.locator('.assets li').first().locator('.tile').click();
        await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
        await page.getByRole('button', { name: 'Pixel editor' }).click();
        await dialog.getByRole('button', { name: '64 × 64', exact: true }).click();
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => (await size()) === '64x64', size);
        await page.waitForTimeout(300);
        await shot('33-pixel-robbi');
        // Back and forth changes nothing.
        const before = await rows();
        await page.getByRole('button', { name: 'Bitmap editor' }).click();
        await page.locator('.bitmap').waitFor();
        await page.getByRole('button', { name: 'Pixel editor' }).click();
        await is(before);
      });
      await step('pinching zooms around the pointer', async () => {
        const [w, h] = (await size()).split('x').map(Number);
        const before = await board.boundingBox();
        const [x, y] = await at(Math.floor(w * 0.3), Math.floor(h * 0.4));
        const cell = async () => { const b = await board.boundingBox(); return [((x - b.x) / b.width) * w, ((y - b.y) / b.height) * h]; };
        const was = await cell();
        await page.mouse.move(x, y);
        await page.keyboard.down('Control');
        for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -20);
        await until(async () => (await board.boundingBox()).width > before.width * 3, 'does not zoom');
        await page.waitForTimeout(100);
        const is = await cell();
        expect(Math.hypot(is[0] - was[0], is[1] - was[1]) < 0.6, `${was} became ${is}`);
        for (let i = 0; i < 9; i++) await page.mouse.wheel(0, 20);
        await page.keyboard.up('Control');
        await until(async () => (await board.boundingBox()).width < before.width, 'does not zoom out');
        await page.locator('.zoom button').nth(1).click();
      });
      await step('converting a drawing asks for the pixel size', async () => {
        const small = page.locator('.assets li.selected small');
        const detail = async () => (await small.innerText()).replace(/\s/g, '');
        await page.locator('.assets li').nth(1).locator('.tile').click();
        await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
        expect((await dialog.getByRole('button', { name: '1', exact: true }).getAttribute('aria-pressed')) === 'true', 'the finest is not the default');
        const fine = await dialog.locator('.bitmap-count').innerText();
        await dialog.getByRole('button', { name: '4', exact: true }).click();
        await until(async () => (await dialog.locator('.bitmap-count').innerText()) !== fine, 'preview does not change');
        await page.waitForTimeout(200);
        await shot('37-pixel-size');
        const [w, h] = (await dialog.locator('.bitmap-count').innerText()).split(' × ').map(Number);
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => (await size()) === `${w}x${h}`, size);
        expect((await detail()) === `${w * 2}×${h * 2}`, await detail());
        // Cancelling leaves the drawing alone.
        await page.locator('.assets li').nth(2).locator('.tile').click();
        await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        expect(await page.getByRole('button', { name: 'Convert to Bitmap' }).isVisible(), 'converted after all');
      });
      await step('makes and paints very fine bitmaps', async () => {
        const saved = async () => {
          const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.assets li.selected').getByRole('button', { name: 'Save to this computer' }).click()]);
          const png = readFileSync(await file.path());
          return [png.readUInt32BE(16), png.readUInt32BE(20)];
        };
        await page.locator('.assets li').nth(2).locator('.tile').click();
        await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
        await dialog.getByRole('spinbutton').fill('2048');
        await until(async () => (await dialog.locator('.bitmap-count').innerText()).startsWith('2048 ×'), () => dialog.locator('.bitmap-count').innerText());
        await shot('38-custom-width');
        await dialog.getByRole('button', { name: 'OK' }).click();
        await page.locator('.bitmap').waitFor();
        await page.waitForTimeout(600);
        const [w, h] = await saved();
        expect(w === 2048 && h > 2048, `${w} × ${h}`);
        const b = await page.locator('.bitmap').boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 10, { steps: 3 });
        await page.mouse.up();
        await page.waitForTimeout(600);
        await shot('39-fine-bitmap');
        const after = await saved();
        expect(after[0] > 1800 && after[1] > 1800, `${after} after painting`);
        await key('ControlOrMeta+z');
      });
      await step('converts all drawings at once', async () => {
        const kinds = async () => (await savedTargets(page))[1].costumes.map((c) => c.format + (c.pixel ?? ''));
        const before = await kinds();
        const drawings = before.filter((k) => k === 'svg').length;
        expect(drawings > 1, `${before}`);
        await page.locator('.assets li').nth(before.indexOf('svg')).locator('.tile').click();
        await page.getByRole('button', { name: 'Convert to Bitmap' }).click();
        await dialog.getByRole('button', { name: '3', exact: true }).click();
        await dialog.getByLabel('Convert all images').check();
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => !(await kinds()).includes('svg'), kinds);
        const after = await kinds();
        // The others stay as they were.
        expect(before.every((k, i) => after[i] === (k === 'svg' ? 'png3' : k)), `${before} became ${after}`);
      });
      await step('animated files become a sprite with all frames', async () => {
        const sprite = async () => (await savedTargets(page)).at(-1);
        // Colours in the middle of the 16 × 12 pixels, two of them red or blue in every frame.
        const pixels = (data) => page.evaluate(async (src) => {
          const img = new Image(); img.src = src; await img.decode();
          const c = new OffscreenCanvas(16, 12).getContext('2d'); c.imageSmoothingEnabled = false; c.drawImage(img, 0, 0, 16, 12);
          return [...c.getImageData(0, 0, 16, 12).data];
        }, data);
        for (const [name, count, back] of [['walk.gif', 4, 0], ['walk.png', 4, 0], ['walk.piskel', 3, 255]]) {
          const chooser = page.waitForEvent('filechooser');
          await page.locator('.sprites .add-menu').hover();
          await page.getByRole('button', { name: 'Upload a sprite picture' }).click();
          await (await chooser).setFiles(`tests/fixtures/${name}`);
          await until(async () => { const s = await sprite(); return s.name.startsWith('walk') && s.costumes.length === count && s.costume === 0; }, `${name} not added`);
          const { costumes } = await sprite();
          expect(costumes.every((c) => c.pixel === 12 && c.width === 96 && c.height === 72), `${name}: ${costumes.map((c) => [c.pixel, c.width, c.height])}`);
          for (const [i, c] of costumes.entries()) {
            const px = await pixels(c.data);
            const at = (x, y) => `${px.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)}`;
            expect(at(1 + i * 3, 2) === '255,0,0,255' && at(i, 11) === '0,0,255,255' && at(i * 3, 2) === `0,${back},0,${back}`, `${name}, frame ${i + 1}: ${at(1 + i * 3, 2)} ${at(i, 11)} ${at(i * 3, 2)}`);
          }
          await page.getByRole('button', { name: 'Delete' }).first().waitFor();
        }
        await page.getByRole('tab', { name: 'Costumes' }).click();
        await page.locator('.pixel-preview').waitFor();
        await shot('40-imported');
        await page.locator('.sprite-list .tile').first().click();
      });
      await step('edits backdrops', async () => {
        await page.locator('.stage-tile > button').click();
        await page.locator('.assets').getByRole('button', { name: 'Choose a Backdrop' }).click();
        await dialog.getByRole('button', { name: 'Waterfall' }).click();
        await until(async () => (await size()) === '540x180', size);
        await page.locator('.pixel-side').getByText('540 × 180').waitFor();
        // Backdrops are no frames of an animation.
        expect(!(await page.locator('.pixel-preview, .fps, .pixel-onion').count()), 'shows an animation');
        for (const name of ['New frame', 'Show the previous frame']) expect(!(await page.getByRole('button', { name }).count()), `offers "${name}"`);
        await shot('77-pixel-backdrop');
        await key('p');
        await draw(100, 100, 140, 120);
        await page.waitForTimeout(300);
        await until(async () => (await page.locator('.assets li.selected small').innerText()).replace(/\s/g, '') === '1080×360', 'other size');
        await shot('34-pixel-backdrop');
        await menu('Pixel art');
        await dialog.getByRole('button', { name: '48 × 36', exact: true }).click();
        await dialog.getByRole('button', { name: 'OK' }).click();
        await until(async () => (await size()) === '48x36', size);
        await until(async () => (await page.locator('.assets li.selected small').innerText()).replace(/\s/g, '') === '480×360', 'does not fill the stage');
      });
    }),
    suite('tracing', async ({ page, step, until, shot }) => {
      const convert = (to) => page.getByRole('button', { name: `Convert to ${to}`, exact: true });
      const dialog = page.getByRole('dialog');
      const saved = async () => {
        const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.assets li.selected').getByRole('button', { name: 'Save to this computer' }).click()]);
        return readFileSync(await file.path(), 'utf8');
      };
      const stage = () => page.getByRole('img', { name: 'Project output' }).evaluate((c) => [...c.getContext('2d').getImageData(0, 0, c.width, c.height).data]);
      // Mean difference per colour channel, only where one of the two pictures is not white.
      const difference = (a, b) => {
        let [sum, n] = [0, 0];
        for (let i = 0; i < a.length; i++) if (a[i] < 250 || b[i] < 250) { sum += Math.abs(a[i] - b[i]); n++; }
        return sum / n;
      };
      await step('turns a bitmap into shapes', async () => {
        await page.getByRole('tab', { name: 'Costumes' }).click();
        await convert('Bitmap').click();
        await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
        await convert('Vector').waitFor();
        await page.waitForTimeout(400);
        const before = await stage();
        await convert('Vector').click();
        await convert('Bitmap').waitFor({ timeout: 20000 });
        expect((await dialog.count()) === 0, 'dialog still open');
        await page.waitForTimeout(400);
        const svg = await saved();
        const shapes = svg.match(/<path/g)?.length ?? 0;
        expect(!svg.includes('<image') && shapes > 20 && shapes < 300, `${shapes} shapes`);
        const off = difference(before, await stage());
        expect(off < 12, `differs by ${off}`);
        await shot('28-traced');
        // The editor reads the shapes and writes them again.
        await page.getByRole('button', { name: 'Flip left to right' }).waitFor();
        const board = await page.locator('.paint canvas').boundingBox();
        await page.mouse.click(board.x + board.width / 2, board.y + board.height / 2);
        await page.keyboard.press('Delete');
        await page.waitForTimeout(300);
        const left = (await saved()).match(/<path/g)?.length ?? 0;
        expect(left > 10 && left < shapes, `${left} of ${shapes} shapes left`);
        await page.keyboard.press('ControlOrMeta+z');
        await page.waitForTimeout(300);
        const again = difference(before, await stage());
        expect(again < 12, `differs by ${again} after undo`);
      });
      await step('a large picture can be cancelled and converted', async () => {
        await page.locator('.stage-tile > button').click();
        await page.locator('.assets').getByRole('button', { name: 'Choose a Backdrop' }).click();
        await dialog.getByRole('button', { name: 'Waterfall' }).click();
        await convert('Vector').click();
        await dialog.getByRole('progressbar').waitFor();
        await shot('29-converting');
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await page.waitForTimeout(500);
        expect(await convert('Vector').isVisible(), 'converted after all');
        const before = await stage();
        await convert('Vector').click();
        await convert('Bitmap').waitFor({ timeout: 40000 });
        await until(async () => (await page.locator('.assets li.selected small').innerText()).replace(/\s/g, '') === '1080×360', 'other size');
        await page.waitForTimeout(800);
        const off = difference(before, await stage());
        await shot('30-traced-backdrop');
        expect(off < 25, `differs by ${off}`);
      });
    }),
    suite('backdrops', async ({ page, step, until, shot }) => {
      const mod = 'ControlOrMeta';
      const menu = async (name) => {
        await page.locator('.assets .add-menu').hover();
        await page.locator('.assets').getByRole('button', { name, exact: true }).click();
      };
      const dialog = page.getByRole('dialog');
      const selected = page.locator('.assets li.selected');
      const detail = async () => (await selected.locator('small').innerText()).replace(/\s/g, '');
      const isSize = (size) => until(async () => (await detail()) === size, detail);
      const remove = () => selected.getByRole('button', { name: 'Delete' });
      // Colours on the stage, measured in stage units from the top left.
      const at = (x, y) => page.getByRole('img', { name: 'Project output' }).evaluate((c, [x, y]) => [...c.getContext('2d').getImageData(x * 2, y * 2, 1, 1).data].slice(0, 3), [x, y]);
      const near = (a, b, by = 14) => a.every((v, i) => Math.abs(v - b[i]) <= by);
      const shows = (x, y, color, by) => until(async () => near(await at(x, y), color, by), async () => `${await at(x, y)} at ${x},${y} instead of ${color}`);
      const spots = [[20, 30], [60, 200], [440, 60], [460, 300], [400, 150]];
      const look = () => Promise.all(spots.map(([x, y]) => at(x, y)));
      // The board shows 24 units more than the stage.
      const paintedX = (b) => Math.round(240 + 150 / Math.min(b.width / 504, b.height / 384));
      const slider = (v) => dialog.getByRole('slider').fill(String(v));
      const adjust = () => page.getByRole('button', { name: 'Size and position' }).click();
      const ok = () => dialog.getByRole('button', { name: 'OK' }).click();
      await step('a backdrop chosen from the stage opens in the editor', async () => {
        await page.locator('.stage-tile').getByRole('button', { name: 'Choose a Backdrop' }).click();
        await dialog.getByRole('button', { name: 'Graph Paper' }).click();
        await until(async () => (await selected.innerText().catch(() => '')).includes('Graph Paper'), 'not in the editor');
      });
      await step('the stage lists all backdrops, a click opens one', async () => {
        const list = page.locator('.stage-backdrops button');
        await until(async () => (await list.count()) === 2, () => list.count());
        await page.locator('.sprite-list .tile').first().click();
        await page.getByRole('tab', { name: 'Code' }).click();
        await list.first().click();
        await until(async () => (await selected.innerText().catch(() => '')).includes('Plain'), 'Plain is not open');
        expect((await list.first().getAttribute('aria-pressed')) === 'true', 'not marked');
        await shot('36-stage-backdrops');
        await list.last().click();
        await until(async () => (await selected.innerText()).includes('Graph Paper'), 'Graph Paper is not open');
        await remove().click();
      });
      await step('adds a plain color', async () => {
        await menu('Color or gradient');
        await dialog.getByLabel('Color', { exact: true }).fill('#336699');
        await dialog.getByRole('button', { name: 'Add' }).click();
        await isSize('480×360');
        await shows(20, 20, [51, 102, 153], 2);
      });
      await step('adds a gradient that can be edited', async () => {
        await menu('Color or gradient');
        await dialog.getByLabel('Gradient').check();
        await dialog.getByLabel('Color', { exact: true }).fill('#ff0000');
        await dialog.getByLabel('Second color').fill('#0000ff');
        for (const way of ['right', 'diagonal', 'center', 'down']) await dialog.getByLabel('Direction').selectOption(way);
        await page.waitForTimeout(200);
        await shot('25-gradient');
        await dialog.getByRole('button', { name: 'Add' }).click();
        await shows(20, 3, [255, 0, 0]);
        await shows(20, 356, [0, 0, 255]);
        // Drawing on it makes the vector editor write it anew.
        await page.locator('.paint .tools').getByRole('button', { name: 'Rectangle' }).click();
        const board = await page.locator('.paint canvas').boundingBox();
        await page.mouse.move(board.x + board.width / 2 + 120, board.y + board.height / 2 - 20);
        await page.mouse.down();
        await page.mouse.move(board.x + board.width / 2 + 180, board.y + board.height / 2 + 20, { steps: 4 });
        await page.mouse.up();
        await shows(paintedX(board), 180, [228, 87, 46]);
        await shows(20, 3, [255, 0, 0]);
        await shows(20, 356, [0, 0, 255]);
      });
      await step('without a backdrop the stage is white', async () => {
        await remove().click();
        await remove().click();
        await until(async () => (await page.locator('.assets li').count()) === 1, 'not removed');
        expect((await remove().count()) === 0, 'plain white can be removed');
        await menu('Choose a Backdrop');
        await dialog.getByRole('button', { name: 'Graph Paper' }).click();
        await until(async () => (await page.locator('.assets li').count()) === 2, 'not added');
        await page.locator('.assets li').first().locator('.tile').click();
        await remove().click();
        await until(async () => (await selected.innerText()).includes('Graph Paper'), 'graph paper is not next');
        await remove().click();
        await until(async () => (await selected.innerText()).includes('Plain'), 'not plain');
        await shows(240, 100, [255, 255, 255], 0);
      });
      await step('moves and scales a backdrop larger than the stage', async () => {
        await menu('Choose a Backdrop');
        await dialog.getByRole('button', { name: 'Waterfall' }).click();
        await isSize('1080×360');
        await page.waitForTimeout(300);
        const left = await look();
        await adjust();
        const box = await dialog.getByRole('group', { name: 'Backdrop' }).boundingBox();
        await page.mouse.move(box.x + 300, box.y + 100);
        await page.mouse.down();
        await page.mouse.move(box.x + 100, box.y + 160, { steps: 5 });
        await page.mouse.up();
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(100);
        await shot('26-adjust');
        await ok();
        await isSize('1080×360');
        // Moved by 200 or 201, depending on whether the keys reach the picture.
        await until(async () => near(await at(200, 30), left[2], 60) || JSON.stringify(await look()) !== JSON.stringify(left), 'nothing moved');
        await adjust();
        await slider(200);
        await ok();
        await isSize('2160×720');
        await adjust();
        await dialog.getByRole('button', { name: 'Show the whole picture' }).click();
        await ok();
        await isSize('480×160');
        await shows(240, 20, [255, 255, 255], 0);
        await adjust();
        await dialog.getByRole('button', { name: 'Fill the stage' }).click();
        await ok();
        await isSize('1080×360');
      });
      await step('painting keeps what lies outside the stage', async () => {
        await page.getByRole('button', { name: 'Bitmap editor' }).click();
        await page.locator('.bitmap').waitFor();
        await page.waitForTimeout(400);
        const before = await look();
        await page.locator('.paint canvas').click({ position: { x: 200, y: 200 } });
        await page.waitForTimeout(300);
        await isSize('1080×360');
        await page.getByRole('button', { name: 'Flip left to right' }).click();
        await page.waitForTimeout(300);
        await isSize('1080×360');
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await page.waitForTimeout(300);
        const after = await look();
        expect(before.every((c, i) => near(c, after[i], 4)), `${before} became ${after}`);
        await adjust();
        await dialog.getByRole('group', { name: 'Backdrop' }).focus();
        for (let i = 0; i < 30; i++) await page.keyboard.press('Shift+ArrowLeft');
        await ok();
        await page.waitForTimeout(300);
        await shot('27-moved');
        // The far right of the picture is brown soil, not white.
        expect(!near(await at(470, 340), [255, 255, 255], 40), 'the outside is gone');
      });
      await step('an uploaded picture fills the stage and survives .sb3', async () => {
        const chooser = page.waitForEvent('filechooser');
        await menu('Upload a backdrop');
        await (await chooser).setFiles('src/assets/backdrops/waterfall.png');
        await isSize('1080×360');
        await adjust();
        await slider(130);
        await ok();
        await isSize('1404×468');
        await page.waitForTimeout(400);
        const before = await look();
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'Export' }).click();
        const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Scratch 3/ }).click()]);
        const open = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'Open project file' }).click();
        await (await open).setFiles({ name: 'back.sb3', mimeType: 'application/zip', buffer: readFileSync(await file.path()) });
        await until(async () => (await page.getByLabel('Project name').inputValue()) === 'back', 'not opened');
        await page.waitForTimeout(500);
        const after = await look();
        expect(before.every((c, i) => near(c, after[i], 25)), `${before} became ${after}`);
      });
      await step('scales drawings, too', async () => {
        await page.locator('.stage-tile > button').click();
        await page.getByRole('tab', { name: 'Backdrops' }).click();
        const chooser = page.waitForEvent('filechooser');
        await menu('Upload a backdrop');
        await (await chooser).setFiles({ name: 'two.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><rect width="100" height="50" fill="#ff0000"/><rect x="100" width="100" height="50" fill="#0000ff"/></svg>') });
        await isSize('1440×360');
        await shows(230, 60, [255, 0, 0], 2);
        await shows(250, 60, [0, 0, 255], 2);
        await adjust();
        await dialog.getByRole('group', { name: 'Backdrop' }).focus();
        for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight');
        await ok();
        await shows(330, 100, [255, 0, 0], 2);
        await shows(350, 100, [0, 0, 255], 2);
        await page.locator('.paint .tools').getByRole('button', { name: 'Rectangle' }).click();
        const board = await page.locator('.paint canvas').boundingBox();
        await page.mouse.move(board.x + board.width / 2 + 120, board.y + board.height / 2 - 20);
        await page.mouse.down();
        await page.mouse.move(board.x + board.width / 2 + 180, board.y + board.height / 2 + 20, { steps: 4 });
        await page.mouse.up();
        await shows(paintedX(board), 180, [228, 87, 46]);
        await shows(330, 100, [255, 0, 0], 2);
        await shows(350, 100, [0, 0, 255], 2);
      });
    }),
    suite('editing blocks', async ({ page, step, until, shot, view, text, type, field }) => {
      const mod = 'ControlOrMeta';
      const on = (kind) => page.locator(`.blocklySvg > g .blocklyBlockCanvas .${kind}`);
      const blocks = (kind) => page.locator('.blocklySvg > g .blocklyBlockCanvas .blocklyDraggable:not(.blocklyShadow)', kind ? { hasText: kind } : {});
      const load = async (code) => {
        await view('JavaScript');
        await type(code);
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        await view('Blocks');
        await page.waitForTimeout(400);
      };
      const code = async () => {
        await view('JavaScript');
        const now = await text();
        await view('Blocks');
        await page.waitForTimeout(400);
        return now;
      };
      // Clicking a block also runs its script, so these only turn the sprite.
      const STACK = 'whenKeyPressed("a", () => {\n  turnRight(1);\n  turnLeft(2);\n  setSize(100);\n});\n';
      const pick = async (kind, { clicks = 1, button = 'left', modifier } = {}) => {
        // Otherwise two picks in a row count as a double click.
        await page.waitForTimeout(600);
        const b = await blocks(kind).last().boundingBox();
        if (modifier) await page.keyboard.down(modifier);
        for (let n = 1; n <= clicks; n++) {
          if (n > 1) await page.waitForTimeout(120);
          await page.mouse.click(b.x + 10, b.y + 12, { clickCount: n, button });
        }
        if (modifier) await page.keyboard.up(modifier);
        await page.waitForTimeout(150);
      };
      const left = (n) => until(async () => (await blocks().count()) === n, async () => `${await blocks().count()} blocks instead of ${n}`);
      const outlined = () => page.evaluate(() => [...document.querySelectorAll('.blocklySvg > g .blocklyBlockCanvas .blocklyDraggable:not(.blocklyShadow) > .blocklyPath:not(.blocklyPathSelected)')].filter((p) => getComputedStyle(p).stroke === 'rgb(255, 229, 0)').length);
      await step('typing into a block changes the running program', async () => {
        await load('whenFlagClicked(() => {\n  while (true) {\n    setX(5);\n  }\n});\n');
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => (await field('x').inputValue()) === '5', () => field('x').inputValue());
        const b = await on('slot_num').first().boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await page.locator('.blocklyHtmlInput').fill('77');
        // Not confirmed with Enter yet.
        await until(async () => (await field('x').inputValue()) === '77', async () => `x is ${await field('x').inputValue()}`);
        await page.keyboard.press('Enter');
        expect(await page.locator('.halt.active').count(), 'the program stopped');
      });
      /** Presses in the middle of something and moves, up counting positive. */
      const pull = async (locator, up, side = 0) => {
        const b = await locator.boundingBox();
        const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx + side, cy - up, { steps: 10 });
        await page.mouse.up();
      };
      await step('moving up or down on a number changes it', async () => {
        const x = () => field('x').inputValue();
        const slot = on('slot_num').first();
        // The program sets x to 77 over and over.
        await until(async () => (await x()) === '77', x);
        // Quick edits of one field are a single step to undo.
        await page.waitForTimeout(1600);
        await pull(slot, 40);
        await until(async () => (await x()) === '97', x);
        expect((await blocks().count()) === 3 && !(await page.locator('.blocklyHtmlInput').count()), 'dragged or opened');
        await page.waitForTimeout(600);
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await until(async () => (await x()) === '77', async () => `not one step: ${await x()}`);
        // Also while it is being edited.
        const b = await slot.boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await page.locator('.blocklyHtmlInput').waitFor();
        await pull(page.locator('.blocklyHtmlInput'), -40);
        await until(async () => (await x()) === '57', x);
        await page.keyboard.press('Enter');
        // Sideways it is still the block that moves.
        const home = await slot.boundingBox();
        await pull(slot, 0, 200);
        await page.waitForTimeout(300);
        expect((await slot.boundingBox()).x > home.x + 100, 'the block did not move');
        await page.getByRole('button', { name: 'Stop all' }).click();
      });
      await step('in the interface as well', async () => {
        await field('y').fill('0');
        await field('y').press('Enter');
        const y = () => field('y').inputValue();
        await pull(field('y'), 60);
        await until(async () => (await y()) === '30', y);
        await page.waitForTimeout(400);
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await until(async () => (await y()) === '0', async () => `not one step: ${await y()}`);
        await page.getByRole('button', { name: 'Settings' }).click();
        const keep = page.getByLabel('Number of stored projects');
        await keep.scrollIntoViewIfNeeded();
        const before = Number(await keep.inputValue());
        await pull(keep, 10);
        await until(async () => Number(await keep.inputValue()) === before + 5, () => keep.inputValue());
        expect(await keep.isVisible(), 'the window closed');
        await page.locator('dialog header .icon-button').click();
        await load('whenFlagClicked(() => {\n  while (true) {\n    setX(77);\n  }\n});\n');
        await page.getByRole('button', { name: 'Green flag' }).click();
      });
      await step('so does editing the code', async () => {
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  while (true) {\n    setX(5);\n    setY(33);\n  }\n});\n');
        await until(async () => (await field('y').inputValue()) === '33' && (await field('x').inputValue()) === '5', async () => `y is ${await field('y').inputValue()}`);
        await page.getByRole('button', { name: 'Stop all' }).click();
      });
      await step('removing blocks changes the running program', async () => {
        const x = async () => Number(await field('x').inputValue());
        const angle = async () => Number(await field('Direction').inputValue());
        const start = async () => {
          await load('whenFlagClicked(() => {\n  while (true) {\n    changeX(1);\n    turnRight(1);\n  }\n});\n');
          await page.getByRole('button', { name: 'Green flag' }).click();
          await page.waitForTimeout(300);
        };
        /** What still changes. */
        const moving = async () => {
          await page.waitForTimeout(300);
          const [x1, a1] = [await x(), await angle()];
          await page.waitForTimeout(400);
          return [(await x()) !== x1, (await angle()) !== a1].join();
        };
        await start();
        await pick('turn');
        expect((await moving()) === 'true,true', 'selecting a block stopped the script');
        await page.keyboard.press('Delete');
        const deleted = await moving();
        expect(deleted === 'true,false', `after deleting turn: ${deleted}`);
        await start();
        const b = await blocks('forever').last().boundingBox();
        await page.mouse.move(b.x + 10, b.y + 12);
        await page.mouse.down();
        await page.mouse.move(b.x + 220, b.y + 250, { steps: 8 });
        await page.mouse.up();
        const dragged = await moving();
        expect(dragged === 'false,false', `after dragging the loop out: ${dragged}`);
      });
      await step('deleting a block that has run shows at once, and so does undoing it', async () => {
        await field('x').fill('0');
        await field('x').press('Enter');
        await field('Direction').fill('90');
        await field('Direction').press('Enter');
        await load('whenFlagClicked(() => {\n  setX(40);\n  turnRight(30);\n  changeX(5);\n});\n');
        await page.getByRole('button', { name: 'Green flag' }).click();
        const now = async () => `${await field('x').inputValue()} ${await field('Direction').inputValue()}`;
        await until(async () => (await now()) === '45 120', now);
        const undo = () => page.getByRole('button', { name: 'Undo', exact: true }).click();
        // Selecting a block runs its script once more. Undo goes back to right before the block was deleted.
        await pick('turn');
        await until(async () => (await now()) === '45 150', now);
        await page.keyboard.press('Delete');
        await until(async () => (await now()) === '45 90', now);
        await undo();
        await until(async () => (await now()) === '45 150', now);
        await page.waitForTimeout(400);
        await pick('set x');
        await until(async () => (await now()) === '45 180', now);
        await page.keyboard.press('Delete');
        await until(async () => (await now()) === '5 180', now);
        await undo();
        await until(async () => (await now()) === '45 180', now);
        await page.waitForTimeout(400);
        // Dragged out of the script it no longer counts either.
        const b = await blocks('turn').last().boundingBox();
        await page.mouse.move(b.x + 10, b.y + 12);
        await page.mouse.down();
        await page.mouse.move(b.x + 220, b.y + 250, { steps: 8 });
        await page.mouse.up();
        await until(async () => (await now()) === '45 90', now);
      });
      await step('a click selects one block, with or without modifier keys', async () => {
        for (const modifier of [undefined, 'Alt', 'Shift']) {
          await load(STACK);
          await pick('turn', { modifier });
          expect((await outlined()) === 0, `${modifier}: others outlined`);
          if (!modifier) await shot('26-single-block');
          await page.keyboard.press('Delete');
          await left(3);
          const now = await code();
          expect(now.includes('setSize(100)') && now.includes('turnRight(1)') && !now.includes('turnLeft'), now);
        }
      });
      await step('a double click selects everything attached, too', async () => {
        for (const modifier of [undefined, 'Alt']) {
          await load(STACK);
          const before = Number(await field('Direction').inputValue());
          await pick('turn', { clicks: 2, modifier });
          const n = await outlined();
          expect(n === 1, `${n} attached blocks outlined below the second turn`);
          const turned = before - Number(await field('Direction').inputValue());
          expect(turned === 1, `the script turned the sprite by ${turned} instead of running once`);
          await shot('25-whole-stack');
          await page.keyboard.press('Delete');
          await left(2);
          // Blockly records changes for undo a moment later.
          await page.waitForTimeout(100);
          await page.keyboard.press(`${mod}+z`);
          await left(4);
        }
      });
      await step('the menu of a selected stack covers all of it', async () => {
        await load(STACK);
        await pick('turn', { button: 'right' });
        await page.getByText('Delete Block', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await pick('turn', { clicks: 2 });
        await pick('turn', { button: 'right' });
        await page.getByText('Delete 2 Blocks', { exact: true }).click();
        await left(2);
      });
      await step('copies one block or the whole stack', async () => {
        for (const [clicks, n] of [[1, 5], [2, 6]]) {
          await load(STACK);
          await pick('turn', { clicks });
          await page.keyboard.press(`${mod}+c`);
          await page.keyboard.press(`${mod}+v`);
          await left(n);
        }
      });
      await step('dragging moves what is selected', async () => {
        const drag = async (kind) => {
          await page.waitForTimeout(600);
          const b = await blocks(kind).last().boundingBox();
          await page.mouse.move(b.x + 10, b.y + 12);
          await page.mouse.down();
          await page.mouse.move(b.x + 200, b.y + 160, { steps: 8 });
          await page.mouse.up();
          await page.waitForTimeout(300);
        };
        const ONE = /turnRight\(1\);\n  setSize\(100\);\n\}\);\n\nturnLeft\(2\);\n?$/;
        const ALL = /turnRight\(1\);\n\}\);\n\nturnLeft\(2\);\nsetSize\(100\);\n?$/;
        for (const [clicks, result] of [[0, ONE], [1, ONE], [2, ALL]]) {
          await load(STACK);
          if (clicks) await pick('turn', { clicks });
          await drag('turn');
          // What was dragged is still selected.
          expect((await outlined()) === (clicks === 2 ? 1 : 0), `${clicks} clicks: wrong outline after dragging`);
          const now = await code();
          expect(result.test(now), `${clicks} clicks: ${now}`);
        }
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
        // The tick boxes are drawn anew with every zoom step, so one may be gone just when it is measured.
        const tickLeft = async () => {
          let box = null;
          await until(async () => (box = await page.locator('.fsTick').first().boundingBox()), 'no tick box');
          return box.x;
        };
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
      await step('a decimal comma becomes a point', async () => {
        const slot = page.locator('.blocklyFlyout .blocklyDraggable', { hasText: /wait.*seconds/ }).first().locator('.slot_num').first();
        await palette('Control');
        await page.waitForTimeout(500);
        const b = await slot.boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        const input = page.locator('.blocklyHtmlInput');
        await input.fill('');
        await input.pressSequentially('0,1');
        await input.press('Enter');
        await until(async () => (await slot.textContent()).trim() === '0.1', () => slot.textContent());
        await field('Size').fill('62,5');
        await field('Size').press('Enter');
        await until(async () => ['62.5', '63'].includes(await field('Size').inputValue()), () => field('Size').inputValue());
        await field('Size').fill('100');
        await field('Size').press('Enter');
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
    suite('text', async ({ page, step, until, shot, view, type, text }) => {
      // How many pixels of the stage are close to a colour.
      const count = (rgb) => page.locator('.stage canvas').first().evaluate((c, rgb) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (rgb.every((v, k) => Math.abs(d[i + k] - v) < 12)) n++;
        return n;
      }, rgb);
      const RED = [255, 0, 0];
      const run = async (code) => {
        await type(`whenFlagClicked(() => {\n  hide();\n  ${code}\n});\n`);
        await page.waitForTimeout(500);
        await page.getByRole('button', { name: 'Green flag' }).click();
      };
      await step('shows its version next to the logo', async () => {
        const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
        expect((await page.locator('.brand').innerText()).trim() === version.replace('-', ' '), 'wrong version');
      });
      await step('the category Text is offered below the +', async () => {
        await page.getByRole('button', { name: 'More categories' }).click();
        await page.getByRole('menuitemcheckbox', { name: /^Text/ }).click();
        await page.keyboard.press('Escape');
        await until(async () => (await page.locator('.blocklyToolboxCategoryLabel').allInnerTexts()).at(-1) === 'Text', 'no category');
        await page.waitForTimeout(700);
        await shot('70-text-palette');
      });
      await step('writes on the stage, also for a hidden sprite and after the program', async () => {
        await view('JavaScript');
        await run('showText("Game over", 0, 0, "Impact", "regular", 60, "#ff0000", "center", "drop shadow");');
        await until(async () => (await count(RED)) > 3000, async () => `${await count(RED)} red pixels`);
        await page.waitForTimeout(300);
        expect((await count(RED)) > 3000, 'gone after the program');
        await shot('71-text-shadow');
      });
      await step('has styles, a border and several lines', async () => {
        await run('show();\n  setSize(300);\n  showText("A longer text that needs more than one line", 0, 0, "Georgia", "strikethrough", 48, "#ff0000", "center", "white border");');
        await page.waitForTimeout(500);
        expect((await count(RED)) > 3000, 'no text');
        await shot('72-text-border');
      });
      await step('is aligned to x: it starts there, is centered on it or ends there', async () => {
        const edges = () => page.locator('.stage canvas').first().evaluate((c) => {
          const { width: w, height: h } = c;
          const d = c.getContext('2d').getImageData(0, 0, w, h).data;
          let [min, max] = [Infinity, -Infinity];
          for (let i = 0; i < d.length; i += 4) if (d[i] > 243 && d[i + 1] < 12 && d[i + 2] < 12) { const x = (i / 4) % w; min = Math.min(min, x); max = Math.max(max, x); }
          return [min, max].map((x) => Math.round((x / w) * 480 - 240));
        });
        const near = (a, b) => Math.abs(a - b) <= 8;
        for (const [align, fits] of [['left', ([a, b]) => near(a, 20) && b > 80], ['right', ([a, b]) => near(b, 20) && a < -40], ['center', ([a, b]) => near((a + b) / 2, 20)]]) {
          // Struck through, as the bar has to follow.
          await run(`showText("Hello Hi", 20, 0, "Arial", "strikethrough", 60, "#ff0000", "${align}", "no effect");`);
          await until(async () => fits(await edges()), async () => `${align}: ${await edges()}`);
        }
        await run('showText("A longer text that needs more than one line", 200, 0, "Arial", "bold", 40, "#ff0000", "right", "no effect");');
        await page.waitForTimeout(500);
        await shot('75-text-right');
      });
      await step('an empty text removes it', async () => {
        await run('showText("Hi", 0, 0, "Arial", "bold", 80, "#ff0000", "center", "no effect");\n  wait(0.5);\n  showText("", 0, 0, "Arial", "bold", 80, "#ff0000", "center", "no effect");');
        await until(async () => (await count(RED)) > 1000, 'no text');
        await until(async () => (await count(RED)) === 0, 'still there');
      });
      await step('becomes blocks', async () => {
        await run('showText("Hi", 0, 0, "Arial", "bold", 80, "#ff0000", "center", "no effect");');
        await until(async () => (await count(RED)) > 1000, 'no text');
        await view('Blocks');
        await page.waitForTimeout(500);
        await shot('73-text-block');
      });
      await step('changing a value in the block shows on the stage at once', async () => {
        const slot = async (n, value) => {
          const b = await page.locator('.blocklySvg > g .blocklyBlockCanvas .slot_num').nth(n).boundingBox();
          await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await page.locator('.blocklyHtmlInput').fill(value);
        };
        const before = await count(RED);
        // Size, while still typing.
        await slot(2, '160');
        await until(async () => (await count(RED)) > before * 2.5, 'not larger');
        await page.keyboard.press('Enter');
        await slot(0, '900');
        await until(async () => (await count(RED)) === 0, 'did not move away');
        await page.keyboard.press('Enter');
        expect(!(await page.locator('.halt.active').count()), 'started the program');
        await page.waitForTimeout(600);
        // One step takes back one edit, and the stage follows.
        const undo = page.getByRole('button', { name: 'Undo', exact: true });
        await undo.click();
        await until(async () => (await count(RED)) > before * 2.5, 'undo of x does not show');
        await undo.click();
        await until(async () => Math.abs((await count(RED)) - before) < 50, 'undo of the size does not show');
        const redo = page.getByRole('button', { name: 'Redo', exact: true });
        await redo.click();
        await until(async () => (await count(RED)) > before * 2.5, 'redo does not show');
        await shot('74-text-edited');
      });
      await step('several lines can be pasted into a text', async () => {
        await view('JavaScript');
        await run('showText("Hi", 0, 0, "Arial", "bold", 60, "#ff0000", "center", "no effect");');
        await view('Blocks');
        await page.waitForTimeout(500);
        const slot = page.locator('.blocklySvg > g .blocklyBlockCanvas .slot_text').first();
        const input = page.locator('.blocklyHtmlInput');
        const open = async () => { const b = await slot.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await input.waitFor(); };
        const before = await count(RED);
        await open();
        // Pressing the keys needs access to the clipboard, so the event stands in for it.
        await input.evaluate((i) => {
          i.select();
          const data = new DataTransfer();
          data.setData('text/plain', 'One\r\nTwo\r\nThree\r\n');
          i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        });
        expect((await input.inputValue()) === 'One↵Two↵Three', await input.inputValue());
        await until(async () => (await count(RED)) > before * 2.5, 'does not show at once');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        expect((await slot.textContent()).includes('One↵Two↵Three'), await slot.textContent());
        await shot('76-text-lines');
        // Opening and leaving it changes nothing, typing keeps the lines.
        await open();
        await page.keyboard.press('End');
        await page.keyboard.type('!');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        for (const [name, start] of [['JavaScript', 'showText('], ['Python', 'show_text(']]) {
          await view(name);
          await until(async () => (await text()).includes(`${start}"One\\nTwo\\nThree!"`), text);
        }
      });
      await step('so does the position of a sprite', async () => {
        await view('JavaScript');
        await run('goToXY(10, 20);');
        const x = () => page.locator('.sprite-info').getByLabel('x', { exact: true }).inputValue();
        await until(async () => (await x()) === '10', x);
        await view('Blocks');
        await page.waitForTimeout(500);
        const b = await page.locator('.blocklySvg > g .blocklyBlockCanvas .slot_num').first().boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await page.locator('.blocklyHtmlInput').fill('70');
        await until(async () => (await x()) === '70', x);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(600);
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await until(async () => (await x()) === '10', x);
        await page.getByRole('button', { name: 'Redo', exact: true }).click();
        await until(async () => (await x()) === '70', x);
      });
    }),
    suite('speech', async ({ page, step, until, shot, view, type, goOffline }) => {
  if (!existsSync('dist/voices/german/model.gguf')) throw new Error('No voices: run `npm run voices` and build again');
  const card = page.locator('.voice-status');
  const heard = () => page.evaluate(() => window.heard);
  const go = () => page.getByRole('button', { name: 'Green flag' }).click();
  const program = (code) => type(`whenFlagClicked(() => {\n  ${code}\n});\n`);
  const requests = [];
  page.on('request', (r) => r.url().includes('/voices/') && requests.push(r.url().split('/voices/')[1]));
  // What is played, with its length and loudness.
  await page.evaluate(() => {
    window.heard = [];
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const x = this.buffer.getChannelData(0);
      window.heard.push({ secs: this.buffer.duration, level: Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) });
      return start.apply(this, args);
    };
  });
  let hold = null;
  await page.route('**/voices/**', async (route) => { await hold; await route.continue(); });

  await step('nothing is downloaded before the block runs', async () => {
    await view('JavaScript');
    await program('speak("Hello! You have 12 points.", "female", "English");\n  say("done");');
    await page.waitForTimeout(500);
    expect(!requests.length, requests.join());
  });
  await step('shows the download, which can be cancelled', async () => {
    let release;
    hold = new Promise((r) => (release = r));
    await go();
    await card.getByText('Downloading the English voice').waitFor();
    await card.getByText('Please wait.').waitFor();
    await shot('60-voice-download');
    await card.getByRole('button', { name: 'Cancel' }).click();
    await card.waitFor({ state: 'detached' });
    release();
    hold = null;
    expect(!(await heard()).length, 'spoke without a voice');
  });
  await step('without a connection it says so', async () => {
    await goOffline(true);
    await go();
    await card.getByText('Check your internet connection').waitFor();
    await shot('61-voice-offline');
    await goOffline(false);
  });
  await step('downloads the voice and speaks', async () => {
    // Slow enough to see the progress.
    await page.unroute('**/voices/**');
    const network = await page.context().newCDPSession(page);
    const limit = (downloadThroughput) => network.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput, uploadThroughput: -1 });
    await network.send('Network.enable');
    await limit(8e6);
    await go();
    const amounts = new Set();
    await until(async () => amounts.add(await card.locator('.amount').innerText().catch(() => '')) && [...amounts].some((a) => /^([5-9]|1\d) of (29|30) MB$/.test(a)), () => `saw ${[...amounts].join(', ')}`);
    await shot('63-voice-progress');
    await page.getByRole('button', { name: 'Small stage' }).click();
    await shot('64-voice-progress-small');
    await page.getByRole('button', { name: 'Large stage' }).click();
    await limit(-1);
    await until(async () => (await heard()).length === 1, async () => `heard ${JSON.stringify(await heard())}, ${await page.locator('.stage').innerText()}`);
    const [h] = await heard();
    expect(h.secs > 1 && h.secs < 8 && h.level > 0.02, JSON.stringify(h));
    expect(!(await card.count()), 'the notice is still there');
  });
  await step('stop ends it', async () => {
    const stop = page.getByRole('button', { name: 'Stop all' });
    expect(await stop.evaluate((b) => b.classList.contains('active')), 'not running');
    await stop.click();
    await until(() => stop.evaluate((b) => !b.classList.contains('active')), 'still running');
  });
  await step('needs no connection the next time', async () => {
    const before = requests.length;
    await page.evaluate(() => (window.heard = []));
    await goOffline(true);
    await program('speak("Bye.", "female", "English");');
    await go();
    await until(async () => (await heard()).length === 1, 'silent');
    await goOffline(false);
    expect(requests.length === before, requests.slice(before).join());
  });
  await step('speaks German with a man\'s voice', async () => {
    await page.evaluate(() => (window.heard = []));
    await program('speak("Du hast 345 Punkte.", "male", "German");');
    await go();
    await until(async () => (await heard()).length === 1 || (await card.getByText('MB').count()), 'neither speech nor download');
    for (let i = 0; i < 4 && !(await heard()).length; i++) await until(async () => (await heard()).length, '').catch(() => undefined);
    const [h] = await heard();
    expect(h?.secs > 1 && h.secs < 8 && h.level > 0.02, JSON.stringify(h));
  });
  await step('is a block in Sound', async () => {
    await view('Blocks');
    await page.locator('.blocklyToolboxCategory', { hasText: 'Sound' }).click();
    await page.waitForTimeout(600);
    await shot('62-voice-block');
  });
    }),
    suite('autosave', async ({ page, step, until, view, type, field }) => {
      const writes = () => page.evaluate(() => window.projectWrites);
      const status = () => page.locator('.saved').innerText();
      const code = (x) => `whenFlagClicked(() => {\n  while (true) {\n    changeX(${x});\n    count += 1;\n  }\n});\n\ncount = 0;\n`;
      const start = async () => {
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => (await status()) === '', status);
      };
      const stop = () => page.getByRole('button', { name: 'Stop all' }).click();
      await step('a program that runs and stops is never saved', async () => {
        await view('JavaScript');
        await type(code(1));
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        await start();
        const before = await writes();
        const x = await field('x').inputValue();
        await page.waitForTimeout(1500);
        expect((await field('x').inputValue()) !== x, 'program is not running');
        await stop();
        await page.waitForTimeout(1500);
        expect((await writes()) === before, `${(await writes()) - before} saves`);
        expect((await status()) === '', await status());
        await page.reload();
        await until(async () => (await field('x').inputValue()) === '0', 'the end of the program was kept');
      });
      await step('saving by hand keeps what the program did', async () => {
        await start();
        await page.waitForTimeout(500);
        await stop();
        const end = await field('x').inputValue();
        await page.keyboard.press('ControlOrMeta+s');
        await until(async () => (await status()) === 'Saved in this browser', status);
        await page.reload();
        await until(async () => (await field('x').inputValue()) === end && end !== '0', 'last position was not kept');
      });
      await step('edits made while it runs are saved once it stops', async () => {
        await view('JavaScript');
        await start();
        const before = await writes();
        await type(code(2));
        await page.waitForTimeout(1200);
        expect((await writes()) === before, 'saved while running');
        await stop();
        await until(async () => (await status()) === 'Saved in this browser', status);
        await page.waitForTimeout(900);
        expect((await writes()) === before + 1, `${(await writes()) - before} saves`);
        await page.reload();
        await view('JavaScript');
        await until(async () => (await page.locator('.cm-content').innerText()).includes('changeX(2)'), 'edit lost');
      });
      await step('a sprite dragged on the stage is saved', async () => {
        const s = await page.locator('.stage canvas').boundingBox();
        await field('x').fill('0');
        await field('x').press('Enter');
        await until(async () => (await status()) === 'Saved in this browser', status);
        const before = await writes();
        const [x, y] = [s.x + s.width / 2, s.y + s.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 60, y, { steps: 5 });
        await page.mouse.up();
        await until(async () => (await writes()) === before + 1, 'drag not saved');
      });
    }),
    suite('undo', async ({ page, step, until, shot, view, text, type, field }) => {
      const mod = 'ControlOrMeta';
      const undo = page.getByRole('button', { name: 'Undo', exact: true });
      const redo = page.getByRole('button', { name: 'Redo', exact: true });
      const sprites = async () => (await page.locator('.sprite-list li').allInnerTexts()).map((x) => x.trim()).join();
      const assets = () => page.locator('.assets li').count();
      const tab = (name) => page.getByRole('tab', { name, exact: true });
      const selected = () => page.locator('.tabs [aria-selected=true]').innerText();
      await step('there is nothing to undo at first, also after a program has run', async () => {
        expect((await undo.isDisabled()) && (await redo.isDisabled()), 'enabled');
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  move(50);\n});\n');
        await until(() => undo.isEnabled(), 'typing cannot be undone');
        await undo.click();
        await until(async () => !(await text()).includes('move'), text);
        expect(await undo.isDisabled(), 'more than one step');
        await redo.click();
        await until(async () => (await text()).includes('move(50)'), text);
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => (await field('x').inputValue()) === '50', () => field('x').inputValue());
        // With the block goes what it did, and both come back.
        await undo.click();
        await until(async () => !(await text()).includes('move'), text);
        await until(async () => (await field('x').inputValue()) === '0', () => field('x').inputValue());
        await redo.click();
        await until(async () => (await field('x').inputValue()) === '50', () => field('x').inputValue());
      });
      await step('blocks: deleting with the keyboard, undo with the shortcut', async () => {
        await view('Blocks');
        const blocks = page.locator('.blocklySvg > g .blocklyBlockCanvas').first().locator('.blocklyDraggable:not(.blocklyInsertionMarker)');
        await until(async () => (await blocks.count()) >= 2, 'no blocks');
        const n = await blocks.count();
        await blocks.nth(1).click({ position: { x: 8, y: 8 } });
        await page.keyboard.press('Delete');
        await until(async () => (await blocks.count()) < n, 'not deleted');
        await page.waitForTimeout(200);
        await page.keyboard.press(`${mod}+z`);
        await until(async () => (await blocks.count()) === n, async () => `${await blocks.count()} instead of ${n}`);
        await page.waitForTimeout(200);
        expect(await redo.isEnabled(), 'loading the blocks again counted as an edit');
        await page.keyboard.press(`${mod}+Shift+z`);
        await until(async () => (await blocks.count()) < n, 'not deleted again');
        await undo.click();
        await until(async () => (await blocks.count()) === n, 'not back');
      });
      await step('a deleted sprite comes back with everything', async () => {
        const before = await sprites();
        await page.getByRole('button', { name: /^Delete / }).click();
        await until(async () => (await sprites()) === '', sprites);
        await shot('45-undo');
        await undo.click();
        await until(async () => (await sprites()) === before, sprites);
        expect((await field('x').inputValue()) === '50', 'it is somewhere else');
        await view('JavaScript');
        await until(async () => (await text()).includes('move(50)'), text);
      });
      await step('a deleted costume comes back and is shown', async () => {
        await tab('Costumes').click();
        const n = await assets();
        await page.locator('.assets li').nth(1).locator('button').first().click();
        const name = await page.locator('.paint-head input').first().inputValue();
        await page.locator('.assets li.selected').getByRole('button', { name: /^Delete/ }).click();
        await until(async () => (await assets()) === n - 1, 'not deleted');
        await tab('Code').click();
        await undo.click();
        await until(async () => (await selected()) === 'Costumes', selected);
        await until(async () => (await assets()) === n, 'not back');
        expect((await page.locator('.paint-head input').first().inputValue()) === name, 'another one is selected');
      });
      await step('strokes can be undone after switching the costume', async () => {
        const size = () => page.locator('.assets li.selected small').innerText();
        await page.locator('.assets li').first().locator('button').first().click();
        await page.waitForTimeout(300);
        const before = await size();
        await page.locator('.tools').getByRole('button', { name: 'Rectangle' }).click();
        const b = await page.locator('.board').boundingBox();
        for (const d of [20, 60]) {
          await page.mouse.move(b.x + d, b.y + d);
          await page.mouse.down();
          await page.mouse.move(b.x + 200, b.y + 160, { steps: 4 });
          await page.mouse.up();
          await page.waitForTimeout(100);
        }
        await until(async () => (await size()) !== before, size);
        await page.locator('.assets li').nth(1).locator('button').first().click();
        await undo.click();
        await undo.click();
        await until(async () => (await size()) === before, size);
        expect(await redo.isEnabled(), 'cannot redo');
      });
      await step('a deleted sound and a deleted backdrop come back', async () => {
        await tab('Sounds').click();
        await page.waitForTimeout(200);
        await page.getByRole('button', { name: 'Choose a Sound' }).click();
        await page.getByRole('button', { name: 'Chime', exact: true }).click();
        await page.getByRole('button', { name: 'Add sound' }).click();
        await until(async () => (await assets()) === 1, 'no sound');
        const sounds = await assets();
        await page.locator('.assets li.selected').getByRole('button', { name: /^Delete/ }).click();
        await until(async () => (await assets()) === sounds - 1, 'sound not deleted');
        await undo.click();
        await until(async () => (await assets()) === sounds, 'sound not back');
        await page.locator('.stage-tile button').first().click();
        await tab('Backdrops').click();
        await page.locator('.assets .add-menu').hover();
        await page.locator('.assets').getByRole('button', { name: 'Paint', exact: true }).click();
        await shot('46-add-backdrop');
        await until(async () => (await assets()) === 2, 'not added');
        await page.locator('.assets li.selected').getByRole('button', { name: /^Delete/ }).click();
        await until(async () => (await assets()) === 1, 'not deleted');
        await page.keyboard.press(`${mod}+z`);
        await until(async () => (await assets()) === 2, 'not back');
      });
      await step('code with errors blocks undo, a new project clears it', async () => {
        await tab('Code').click();
        await view('JavaScript');
        await type('whenFlagClicked((');
        await until(() => undo.isDisabled(), 'enabled');
        await page.getByRole('button', { name: 'Undo to last working code' }).click();
        await until(() => undo.isEnabled(), 'still disabled');
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'New project' }).click();
        await page.locator('dialog .primary').click();
        await until(() => undo.isDisabled(), 'history of the old project');
      });
    }),
    suite('names and pictures', async ({ page, step, until, shot, view, type, text, field }) => {
      const name = page.locator('.view-bar .coding input');
      const rename = async (to) => { await name.fill(to); await name.press('Enter'); };
      const tile = page.locator('.sprite-list .tile').first();
      const exportSvg = async () => {
        await page.getByRole('button', { name: 'File', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Export' }).click();
        await shot('82-export');
        const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /svg/ }).click()]);
        return { name: file.suggestedFilename(), data: readFileSync(await file.path()) };
      };
      await step('the name above the blocks can be changed', async () => {
        await rename('Hero');
        await until(async () => (await tile.innerText()).includes('Hero'), () => tile.innerText());
        expect((await field('Sprite').inputValue()) === 'Hero', 'not in the sprite info');
        await rename('  ');
        expect((await name.inputValue()) === 'Hero', 'an empty name was taken');
        await page.getByRole('button', { name: 'Undo' }).click();
        await until(async () => (await name.inputValue()) === 'Sprite1', () => name.inputValue());
        await page.getByRole('button', { name: 'Redo' }).click();
        await until(async () => (await name.inputValue()) === 'Hero', () => name.inputValue());
      });
      await step('the stage, too, while code still calls it Stage', async () => {
        await page.locator('.stage-tile > button').click();
        await until(async () => (await name.inputValue()) === 'Stage', () => name.inputValue());
        await rename('hero');
        await until(async () => (await page.locator('.stage-tile strong').innerText()) === 'hero', 'not on the right');
        await shot('83-stage-name');
        await tile.click();
      });
      await step('without blocks there is nothing to export', async () => {
        await page.getByRole('button', { name: 'File', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Export' }).click();
        await page.getByRole('button', { name: /svg/ }).click();
        await page.getByText('There are no blocks to export yet.').waitFor();
      });
      await step('exports blocks as a drawing that needs nothing else', async () => {
        await view('JavaScript');
        await type('// A free note\n\n// Runs around\nwhenFlagClicked(() => {\n  score = 5;\n  while (true) {\n    turnRight(15);\n    if (touching("edge")) {\n      say(join("Hi ", score));\n    }\n  }\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        const { name: file, data } = await exportSvg();
        expect(file === 'Untitled - Hero.svg', file);
        const svg = data.toString();
        writeFileSync('e2e/shots/84-blocks.svg', data);
        for (const part of ['A free note', 'Runs around', 'score', 'forever'])
          expect(svg.replaceAll('\u00a0', ' ').includes(part), `"${part}" is missing`);
        expect(!/class=|foreignObject|href="(?!data:)|missing\)/.test(svg), 'depends on the editor');
        // It has to look right as a picture of its own.
        const other = await page.context().newPage();
        await other.setContent(`<body style="margin:0;background:#fff"><img src="data:image/svg+xml;base64,${data.toString('base64')}">`);
        const size = await other.locator('img').evaluate(async (i) => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
        expect(size[0] > 200 && size[1] > 200, `${size}`);
        await other.screenshot({ path: 'e2e/shots/84-blocks-svg.png' });
        await other.close();
      });
      await step('one file for each sprite with blocks', async () => {
        // The stage has blocks with its own variables and menus while the sprite is open in the editor.
        await page.locator('.stage-tile > button').click();
        await page.waitForTimeout(200);
        await type('whenFlagClicked(() => {\n  nextBackdrop();\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        await tile.click();
        await view('Blocks');
        await page.waitForTimeout(500);
        const { name: file, data } = await exportSvg();
        expect(file === 'Untitled - Blocks.zip', file);
        const files = unzipSync(new Uint8Array(data));
        expect(Object.keys(files).sort().join() === 'Hero 2.svg,hero.svg', Object.keys(files).join());
        expect(new TextDecoder().decode(files['hero.svg']).includes('backdrop'), 'the wrong blocks');
        // The editor goes on as before.
        await view('JavaScript');
        await until(async () => (await text()).includes('turnRight(15)'), text);
        expect(!(await page.locator('body > div[inert]').count()), 'the hidden workspace is still there');
      });
    }),
    suite('layers', async ({ page, step, until, shot, view, type }) => {
      const layer = page.locator('.sprite-info').getByLabel('Layer', { exact: true });
      const tile = (name) => page.locator('.sprite-list li', { hasText: name });
      const names = async () => (await page.locator('.sprite-list .tile').allInnerTexts()).join();
      const middle = () => page.locator('.stage canvas').first().evaluate((c) => [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data].slice(0, 3).join());
      const RED = '255,0,0';
      const BLUE = '0,0,255';
      const add = async (name, color) => {
        const chooser = page.waitForEvent('filechooser');
        await page.locator('.sprites .add-menu').hover();
        await page.getByRole('button', { name: 'Upload a sprite picture' }).click();
        await (await chooser).setFiles({ name: `${name}.svg`, mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${color}"/></svg>`) });
        await tile(name).waitFor();
      };
      await step('later sprites cover earlier ones', async () => {
        await add('red', '#ff0000');
        await add('blue', '#0000ff');
        await until(async () => (await middle()) === BLUE, middle);
        expect((await layer.inputValue()) === '3', await layer.inputValue());
      });
      await step('dragging in the overview changes it at once', async () => {
        await tile('blue').dragTo(tile('red'));
        await until(async () => (await names()) === 'Sprite1,blue,red', names);
        await until(async () => (await middle()) === RED, middle);
        await until(async () => (await layer.inputValue()) === '2', () => layer.inputValue());
      });
      await step('so does the layer, and undo', async () => {
        await layer.fill('99');
        await layer.press('Enter');
        await until(async () => (await middle()) === BLUE, middle);
        expect((await layer.inputValue()) === '3', await layer.inputValue());
        await shot('86-layers');
        await page.getByRole('button', { name: 'Undo' }).click();
        await until(async () => (await middle()) === RED, middle);
        await page.getByRole('button', { name: 'Redo' }).click();
        await until(async () => (await middle()) === BLUE, middle);
      });
      await step('a program can change layers, each start begins with the overview', async () => {
        await tile('red').locator('.tile').click();
        await view('JavaScript');
        await type('whenKeyPressed("a", () => {\n  goToLayer("front");\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), () => page.locator('.code-status').innerText());
        await tile('red').locator('.tile').click();
        await page.keyboard.press('a');
        await until(async () => (await middle()) === RED, middle);
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => (await middle()) === BLUE, middle);
      });
    }),
    suite('flicker', async ({ page, step, until, view, type }) => {
      await step('changing costumes does not flicker right after opening', async () => {
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  while (true) {\n    nextCostume();\n  }\n});\n');
        await until(async () => (await page.locator('.saved').innerText()).includes('Saved'), 'not saved');
        // Pictures take a while to load, as they do on slow computers.
        await page.addInitScript(() => {
          const of = (name) => Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, name);
          const [src, complete] = [of('src'), of('complete')];
          const waiting = new WeakSet();
          Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(url) {
            waiting.add(this);
            setTimeout(() => {
              waiting.delete(this);
              src.set.call(this, url);
            }, 250);
          } });
          Object.defineProperty(HTMLImageElement.prototype, 'complete', { ...complete, get() {
            return !waiting.has(this) && complete.get.call(this);
          } });
        });
        await page.reload();
        await page.locator('.blocklyFlyout .blocklyDraggable, .cm-content').first().waitFor();
        await until(() => page.locator('.stage canvas').first().evaluate((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 200)), 'sprite not shown');
        await page.waitForTimeout(600);
        await page.getByRole('button', { name: 'Green flag' }).click();
        const seen = await page.evaluate(async () => {
          const c = document.querySelector('.stage canvas');
          const counts = [];
          for (let i = 0; i < 40; i++) {
            await new Promise(requestAnimationFrame);
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let n = 0;
            for (let k = 0; k < d.length; k += 16) if (d[k] < 200) n++;
            counts.push(n);
          }
          return counts;
        });
        expect(new Set(seen).size > 2, `costumes do not change: ${seen}`);
        expect(Math.min(...seen) > 100, `empty frames: ${seen}`);
      });
    }),
    suite('enlarging', async ({ page, step, until, shot }) => {
      // Shades of red in the middle row: black meets red in the picture and white outside. Blurring adds more.
      const colors = () => page.locator('.stage canvas').first().evaluate((c) => {
        const y = c.height / 2;
        const row = c.getContext('2d').getImageData(0, y, c.width, 1).data;
        return new Set(Array.from({ length: c.width }, (_, x) => row[x * 4])).size;
      });
      await step('pixels of enlarged pictures stay sharp', async () => {
        const png = await page.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = c.height = 200;
          const ctx = c.getContext('2d');
          // Many colours, so that it is no pixel art.
          for (let x = 0; x < 200; x++) for (let y = 0; y < 200; y++) {
            ctx.fillStyle = x < 100 ? '#000' : `rgb(255 ${x} ${y})`;
            ctx.fillRect(x, y, 1, 1);
          }
          return c.toDataURL().split(',')[1];
        });
        const chooser = page.waitForEvent('filechooser');
        await page.locator('.sprites .add-menu').hover();
        await page.getByRole('button', { name: 'Upload a sprite picture' }).click();
        await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        await page.locator('.sprite-list .tile', { hasText: 'photo' }).waitFor();
        const size = page.locator('.sprite-info').getByLabel('Size', { exact: true });
        await size.fill('300');
        await size.press('Enter');
        await until(async () => (await colors()) === 2, async () => `${await colors()} shades of red`);
        await shot('80-enlarged-sharp');
      });
      await step('in full screen the stage has as many pixels as the screen', async () => {
        await page.getByRole('button', { name: 'Full screen' }).click();
        await until(() => page.locator('.stage canvas').first().evaluate((c) => c.width > 960 && Math.abs(c.width - c.getBoundingClientRect().width * devicePixelRatio) < 2), 'enlarged by the browser');
        await until(async () => (await colors()) <= 3, async () => `${await colors()} shades of red`);
        await page.getByRole('button', { name: 'Leave full screen' }).click();
        await until(() => page.locator('.stage canvas').first().evaluate((c) => c.width === 960), 'did not go back');
      });
      await step('unless the settings want them smooth', async () => {
        await page.getByRole('button', { name: 'Settings' }).click();
        await page.getByLabel('Smooth enlarged images').check();
        await until(async () => (await colors()) > 3, async () => `${await colors()} shades of red`);
        await shot('81-setting-smooth');
      });
    }),
    suite('settings', async ({ page, step, until, shot, view, text, type, field }) => {
      const mod = 'ControlOrMeta';
      const status = () => page.locator('.saved').innerText();
      const writes = () => page.evaluate(() => window.projectWrites);
      const settings = () => page.locator('.top-bar > .icon-button').click();
      const close = () => page.locator('dialog header .icon-button').click();
      const full = () => page.locator('.stage-pane.full').count();
      const keyButton = (name) => page.getByRole('button', { name: `Change shortcut for "${name}"` });
      await step('f, Escape and Space in full screen', async () => {
        await page.keyboard.press('f');
        await until(async () => await full(), 'f did not open full screen');
        await page.keyboard.press('f');
        await until(async () => !(await full()), 'f did not close full screen');
        await page.getByRole('button', { name: 'Full screen', exact: true }).click();
        await page.keyboard.press('Space');
        await page.getByRole('button', { name: 'Leave full screen' }).focus();
        await page.keyboard.press('Space');
        await page.waitForTimeout(150);
        expect(await full(), 'Space left full screen');
        await page.keyboard.press('Escape');
        await until(async () => !(await full()), 'Escape did not close full screen');
      });
      await step('shows the logo', async () => {
        const width = await page.getByRole('img', { name: 'From Scratch' }).evaluate((e) => e.naturalWidth && e.clientWidth);
        expect(width > 60, `logo is ${width} wide`);
      });
      await step('a pressed icon button can still be seen under the pointer', async () => {
        const button = page.getByRole('button', { name: 'Large stage' });
        const color = () => button.evaluate((b) => getComputedStyle(b).color);
        expect((await color()) === 'rgb(255, 255, 255)', await color());
        await button.hover();
        await until(async () => (await color()) === 'rgb(43, 45, 48)', color);
        await shot('85-pressed-hover');
        await page.mouse.move(700, 400);
      });
      await step('Enter starts and stops the project', async () => {
        const running = () => page.locator('.halt.active').count();
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  while (true) {\n    turnRight(1);\n  }\n});\n');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(150);
        expect(!(await running()), 'Enter in the code editor started it');
        // The button that was clicked keeps the focus, but Enter is for the project.
        await view('Blocks');
        await page.waitForTimeout(400);
        await page.keyboard.press('Enter');
        await until(async () => await running(), 'did not start');
        await shot('23-running');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        await until(async () => !(await running()), 'did not stop');
        // Clicking a block runs its script and leaves the focus on the block.
        await page.locator('.blocklySvg > g .blocklyBlockCanvas .control').first().click({ position: { x: 12, y: 12 } });
        await until(async () => await running(), 'the block did not start its script');
        await page.keyboard.press('Enter');
        await until(async () => !(await running()), 'did not stop after clicking a block');
        await page.keyboard.press('Enter');
        await until(async () => await running(), 'did not start after clicking a block');
        await page.keyboard.press('Enter');
        await until(async () => !(await running()), 'did not stop again');
        // Reached with the keyboard, a button does what it says.
        await page.getByRole('tab', { name: 'Code' }).focus();
        await page.keyboard.press('Tab');
        await page.getByRole('tab', { name: 'Sounds' }).focus();
        await page.keyboard.press('Enter');
        await until(async () => (await page.getByRole('tab', { name: 'Sounds' }).getAttribute('aria-selected')) === 'true', 'tab not pressed');
        expect(!(await running()), 'started instead of pressing the tab');
        await page.getByRole('tab', { name: 'Code' }).click();
      });
      await step('in full screen Enter belongs to the game', async () => {
        const running = () => page.locator('.halt.active').count();
        const x = () => page.locator('.field', { hasText: /^x/ }).locator('input').inputValue();
        await view('JavaScript');
        await type('whenKeyPressed("enter", () => {\n  setX(42);\n});\n\nwhenFlagClicked(() => {\n  setX(0);\n  while (true) {\n    turnRight(1);\n  }\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        await page.getByRole('button', { name: 'Full screen', exact: true }).click();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        expect(!(await running()), 'Enter started the project');
        await page.getByRole('button', { name: 'Green flag' }).click();
        await until(async () => await running(), 'the flag did not start it');
        await page.waitForTimeout(150);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        expect(await running(), 'Enter stopped the project');
        await page.keyboard.press('Escape');
        await until(async () => (await x()) === '42', async () => `the game did not get the key, x is ${await x()}`);
        await page.getByRole('button', { name: 'Stop all' }).click();
      });
      await step('Tab indents in the code editor', async () => {
        await view('Python');
        await type('');
        await page.keyboard.press('Tab');
        await until(async () => (await text()) === '    ', async () => JSON.stringify(await text()));
        await page.keyboard.press('Shift+Tab');
        await until(async () => (await text()) === '', async () => JSON.stringify(await text()));
        await view('JavaScript');
        await type('');
        await page.keyboard.type('mov');
        await page.locator('.cm-tooltip-autocomplete').waitFor();
        await page.waitForTimeout(150);
        await page.keyboard.press('Tab');
        await until(async () => /^move/.test(await text()), async () => JSON.stringify(await text()));
        await type('');
        await view('Blocks');
      });
      await step('typing an f in a text field stays text', async () => {
        await page.getByLabel('Project name').fill('');
        await page.getByLabel('Project name').press('f');
        expect((await page.getByLabel('Project name').inputValue()) === 'f' && !(await full()), 'f was taken');
        await page.getByLabel('Project name').press('Enter');
      });
      await step('Space moves the blocks view', async () => {
        const block = page.locator('.blocklySvg > g .blocklyBlockCanvas').first();
        const pane = await page.locator('.blocks-pane').boundingBox();
        const [x, y] = [pane.x + 500, pane.y + 300];
        const where = () => block.evaluate((e) => e.getAttribute('transform'));
        await page.mouse.move(x, y);
        const before = await where();
        await page.keyboard.down('Space');
        expect((await page.locator('.pan-layer').evaluate((e) => getComputedStyle(e).cursor)) === 'grab', 'no hand');
        await page.mouse.down();
        await page.mouse.move(x + 60, y + 40, { steps: 4 });
        await page.mouse.up();
        await page.keyboard.up('Space');
        expect((await where()) !== before, 'view did not move');
        expect(!(await page.locator('.pan-layer').count()), 'hand stayed');
      });
      await step('pinching zooms the blocks around the pointer', async () => {
        const pane = await page.locator('.blocks-pane').boundingBox();
        const canvas = page.locator('.blocklySvg > g .blocklyBlockCanvas').first();
        const view = async () => (await canvas.getAttribute('transform')).match(/-?[\d.]+/g).map(Number);
        const flyout = async () => (await page.locator('.blocklyFlyout .blocklyDraggable').first().boundingBox()).width;
        const width = await flyout();
        await page.mouse.move(pane.x + 500, pane.y + 300);
        const [x0, , s0] = await view();
        await page.keyboard.down('Control');
        for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -10);
        await until(async () => (await view())[2] > s0 * 1.4, async () => `scale ${s0} → ${(await view())[2]}`);
        const [x1, , s1] = await view();
        expect(Math.abs((500 - x0) / s0 - (500 - x1) / s1) < 3, 'the point under the pointer moved');
        await page.mouse.move(pane.x + 150, pane.y + 300);
        await page.mouse.wheel(0, -20);
        await page.waitForTimeout(100);
        await page.keyboard.up('Control');
        expect((await view())[2] === s1 && (await flyout()) === width, 'pinching over the palette did something');
      });
      await step('turns autosave off and saves with the shortcut', async () => {
        await settings();
        await shot('14-settings');
        await page.getByLabel('Disable autosave').check();
        await close();
        await view('JavaScript');
        const before = await writes();
        await type('whenFlagClicked(() => {\n  move(7);\n});\n');
        await until(async () => (await status()) === 'Not saved', status);
        await page.waitForTimeout(900);
        expect((await writes()) === before, 'saved by itself');
        // Pressed right after typing, so the last letters must be included.
        await type('whenFlagClicked(() => {\n  move(8);\n});\n');
        await page.keyboard.press(`${mod}+s`);
        await until(async () => (await status()) === 'Saved in this browser', status);
        await page.reload();
        await view('JavaScript');
        await until(async () => (await text()).includes('move(8);'), text);
      });
      await step('downloads the project file, and exports an .sb3 file that opens again', async () => {
        const [own] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(`${mod}+Shift+s`)]);
        expect(own.suggestedFilename() === 'f.fscratch', own.suggestedFilename());
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'Export' }).click();
        await shot('44-export');
        const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Scratch 3/ }).click()]);
        expect(file.suggestedFilename() === 'f.sb3', file.suggestedFilename());
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'Open project file' }).click();
        await (await chooser).setFiles({ name: 'back.sb3', mimeType: 'application/zip', buffer: readFileSync(await file.path()) });
        await until(async () => (await page.getByLabel('Project name').inputValue()) === 'back', 'not opened');
        await view('Blocks');
        await view('JavaScript');
        await until(async () => (await text()).includes('move(8);'), text);
        await until(async () => (await status()) === 'Not saved', status);
      });
      await step('asks for a name and warns before a new project', async () => {
        await page.keyboard.press(`${mod}+n`);
        const dialog = page.getByRole('dialog');
        await dialog.getByText('has changes that are not saved').waitFor();
        await shot('15-new-project');
        await dialog.getByLabel('Project name').fill('Second');
        await dialog.getByRole('button', { name: 'Create' }).click();
        await until(async () => (await page.getByLabel('Project name').inputValue()) === 'Second', 'no new project');
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: /My projects/ }).click();
        await dialog.getByText('back').waitFor();
        await close();
      });
      await step('Space can start and stop the program', async () => {
        await page.getByRole('button', { name: 'Settings' }).click();
        await page.getByRole('tab', { name: 'Shortcuts' }).click();
        const button = keyButton('Start / stop the project');
        await button.click();
        await page.keyboard.press('Space');
        await until(async () => (await button.innerText()) === 'Space', () => button.innerText());
        await page.locator('dialog header .icon-button').click();
        await view('JavaScript');
        await type('whenFlagClicked(() => {\n  while (true) {\n    turnRight(1);\n  }\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        // In the code it is still a space.
        await page.locator('.cm-content').click();
        await page.keyboard.press('Space');
        await page.waitForTimeout(200);
        expect(!(await page.locator('.halt.active').count()), 'started while typing');
        // The button clicked last keeps the focus, which must not matter.
        await view('Blocks');
        await page.waitForTimeout(400);
        await page.keyboard.press('Space');
        await page.locator('.halt.active').waitFor();
        await page.keyboard.press('Space');
        await page.locator('.halt.active').waitFor({ state: 'detached' });
        // Moving through the editor with the keyboard, it presses what has the focus.
        await page.getByRole('button', { name: 'JavaScript', exact: true }).focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Space');
        await page.locator('.cm-content').waitFor();
        expect(!(await page.locator('.halt.active').count()), 'started instead of pressing the button');
        await page.getByRole('button', { name: 'Settings' }).click();
        await page.getByRole('tab', { name: 'Shortcuts' }).click();
        await page.getByRole('button', { name: 'Load default shortcuts' }).click();
        await page.locator('dialog header .icon-button').click();
      });
      await step('records shortcuts, refuses doubles and loads the defaults', async () => {
        await settings();
        await page.getByRole('tab', { name: 'Shortcuts' }).click();
        const button = keyButton('Full screen on / off');
        await button.click();
        await page.keyboard.press(`${mod}+s`);
        await page.getByRole('alert').getByText('already used').waitFor();
        await shot('16-shortcuts');
        await page.keyboard.press('Escape');
        expect(await page.getByRole('dialog').isVisible(), 'Escape closed the settings');
        await button.click();
        await page.keyboard.press('g');
        await until(async () => (await button.innerText()) === 'G', () => button.innerText());
        await close();
        await page.keyboard.press('f');
        expect(!(await full()), 'the old key still works');
        await page.keyboard.press('g');
        await until(async () => await full(), 'the new key does not work');
        await page.keyboard.press('Escape');
        await settings();
        await page.getByRole('tab', { name: 'Shortcuts' }).click();
        await page.getByRole('button', { name: 'Load default shortcuts' }).click();
        await until(async () => (await button.innerText()) === 'F', () => button.innerText());
        await page.getByRole('tab', { name: 'General' }).click();
      });
      await step('theme and language apply at once and survive a reload', async () => {
        const selects = page.locator('dialog select');
        await selects.nth(1).selectOption('dark');
        await selects.nth(0).selectOption('de');
        await page.getByRole('dialog').getByRole('heading', { name: 'Einstellungen' }).waitFor();
        await shot('17-dark-settings');
        await close();
        await page.reload();
        await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
        expect((await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'not dark');
        await page.locator('.blocklyFlyout', { hasText: 'gehe' }).first().waitFor();
        await page.locator('.blocklyToolboxCategory', { hasText: 'Variablen' }).click();
        await page.locator('.blocklyFlyout .blocklyDraggable', { hasText: 'meine' }).first().waitFor();
        await page.waitForTimeout(600);
        await shot('27-german-variable');
        expect(await page.evaluate(() => document.fonts.check('600 11px "Inter Variable"', 'aя')), 'Inter is not loaded');
      });
      await step('blocks keep their place in Arabic', async () => {
        await page.evaluate(() => localStorage.setItem('from-scratch-settings', JSON.stringify({ language: 'en' })));
        await page.reload();
        await view('JavaScript');
        await type('// hello\nwhenFlagClicked(() => {\n  if (touching("edge")) {\n    say("Hi");\n  }\n});\n\nwhenKeyPressed("space", () => {\n  move(10);\n});\n');
        await until(async () => (await page.locator('.code-status').innerText()).includes('match'), 'code not applied');
        const before = await text();
        await settings();
        await page.locator('dialog select').nth(0).selectOption('ar');
        await close();
        await page.locator('.segmented button').first().click();
        await page.waitForTimeout(500);
        // Move a script, so that the positions are read back from the right-to-left workspace.
        const hat = await page.locator('.blocklySvg > g .blocklyBlockCanvas > .event_key').first().boundingBox();
        await page.mouse.move(hat.x + hat.width - 10, hat.y + 24);
        await page.mouse.down();
        await page.mouse.move(hat.x + hat.width - 90, hat.y + 60, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(300);
        await shot('18-arabic');
        await page.locator('.blocklyToolboxCategory').nth(7).click();
        await page.waitForTimeout(500);
        await shot('19-arabic-variables');
        const tick = await page.locator('.fsTick').first().boundingBox();
        const palette = await page.locator('.blocklyFlyout').first().boundingBox();
        expect(tick.x + tick.width <= palette.x + palette.width, 'tick box is cut off');
        await page.locator('.segmented button').nth(1).click();
        await until(async () => (await text()) === before, text);
        await page.locator('.segmented button').first().click();
      });
      await step('forgets the last project when told to', async () => {
        await page.evaluate(() => localStorage.setItem('from-scratch-settings', JSON.stringify({ language: 'en', remember: false })));
        await page.reload();
        await until(async () => (await page.getByLabel('Project name').inputValue()) === 'Untitled', 'old project came back');
      });

    }),
    suite('stored projects', async ({ page, step, until, shot, asked, answer }) => {
      /** Runs in the page: calls `use` with both stores and resolves to what its request brings. */
      const db = (use, arg) =>
        page.evaluate(
          ([code, a]) =>
            new Promise((done, fail) => {
              const open = indexedDB.open('from-scratch');
              open.onerror = () => fail(open.error);
              open.onsuccess = () => {
                const tx = open.result.transaction(['projects', 'meta'], 'readwrite');
                const r = new Function('projects', 'meta', 'a', `return (${code})(projects, meta, a)`)(tx.objectStore('projects'), tx.objectStore('meta'), a);
                tx.oncomplete = () => (open.result.close(), done(r?.result));
              };
            }),
          [use.toString(), arg],
        );
      const names = async () => (await db((p) => p.getAll())).map((p) => p.name).sort();
      const fill = async (n) => {
        const project = (await db((p) => p.getAll()))[0];
        const more = Array.from({ length: n }, (_, i) => ({ ...project, id: `old${i}`, name: `Old ${String(i).padStart(2, '0')}`, updatedAt: 1000 + i }));
        await db((p, m, list) => void list.forEach((x) => p.put(x)), more);
      };
      const settings = () => page.locator('.top-bar > .icon-button').click();
      const close = () => page.locator('dialog header .icon-button').click();
      const limit = () => page.getByRole('spinbutton', { name: 'Number of stored projects' });
      const rename = async (name) => {
        await page.getByLabel('Project name').fill(name);
        await page.keyboard.press('Enter');
      };
      const status = () => page.locator('.saved').innerText();
      const reload = async () => {
        await page.reload();
        await page.locator('.blocklyFlyout .blocklyDraggable').first().waitFor();
      };
      await step('more than ten from before all stay', async () => {
        await rename('Mine');
        await until(async () => (await names()).includes('Mine'), 'not stored');
        await fill(12);
        await db((p, m) => void m.delete('limited'));
        await reload();
        await settings();
        expect((await limit().inputValue()) === '13', `limit is ${await limit().inputValue()}`);
        await shot('28-limit');
        await close();
        await rename('Mine 2');
        await until(async () => (await names()).includes('Mine 2'), 'not stored');
        await page.waitForTimeout(300);
        expect((await names()).length === 13, `${(await names()).length} left`);
      });
      await step('lowering the number asks first', async () => {
        await settings();
        answer(false);
        await limit().fill('3');
        expect(!asked.length && (await names()).length === 13, 'acted while typing');
        await limit().press('Enter');
        await until(async () => (await limit().inputValue()) === '13', 'the number did not go back');
        expect(asked.length === 1 && asked[0].includes('"Old 00"') && !asked[0].includes('Mine'), asked.join());
        expect((await names()).length === 13, 'deleted anyway');
        answer(true);
        await limit().fill('3');
        await limit().press('Enter');
        await until(async () => (await names()).join() === 'Mine 2,Old 10,Old 11', async () => (await names()).join());
        await close();
      });
      await step('a new project replaces the oldest one', async () => {
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: /New project/ }).click();
        await page.getByRole('dialog').getByLabel('Project name').fill('Next');
        await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
        await until(async () => (await names()).join() === 'Mine 2,Next,Old 11', async () => (await names()).join());
      });
      await step('with 0 nothing is stored', async () => {
        await settings();
        await limit().fill('0');
        await limit().press('Enter');
        await until(async () => !(await names()).length, async () => (await names()).join());
        await close();
        await until(async () => (await status()) === 'Not saved', status);
        await rename('Secret');
        await page.keyboard.press('ControlOrMeta+s');
        await page.getByText('Storing projects is turned off in the settings.').waitFor();
        await page.waitForTimeout(900);
        expect(!(await names()).length, 'stored anyway');
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: 'File' }).click();
        await page.getByRole('menuitem', { name: 'Download project' }).click();
        await download;
        await until(async () => (await status()) !== 'Not saved', 'the download does not count');
        await reload();
        expect((await page.getByLabel('Project name').inputValue()) === 'Untitled', 'it came back');
        expect(!(await names()).length, 'stored after the reload');
      });
      await step('raising it again stores what is open', async () => {
        await rename('Back');
        await settings();
        await limit().fill('5');
        await limit().press('Enter');
        await close();
        await until(async () => (await names()).join() === 'Back', async () => (await names()).join());
      });
    }),
    suite('storage', async ({ page, step, until, shot, view, text, type, goOffline }) => {
  await step('opens an .sb3 file', async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'Open project file' }).click();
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
