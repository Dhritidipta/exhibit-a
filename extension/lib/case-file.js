// A saved report doubles as a case file: it carries its steps as data, so that a colleague can open
// it in their own Exhibit A. It holds no more than the report itself shows.
import { STEP_KINDS } from './case.js';

export const FORMAT = 1;
export const DATA_ID = 'exhibit-a-case';

const MAX_TEXT = 20_000;
const INCIDENT_KINDS = new Set(['exception', 'console', 'silence', 'resource', 'request']);
const LOCATORS = new Set(['testid', 'label', 'placeholder', 'role', 'css']);
const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z\d+/=]+$/;

export class NotACase extends Error {}

/** What goes into the report as data, with `<` escaped so that nothing in it can end the script element. */
export function caseData({ record, exhibits }, photoIds) {
  const { title, expected, actual, startedAt, endedAt, env } = record;
  const events = exhibits.flatMap(({ step, photoId, incidents }) => [
    { ...cleanEvent(step), photoId: photoIds.has(photoId) ? photoId : null },
    ...incidents.flatMap((incident) => incident.ids.map((id) => ({ ...cleanEvent(incident), id, photoId: null }))),
  ]);
  const data = { format: FORMAT, record: cleanRecord({ title, expected, actual, startedAt, endedAt, env }), events };
  return JSON.stringify(data).replaceAll('<', '\\u003c');
}

/**
 * Reads the data back. The file may come from anyone, so only known fields of the right type get through.
 * Everything gets a new id, so that no file can replace a case that is already here.
 * @param {string} json the text of the data element
 * @param {Map<string, string>} images photo id -> data URL
 */
export function readCaseData(json, images, newId = () => crypto.randomUUID()) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new NotACase('This file is damaged.');
  }
  if (data?.format > FORMAT) throw new NotACase('This file was saved by a newer version of Exhibit A.');
  if (!data?.record || !Array.isArray(data.events)) throw new NotACase('This file is damaged.');

  const caseId = newId();
  const photoIds = new Map([...images].filter(([, url]) => PHOTO.test(url)).map(([id]) => [id, newId()]));
  const events = data.events.map((raw) => {
    const event = cleanEvent(raw);
    return event && { ...event, id: newId(), caseId, photoId: photoIds.get(raw.photoId) ?? null };
  }).filter(Boolean);
  if (!events.some(({ kind }) => STEP_KINDS.has(kind))) throw new NotACase('There are no steps in this file.');
  return {
    record: { ...cleanRecord(data.record), id: caseId, fromFile: true },
    events,
    photos: [...photoIds].map(([oldId, id]) => ({ id, caseId, url: images.get(oldId) })),
  };
}

const text = (value) => (typeof value === 'string' ? value.slice(0, MAX_TEXT) : null);
const number = (value) => (Number.isFinite(value) ? value : 0);
const each = (keys, clean, raw) => Object.fromEntries(keys.map((key) => [key, clean(raw?.[key])]));

function cleanRecord(raw) {
  const startedAt = number(raw.startedAt);
  return {
    title: text(raw.title)?.replace(/\s+/g, ' ').trim() || 'Untitled case',
    expected: text(raw.expected) ?? '',
    actual: text(raw.actual) ?? '',
    startedAt,
    endedAt: number(raw.endedAt) || startedAt,
    env: { ...each(['url', 'browser', 'system', 'viewport', 'language', 'timeZone'], text, raw.env), at: number(raw.env?.at) },
  };
}

function cleanEvent(raw) {
  if (!raw || !(STEP_KINDS.has(raw.kind) || INCIDENT_KINDS.has(raw.kind))) return null;
  const given = (key) => raw[key] !== undefined && raw[key] !== null;
  return {
    kind: raw.kind,
    at: number(raw.at),
    ...each(['url', 'text', 'value', 'key', 'method', 'level', 'tag', 'stack', 'failure', 'trace', 'requestBody', 'responseBody'].filter(given), text, raw),
    ...each(['status', 'ms'].filter(given), number, raw),
    ...each(['secret', 'checked', 'rejected'].filter(given), Boolean, raw),
    target: raw.target ? cleanTarget(raw.target) : null,
    point: raw.point ? each(['x', 'y'], number, raw.point) : null,
    view: cleanView(raw.view),
  };
}

function cleanTarget(raw) {
  const locator = raw.locator ?? {};
  return {
    ...each(['tag', 'type', 'role', 'name'], text, raw),
    rect: each(['x', 'y', 'width', 'height'], number, raw.rect),
    locator: LOCATORS.has(locator.by)
      ? { by: locator.by, ...each(['role', 'value'], text, locator), ...each(['nth', 'of'], (value) => Math.trunc(number(value)), locator) }
      : { by: 'css', role: null, value: 'body', nth: 0, of: 1 },
  };
}

function cleanView(raw) {
  const view = { url: text(raw?.url) ?? '', ...each(['width', 'height', 'scrollX', 'scrollY'], number, raw) };
  // Marks are placed in fractions of the photo, so its size can't be nothing.
  return { ...view, width: view.width || 1, height: view.height || 1 };
}
