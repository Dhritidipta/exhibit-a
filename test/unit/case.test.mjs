import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCase, culpritSentence, describeIncident, describeStep, letterFor } from '../../extension/lib/case.js';

const view = { url: 'https://x.test/', width: 1000, height: 600, scrollX: 0, scrollY: 0 };
const button = { tag: 'button', role: 'button', name: 'Pay', rect: { x: 0, y: 0, width: 10, height: 10 }, locator: { by: 'role', role: 'button', value: 'Pay', nth: 0, of: 1 } };
const visit = (at) => ({ id: `v${at}`, kind: 'visit', at, url: 'https://x.test/', view });
const click = (at, extra) => ({ id: `c${at}`, kind: 'click', at, target: button, point: { x: 5, y: 5 }, view, ...extra });
const request = (at, extra) => ({ id: `r${at}`, kind: 'request', at, ms: 50, method: 'POST', url: 'https://x.test/api/pay', status: 500, ...extra });
const thrown = (at, text = 'TypeError: x is undefined') => ({ id: `e${at}`, kind: 'exception', at, text });

test('letters run past Z', () => {
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(letterFor), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('orders events by time and hangs incidents on the step before them', () => {
  const { exhibits } = buildCase([thrown(250), click(200), visit(100)]);
  assert.deepEqual(exhibits.map(({ letter, step, incidents }) => [letter, step.kind, incidents.length]), [['A', 'visit', 0], ['B', 'click', 1]]);
});

test('a slow request belongs to the step that started it', () => {
  const { exhibits } = buildCase([visit(0), click(1000), click(3000), request(5000, { ms: 3900 })]);
  assert.deepEqual(exhibits.map(({ incidents }) => incidents.length), [0, 1, 0]);
});

test('blames the failed request, not the error it caused', () => {
  const { culprit } = buildCase([visit(0), click(1000), request(1200, { status: 404 }), thrown(1210)]);
  assert.equal(culprit.incident.kind, 'request');
  assert.equal(culprit.letter, 'B');
  assert.equal(culprit.followUps[0].kind, 'exception');
  assert.match(culpritSentence(culprit), /POST \/api\/pay answered 404, 200 ms after Exhibit B \(click the “Pay” button\)\. Then came: TypeError/);
});

test('an unrelated early 404 does not take the blame for a later error', () => {
  const { culprit } = buildCase([visit(0), request(100, { status: 404 }), click(9000), thrown(9050)]);
  assert.equal(culprit.incident.kind, 'exception');
});

test('warnings alone make no culprit', () => {
  assert.equal(buildCase([visit(0), { id: 'w', kind: 'console', level: 'warn', text: 'old API', at: 5 }]).culprit, null);
  assert.equal(buildCase([]).culprit, null);
});

test('folds repeated incidents', () => {
  const { exhibits } = buildCase([visit(0), thrown(10), thrown(20), thrown(30, 'Other')]);
  assert.deepEqual(exhibits[0].incidents.map(({ count }) => count), [2, 1]);
});

test('steps borrow the next photo of the same view, never one of another view', () => {
  const scrolled = { ...view, scrollY: 400 };
  const { exhibits } = buildCase([visit(0), click(100, { photoId: 'p1' }), click(200, { view: scrolled }), click(300, { photoId: 'lost' })], new Set(['p1']));
  assert.deepEqual(exhibits.map(({ photoId }) => photoId), ['p1', 'p1', null, 'p1']);
});

test('never prints a secret value', () => {
  assert.equal(describeStep({ kind: 'fill', secret: true, value: null, target: { tag: 'input', role: 'textbox', name: 'PIN' } }), 'Type a hidden value into the “PIN” field');
});

test('clicking into a field before typing is not a step of its own', () => {
  const fill = { id: 'f', kind: 'fill', at: 200, target: button, value: 'x', view };
  assert.deepEqual(buildCase([visit(0), click(100), fill]).exhibits.map(({ step }) => step.kind), ['visit', 'fill']);
  assert.equal(buildCase([visit(0), click(100), thrown(150), fill]).exhibits.length, 3);
});

test('a button that did nothing is the suspect only when there is nothing better', () => {
  const silence = { id: 's', kind: 'silence', at: 2000, target: button };
  assert.equal(describeIncident(buildCase([visit(0), click(1000), silence]).culprit.incident), 'The “Pay” button showed no reaction');
  assert.equal(buildCase([visit(0), click(1000), silence, request(3000)]).culprit.incident.kind, 'request');
});
