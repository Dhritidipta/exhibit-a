// Records the demo shop's bug and saves it as the extension's sample case.
//   node test/e2e/make-sample.mjs
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createShop } from '../../demo/server.mjs';
import { launch, until } from './browser.mjs';
import { reproduceBug } from './shop.mjs';

const OUT = new URL('../../extension/sample/', import.meta.url);
const browser = await launch();
const shop = createShop();
await new Promise((resolve) => shop.listen(4173, resolve));

const page = await browser.context.newPage();
await page.goto('http://localhost:4173/');
await browser.clickIcon(page);
await until(() => page.locator('exhibit-a-strip').count(), 'the strip');
await reproduceBug(page);
const opening = browser.context.waitForEvent('page');
await browser.clickIcon(page);
const casePage = await opening;
await casePage.locator('.exhibit').first().waitFor();

const sample = await casePage.evaluate(async () => {
  const store = await import('../lib/store.js');
  const [record] = await store.listCases();
  const photos = await store.getPhotos(record.id);
  const bytes = await Promise.all(photos.map(async ({ id, blob }) => ({ id, data: [...new Uint8Array(await blob.arrayBuffer())] })));
  return { record, events: await store.getEvents(record.id), photos: bytes };
});

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const photos = [];
for (const [index, { id, data }] of sample.photos.entries()) {
  const file = `photo-${index + 1}.jpg`;
  await writeFile(new URL(file, OUT), Uint8Array.from(data));
  photos.push({ id, file });
}
const record = {
  ...sample.record, id: 'sample', number: 0,
  expected: 'The order goes through with 10% off.', actual: 'The page says "Something went wrong" and no order is placed.',
};
const events = sample.events.map((event) => ({ ...event, caseId: 'sample' }));
await writeFile(new URL('case.json', OUT), `${JSON.stringify({ record, events, photos }, null, 1)}\n`);
await browser.context.close();
shop.close();
console.log(`Saved ${events.length} events and ${photos.length} photos`);
