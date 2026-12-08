import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDemoStorageAdapter,
  createFirestoreAdapter,
  mapFirestoreError,
  REPORT_LOAD_TIMEOUT_MS,
  ReportRepository,
  withTimeout,
} from '../../../src/services/reportRepository.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

function makeSampleForm(overrides = {}) {
  return {
    reportType: 'FOUND',
    title: 'Silver MacBook Charger',
    category: 'Electronics',
    color: 'White',
    brand: 'Apple',
    publicDescription: 'Found plugged into wall outlet near study booth 4.',
    location: 'Engineering Atrium',
    occurredAt: '2026-12-01T14:30',
    hiddenDetails: 'Has yellow tape wrapped near the USB-C end.',
    privateClues: '67W adapter with slight scuff mark.',
    contactInfo: 'finder@campus.edu',
    ...overrides,
  };
}

test('ReportRepository creates split public/private records and saves local photo', async () => {
  const memStorage = createMemoryStorage();
  const demoAdapter = createDemoStorageAdapter(memStorage);
  const savedPhotos = new Map();

  const repo = new ReportRepository({
    mode: 'demo',
    adapter: demoAdapter,
    photoStorage: {
      async savePhoto(id, blob, meta) {
        savedPhotos.set(id, { blob, meta });
      },
      async getPhoto(id) {
        return savedPhotos.get(id) || null;
      },
      async deletePhoto(id) {
        savedPhotos.delete(id);
      },
    },
    getUid: () => 'user_owner_1',
  });

  const fakeBlob = new Blob(['fake-image-bytes'], { type: 'image/webp' });
  const created = await repo.createReport(makeSampleForm(), {
    blob: fakeBlob,
    mimeType: 'image/webp',
  });

  assert.equal(created.creatorUid, 'user_owner_1');
  assert.equal(created.hasPhoto, true);
  assert.equal('contactInfo' in created, false);
  assert.equal('hiddenDetails' in created, false);
  assert.equal(savedPhotos.has(created.id), true);

  const list = await repo.listPublicReports();
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'Silver MacBook Charger');

  const priv = await repo.getOwnPrivateReport(created);
  assert.equal(priv.contactInfo, 'finder@campus.edu');
  assert.equal(priv.hiddenDetails, 'Has yellow tape wrapped near the USB-C end.');
});

test('ReportRepository enforces ownership on private reads, status updates, and deletes', async () => {
  const memStorage = createMemoryStorage();
  const demoAdapter = createDemoStorageAdapter(memStorage);

  let activeUid = 'owner_uid';
  const repo = new ReportRepository({
    mode: 'demo',
    adapter: demoAdapter,
    getUid: () => activeUid,
  });

  const created = await repo.createReport(makeSampleForm());

  // Switch active user to a different user
  activeUid = 'other_uid';

  await assert.rejects(() => repo.getOwnPrivateReport(created), /restricted to the report owner/);
  await assert.rejects(() => repo.updateStatus(created, 'RECOVERED'), /Only the report creator/);
  await assert.rejects(() => repo.deleteReport(created), /Only the report creator/);

  // Switch back to owner and verify valid status transition + delete
  activeUid = 'owner_uid';
  await repo.updateStatus(created, 'RECOVERED');
  const updatedList = await repo.listPublicReports();
  assert.equal(updatedList[0].status, 'RECOVERED');

  await repo.deleteReport(updatedList[0]);
  const afterDelete = await repo.listPublicReports();
  assert.equal(afterDelete.length, 0);
});

test('ReportRepository propagates adapter errors instead of faking success', async () => {
  const failingAdapter = {
    async listPublicReports() {
      throw new Error('Firestore permission-denied');
    },
    async createReport() {
      throw new Error('Firestore unavailable');
    },
  };

  const repo = new ReportRepository({
    mode: 'firebase',
    adapter: failingAdapter,
    getUid: () => 'uid_abc',
  });

  await assert.rejects(() => repo.listPublicReports(), /Firestore permission-denied/);
  await assert.rejects(() => repo.createReport(makeSampleForm()), /Firestore unavailable/);
});

test('withTimeout resolves fast promises and rejects stalled promises cleanly', async () => {
  assert.equal(REPORT_LOAD_TIMEOUT_MS, 12000);
  const ok = await withTimeout(Promise.resolve('done'), 50);
  assert.equal(ok, 'done');

  const neverSettles = new Promise(() => {});
  await assert.rejects(
    () => withTimeout(neverSettles, 20, 'Timed out waiting for Firestore'),
    (err) => err.code === 'firestore/timeout' && /Timed out waiting for Firestore/.test(err.message)
  );
});

