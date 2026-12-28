import { HUMAN, pause } from './browser.mjs';

export const CARD = '4111 1111 1111 1111';

/** Walks into the tea shop's coupon bug. */
export async function reproduceBug(page) {
  await page.getByRole('button', { name: 'Add to basket' }).nth(1).click(HUMAN);
  await pause(page);
  await page.getByRole('link', { name: /Basket/ }).click(HUMAN);
  await page.waitForURL('**/checkout');
  await pause(page, 900);
  await page.getByLabel('Full name').click(HUMAN);
  await page.keyboard.type('Asha Sen', { delay: 30 });
  await pause(page);
  await page.getByLabel('Deliver to').focus();
  await page.keyboard.press('b'); // jumps to Bengaluru; selectOption() would send an untrusted event
  await page.getByLabel('Card number').click(HUMAN);
  await page.keyboard.type(CARD, { delay: 15 });
  await pause(page);
  await page.getByLabel('Coupon').click(HUMAN);
  await page.keyboard.type('monsoon10', { delay: 30 });
  await pause(page);
  await page.getByLabel('Wrap it as a gift').click(HUMAN);
  await pause(page);
  await page.getByRole('button', { name: 'Place order' }).click(HUMAN);
  await pause(page, 1500);
}
