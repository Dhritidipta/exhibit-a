import {
  buildCase, caseName, culpritSentence, describeIncident, describeStep, formatDelay, incidentLabel, weigh,
} from '../lib/case.js';
import { NotACase } from '../lib/case-file.js';
import { environmentRows, incidentDetail, toCurl, toMarkdown, toPlaywright } from '../lib/exporters.js';
import { toHtml } from '../lib/html-report.js';
import * as store from '../lib/store.js';
import { formatDate, h, toast } from './dom.js';
import { chooseFile, openCaseFile } from './open-file.js';

const caseId = new URLSearchParams(location.search).get('id');
const page = document.querySelector('#case');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const REPLAY_MOVE_MS = 700;
const REPLAY_HOLD_MS = 900;

let record;
let events;
let photos; // id -> { blob, url }
let model;
let selected = 0;
let replay = null;
let blackout = false;
let everyPhoto = false;
let otherCases = [];
const undoStack = [];

async function load() {
  record = caseId && (await store.getCase(caseId));
  if (!record) {
    document.querySelectorAll('.bar button').forEach((button) => button.remove());
    page.append(h('h1', { className: 'title' }, 'This case is no longer on file.'), h('p', {}, h('a', { href: 'archive.html' }, 'See all cases')));
    return;
  }
  const [allEvents, allPhotos] = await Promise.all([store.getEvents(caseId), store.getPhotos(caseId)]);
  otherCases = (await store.listCases()).filter(({ id, endedAt }) => id !== caseId && endedAt);
  events = allEvents;
  photos = new Map(allPhotos.map(({ id, blob }) => [id, { blob, url: URL.createObjectURL(blob) }]));
  model = buildCase(events, new Set(photos.keys()));
  if (model.culprit) selected = indexOfLetter(model.culprit.letter);
  wireExports();
  render();
}

const indexOfLetter = (letter) => Math.max(0, model.exhibits.findIndex((exhibit) => exhibit.letter === letter));

// Page ----------------------------------------------------------------------------

function render() {
  document.title = `${record.title} · Exhibit A`;
  page.replaceChildren(renderHeading(), renderSuspect(), h('div', { className: 'desk' }, renderList(), renderStage()), renderStatement(), renderComparison(), renderEnvironment());
  showCurrentInList();
}

/** Scrolls the list only, not the page. */
function showCurrentInList() {
  const list = document.querySelector('.exhibits');
  const item = list.querySelector('[aria-current="true"]');
  if (!item) return;
  const offset = item.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
  const above = list.getBoundingClientRect().top - item.getBoundingClientRect().top;
  if (offset > 0) list.scrollTop += offset;
  else if (above > 0) list.scrollTop -= above;
}

function renderHeading() {
  const save = async (event) => {
    record.title = event.target.value.replace(/\s+/g, ' ').trim() || record.title;
    event.target.value = record.title;
    document.title = `${record.title} · Exhibit A`;
    await store.updateCase(caseId, { title: record.title });
  };
  const length = record.endedAt ? `, ${formatDelay(record.endedAt - record.startedAt)} long` : '';
  return h('header', {},
    h('p', { className: 'meta' }, `${caseName(record)}, recorded ${formatDate(record.startedAt)}${length}${record.fromFile ? ', opened from a file' : ''}`),
    h('h1', {}, h('textarea', {
      className: 'title', rows: 1, value: record.title, 'aria-label': 'Case title', onchange: save,
      onkeydown: (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); } },
    })));
}

function renderSuspect() {
  const { culprit } = model;
  if (!culprit) {
    return h('section', { className: 'suspect clear' },
      h('h2', {}, 'No suspect'),
      h('p', {}, 'The page raised no errors and no request failed while you were recording. The photos and steps are still here.'));
  }
  const { incident, letter, delayMs, step, followUps } = culprit;
  return h('section', { className: 'suspect', 'aria-label': 'Prime suspect' },
    h('h2', {}, 'Prime suspect, going by timing'),
    h('p', { className: 'charge' }, describeIncident(incident)),
    h('p', {}, `${formatDelay(delayMs)} after Exhibit ${letter}: ${describeStep(step)}.`,
      followUps.length ? ` Then came ${followUps.map(describeIncident).join('; ')}.` : ''),
    h('div', { className: 'actions' },
      h('button', { className: 'btn', onclick: () => select(indexOfLetter(letter)) }, `Show Exhibit ${letter}`),
      incident.kind === 'request' && h('button', { className: 'btn', onclick: () => copy(toCurl(incident), 'curl command') }, 'Copy as curl'),
      h('button', { className: 'btn', onclick: () => copy(culpritSentence(culprit), 'Summary') }, 'Copy summary')));
}

