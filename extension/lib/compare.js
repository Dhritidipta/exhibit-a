// Pure logic: lays two recordings side by side and finds where they part ways.
import { caseName, describeIncident, describeStep, incidentLabel, weigh } from './case.js';
import { environmentRows } from './exporters.js';

/** "/orders/104" and "/orders/105" are the same page for a comparison. */
const withoutIds = (path) => path.replace(/\/(\d+|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})(?=\/|$)/gi, '/*');

function partsOf(address) {
  try {
    const { pathname, search, hash } = new URL(address);
    return { page: withoutIds(pathname), rest: search + hash };
  } catch {
    return { page: address, rest: '' };
  }
}

/** What makes two steps the same step, whatever was typed. The site may differ, so that staging can be held against production. */
function stepKey({ kind, target, url, key }) {
  const { by, role, value } = target?.locator ?? {};
  return JSON.stringify([kind, by, role, value, kind === 'visit' ? partsOf(url).page : null, key]);
}

/** What can differ within the same step. */
function stepValue({ kind, value, secret, checked, url, text }) {
  if (kind === 'visit') return partsOf(url).rest;
  if (kind === 'check') return checked ? 'ticked' : 'not ticked';
  if (kind === 'note') return text;
  return secret ? null : (value ?? '');
}

function incidentKey(incident) {
  if (incident.kind !== 'request') return `${incident.kind} ${describeIncident(incident)}`;
  const outcome = incident.status > 0 && incident.status < 400 ? 'slow' : incident.status;
  return `${incident.method} ${partsOf(incident.url).page} ${outcome}`;
}

/** Pairs up the steps that both lists share, in order (the longest common subsequence). */
function align(left, right) {
  const keys = [left, right].map((exhibits) => exhibits.map(({ step }) => stepKey(step)));
  const common = Array.from({ length: left.length + 1 }, () => new Array(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      common[i][j] = keys[0][i] === keys[1][j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && keys[0][i] === keys[1][j]) pairs.push([left[i++], right[j++]]);
    else if (j >= right.length || (i < left.length && common[i + 1][j] >= common[i][j + 1])) pairs.push([left[i++], null]);
    else pairs.push([null, right[j++]]);
  }
  return pairs;
}

const differenceOf = (left, right) => {
  if (!left || !right) return 'missing';
  return stepValue(left.step) === stepValue(right.step) ? null : 'value';
};

/** The faults on one side that the other recording never met. */
function onlyHere(exhibits, others) {
  const known = new Set(others.flatMap(({ incidents }) => incidents.map(incidentKey)));
  return (exhibit) => (exhibit?.incidents ?? []).filter((incident) => weigh(incident) > 0 && !known.has(incidentKey(incident)));
}

/**
 * @param {{ record: object, exhibits: object[] }} left
 * @param {{ record: object, exhibits: object[] }} right
 * @returns {{ rows: object[], environment: string[][], names: string[] }} `rows` holds one entry per step, with the
 *   exhibits of both sides, `difference` ('value', 'missing' or null), and the faults that only one side met
 */
export function compareCases(left, right) {
  const [ours, theirs] = [left, right].map(({ exhibits }) => exhibits.filter(({ step }) => step.kind !== 'scene'));
  const [faultsLeft, faultsRight] = [onlyHere(ours, theirs), onlyHere(theirs, ours)];
  const there = new Map(environmentRows(right.record.env));
  return {
    names: [left, right].map(({ record }) => caseName(record)),
    rows: align(ours, theirs).map(([a, b]) => ({
      left: a, right: b, difference: differenceOf(a, b), faults: [faultsLeft(a), faultsRight(b)],
    })),
    environment: environmentRows(left.record.env)
      .filter(([name, value]) => name !== 'Recorded' && value !== there.get(name))
      .map(([name, value]) => [name, value, there.get(name) ?? '']),
  };
}

/** The first thing that was done differently, and what only one side met, in a few sentences. */
export function verdict({ rows, names }) {
  const sentences = [];
  const parting = rows.find(({ difference }) => difference);
  if (!parting) {
    sentences.push('Both recordings took the same steps with the same values.');
  } else if (parting.difference === 'value') {
    sentences.push(`They part at Exhibit ${parting.left.letter}: ${describeStep(parting.left.step)} in ${names[0]}, ${describeStep(parting.right.step)} in ${names[1]}.`);
  } else {
    const side = parting.left ? 0 : 1;
    const { letter, step } = parting.left ?? parting.right;
    sentences.push(`They part at Exhibit ${letter} of ${names[side]}: ${describeStep(step)}. ${names[1 - side]} never did that.`);
  }

  const met = [0, 1].map((side) => rows.flatMap(({ faults }) => faults[side]));
  met.forEach((faults, side) => {
    if (faults.length) sentences.push(`Only ${names[side]} met this: ${faults.map(describeIncident).join('; ')}.`);
  });
  if (!met.flat().length) sentences.push('Neither met a fault that the other did not.');
  else if (!parting) sentences.push('So the cause is not in what was done. Look at the data, the account, the timing or the environment.');
  return sentences.join(' ');
}

const escapeMd = (text) => String(text).replace(/([\\`*_[\]<>|#])/g, '\\$1');

export function comparisonToMarkdown(comparison) {
  const { rows, environment, names } = comparison;
  const cell = (exhibit, faults) => (exhibit
    ? [`${exhibit.letter}. ${escapeMd(describeStep(exhibit.step))}`, ...faults.map((fault) => `**${incidentLabel(fault)}:** ${escapeMd(describeIncident(fault))}`)].join('<br>')
    : '');
  const lines = [
    `# ${names[0]} and ${names[1]}, compared`, '', escapeMd(verdict(comparison)), '',
    `| | ${names[0]} | ${names[1]} |`, '|---|---|---|',
    ...rows.map(({ left, right, difference, faults }) => (
      `| ${difference || faults.flat().length ? '≠' : ''} | ${cell(left, faults[0])} | ${cell(right, faults[1])} |`)),
  ];
  if (environment.length) {
    lines.push('', `| Environment | ${names[0]} | ${names[1]} |`, '|---|---|---|',
      ...environment.map((values) => `| ${values.map(escapeMd).join(' | ')} |`));
  }
  return `${lines.join('\n')}\n`;
}
