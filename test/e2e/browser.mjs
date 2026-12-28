// Loads the unpacked extension in Chromium and clicks its toolbar icon the way
// Chrome itself does, so the activeTab permission is granted for real.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const EXTENSION = fileURLToPath(new URL('../../extension', import.meta.url));

export async function launch(options = {}) {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 720 },
    args: ['--enable-unsafe-extension-debugging', `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    ...options,
  });
  context.setDefaultTimeout(8000);
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  // The extension greets a new install with its own page; let that happen first.
  const greeting = await until(() => context.pages().find((page) => page.url().includes('archive.html')), 'the welcome page');
  await context.newPage();
  await greeting.close();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);

  return {
    context,
    worker,
    urlOf: (path) => `chrome-extension://${id}/${path}`,
    async clickIcon(page) {
      await page.bringToFront();
      const session = await context.browser().newBrowserCDPSession();
      const { targetInfos } = await session.send('Target.getTargets', { filter: [{ type: 'tab' }] });
      const { targetId } = targetInfos.find(({ url }) => url === page.url());
      await session.send('Extensions.triggerAction', { id, targetId });
      await session.detach();
    },
    state: () => worker.evaluate(async () => (await chrome.storage.session.get('recording')).recording ?? null),
    badge: () => worker.evaluate(() => chrome.action.getBadgeText({})),
    /** Everything the extension stored, photos as sizes. */
    dump: () => worker.evaluate(async () => {
      const db = await new Promise((resolve) => { const r = indexedDB.open('exhibit-a'); r.onsuccess = () => resolve(r.result); });
      const all = (store) => new Promise((resolve) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); });
      const [cases, events, photos] = await Promise.all(['cases', 'events', 'photos'].map(all));
      db.close();
      return { cases, events: events.sort((a, b) => a.at - b.at), photos: photos.map(({ id, blob }) => ({ id, size: blob.size })) };
    }),
  };
}

export async function until(check, what, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export async function listen(server) {
  await new Promise((resolve) => server.listen(0, resolve));
  return server.address().port;
}

/** A person's pace: photos are limited to two a second. */
export const HUMAN = { delay: 110 };
export const pause = (page, ms = 650) => page.waitForTimeout(ms);