function renderList() {
  const startedAt = model.exhibits[0]?.step.at ?? record.startedAt;
  return h('ol', { className: 'exhibits', 'aria-label': 'Exhibits' }, model.exhibits.map(({ letter, step, incidents }, index) =>
    h('li', {}, h('button', {
      className: 'exhibit', 'aria-current': String(index === selected), onclick: () => { stopReplay(); select(index); },
    },
    h('span', { className: 'tent' }, letter),
    h('span', { className: 'what' }, describeStep(step), ' ', h('span', { className: 'when' }, `+${formatDelay(step.at - startedAt)}`)),
    incidents.map((incident) => h('span', { className: `fault ${weigh(incident) ? '' : 'mild'}` },
      `${incidentLabel(incident)}${incident.count > 1 ? ` ×${incident.count}` : ''}: ${describeIncident(incident)}`))))));
}

function renderStage() {
  return h('section', { className: 'stage', id: 'stage', 'aria-label': 'Selected exhibit' }, renderControls(), renderPhoto(), renderDetail());
}

function renderControls() {
  const last = model.exhibits.length - 1;
  return h('div', { className: 'controls' },
    h('button', { className: 'btn', id: 'replay', onclick: toggleReplay }, replay ? 'Pause' : 'Replay'),
    h('button', { className: 'btn', disabled: selected === 0, onclick: () => step(-1) }, 'Previous'),
    h('button', { className: 'btn', disabled: selected >= last, onclick: () => step(1) }, 'Next'),
    h('span', { className: 'meta' }, `${selected + 1} of ${last + 1}`),
    h('span', { className: 'spacer' }),
    blackout && h('label', {}, h('input', { type: 'checkbox', checked: everyPhoto, onchange: (event) => { everyPhoto = event.target.checked; } }), 'On every photo'),
    undoStack.length > 0 && h('button', { className: 'btn', onclick: undoBlackout }, 'Undo black out'),
    h('button', { className: 'btn', 'aria-pressed': String(blackout), onclick: toggleBlackout }, 'Black out'));
}

const percent = (part, whole) => `${(100 * part) / whole}%`;

/** Where the action happened, in fractions of the photo. */
function spotOf({ step: { point, target, view } }) {
  if (point) return { x: point.x / view.width, y: point.y / view.height };
  if (!target) return null;
  const { x, y, width, height } = target.rect;
  return { x: (x + width / 2) / view.width, y: (y + height / 2) / view.height };
}

function renderPhoto() {
  const exhibit = model.exhibits[selected];
  const photo = photos.get(exhibit?.photoId);
  const box = h('div', { className: `photo${blackout ? ' blackout' : ''}`, id: 'photo' });
  if (!photo) {
    box.append(h('p', { className: 'none' }, 'No photo for this one. Chrome allows two a second, so quick steps can go without.'));
    return box;
  }
  const { letter, step: { target, view } } = exhibit;
  box.append(h('img', { src: photo.url, alt: `The page at Exhibit ${letter}`, draggable: false }));
  if (blackout) {
    enableBlackout(box, exhibit.photoId);
    return box;
  }
  if (target?.rect.width) {
    const { x, y, width, height } = target.rect;
    box.append(h('span', { className: 'outline', style: {
      left: percent(x - 4, view.width), top: percent(y - 4, view.height), width: percent(width + 8, view.width), height: percent(height + 8, view.height),
    } }));
  }
  const spot = spotOf(exhibit);
  if (spot && !replay) box.append(h('span', { className: 'pin', style: { left: percent(spot.x, 1), top: percent(spot.y, 1) } }, h('span', { className: 'tent' }, letter)));
  return box;
}

function renderDetail() {
  const exhibit = model.exhibits[selected];
  if (!exhibit) return h('div', { className: 'detail' }, 'Nothing was recorded.');
  const { letter, step: current, incidents } = exhibit;
  return h('div', { className: 'detail' },
    h('h2', {}, h('span', { className: 'tent' }, letter), h('span', {}, describeStep(current))),
    current.view?.url && h('p', { className: 'meta' }, current.view.url),
    incidents.map((incident) => h('article', { className: 'finding' },
      h('header', {},
        h('strong', {}, incidentLabel(incident)),
        h('span', { className: 'meta' }, `${formatDelay(Math.max(0, incident.at - current.at))} later${incident.count > 1 ? `, ${incident.count} times` : ''}`),
        incident.kind === 'request' && h('button', { className: 'btn', onclick: () => copy(toCurl(incident), 'curl command') }, 'Copy as curl')),
      h('pre', { tabIndex: 0 }, incidentDetail(incident)))),
    h('div', { className: 'row' },
      incidents.some((incident) => incident.photoId) && h('button', { className: 'btn', onclick: () => showAftermath(incidents) }, 'Show the page after the error'),
      model.exhibits.length > 1 && h('button', { className: 'btn', onclick: removeExhibit }, 'Remove this exhibit')));
}

