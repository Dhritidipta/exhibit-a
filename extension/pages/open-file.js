// Opening a report that someone else saved, as a case of its own.
import { DATA_ID, NotACase, readCaseData } from '../lib/case-file.js';
import { nextCaseNumber } from '../lib/numbering.js';
import * as store from '../lib/store.js';
import { h } from './dom.js';

const MAX_BYTES = 200_000_000;

/** Lets the person choose a file. Resolves to it, or to null if they changed their mind. */
export function chooseFile() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: '.html,text/html' });
    input.addEventListener('change', () => resolve(input.files[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Stores the case in the file and returns its id. Throws NotACase with a reason fit to show. */
export async function openCaseFile(file) {
  if (file.size > MAX_BYTES) throw new NotACase('This file is too large to be a case.');
  // A document parsed this way is inert: it runs no scripts and loads nothing.
  const report = new DOMParser().parseFromString(await file.text(), 'text/html');
  const data = report.getElementById(DATA_ID);
  if (!data) throw new NotACase('This is not a report from Exhibit A 1.1 or later. Ask for it to be saved again.');
  const images = new Map([...report.querySelectorAll('img[data-photo]')].map((img) => [img.dataset.photo, img.getAttribute('src')]));

  const { record, events, photos } = readCaseData(data.textContent, images);
  await Promise.all([
    ...events.map((event) => store.putEvent(event)),
    ...photos.map(async ({ id, caseId, url }) => store.putPhoto({ id, caseId, blob: await (await fetch(url)).blob() })),
  ]);
  // Last, so that a case never shows up half stored.
  await store.putCase({ ...record, number: await nextCaseNumber() });
  return record.id;
}
