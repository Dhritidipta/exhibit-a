import { buildCase, describeIncident, describeStep, incidentLabel } from '../lib/case.js';
import { compareCases, comparisonToMarkdown, verdict } from '../lib/compare.js';
import * as store from '../lib/store.js';
import { h, toast } from './dom.js';

const page = document.querySelector('#comparison');
const copyButton = document.querySelector('#copy-comparison');
const ids = ['left', 'right'].map((side) => new URLSearchParams(location.search).get(side));

async function load() {
  const cases = await Promise.all(ids.map(async (id) => {
    const record = id && (await store.getCase(id));
    return record && { record, ...buildCase(await store.getEvents(id)) };
  }));
  if (!cases.every(Boolean)) {
    copyButton.remove();
    page.append(h('h1', {}, 'One of these cases is no longer on file.'), h('p', {}, h('a', { href: 'archive.html' }, 'See all cases')));
    return;
  }
  const comparison = compareCases(...cases);
  document.title = `${comparison.names.join(' and ')} · Exhibit A`;
  copyButton.addEventListener('click', async () => {
    await navigator.clipboard.writeText(comparisonToMarkdown(comparison));
    toast('Comparison copied');
  });
  page.append(
    h('h1', {}, 'Where they part ways'),
    h('p', { className: 'verdict' }, verdict(comparison)),
    renderSteps(comparison, cases),
    comparison.environment.length > 0 && renderEnvironment(comparison));
}

function renderSteps({ rows, names }, cases) {
  return h('table', { className: 'sides' },
    h('thead', {}, h('tr', {}, cases.map(({ record }, side) => h('th', { scope: 'col' },
      h('span', { className: 'meta' }, names[side]),
      h('a', { href: `case.html?id=${encodeURIComponent(record.id)}` }, record.title))))),
    h('tbody', {}, rows.map(({ left, right, difference, faults }) =>
      h('tr', { className: difference || faults.flat().length ? 'differs' : '' }, side(left, faults[0]), side(right, faults[1])))));
}

function side(exhibit, faults) {
  if (!exhibit) return h('td', { className: 'missing' }, 'Not done');
  return h('td', {}, h('div', { className: 'step' },
    h('span', { className: 'tent' }, exhibit.letter),
    h('div', {},
      h('p', {}, describeStep(exhibit.step)),
      faults.map((fault) => h('p', { className: 'fault' }, `${incidentLabel(fault)}: ${describeIncident(fault)}`)))));
}

function renderEnvironment({ environment, names }) {
  return h('section', { 'aria-labelledby': 'environment-title' },
    h('h2', { id: 'environment-title' }, 'What was different around them'),
    h('table', { className: 'around' },
      h('thead', {}, h('tr', {}, ['', ...names].map((name) => h('th', { scope: 'col' }, name)))),
      h('tbody', {}, environment.map(([name, ...values]) =>
        h('tr', {}, h('th', { scope: 'row' }, name), values.map((value) => h('td', {}, value)))))));
}

await load();
