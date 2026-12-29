import { buildCase, isStep, suggestTitle } from './lib/case.js';
import { scrubBody, scrubText, scrubUrl } from './lib/redact.js';
import * as store from './lib/store.js';
import { probe } from './recorder/probe.js';

// Chrome allows two captures a second. Staying under that keeps every accepted one.
const PHOTO_GAP_MS = 520;
const STATE_KEY = 'recording';

/** The current recording, kept in session storage because this worker can be stopped at any time. */
const getState = async () => (await chrome.storage.session.get(STATE_KEY))[STATE_KEY] ?? null;
const setState = (state) => (state ? chrome.storage.session.set({ [STATE_KEY]: state }) : chrome.storage.session.remove(STATE_KEY));

let lastPhotoAt = 0;
let queue = Promise.resolve();
/** Runs jobs that change the recording one at a time. */
function inTurn(job) {
  const result = queue.then(job);
  queue = result.catch((error) => console.error(error));
  return result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Starting and stopping ----------------------------------------------------------

chrome.action.onClicked.addListener((tab) => inTurn(async () => {
  const state = await getState();
  if (!state) return start(tab);
  if (state.paused && tab.id === state.tabId) return resume(state);
  return stop(state);
}));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});

async function start(tab) {
  const state = {
    caseId: crypto.randomUUID(), tabId: tab.id, channel: `exhibit-${crypto.randomUUID()}`, startedAt: Date.now(), paused: false,
  };
  const env = await readEnvironment(tab).catch(() => null);
  if (!env) return chrome.tabs.create({ url: chrome.runtime.getURL('pages/archive.html#blocked') });

  const { caseCount = 0 } = await chrome.storage.local.get('caseCount');
  await chrome.storage.local.set({ caseCount: caseCount + 1 });
  await store.putCase({
    id: state.caseId, number: caseCount + 1, title: '', expected: '', actual: '', startedAt: state.startedAt, endedAt: null, env,
  });
  await setState(state);
  await inject(state);
  await showStatus('recording');
}

async function readEnvironment(tab) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({
      url: location.href,
      viewport: `${innerWidth} × ${innerHeight} at ${devicePixelRatio}x`,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  const { platform, brands } = navigator.userAgentData;
  const { platformVersion, uaFullVersion } = await navigator.userAgentData.getHighEntropyValues(['platformVersion', 'uaFullVersion']);
  const brand = brands.find(({ brand: name }) => !/not.?a.?brand|chromium/i.test(name))?.brand ?? 'Chromium';
  // Windows 11 reports itself as platform version 13 or later.
  const system = platform === 'Windows' ? `Windows ${Number.parseInt(platformVersion, 10) >= 13 ? 11 : 10}` : `${platform} ${platformVersion}`.trim();
  return { ...result, url: scrubUrl(result.url), browser: `${brand} ${uaFullVersion}`, system, language: navigator.language, at: Date.now() };
}

async function inject({ caseId, tabId, channel, startedAt }) {
  const target = { tabId };
  const steps = (await store.getEvents(caseId)).filter(isStep).length;
  await chrome.scripting.executeScript({ target, func: probe, args: [channel], world: 'MAIN', injectImmediately: true });
  await chrome.scripting.executeScript({
    target, files: ['recorder/sensitive.js', 'recorder/locate.js', 'recorder/reaction.js', 'recorder/recorder.js'], injectImmediately: true,
  });
  await chrome.scripting.executeScript({
    target, func: (options) => globalThis.exhibitA.start(options), args: [{ channel, startedAt, steps }], injectImmediately: true,
  });
}

async function resume(state) {
  await inject(state);
  await setState({ ...state, paused: false });
  await showStatus('recording');
}

async function stop(state) {
  const goodbye = await Promise.race([
    chrome.tabs.sendMessage(state.tabId, { type: 'finish', channel: state.channel }).catch(() => null),
    sleep(1500),
  ]);
  if (goodbye) {
    const photoId = crypto.randomUUID();
    await takePhoto(state, photoId, true);
    await saveEvent(state, { id: crypto.randomUUID(), kind: 'scene', at: Date.now(), view: goodbye.view, photoId });
  }
  await close(state);
}

async function close({ caseId }) {
  await setState(null);
  await showStatus('idle');
  const [events, record] = await Promise.all([store.getEvents(caseId), store.getCase(caseId)]);
  const { culprit } = buildCase(events);
  await store.updateCase(caseId, { endedAt: Date.now(), title: suggestTitle(culprit, record.env.url) });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`pages/case.html?id=${caseId}`) });
}