function showAftermath(incidents) {
  const { photoId } = incidents.find((incident) => incident.photoId);
  const image = document.querySelector('#photo img');
  if (!image) return;
  document.querySelectorAll('#photo .outline, #photo .pin').forEach((mark) => mark.remove());
  image.src = photos.get(photoId).url;
  image.alt = 'The page just after the error';
  document.querySelector('#photo').scrollIntoView({ block: 'nearest' });
}

function renderStatement() {
  const field = (key, label, placeholder) => h('label', {}, label, h('textarea', {
    value: record[key], placeholder,
    onchange: (event) => { record[key] = event.target.value.trim(); store.updateCase(caseId, { [key]: record[key] }); },
  }));
  return h('section', { className: 'statement' },
    field('expected', 'What should have happened?', 'The order goes through and a confirmation appears.'),
    field('actual', 'What happened instead?', model.culprit ? 'The page showed an error.' : 'The total was wrong.'));
}

/** A bug that happens to one person and not to another shows itself when the two are laid side by side. */
function renderComparison() {
  const heading = h('h2', {}, 'Does it work for someone else, or with other values?');
  const fromFile = h('button', { className: 'btn', onclick: compareWithFile }, 'Compare with a saved report');
  if (!otherCases.length) {
    return h('section', { className: 'env' }, heading,
      h('p', { className: 'meta' }, 'Record the same steps where they do work, or ask a colleague to and to send you the result of “Save as HTML”. The two are then laid side by side.'),
      h('div', { className: 'row' }, fromFile));
  }
  const choice = h('select', { id: 'other-case' }, otherCases.map((other) =>
    h('option', { value: other.id }, `${caseName(other)}: ${other.title}`)));
  return h('section', { className: 'env' }, heading,
    h('div', { className: 'row' },
      h('label', { htmlFor: 'other-case' }, 'Compare with'), choice, h('button', { className: 'btn', onclick: () => compareWith(choice.value) }, 'Compare'), fromFile));
}

function compareWith(otherId) {
  location.href = `compare.html?${new URLSearchParams({ left: caseId, right: otherId })}`;
}

async function compareWithFile() {
  const file = await chooseFile();
  if (!file) return;
  try {
    compareWith(await openCaseFile(file));
  } catch (error) {
    if (!(error instanceof NotACase)) throw error;
    toast(error.message);
  }
}

function renderEnvironment() {
  return h('section', { className: 'env' }, h('h2', {}, 'Environment'),
    h('dl', {}, environmentRows(record.env).flatMap(([name, value]) => [h('dt', {}, name), h('dd', {}, value)])));
}

// Moving through the case ------------------------------------------------------------

function select(index) {
  selected = Math.min(Math.max(index, 0), model.exhibits.length - 1);
  document.querySelectorAll('.exhibit').forEach((button, i) => button.setAttribute('aria-current', String(i === selected)));
  showCurrentInList();
  refreshStage();
}

function refreshStage() {
  const focused = document.activeElement?.closest('.controls') ? document.activeElement.textContent : null;
  document.querySelector('#stage').replaceWith(renderStage());
  if (focused) [...document.querySelectorAll('.controls button')].find((button) => button.textContent === focused)?.focus();
}

function step(delta) {
  stopReplay();
  select(selected + delta);
}

addEventListener('keydown', (event) => {
  if (!model || event.target.matches('input,textarea,pre') || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === 'ArrowRight') step(1);
  if (event.key === 'ArrowLeft') step(-1);
});

// Replay: a pointer retraces the recorded path over the photos ---------------------------

const POINTER = 'M2 1 L2 19 L7 14.5 L10.5 22 L13.8 20.5 L10.4 13.3 L17 13 Z';

function pointer({ x, y }) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [name, value] of Object.entries({ d: POINTER, fill: '#fff', stroke: '#17191c', 'stroke-width': 1.6 })) path.setAttribute(name, value);
  svg.append(path);
  return h('span', { className: 'cursor', style: { left: percent(x, 1), top: percent(y, 1) } }, svg);
}

const wait = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

