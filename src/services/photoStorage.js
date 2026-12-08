/**
 * @fileoverview Local photo storage service backed by IndexedDB.
 * Designed behind a clean storage interface so Firebase Cloud Storage can be
 * plugged in during a future milestone without changing UI components.
 *
 * Milestone 1 Note: Photos are stored locally on the user's device only and are
 * NOT uploaded to Firebase Storage or shared between devices.
 */

const DB_NAME = 'findora_local_media';
const DB_VERSION = 1;
const STORE_NAME = 'report_photos';

/**
 * Opens (and initializes if needed) the IndexedDB object store.
 * @returns {Promise<IDBDatabase>}
 */
function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'reportId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('Failed to open local IndexedDB photo store.'));
  });
}

/**
 * Device-local photo storage adapter implementing:
 * - savePhoto(reportId, blob, metadata)
 * - getPhoto(reportId)
 * - deletePhoto(reportId)
 */
export const localPhotoStorage = {
  /**
   * Indicates whether photos are device-local or cloud-synced.
   * @returns {'indexeddb'}
   */
  getProviderName() {
    return 'indexeddb';
  },

  /**
   * Saves a compressed image Blob for a given report ID in IndexedDB.
   * @param {string} reportId
   * @param {Blob} blob
   * @param {{ mimeType?: string }} [metadata]
   * @returns {Promise<void>}
   */
  async savePhoto(reportId, blob, metadata = {}) {
    if (!reportId || !(blob instanceof Blob)) {
      throw new Error('Valid reportId and image Blob are required to save a photo.');
    }

    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        reportId,
        blob,
        mimeType: metadata.mimeType || blob.type || 'image/jpeg',
        savedAt: new Date().toISOString(),
      });

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to store photo in IndexedDB.'));
      };
    });
  },

  /**
   * Retrieves a locally saved photo record for a given report ID.
   * @param {string} reportId
   * @returns {Promise<{ reportId: string, blob: Blob, mimeType: string, savedAt: string } | null>}
   */
  async getPhoto(reportId) {
    if (!reportId) return null;
    try {
      const db = await openDatabase();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(reportId);

        req.onsuccess = () => {
          db.close();
          resolve(req.result || null);
        };
        req.onerror = () => {
          db.close();
          reject(req.error || new Error('Failed to read photo from IndexedDB.'));
        };
      });
    } catch {
      return null;
    }
  },

  /**
   * Deletes a locally saved photo for a given report ID.
   * @param {string} reportId
   * @returns {Promise<void>}
   */
  async deletePhoto(reportId) {
    if (!reportId) return;
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(reportId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to remove photo from IndexedDB.'));
      };
    });
  },
};
