const KEY = 'caseCount';

/** Every case gets the next number, whether it was recorded here or opened from a file. */
export async function nextCaseNumber() {
  const number = ((await chrome.storage.local.get(KEY))[KEY] ?? 0) + 1;
  await chrome.storage.local.set({ [KEY]: number });
  return number;
}