async function toggleReplay() {
  if (replay) {
    stopReplay();
    refreshStage();
    return;
  }
  blackout = false;
  replay = new AbortController();
  const { signal } = replay;
  let from = { x: 0.5, y: 0.5 };
  if (selected === model.exhibits.length - 1 || model.culprit) selected = 0;
  for (let index = selected; index < model.exhibits.length && !signal.aborted; index += 1) {
    select(index);
    const to = spotOf(model.exhibits[index]);
    const box = document.querySelector('#photo');
    if (to && box.querySelector('img') && !reducedMotion.matches) {
      const mark = pointer(from);
      box.append(mark);
      mark.getBoundingClientRect(); // commit the start position so the move animates
      mark.style.left = percent(to.x, 1);
      mark.style.top = percent(to.y, 1);
      from = to;
      await wait(REPLAY_MOVE_MS, signal);
      if (model.exhibits[index].step.kind === 'click') mark.classList.add('press');
    }
    await wait(REPLAY_HOLD_MS, signal);
  }
  if (!signal.aborted) {
    stopReplay();
    refreshStage();
  }
}

function stopReplay() {
  replay?.abort();
  replay = null;
}

// Changing the evidence ---------------------------------------------------------------

function toggleBlackout() {
  stopReplay();
  blackout = !blackout;
  refreshStage();
  if (blackout) toast('Drag over anything you want hidden');
}

function enableBlackout(box, photoId) {
  box.addEventListener('pointerdown', (down) => {
    down.preventDefault();
    const frame = box.getBoundingClientRect();
    const rubber = h('span', { className: 'rubber' });
    box.append(rubber);
    box.setPointerCapture(down.pointerId);
    const clamp = (value) => Math.min(Math.max(value, 0), 1);
    const at = (event) => ({ x: clamp((event.clientX - frame.left) / frame.width), y: clamp((event.clientY - frame.top) / frame.height) });
    const start = at(down);
    let area = null;
    const move = (event) => {
      const end = at(event);
      area = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
      Object.assign(rubber.style, { left: percent(area.x, 1), top: percent(area.y, 1), width: percent(area.width, 1), height: percent(area.height, 1) });
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('lostpointercapture', async () => {
      box.removeEventListener('pointermove', move);
      if (area && area.width > 0.003 && area.height > 0.003) await applyBlackout(area, everyPhoto ? [...photos.keys()] : [photoId]);
      rubber.remove();
    }, { once: true });
  });
}

/** Paints over the stored pixels, so the hidden part is gone from every export too. */
async function applyBlackout(area, ids) {
  const before = ids.map((id) => [id, photos.get(id).blob]);
  await Promise.all(ids.map(async (id) => {
    const bitmap = await createImageBitmap(photos.get(id).blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const pen = canvas.getContext('2d');
    pen.drawImage(bitmap, 0, 0);
    pen.fillRect(area.x * bitmap.width, area.y * bitmap.height, area.width * bitmap.width, area.height * bitmap.height);
    await replacePhoto(id, await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
  }));
  undoStack.push(before);
  refreshStage();
  toast(ids.length > 1 ? `Blacked out on ${ids.length} photos` : 'Blacked out');
}

async function undoBlackout() {
  await Promise.all(undoStack.pop().map(([id, blob]) => replacePhoto(id, blob)));
  refreshStage();
}

async function replacePhoto(id, blob) {
  URL.revokeObjectURL(photos.get(id).url);
  photos.set(id, { blob, url: URL.createObjectURL(blob) });
  await store.putPhoto({ id, caseId, blob });
}

async function removeExhibit() {
  const { step: gone, incidents } = model.exhibits[selected];
  const ids = new Set([gone.id, ...incidents.flatMap((incident) => incident.ids)]);
  if (incidents.length && !confirm(`Remove this exhibit and its ${incidents.length} ${incidents.length === 1 ? 'finding' : 'findings'}?`)) return;
  await store.deleteEvents([...ids]);
  events = events.filter((event) => !ids.has(event.id));
  model = buildCase(events, new Set(photos.keys()));
  selected = Math.min(selected, model.exhibits.length - 1);
  render();
}

// Exports ---------------------------------------------------------------------------------

async function copy(text, what) {
  await navigator.clipboard.writeText(text);
  toast(`${what} copied`);
}

const asDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const fileName = () => `case-${record.number}-${record.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'report'}.html`;

function wireExports() {
  const current = () => ({ record, ...model });
  const on = (id, action) => document.querySelector(id).addEventListener('click', action);
  on('#copy-report', () => copy(toMarkdown(current()), 'Report'));
  on('#copy-csharp', () => copy(toPlaywright(current(), 'csharp'), 'C# test'));
  on('#copy-typescript', () => copy(toPlaywright(current(), 'typescript'), 'TypeScript test'));
  on('#save-html', async () => {
    const images = new Map(await Promise.all([...photos].map(async ([id, { blob }]) => [id, await asDataUrl(blob)])));
    const url = URL.createObjectURL(new Blob([toHtml(current(), images)], { type: 'text/html' }));
    h('a', { href: url, download: fileName() }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('Report saved to your downloads');
  });
}

await load();
