import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const RECORDER = new URL('../../extension/recorder/', import.meta.url);

const PAGE = `
  <h1>Orders</h1>
  <button>Save</button> <button>Save</button> <button style="display:none">Save</button> <button>Save draft</button>
  <button aria-label="Close"><svg><title>x</title></svg></button>
  <button><span aria-hidden="true">+</span> <span style="text-transform:uppercase">New order</span></button>
  <button><i></i></button>
  <a href="#a">Read <b>more</b></a> <a href="#b"><img alt="Home" src="data:,"></a> <a href="#d">See<div>details</div></a>
  <label>City <select><option>Kolkata</option><option>Pune</option></select></label>
  <label>Notes <textarea>Leave at the door</textarea></label>
  <label>Name <input></label> <label for="mail">Email *</label><input id="mail" type="email">
  <label><input type="checkbox"> I agree</label>
  <input placeholder="Search orders"> <input type="number" aria-label="Quantity"> <input type="password" aria-label="Password">
  <span id="l1">Ship</span> <span id="l2">date</span> <input aria-labelledby="l1 l2">
  <input type="submit" value="Send it"> <input type="submit">
  <div role="button" tabindex="0">Fake button</div> <div role="tab">Billing</div>
  <select aria-label="Sort"><option>New</option></select>
  <button data-testid="pay">Pay</button> <button data-testid="pay">Pay later</button>
  <button title="Refresh"></button> <button>It's "quoted" \\ odd</button>
  <ul><li><p>one</p></li><li><p id="r:1:">two</p><p>three</p></li></ul>
  <details><summary>More options</summary>hidden</details>`;

/** The same mapping the generated tests use. */
function resolve(page, { by, role, value, nth }) {
  const found = {
    testid: () => page.getByTestId(value),
    label: () => page.getByLabel(value, { exact: true }),
    placeholder: () => page.getByPlaceholder(value, { exact: true }),
    role: () => page.getByRole(role, { name: value, exact: true }),
    css: () => page.locator(value),
  }[by]();
  return { found, picked: found.nth(nth) };
}

test('every locator leads Playwright back to the element it was made from', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(PAGE);
  for (const file of ['sensitive.js', 'locate.js']) await page.addScriptTag({ path: fileURLToPath(new URL(file, RECORDER)) });
  const located = await page.evaluate(() =>
    [...document.querySelectorAll('button,a,input,select,textarea,[role],p,summary')].filter((el) => el.checkVisibility()).map((el, index) => {
      el.setAttribute('data-mark', index);
      return { index, html: el.outerHTML, locator: exhibitA.describeTarget(el).locator };
    }));
  const wrong = [];
  for (const { index, html, locator } of located) {
    const { found, picked } = resolve(page, locator);
    const count = await found.count();
    const mark = count ? await picked.getAttribute('data-mark') : null;
    if (mark !== String(index) || count !== locator.of) wrong.push({ html, locator, count, mark });
  }
  await browser.close();
  assert.ok(located.length > 30);
  assert.deepEqual(wrong, []);
});
