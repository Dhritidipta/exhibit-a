import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createShop } from '../../demo/server.mjs';
import { HUMAN, launch, listen, pause, until } from './browser.mjs';
import { CARD, reproduceBug } from './shop.mjs';

let browser;
let shop;
let origin;

before(async () => {
  browser = await launch();
  shop = createShop();
  origin = `http://localhost:${await listen(shop)}`;
});
after(async () => {
  await browser?.context.close();
  shop?.close();
});

const errorsOf = (page) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
};

async function stopAndOpenCase(page) {
  const opening = browser.context.waitForEvent('page');
  await browser.clickIcon(page);
  const casePage = await opening;
  await casePage.locator('.exhibit').first().waitFor();
  return casePage;
}

const serve = (html) => createServer((request, response) => {
  response.setHeader('content-type', 'text/html');
  response.end(typeof html === 'function' ? html(request) : html);
});

test('records a whole reproduction and names the culprit', async () => {
  const page = await browser.context.newPage();
  await page.goto(origin);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  assert.equal(await browser.badge(), 'REC');
  await reproduceBug(page);
  const casePage = await stopAndOpenCase(page);

  const { events, photos, cases } = await browser.dump();
  assert.deepEqual(events.map(({ kind }) => kind), [
    'visit', 'click', 'click', 'visit', 'click', 'fill', 'choose', 'click', 'fill', 'click', 'fill', 'check', 'click', 'request', 'exception', 'scene',
  ]);
  assert.ok(photos.length >= 8, `${photos.length} photos`);
  assert.ok(photos.every(({ size }) => size > 5000));
  assert.equal(events[1].target.locator.nth, 1);

  const stored = JSON.stringify({ events, cases });
  assert.ok(!stored.includes(CARD), 'the card number is never stored');
  assert.ok(stored.includes('monsoon10'), 'ordinary values are kept');
  const request = events.find(({ kind }) => kind === 'request');
  assert.equal(request.status, 500);
  assert.equal(request.trace, 'x-correlation-id: 7f3c1e52-order-svc');

  assert.match(await casePage.locator('.charge').innerText(), /POST \/api\/orders answered 500/);
  assert.match(await casePage.locator('.suspect').innerText(), /Click the “Place order” button.*TypeError/s);
  await casePage.getByRole('button', { name: 'Show the page after the error' }).click();
  assert.equal(await browser.badge(), '');
  assert.equal(await browser.state(), null);

  await until(async () => (await page.locator('exhibit-a-strip').count()) === 0, 'the strip to leave');
  assert.ok(await page.evaluate(() => /native code/.test(fetch.toString()) && /native code/.test(console.error.toString())), 'the page gets its functions back');
  await page.close();
  await casePage.close();
});