const STATUS = {
  idle: { text: '', title: 'Exhibit A: start recording', color: '#17191c' },
  recording: { text: 'REC', title: 'Exhibit A: stop and open the case', color: '#c62828' },
  paused: { text: '||', title: 'Exhibit A: this is a new site. Click to continue recording here.', color: '#7a5c00' },
};

async function showStatus(name) {
  const { text, title, color } = STATUS[name];
  await Promise.all([
    chrome.action.setBadgeText({ text }), chrome.action.setTitle({ title }), chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setBadgeTextColor({ color: '#ffffff' }),
  ]);
}

// Following the tab ----------------------------------------------------------------

chrome.tabs.onUpdated.addListener((tabId, { status }) => {
  if (status) inTurn(() => followNavigation(tabId, status));
});

/**
 * Access granted by the click ends at another site, so the recording pauses there until a new click.
 * Being turned away can also mean that this page was replaced by the next one just now. So a paused
 * recording keeps trying, and carries on by itself where it still has access.
 */
async function followNavigation(tabId, status) {
  const state = await getState();
  if (!state || state.tabId !== tabId) return;
  try {
    await (state.paused ? resume(state) : inject(state));
  } catch {
    if (status !== 'complete' || state.paused) return;
    await setState({ ...state, paused: true });
    await showStatus('paused');
  }
}

chrome.tabs.onRemoved.addListener((tabId) => inTurn(async () => {
  const state = await getState();
  if (state?.tabId === tabId) await close(state);
}));

// Messages from the recorder ----------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, (error) => {
    console.error(error);
    reply(false);
  });
  return true;
});

async function handle(message, sender) {
  const state = await getState();
  if (!state || sender.tab?.id !== state.tabId || message.channel !== state.channel) return false;
  switch (message.type) {
    case 'still-recording': return true;
    case 'event': return saveEvent(state, message.event);
    case 'photo': return takePhoto(state, message.photoId, message.patient);
    case 'stop': inTurn(async () => {
      const current = await getState();
      if (current?.caseId === state.caseId) await stop(current);
    }); return true;
    default: return false;
  }
}

/** Scrubs everything that came from the page before it is written anywhere. */
function tidy(event) {
  const clean = { ...event };
  if (event.view) clean.view = { ...event.view, url: scrubUrl(event.view.url) };
  if (event.url) clean.url = scrubUrl(event.url);
  for (const key of ['text', 'stack', 'failure', 'value']) if (event[key]) clean[key] = scrubText(event[key]);
  for (const key of ['requestBody', 'responseBody']) if (event[key]) clean[key] = scrubBody(event[key]);
  return clean;
}

async function saveEvent({ caseId }, event) {
  await store.putEvent({ ...tidy(event), caseId });
  return true;
}

/** A patient photo waits its turn. Others are skipped, because a late one would show the wrong moment. */
async function takePhoto({ tabId, caseId }, photoId, patient = false) {
  const due = lastPhotoAt + PHOTO_GAP_MS - Date.now();
  if (due > 0 && !patient) return false;
  if (due > 0) await sleep(due);
  const tab = await chrome.tabs.get(tabId);
  // Never photograph a different tab that the person has switched to.
  if (!tab.active) return false;
  lastPhotoAt = Date.now();
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 82 });
  if (!(await chrome.tabs.get(tabId)).active) return false;
  const blob = await (await fetch(dataUrl)).blob();
  await store.putPhoto({ id: photoId, caseId, blob });
  return true;
}
