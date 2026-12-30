// Pure logic: turns raw events into lettered exhibits and names a likely culprit.

export const STEP_KINDS = new Set(['visit', 'click', 'fill', 'choose', 'check', 'attach', 'press', 'note', 'scene']);
export const isStep = (event) => STEP_KINDS.has(event.kind);

const FOLLOW_UP_MS = 1500;
const MAX_FOLLOW_UPS = 3;
const SLOW_MS = 3000;

/** 0 is A, 25 is Z, 26 is AA. */
export function letterFor(index) {
  let out = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

/** The sample is not one of the person's own cases, so it has no number. */
export const caseName = ({ number }) => (number ? `Case ${number}` : 'Sample case');

const ROLE_WORDS = {
  textbox: 'field', searchbox: 'search field', spinbutton: 'number field', combobox: 'list', listbox: 'list', menuitem: 'menu item', slider: 'slider',
};

export function describeTarget(target) {
  if (!target) return 'the page';
  const noun = ROLE_WORDS[target.role] ?? target.role ?? (target.type === 'password' ? 'field' : `<${target.tag}>`);
  return target.name ? `“${target.name}” ${noun}` : `a ${noun}`;
}

export function pathOf(address) {
  try {
    const url = new URL(address);
    return url.pathname + url.search + url.hash;
  } catch {
    return address;
  }
}

export function describeStep(step) {
  const target = describeTarget(step.target);
  switch (step.kind) {
    case 'visit': return step.first ? `Open ${step.url}` : `Arrive at ${pathOf(step.url)}`;
    case 'click': return `Click the ${target}`.replace('the a ', 'a ');
    case 'fill':
      if (step.secret) return `Type a hidden value into the ${target}`;
      return step.value ? `Type “${step.value}” into the ${target}` : `Clear the ${target}`;
    case 'choose': return `Choose “${step.value}” in the ${target}`;
    case 'check': return `${step.checked ? 'Tick' : 'Untick'} the ${target}`;
    case 'attach': return `Attach ${step.value || 'a file'} to the ${target}`;
    case 'press': return step.target ? `Press ${step.key} in the ${target}` : `Press ${step.key}`;
    case 'note': return `Note: ${step.text}`;
    case 'scene': return 'Stop recording';
    default: return step.kind;
  }
}

const firstLine = (text) => String(text ?? '').split('\n')[0].slice(0, 300);

export function describeIncident(incident) {
  switch (incident.kind) {
    case 'exception': return incident.rejected ? `Unhandled rejection: ${firstLine(incident.text)}` : firstLine(incident.text);
    case 'console': return firstLine(incident.text);
    case 'silence': return `The ${describeTarget(incident.target)} showed no reaction`.replace('The a ', 'A ');
    case 'resource': return `Could not load <${incident.tag}> ${incident.url}`;
    case 'request': {
      const call = `${incident.method} ${pathOf(incident.url)}`;
      if (incident.status === 0) return `${call} never got an answer`;
      if (incident.status >= 400) return `${call} answered ${incident.status}`;
      return `${call} took ${(incident.ms / 1000).toFixed(1)} s`;
    }
    default: return incident.kind;
  }
}

export function incidentLabel(incident) {
  if (incident.kind === 'console') return incident.level === 'warn' ? 'Console warning' : 'Console error';
  if (incident.kind === 'exception') return 'Uncaught error';
  if (incident.kind === 'silence') return 'No reaction';
  if (incident.kind === 'resource') return 'Missing file';
  return incident.status > 0 && incident.status < 400 ? 'Slow request' : 'Failed request';
}

const isFailedRequest = (incident) => incident.kind === 'request' && (incident.status === 0 || incident.status >= 400);

/** How much an incident looks like the cause of a bug, from its type alone. */
export function weigh(incident) {
  if (isFailedRequest(incident)) return incident.status === 0 || incident.status >= 500 ? 5 : 3;
  if (incident.kind === 'exception') return 4;
  if (incident.kind === 'console') return incident.level === 'warn' ? 0 : 2;
  if (incident.kind === 'request') return incident.ms >= SLOW_MS ? 1 : 0;
  return 1;
}

// A request belongs to the step that started it, however long the answer took.
const beganAt = (incident) => (incident.kind === 'request' ? incident.at - (incident.ms ?? 0) : incident.at);

/** Folds repeats of the same incident within one step into a count. */
function foldRepeats(incidents) {
  const seen = new Map();
  for (const incident of incidents) {
    const key = `${incident.kind}|${incident.level}|${describeIncident(incident)}`;
    const earlier = seen.get(key);
    if (earlier) {
      earlier.count += 1;
      earlier.ids.push(incident.id);
      earlier.photoId ??= incident.photoId;
    } else {
      seen.set(key, { ...incident, count: 1, ids: [incident.id] });
    }
  }
  return [...seen.values()];
}

const sameView = (a, b) =>
  a && b && a.url === b.url && a.scrollX === b.scrollX && a.scrollY === b.scrollY && a.width === b.width && a.height === b.height;

/** Steps without their own photo use the nearest one that shows the same view. */
function assignPhotos(events, photoIds) {
  const taken = events.filter((event) => photoIds.has(event.photoId));
  const own = new Map(taken.map((event) => [event.id, event.photoId]));
  return (step) => {
    if (own.has(step.id)) return own.get(step.id);
    const near = taken.filter((event) => sameView(event.view, step.view));
    return (near.find((event) => event.at >= step.at) ?? near.at(-1))?.photoId ?? null;
  };
}

const isSameTarget = (a, b) => a && b && JSON.stringify(a.locator) === JSON.stringify(b.locator);

/** Clicking into a field and then typing there is one step to a reader. */
function dropFocusClicks(events) {
  return events.filter((event, index) => {
    const next = events[index + 1];
    return !(event.kind === 'click' && next?.kind === 'fill' && isSameTarget(event.target, next.target));
  });
}

/**
 * @param {object[]} events raw events in any order
 * @param {Set<string>} photoIds ids of the photos that were really taken
 * @returns {{ exhibits: object[], culprit: object | null }}
 */
export function buildCase(events, photoIds = new Set()) {
  const ordered = dropFocusClicks([...events].sort((a, b) => a.at - b.at));
  const photoFor = assignPhotos(ordered, photoIds);
  const exhibits = ordered
    .filter(isStep)
    .map((step, index) => ({ letter: letterFor(index), step: { ...step, first: index === 0 }, photoId: photoFor(step), incidents: [] }));
  if (!exhibits.length) return { exhibits, culprit: null };

  for (const incident of ordered.filter((event) => !isStep(event))) {
    const owner = exhibits.findLast(({ step }) => step.at <= beganAt(incident)) ?? exhibits[0];
    owner.incidents.push({ ...incident, photoId: photoIds.has(incident.photoId) ? incident.photoId : null });
  }
  for (const exhibit of exhibits) exhibit.incidents = foldRepeats(exhibit.incidents);
  return { exhibits, culprit: findCulprit(exhibits) };
}

/**
 * Picks the heaviest incident, preferring the earliest. An error that lands
 * right after a failed request is treated as a symptom of that request.
 */
export function findCulprit(exhibits) {
  const all = exhibits
    .flatMap((exhibit) => exhibit.incidents.map((incident) => ({ exhibit, incident })))
    .sort((a, b) => a.incident.at - b.incident.at);
  const heaviest = Math.max(0, ...all.map(({ incident }) => weigh(incident)));
  if (heaviest === 0) return null;

  let suspect = all.find(({ incident }) => weigh(incident) === heaviest);
  if (!isFailedRequest(suspect.incident)) {
    const cause = all.findLast(({ incident }) =>
      isFailedRequest(incident) && incident.at <= suspect.incident.at && suspect.incident.at - incident.at <= FOLLOW_UP_MS);
    suspect = cause ?? suspect;
  }
  const { exhibit, incident } = suspect;
  const followUps = all
    .map((entry) => entry.incident)
    .filter((other) => other !== incident && weigh(other) >= 2 && other.at >= incident.at && other.at - incident.at <= FOLLOW_UP_MS)
    .slice(0, MAX_FOLLOW_UPS);
  return { letter: exhibit.letter, step: exhibit.step, incident, followUps, delayMs: Math.max(0, incident.at - exhibit.step.at) };
}

export function formatDelay(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** One sentence a person could paste into a chat. */
export function culpritSentence({ incident, letter, step, delayMs, followUps }) {
  const lead = `${describeIncident(incident)}, ${formatDelay(delayMs)} after Exhibit ${letter} (${lowerFirst(describeStep(step))}).`;
  return followUps.length ? `${lead} Then came: ${followUps.map(describeIncident).join('; ')}.` : lead;
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

export function suggestTitle(culprit, startUrl) {
  if (culprit) {
    const { step, incident } = culprit;
    const lead = step.kind === 'click' && step.target.name ? `“${step.target.name}” fails: ` : '';
    return (lead + describeIncident(incident)).slice(0, 120);
  }
  try {
    return `Recording of ${new URL(startUrl).host}`;
  } catch {
    return 'Recording';
  }
}
