import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REDACTED, scrubBody, scrubText, scrubUrl } from '../../extension/lib/redact.js';

const { soundsSecret, looksLikeCard } = globalThis.exhibitA;

test('recognises secret fields however they are spelled', () => {
  for (const name of ['password', 'newPassword', 'card_number', 'cardNumber', 'cc-number', 'cc-csc', 'otp', 'userPin', 'api-key', 'apiKey', 'accessToken', 'PAN', 'Aadhaar number', 'one-time-code', 'cvv2']) {
    assert.ok(soundsSecret(name), name);
  }
});

test('leaves ordinary fields alone', () => {
  for (const name of ['passenger', 'compass', 'shipping', 'spinner', 'company', 'japan', 'email', 'discard', 'accountant', 'postcard', undefined]) {
    assert.ok(!soundsSecret(name), String(name));
  }
});

test('scrubs URLs by parameter name, user info and fragment', () => {
  assert.equal(scrubUrl('https://me:pw@x.test/a?token=abc&page=2'), 'https://x.test/a?token=redacted&page=2');
  assert.equal(scrubUrl('https://x.test/cb#access_token=abc&state=1'), 'https://x.test/cb#redacted');
  assert.equal(scrubUrl('https://x.test/docs#install'), 'https://x.test/docs#install');
  assert.equal(scrubUrl('not a url'), 'not a url');
});

test('scrubs JSON by key at any depth and keeps the rest', () => {
  const body = JSON.stringify({ user: { name: 'Asha', password: 'hunter2' }, cards: [{ cardNumber: 4111 }], ok: null });
  assert.deepEqual(JSON.parse(scrubBody(body)), { user: { name: 'Asha', password: REDACTED }, cards: [{ cardNumber: REDACTED }], ok: null });
});

test('scrubs form bodies and JSON that was cut short', () => {
  assert.equal(scrubBody('user=asha&password=hunter2'), 'user=asha&password=redacted');
  const cut = scrubBody('{"password":"hunter2","items":[{"na');
  assert.ok(!cut.includes('hunter2'));
  assert.ok(!scrubBody('{"a":1,"password":"hunt').includes('hunt'));
});

test('scrubs tokens recognisable by shape', () => {
  assert.equal(scrubText('Authorization: Bearer abc.def-1'), `Authorization: Bearer ${REDACTED}`);
  assert.equal(scrubText('got eyJhbGci.eyJzdWIi.c2ln here'), `got ${REDACTED} here`);
});

test('scrubs URLs quoted inside a stack trace, keeping line numbers', () => {
  assert.equal(scrubText('at save (https://x.test/a.js?page=2&token=abc123:14:7)'), 'at save (https://x.test/a.js?page=2&token=redacted:14:7)');
});

test('spots a card number whatever its field is called', () => {
  assert.ok(looksLikeCard('4111 1111 1111 1111'));
  assert.ok(!looksLikeCard('4111 1111 1111 1112'));
  assert.ok(!looksLikeCard('9830012345'));
  assert.deepEqual(JSON.parse(scrubBody('{"ref":"4111-1111-1111-1111","at":1798499868343}')), { ref: REDACTED, at: 1798499868343 });
});

test('scrubs secrets inside logged objects, and everything below a secret key', () => {
  assert.equal(scrubText('Login failed {"user":"asha","password":"hunter2"}'), `Login failed {"user":"asha","password":"${REDACTED}"}`);
  assert.deepEqual(JSON.parse(scrubBody('{"token":{"value":"abc"},"credentials":["a","b"]}')), { token: REDACTED, credentials: REDACTED });
});
