import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCase } from '../../extension/lib/case.js';
import { toCurl, toMarkdown, toPlaywright } from '../../extension/lib/exporters.js';
import { toHtml } from '../../extension/lib/html-report.js';

const view = { url: 'https://x.test/', width: 1000, height: 600, scrollX: 0, scrollY: 0 };
const target = (locator, extra) => ({ tag: 'input', role: 'textbox', name: locator.value, rect: { x: 1, y: 1, width: 9, height: 9 }, locator: { nth: 0, of: 1, ...locator }, ...extra });
const record = { number: 7, title: 'Pay "now" <b>', startedAt: 0, expected: 'It works', actual: '', env: { url: 'https://x.test/', browser: 'Chrome', at: 0 } };
const events = [
  { id: '1', at: 1, kind: 'visit', url: 'https://x.test/', view },
  { id: '2', at: 2, kind: 'fill', target: target({ by: 'label', value: 'Name' }), value: 'O\'Brien "x" \\', view },
  { id: '3', at: 3, kind: 'fill', target: target({ by: 'label', value: 'Card number' }), secret: true, value: null, view },
  { id: '4', at: 4, kind: 'click', target: target({ by: 'role', role: 'button', value: 'Add', nth: 2, of: 5 }), point: { x: 4, y: 4 }, photoId: 'p', view },
  { id: '5', at: 5, kind: 'visit', url: 'https://x.test/done', view },
  { id: '6', at: 6, kind: 'exception', text: 'Error: <img src=x onerror=alert(1)> ``` |', view },
  { id: '7', at: 7, kind: 'press', key: 'Escape', target: null, view },
];
const model = { record, ...buildCase(events, new Set(['p'])) };

test('writes a TypeScript test', () => {
  const code = toPlaywright(model, 'typescript');
  assert.match(code, /await page\.goto\("https:\/\/x\.test\/"\);/);
  assert.ok(code.includes(String.raw`getByLabel("Name", { exact: true }).fill("O'Brien \"x\" \\");`));
  assert.ok(code.includes("fill(process.env.TEST_CARD_NUMBER ?? '')"));
  assert.ok(code.includes('getByRole("button", { name: "Add", exact: true }).nth(2).click()'));
  assert.ok(code.includes('waitForURL("https://x.test/done")'));
  assert.ok(code.includes('page.keyboard.press("Escape")'));
});

test('writes a C# test', () => {
  const code = toPlaywright(model, 'csharp');
  assert.ok(code.includes('Page.GetByRole(AriaRole.Button, new() { Name = "Add", Exact = true }).Nth(2).ClickAsync();'));
  assert.ok(code.includes('public class Case7Tests : PageTest'));
  assert.ok(code.includes('Environment.GetEnvironmentVariable("TEST_CARD_NUMBER")'));
});

test('Markdown cannot be broken out of by page content', () => {
  const report = toMarkdown(model);
  assert.ok(report.includes('# Pay "now" \\<b\\>'));
  assert.ok(report.includes('\n````\nError: <img'), 'the fence is longer than any run of backticks inside');
  assert.ok(report.includes('## Expected\n\nIt works'));
  assert.ok(!report.includes('What happened instead'));
});

test('the HTML report escapes page content and runs no scripts', () => {
  const page = toHtml(model, new Map([['p', 'data:image/jpeg;base64,AAAA']]));
  assert.ok(!page.includes('<img src=x'));
  assert.deepEqual(page.match(/<script[^>]*>/g), ['<script type="application/json" id="exhibit-a-case">'], 'data only');
  assert.ok(page.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(page.includes('src="data:image/jpeg;base64,AAAA"'));
});

test('curl quotes safely for a shell', () => {
  assert.equal(toCurl({ method: 'POST', url: "https://x.test/?q=it's", requestBody: '{"a":1}' }),
    `curl -i -X POST 'https://x.test/?q=it'\\''s' \\\n  -H 'content-type: application/json' \\\n  --data-raw '{"a":1}'`);
  assert.ok(toCurl({ method: 'X;rm', url: 'u' }).startsWith("curl -i -X GET 'u'"));
});

test('a note cannot end its comment and become code', () => {
  const note = { id: 'n', at: 2, kind: 'note', text: 'one\u0085Evil(); two\u2028Evil();\nEvil();', view };
  const code = toPlaywright({ record, ...buildCase([events[0], note]) }, 'csharp');
  assert.match(code, /\/\/ Note: one Evil\(\); two Evil\(\); Evil\(\);\n/);
  assert.doesNotMatch(code, /[\u0085\u2028\u2029]/);
});
