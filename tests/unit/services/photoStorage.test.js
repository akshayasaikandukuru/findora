import test from 'node:test';
import assert from 'node:assert/strict';

import { localPhotoStorage } from '../../../src/services/photoStorage.js';

function createMockIndexedDb() {
  const records = new Map();

  return {
    open() {
      const openReq = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          close() {},
          transaction(_storeName, _mode) {
            const tx = {};
            const store = {
              put(record) {
                records.set(record.reportId, record);
                queueMicrotask(() => tx.oncomplete && tx.oncomplete());
              },
              get(id) {
                const req = {};
                queueMicrotask(() => {
                  req.result = records.get(id);
                  if (req.onsuccess) req.onsuccess();
                });
                return req;
              },
              delete(id) {
                records.delete(id);
                queueMicrotask(() => tx.oncomplete && tx.oncomplete());
              },
            };
            tx.objectStore = () => store;
            return tx;
          },
        };
        openReq.result = db;
        if (openReq.onsuccess) openReq.onsuccess();
      });
      return openReq;
    },
  };
}

test('localPhotoStorage reports indexeddb provider and validates save inputs', async () => {
  assert.equal(localPhotoStorage.getProviderName(), 'indexeddb');
  await assert.rejects(() => localPhotoStorage.savePhoto('', null), /Valid reportId and image Blob/);
  assert.equal(await localPhotoStorage.getPhoto(''), null);
});

test('localPhotoStorage returns null gracefully when indexedDB is unavailable', async () => {
  const prevIdb = globalThis.indexedDB;
  delete globalThis.indexedDB;

  try {
    assert.equal(await localPhotoStorage.getPhoto('rep_missing'), null);
    await assert.rejects(
      () => localPhotoStorage.savePhoto('rep_1', new Blob(['img'], { type: 'image/jpeg' })),
      /IndexedDB is unavailable/
    );
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});

test('localPhotoStorage saves, retrieves, and deletes blobs via IndexedDB', async () => {
  const prevIdb = globalThis.indexedDB;
  globalThis.indexedDB = createMockIndexedDb();

  try {
    const blob = new Blob(['photo-data'], { type: 'image/webp' });
    await localPhotoStorage.savePhoto('rep_123', blob, { mimeType: 'image/webp' });

    const loaded = await localPhotoStorage.getPhoto('rep_123');
    assert.ok(loaded);
    assert.equal(loaded.reportId, 'rep_123');
    assert.equal(loaded.mimeType, 'image/webp');
    assert.equal(loaded.blob, blob);

    await localPhotoStorage.deletePhoto('rep_123');
    assert.equal(await localPhotoStorage.getPhoto('rep_123'), null);
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});
