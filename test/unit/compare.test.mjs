import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCase } from '../../extension/lib/case.js';
import { compareCases, comparisonToMarkdown, verdict } from '../../extension/lib/compare.js';

const target = (name, role = 'button') => ({ tag: role, role, name, locator: { by: 'role', role, value: name, nth: 0, of: 1 } });
const visit = (at, url) => ({ id: `v${at}`, kind: 'visit', at, url });
const click = (at, name) => ({ id: `c${at}`, kind: 'click', at, target: target(name) });
const fill = (at, name, value, secret = false) => ({ id: `f${at}`, kind: 'fill', at, target: target(name, 'textbox'), value, secret });
const failed = (at, path, status = 500) => ({ id: `r${at}`, kind: 'request', at, ms: 5, method: 'POST', url: `https://x.test${path}`, status });
const recording = (number, events, env = {}) => ({ record: { number, title: 't', env: { at: 0, browser: 'Chrome 140', ...env } }, ...buildCase(events) });

const shown = ({ rows }) => rows.map(({ left, right, difference }) => [left?.letter ?? '-', right?.letter ?? '-', difference]);

test('finds the value that differs, and the fault only one side met', () => {
  const comparison = compareCases(
    recording(1, [visit(0, 'https://x.test/'), fill(10, 'Coupon', 'monsoon10'), click(20, 'Pay'), failed(30, '/orders')]),
    recording(2, [visit(0, 'https://staging.x.test/'), fill(10, 'Coupon', 'MONSOON10'), click(20, 'Pay')]));
  assert.deepEqual(shown(comparison), [['A', 'A', null], ['B', 'B', 'value'], ['C', 'C', null]]);
  assert.equal(verdict(comparison),
    'They part at Exhibit B: Type “monsoon10” into the “Coupon” field in Case 1, Type “MONSOON10” into the “Coupon” field in Case 2. Only Case 1 met this: POST /orders answered 500.');
});

test('steps that only one side took do not shift the rest', () => {
  const comparison = compareCases(
    recording(1, [visit(0, 'https://x.test/'), click(10, 'Pay')]),
    recording(0, [visit(0, 'https://x.test/'), click(5, 'Accept terms'), click(10, 'Pay')]));
  assert.deepEqual(shown(comparison), [['A', 'A', null], ['-', 'B', 'missing'], ['B', 'C', null]]);
  assert.match(verdict(comparison), /They part at Exhibit B of Sample case: Click the “Accept terms” button\. Case 1 never did that\. Neither met a fault/);
});

test('ids in addresses are not a difference, and shared faults are left out', () => {
  const at = (id) => [visit(0, `https://x.test/orders/${id}`), failed(10, `/api/orders/${id}`)];
  const comparison = compareCases(recording(1, at(104)), recording(2, at(105)));
  assert.deepEqual(shown(comparison), [['A', 'A', null]]);
  assert.deepEqual(comparison.rows[0].faults, [[], []]);
  assert.match(verdict(comparison), /same steps with the same values\. Neither met a fault/);
});

test('points away from the steps when only the outcome differs', () => {
  const comparison = compareCases(
    recording(1, [click(0, 'Pay'), failed(10, '/pay')], { language: 'en-IN' }), recording(2, [click(0, 'Pay')], { language: 'en-US' }));
  assert.match(verdict(comparison), /So the cause is not in what was done/);
  assert.deepEqual(comparison.environment, [['Language', 'en-IN', 'en-US']]);
});

test('secret values are never compared or printed', () => {
  const comparison = compareCases(recording(1, [fill(0, 'PIN', null, true)]), recording(2, [fill(0, 'PIN', null, true)]));
  assert.equal(comparison.rows[0].difference, null);
});

test('the Markdown table survives pipes and marks the rows that differ', () => {
  const text = comparisonToMarkdown(compareCases(recording(1, [fill(0, 'A|B', 'x')]), recording(2, [fill(0, 'A|B', 'y')])));
  assert.match(text, /\| ≠ \| A\. Type “x” into the “A\\\|B” field \| A\. Type “y”/);
});