test('the case page edits, blacks out and exports', async () => {
  const [{ id }] = (await browser.dump()).cases;
  const page = await browser.context.newPage();
  const errors = errorsOf(page);
  await page.goto(browser.urlOf(`pages/case.html?id=${id}`));

  await page.getByLabel('Case title').fill('Lowercase coupon breaks checkout');
  await page.getByLabel('Case title').blur();
  await page.getByLabel('What should have happened?').fill('A 10% discount');
  await page.getByLabel('What should have happened?').blur();

  await page.getByRole('button', { name: 'Black out', exact: true }).click();
  const box = await page.locator('#photo').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 120, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Undo black out' }).waitFor();
  const pixel = await page.evaluate(async () => {
    const image = document.querySelector('#photo img');
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0);
    return [...pen.getImageData(60, 60, 1, 1).data];
  });
  assert.ok(pixel.slice(0, 3).every((value) => value < 6), `black, got ${pixel}`);

  const copied = async (button) => {
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.locator('#toast[data-on]').waitFor();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const report = await copied('Copy report');
  assert.match(report, /# Lowercase coupon breaks checkout/);
  assert.match(report, /A 10% discount/);
  assert.match(await copied('Copy C# test'), /SelectOptionValue \{ Label = "Bengaluru" \}/);
  assert.match(await copied('Copy TypeScript test'), /getByLabel\("Coupon", \{ exact: true \}\)\.fill\("monsoon10"\)/);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save as HTML' }).click();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /^case-1-lowercase-coupon-breaks-checkout\.html$/);
  const saved = await browser.context.newPage();
  const file = join(tmpdir(), `exhibit-a-${process.pid}.html`);
  await download.saveAs(file);
  await saved.goto(pathToFileURL(file).href);
  assert.ok((await saved.locator('section img').count()) >= 7);
  assert.ok(await saved.evaluate(() => [...document.images].every((image) => image.naturalWidth > 0)));
  await saved.close();

  // A colleague opens the same file: the same exhibits and photos, as a case of its own.
  const colleague = await browser.context.newPage();
  await colleague.goto(browser.urlOf('pages/archive.html'));
  const choosing = colleague.waitForEvent('filechooser');
  await colleague.getByRole('button', { name: 'Open a saved report' }).click();
  await (await choosing).setFiles(file);
  await colleague.locator('#photo img').waitFor();
  assert.match(await colleague.locator('header .meta').first().innerText(), /^Case 2, .*opened from a file$/);
  assert.deepEqual(await colleague.locator('.exhibit .what').allInnerTexts(), await page.locator('.exhibit .what').allInnerTexts());
  assert.ok(await colleague.locator('#photo img').evaluate((image) => image.naturalWidth > 0));
  await colleague.getByRole('button', { name: 'Compare', exact: true }).click();
  assert.match(await colleague.locator('.verdict').innerText(), /same/i);
  await colleague.close();
  await rm(file);

  await page.reload();
  assert.equal(await page.getByLabel('Case title').inputValue(), 'Lowercase coupon breaks checkout');
  const before = await page.locator('.exhibit').count();
  await page.locator('.exhibit').nth(1).click();
  await page.getByRole('button', { name: 'Remove this exhibit' }).click();
  await until(async () => (await page.locator('.exhibit').count()) === before - 1, 'the exhibit to go');

  await page.getByRole('button', { name: 'Replay' }).click();
  await page.locator('.cursor').waitFor();
  await page.getByRole('button', { name: 'Pause' }).click();
  assert.equal(await page.locator('.cursor').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('pauses at another site and carries on after a click there', async () => {
  const other = serve('<title>Other</title><button>Elsewhere</button>');
  const otherOrigin = `http://127.0.0.1:${await listen(other)}`;
  const page = await browser.context.newPage();
  await page.goto(origin);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  await page.goto(otherOrigin);
  await until(async () => (await browser.badge()) === '||', 'the paused badge');
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip on the new site');
  await page.getByRole('button', { name: 'Elsewhere' }).click(HUMAN);
  await pause(page);
  const casePage = await stopAndOpenCase(page);
  assert.match(await casePage.locator('.exhibits').innerText(), /Click the “Elsewhere” button/);
  assert.match(await casePage.locator('.suspect').innerText(), /No suspect/);
  await casePage.close();
  await page.close();
  other.close();
});

test('handles keyboard use, routes, console errors, dead links and rejections', async () => {
  const server = serve(`<title>Kitchen sink</title>
    <form onsubmit="event.preventDefault(); history.pushState({}, '', '/found?token=abc123')"><input aria-label="Search" name="q"><button>Go</button></form>
    <label><input type="radio" name="r"> Large</label>
    <button id="k" onclick="console.error('Could not %s %o', 'save', {id: 7}); Promise.reject(new Error('late'))">Save</button>
    <input type="password" aria-label="Password">
    <button onclick="const x = new XMLHttpRequest(); x.open('GET', 'http://localhost:1/none'); x.send(); document.body.append(Object.assign(new Image(), {src: 'http://localhost:1/gone.png'}))">Load</button>`);
  const page = await browser.context.newPage();
  await page.goto(`http://localhost:${await listen(server)}`);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  await page.getByLabel('Search').focus();
  await page.keyboard.type('chai');
  await page.keyboard.press('Enter');
  await pause(page);
  await page.getByText('Large').click(HUMAN);
  await page.locator('#k').focus();
  await page.keyboard.press('Enter');
  await pause(page);
  await page.getByLabel('Password').fill('hunter2');
  await page.getByRole('button', { name: 'Load' }).click(HUMAN);
  await pause(page, 900);
  const casePage = await stopAndOpenCase(page);
  const { events, cases } = await browser.dump();
  const { id } = cases.sort((a, b) => b.startedAt - a.startedAt)[0];
  const mine = events.filter(({ caseId }) => caseId === id);
  assert.deepEqual(mine.map(({ kind }) => kind).filter((kind) => !['console', 'exception', 'request', 'resource'].includes(kind)),
    ['visit', 'fill', 'press', 'visit', 'check', 'click', 'fill', 'click', 'scene']);
  assert.deepEqual(new Set(mine.map(({ kind }) => kind)), new Set(['visit', 'fill', 'press', 'check', 'click', 'scene', 'console', 'exception', 'request', 'resource']));
  assert.equal(mine.find(({ kind }) => kind === 'console').text, 'Could not save {"id":7}');
  assert.ok(mine.find(({ kind }) => kind === 'exception').rejected);
  assert.ok(!JSON.stringify(mine).includes('hunter2'));
  assert.deepEqual(mine.filter((event) => JSON.stringify(event).includes('abc123')), []);
  await casePage.close();
  await page.close();
  server.close();
});

test('notices buttons that do nothing, and only those', async () => {
  const server = serve(`<title>Silent</title><input aria-label="Name" value="Asha"><dialog>Hello</dialog>
    <button>Dead</button>
    <button onclick="document.querySelector('input').value = ''">Empties a field</button>
    <button onclick="document.querySelector('dialog').show()">Opens a dialog</button>
    <button onclick="setTimeout(() => document.body.append('done'), 500)">Answers late</button>
    <button onclick="console.error('broken')">Logs an error</button>
    <x-shell></x-shell>
    <script>
      const root = document.querySelector('x-shell').attachShadow({ mode: 'open' });
      root.innerHTML = '<button>Lives in a component</button><p></p>';
      root.querySelector('button').onclick = () => { root.querySelector('p').textContent = 'hi'; };
    </script>`);
  const page = await browser.context.newPage();
  await page.goto(`http://localhost:${await listen(server)}`);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  for (const name of ['Empties a field', 'Opens a dialog', 'Answers late', 'Logs an error', 'Lives in a component', 'Dead']) {
    await page.getByRole('button', { name }).click();
    await pause(page, 1150);
  }
  const casePage = await stopAndOpenCase(page);
  const { events, cases } = await browser.dump();
  const { id } = cases.sort((a, b) => b.startedAt - a.startedAt)[0];
  const silent = events.filter(({ caseId, kind }) => caseId === id && kind === 'silence');
  assert.deepEqual(silent.map(({ target }) => target.name), ['Dead']);
  assert.match(await casePage.locator('.exhibits').innerText(), /No reaction: The “Dead” button showed no reaction/);

  // Any two finished cases can be compared, so hold it against the sample.
  await casePage.goto(browser.urlOf('pages/archive.html'));
  await casePage.getByRole('button', { name: 'Open the sample case' }).click();
  await casePage.locator('#photo img').waitFor();
  await casePage.locator('#other-case').selectOption(id);
  await casePage.getByRole('button', { name: 'Compare', exact: true }).click();
  await casePage.locator('.verdict').waitFor();
  assert.match(await casePage.locator('.verdict').innerText(), /They part at Exhibit/);
  await casePage.getByRole('button', { name: 'Copy comparison' }).click();
  assert.match(await casePage.evaluate(() => navigator.clipboard.readText()), /compared\n/);
  await casePage.close();
  await page.close();
  server.close();
});

test('never photographs another tab, and closes the case when its tab closes', async () => {
  const page = await browser.context.newPage();
  await page.goto(origin);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  const other = await browser.context.newPage();
  await other.goto(origin);
  await other.bringToFront();
  const before = (await browser.dump()).photos.length;
  await page.evaluate(() => { setTimeout(() => { throw new Error('in the background'); }); });
  await other.waitForTimeout(1200);
  assert.equal((await browser.dump()).photos.length, before);
  const opening = browser.context.waitForEvent('page');
  await page.close();
  const casePage = await opening;
  await casePage.locator('.charge').waitFor();
  assert.match(await casePage.locator('.charge').innerText(), /in the background/);
  await casePage.close();
  await other.close();
});

test('takes a note, survives the Back button and stops from the strip', async () => {
  const page = await browser.context.newPage();
  await page.goto(origin);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  await page.goto(`${origin}/checkout`);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip at checkout');
  await page.goBack();
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip after going back');
  await pause(page);

  // The strip's insides are closed to the page, so aim by position: Stop is last, Note before it.
  const press = async (fromRight) => {
    const box = await page.locator('exhibit-a-strip').boundingBox();
    await page.mouse.click(box.x + box.width - fromRight, box.y + box.height - 20);
  };
  await press(85);
  await page.keyboard.type('the count is wrong');
  await page.keyboard.press('Enter');
  await pause(page, 900);
  const opening = browser.context.waitForEvent('page');
  await press(30);
  const casePage = await opening;
  await casePage.locator('.exhibit').first().waitFor();
  const steps = await casePage.locator('.exhibit .what').allInnerTexts();
  assert.deepEqual(steps.map((text) => text.replace(/ \+.*/, '').replace(origin, '')),
    ['Open /', 'Arrive at /checkout', 'Arrive at /', 'Note: the count is wrong', 'Stop recording']);
  await casePage.close();
  await page.close();
});

test('works on a page with a strict content security policy', async () => {
  const strict = createServer((request, response) => {
    response.writeHead(request.url === '/' ? 200 : 503, {
      'content-type': 'text/html',
      'content-security-policy': "default-src 'none'; script-src 'nonce-a'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'",
    });
    response.end(`<title>Strict</title><button>Load</button><input aria-label="Card number">
      <script nonce="a">document.querySelector('button').onclick = () => fetch('/api/data')</script>`);
  });
  const page = await browser.context.newPage();
  const errors = [];
  page.on('console', (message) => { if (/security policy|trusted/i.test(message.text())) errors.push(message.text()); });
  await page.goto(`http://localhost:${await listen(strict)}`);
  await browser.clickIcon(page);
  await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
  assert.equal(await page.locator('exhibit-a-strip').evaluate((el) => getComputedStyle(el).position), 'fixed');
  await page.getByRole('button', { name: 'Load' }).click(HUMAN);
  await pause(page, 900);
  assert.equal(await page.getByLabel('Card number').evaluate((el) => getComputedStyle(el).webkitTextSecurity), 'disc');
  const casePage = await stopAndOpenCase(page);
  assert.match(await casePage.locator('.charge').innerText(), /GET \/api\/data answered 503/);
  assert.deepEqual(errors, []);
  await casePage.close();
  await page.close();
  strict.close();
});

test('opens the sample case', async () => {
  const page = await browser.context.newPage();
  const errors = errorsOf(page);
  await page.goto(browser.urlOf('pages/archive.html'));
  await page.getByRole('button', { name: 'Open the sample case' }).click();
  await page.locator('#photo img').waitFor();
  assert.match(await page.locator('.charge').innerText(), /answered 500/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('says so when a page cannot be recorded', async () => {
  const page = await browser.context.newPage();
  await page.goto('chrome://version');
  const opening = browser.context.waitForEvent('page');
  await browser.clickIcon(page);
  const archive = await opening;
  await archive.getByRole('alert').waitFor();
  assert.equal(await browser.state(), null);
  await archive.close();
  await page.close();
});
