import { NotACase } from '../lib/case-file.js';
import * as store from '../lib/store.js';
import { formatDate, h, toast } from './dom.js';
import { chooseFile, openCaseFile } from './open-file.js';

const list = document.querySelector('#cases');
const SAMPLE_ID = 'sample';
const caseUrl = (id) => `case.html?id=${encodeURIComponent(id)}`;

document.querySelector('#blocked').hidden = location.hash !== '#blocked';
document.querySelector('#sample').addEventListener('click', openSample);
document.querySelector('#open-file').addEventListener('click', async () => openReport(await chooseFile()));
acceptDrops();
// Another extension may already own the suggested shortcut.
const [command] = (await chrome.commands?.getAll()) ?? [];
if (command) document.querySelector('#shortcut').textContent = command.shortcut || 'a shortcut set at chrome://extensions/shortcuts';

await render();
// Coming back from a case that was renamed there.
addEventListener('pageshow', (event) => { if (event.persisted) render(); });

async function render() {
  const cases = await store.listCases();
  if (!cases.length) {
    list.replaceChildren(h('li', { className: 'empty' }, 'No cases yet. The sample shows what you get at the end.'));
    return;
  }
  const { recording } = await chrome.storage.session.get('recording');
  list.replaceChildren(...cases.map((record) => {
    const inProgress = record.id === recording?.caseId;
    const title = record.title || (inProgress ? 'Recording now' : 'Unfinished recording');
    return h('li', {},
      h('span', { className: 'tent' }, String(record.number)),
      h('div', { className: 'name' }, h('a', { href: caseUrl(record.id) }, title),
        h('span', {}, `${formatDate(record.startedAt)}, ${hostOf(record.env.url)}${record.fromFile ? ', from a file' : ''}`)),
      !inProgress && h('button', { className: 'btn', 'aria-label': `Delete case ${record.number}: ${title}`, onclick: () => remove(record.id, title) }, 'Delete'));
  }));
}

function hostOf(url) {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

async function remove(id, title) {
  if (!confirm(`Delete “${title}” and its photos? This can't be undone.`)) return;
  await store.deleteCase(id);
  await render();
  toast('Case deleted');
}

async function openSample() {
  const { record, events, photos } = await (await fetch('../sample/case.json')).json();
  await store.deleteCase(SAMPLE_ID);
  await Promise.all([
    store.putCase(record),
    ...events.map((event) => store.putEvent(event)),
    ...photos.map(async ({ id, file }) => store.putPhoto({ id, caseId: SAMPLE_ID, blob: await (await fetch(`../sample/${file}`)).blob() })),
  ]);
  location.href = caseUrl(SAMPLE_ID);
}

async function openReport(file) {
  if (!file) return;
  try {
    location.href = caseUrl(await openCaseFile(file));
  } catch (error) {
    if (!(error instanceof NotACase)) throw error;
    toast(error.message);
  }
}

/** A report can also be dropped anywhere on this page. */
function acceptDrops() {
  const mark = (on) => document.body.classList.toggle('dropping', on);
  addEventListener('dragover', (event) => { event.preventDefault(); mark(true); });
  addEventListener('dragleave', (event) => { if (!event.relatedTarget) mark(false); });
  addEventListener('drop', (event) => {
    event.preventDefault();
    mark(false);
    openReport(event.dataTransfer.files[0]);
  });
}
