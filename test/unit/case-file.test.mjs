import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseData, NotACase, readCaseData } from '../../extension/lib/case-file.js';
import { buildCase } from '../../extension/lib/case.js';
import { toPlaywright } from '../../extension/lib/exporters.js';

const view = { url: 'https://x.test/', width: 1000, height: 600, scrollX: 0, scrollY: 0 };
const target = { tag: 'button', type: null, role: 'button', name: 'Pay', rect: { x: 0, y: 0, width: 10, height: 10 }, locator: { by: 'role', role: 'button', value: 'Pay', nth: 0, of: 1 } };
const record = { id: 'mine', number: 4, title: 'Pay fails </script><b>', expected: 'It works', actual: '', startedAt: 1, endedAt: 900, env: { url: 'https://x.test/', browser: 'Chrome 1', at: 1 } };
const events = [
  { id: 'visit', at: 1, kind: 'visit', url: 'https://x.test/', title: 'Not shown anywhere', view },
  { id: 'click', at: 2, kind: 'click', target, point: { x: 5, y: 5 }, photoId: 'p1', view },
  { id: 'log1', at: 3, kind: 'console', level: 'error', text: 'broken' },
  { id: 'log2', at: 4, kind: 'console', level: 'error', text: 'broken' },
  { id: 'bad', at: 5, kind: 'request', method: 'POST', url: 'https://x.test/api', status: 500, ms: 2, photoId: 'aftermath' },
];
const PHOTO = 'data:image/jpeg;base64,AAAA';
const exported = () => caseData({ record, ...buildCase(events, new Set(['p1', 'aftermath'])) }, new Set(['p1', 'aftermath']));
let count = 0;
const read = (json, images = new Map([['p1', PHOTO]])) => readCaseData(json, images, () => `new-${(count += 1)}`);
const essence = (all, photoIds) => buildCase(all, photoIds).exhibits.map(({ letter, step, incidents }) =>
  [letter, step.kind, incidents.map(({ kind, text, status, count: times }) => ({ kind, text, status, times }))]);

test('a case comes back from its report with the same exhibits', () => {
  const opened = read(exported());
  assert.deepEqual(essence(opened.events), essence(events));
  assert.equal(opened.record.title, record.title);
  assert.equal(opened.events.find(({ kind }) => kind === 'click').photoId, opened.photos[0].id);
});

test('nothing goes into the report that it does not show', () => {
  const json = exported();
  assert.ok(!json.includes('</script'));
  assert.doesNotMatch(json, /Not shown anywhere|aftermath/);
});

test('a file cannot replace a case that is already here', () => {
  const { record: opened, events: all, photos } = read(exported());
  const ids = [opened.id, ...all.map(({ id }) => id), ...photos.map(({ id }) => id)];
  assert.ok(ids.every((id) => id.startsWith('new-')));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(all.every(({ caseId }) => caseId === opened.id));
});

test('a file made with bad intentions loses everything unexpected', () => {
  const data = JSON.parse(exported());
  data.record.number = '1 { evil(); }';
  data.events[1].target.locator = { by: 'constructor', value: 'x' };
  data.events[1].target.rect = { width: 'url(x)' };
  data.events.push({ kind: '__proto__', at: 1 }, null);
  const { record: opened, events: all, photos } = read(JSON.stringify(data), new Map([['p1', 'https://spy.test/pixel.png']]));
  assert.equal(opened.number, undefined);
  assert.equal(photos.length, 0);
  assert.equal(all.length, events.length);
  const click = all.find(({ kind }) => kind === 'click');
  assert.equal(click.target.rect.width, 0);
  assert.match(toPlaywright({ record: { ...opened, number: 1 }, ...buildCase(all) }, 'csharp'), /Page\.Locator\("body"\)/);
});

test('says why a file cannot be opened', () => {
  for (const [json, reason] of [['{', /damaged/], ['{}', /damaged/], ['{"format":9}', /newer version/], ['{"format":1,"record":{},"events":[]}', /no steps/]]) {
    assert.throws(() => read(json), (error) => error instanceof NotACase && reason.test(error.message));
  }
});
