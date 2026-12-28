// IndexedDB storage. Cases, their events and their photos live in separate
// stores so a photo can be replaced without touching the rest.
const NAME = 'exhibit-a';
const VERSION = 1;

let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('cases', { keyPath: 'id' });
      db.createObjectStore('events', { keyPath: 'id' }).createIndex('case', 'caseId');
      db.createObjectStore('photos', { keyPath: 'id' }).createIndex('case', 'caseId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

const settled = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function write(stores, work) {
  const db = await open();
  const tx = db.transaction(stores, 'readwrite');
  work(tx);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

async function read(store, query) {
  const db = await open();
  return settled(query(db.transaction(store).objectStore(store)));
}

const put = (store) => (record) => write([store], (tx) => tx.objectStore(store).put(record));

export const putCase = put('cases');
export const putEvent = put('events');
export const putPhoto = put('photos');

export const getCase = (id) => read('cases', (store) => store.get(id));
export const listCases = async () => (await read('cases', (store) => store.getAll())).sort((a, b) => b.startedAt - a.startedAt);
export const getEvents = (caseId) => read('events', (store) => store.index('case').getAll(caseId));
export const getPhotos = (caseId) => read('photos', (store) => store.index('case').getAll(caseId));

export const deleteEvents = (ids) => write(['events'], (tx) => ids.forEach((id) => tx.objectStore('events').delete(id)));

export async function updateCase(id, changes) {
  const existing = await getCase(id);
  if (existing) await putCase({ ...existing, ...changes });
}

export async function deleteCase(id) {
  const [events, photos] = await Promise.all([getEvents(id), getPhotos(id)]);
  await write(['cases', 'events', 'photos'], (tx) => {
    tx.objectStore('cases').delete(id);
    events.forEach((event) => tx.objectStore('events').delete(event.id));
    photos.forEach((photo) => tx.objectStore('photos').delete(photo.id));
  });
}