test('createFirestoreAdapter reads, writes atomically via writeBatch, updates, deletes, and maps errors', async () => {
  const publicStore = new Map();
  const privateStore = new Map();

  const mockFirestoreSdk = {
    collection: (_db, name) => ({ name }),
    doc: (_db, coll, id) => ({ coll, id }),
    query: (coll) => ({ coll }),
    orderBy: (field, dir) => ({ field, dir }),
    writeBatch: () => {
      const ops = [];
      return {
        set(ref, data) {
          ops.push({ type: 'set', ref, data });
        },
        delete(ref) {
          ops.push({ type: 'delete', ref });
        },
        async commit() {
          for (const op of ops) {
            const target = op.ref.coll === 'publicReports' ? publicStore : privateStore;
            if (op.type === 'set') target.set(op.ref.id, op.data);
            if (op.type === 'delete') target.delete(op.ref.id);
          }
        },
      };
    },
    async getDocs() {
      return {
        docs: [...publicStore.entries()].map(([id, data]) => ({
          id,
          data: () => ({
            ...data,
            createdAt: { toDate: () => new Date('2026-12-08T10:00:00.000Z') },
          }),
        })),
      };
    },
    async getDoc(ref) {
      const item = privateStore.get(ref.id);
      return {
        id: ref.id,
        exists: () => Boolean(item),
        data: () => item,
      };
    },
    async updateDoc(ref, patch) {
      const cur = publicStore.get(ref.id);
      publicStore.set(ref.id, { ...cur, ...patch });
    },
  };

  const repo = new ReportRepository({
    mode: 'firebase',
    adapter: createFirestoreAdapter({ db: {}, firestoreSdk: mockFirestoreSdk }),
    getUid: () => 'firebase_uid_1',
  });

  const created = await repo.createReport(makeSampleForm());
  assert.equal(publicStore.has(created.id), true);
  assert.equal(privateStore.has(created.id), true);
  assert.equal('contactInfo' in publicStore.get(created.id), false);
  assert.equal(privateStore.get(created.id).contactInfo, 'finder@campus.edu');

  const listed = await repo.listPublicReports();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].createdAt, '2026-12-08T10:00:00.000Z');

  await repo.updateStatus(listed[0], 'RECOVERED');
  assert.equal(publicStore.get(created.id).status, 'RECOVERED');

  const priv = await repo.getOwnPrivateReport(listed[0]);
  assert.equal(priv.hiddenDetails, 'Has yellow tape wrapped near the USB-C end.');

  await repo.deleteReport(listed[0]);
  assert.equal(publicStore.has(created.id), false);
  assert.equal(privateStore.has(created.id), false);

  const permErr = mapFirestoreError({ code: 'permission-denied', message: 'Missing permissions' });
  assert.match(permErr.message, /firestore\.rules/);
});

test('ReportRepository supports RECOVERED -> LOST and RECOVERED -> FOUND reopen and rejects invalid transitions', async () => {
  const memStorage = createMemoryStorage();
  const demoAdapter = createDemoStorageAdapter(memStorage);
  const repo = new ReportRepository({
    mode: 'demo',
    adapter: demoAdapter,
    getUid: () => 'owner_uid',
  });

  // 1. LOST -> RECOVERED -> LOST
  const lostReport = await repo.createReport(makeSampleForm({ reportType: 'LOST' }));
  await repo.updateStatus(lostReport, 'RECOVERED');
  let current = (await repo.listPublicReports()).find((r) => r.id === lostReport.id);
  assert.equal(current.status, 'RECOVERED');

  // Cannot reopen a LOST report as FOUND
  await assert.rejects(
    () => repo.updateStatus(current, 'FOUND'),
    /Reopened report must return to its original type \(LOST\)/
  );

  // Reopen LOST report cleanly
  await repo.updateStatus(current, 'LOST');
  current = (await repo.listPublicReports()).find((r) => r.id === lostReport.id);
  assert.equal(current.status, 'LOST');

  // Direct LOST -> FOUND transition must be rejected
  await assert.rejects(
    () => repo.updateStatus(current, 'FOUND'),
    /Invalid status transition from LOST to FOUND/
  );

  // 2. FOUND -> RECOVERED -> FOUND
  const foundReport = await repo.createReport(makeSampleForm({ reportType: 'FOUND' }));
  await repo.updateStatus(foundReport, 'RECOVERED');
  let currentFound = (await repo.listPublicReports()).find((r) => r.id === foundReport.id);
  assert.equal(currentFound.status, 'RECOVERED');

  // Cannot reopen a FOUND report as LOST
  await assert.rejects(
    () => repo.updateStatus(currentFound, 'LOST'),
    /Reopened report must return to its original type \(FOUND\)/
  );

  // Reopen FOUND report cleanly
  await repo.updateStatus(currentFound, 'FOUND');
  currentFound = (await repo.listPublicReports()).find((r) => r.id === foundReport.id);
  assert.equal(currentFound.status, 'FOUND');
});
