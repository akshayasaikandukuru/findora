/**
 * @fileoverview Report repository providing unified CRUD over Cloud Firestore
 * (primary persistence) or localStorage Demo Mode (when Firebase is unconfigured).
 *
 * Strictly separates `publicReports` and `privateReports`:
 * - Public reads NEVER include contact details or hidden clues.
 * - Private reads require matching ownership (`ownerUid === currentUid`).
 * - Firestore errors are never masked by fake success responses.
 */

import { buildReportPayloads, validateReportInput } from './validation.js';

export const REPORT_LOAD_TIMEOUT_MS = 12000;

const DEMO_PUBLIC_KEY = 'findora_demo_public_reports_v1';
const DEMO_PRIVATE_KEY = 'findora_demo_private_reports_v1';
const DEMO_UID_KEY = 'findora_demo_anon_uid_v1';

/**
 * Races an async operation against a timeout and cleans up the timer on settle.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} [timeoutMs]
 * @param {string} [timeoutMessage]
 * @returns {Promise<T>}
 */
export async function withTimeout(
  promise,
  timeoutMs = REPORT_LOAD_TIMEOUT_MS,
  timeoutMessage = 'Request timed out while waiting for Cloud Firestore.'
) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(timeoutMessage);
      err.code = 'firestore/timeout';
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Translates Firestore SDK errors into clear, non-leaky user-facing messages.
 * @param {any} error
 * @returns {Error}
 */
export function mapFirestoreError(error) {
  const code = error?.code || '';
  let message = error?.message || 'Cloud Firestore operation failed.';

  if (code === 'permission-denied') {
    message =
      'Firestore permission denied. Confirm you are signed in and firestore.rules are published for findora-26.';
  } else if (code === 'unavailable' || code === 'firestore/unavailable') {
    message =
      'Cloud Firestore is temporarily unreachable. Check your network connection and retry.';
  } else if (code === 'failed-precondition') {
    message =
      'Cloud Firestore is not ready (verify the (default) database and required indexes exist).';
  } else if (code === 'unauthenticated') {
    message = 'Your session expired. Please sign in again to access Firestore.';
  }

  const mapped = new Error(message);
  if (code) mapped.code = code;
  return mapped;
}

const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  LOST: ['RECOVERED'],
  FOUND: ['RECOVERED'],
  RECOVERED: ['LOST', 'FOUND'],
});

/**
 * Generates a compact, collision-resistant report document ID.
 * @returns {string}
 */
export function generateReportId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `rep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Normalizes Firestore Timestamp or ISO string values to ISO-8601 strings.
 * @param {any} value
 * @returns {string}
 */
function normalizeTimestamp(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value.toDate === 'function') {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

/**
 * Creates a Firestore-backed report adapter from initialized SDK instances.
 * @param {{ db: object, firestoreSdk: object }} params
 * @returns {object}
 */
export function createFirestoreAdapter({ db, firestoreSdk }) {
  const {
    collection,
    doc,
    getDoc,
    getDocs,
    orderBy,
    query,
    updateDoc,
    writeBatch,
  } = firestoreSdk;

  return {
    async listPublicReports() {
      try {
        const q = query(collection(db, 'publicReports'), orderBy('createdAt', 'desc'));
        const snapshot = await getDocs(q);
        return snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            ...data,
            createdAt: normalizeTimestamp(data.createdAt),
            updatedAt: normalizeTimestamp(data.updatedAt),
          };
        });
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async createReport(reportId, publicReport, privateReport) {
      try {
        const batch = writeBatch(db);
        const publicRef = doc(db, 'publicReports', reportId);
        const privateRef = doc(db, 'privateReports', reportId);
        batch.set(publicRef, publicReport);
        batch.set(privateRef, privateReport);
        await batch.commit();
        return { id: reportId, ...publicReport };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async getPrivateReport(reportId) {
      try {
        const privateRef = doc(db, 'privateReports', reportId);
        const snap = await getDoc(privateRef);
        if (!snap.exists()) return null;
        return { id: snap.id, ...snap.data() };
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async updateReportStatus(reportId, nextStatus, updatedAt) {
      try {
        const publicRef = doc(db, 'publicReports', reportId);
        await updateDoc(publicRef, {
          status: nextStatus,
          updatedAt,
        });
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },

    async deleteReport(reportId) {
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'publicReports', reportId));
        batch.delete(doc(db, 'privateReports', reportId));
        await batch.commit();
      } catch (err) {
        throw mapFirestoreError(err);
      }
    },
  };
}

/**
 * Creates a localStorage-backed Demo Mode adapter for use ONLY when Firebase is unconfigured.
 * @param {Storage} [storage]
 * @returns {object}
 */
export function createDemoStorageAdapter(storage = globalThis.localStorage) {
  function readJson(key, fallback) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    storage.setItem(key, JSON.stringify(value));
  }

  return {
    getOrCreateDemoUid() {
      let uid = storage.getItem(DEMO_UID_KEY);
      if (!uid) {
        uid = `demo_${Math.random().toString(36).slice(2, 10)}`;
        storage.setItem(DEMO_UID_KEY, uid);
      }
      return uid;
    },

    async listPublicReports() {
      const list = readJson(DEMO_PUBLIC_KEY, []);
      return [...list].sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
    },

    async createReport(reportId, publicReport, privateReport) {
      const publicList = readJson(DEMO_PUBLIC_KEY, []);
      const privateMap = readJson(DEMO_PRIVATE_KEY, {});
      const created = { id: reportId, ...publicReport };
      publicList.unshift(created);
      privateMap[reportId] = { id: reportId, ...privateReport };
      writeJson(DEMO_PUBLIC_KEY, publicList);
      writeJson(DEMO_PRIVATE_KEY, privateMap);
      return created;
    },

    async getPrivateReport(reportId) {
      const privateMap = readJson(DEMO_PRIVATE_KEY, {});
      return privateMap[reportId] || null;
    },

    async updateReportStatus(reportId, nextStatus, updatedAt) {
      const publicList = readJson(DEMO_PUBLIC_KEY, []);
      const idx = publicList.findIndex((item) => item.id === reportId);
      if (idx === -1) {
        throw new Error('Report not found.');
      }
      publicList[idx] = {
        ...publicList[idx],
        status: nextStatus,
        updatedAt,
      };
      writeJson(DEMO_PUBLIC_KEY, publicList);
    },

    async deleteReport(reportId) {
      const publicList = readJson(DEMO_PUBLIC_KEY, []);
      const privateMap = readJson(DEMO_PRIVATE_KEY, {});
      writeJson(
        DEMO_PUBLIC_KEY,
        publicList.filter((item) => item.id !== reportId)
      );
      delete privateMap[reportId];
      writeJson(DEMO_PRIVATE_KEY, privateMap);
    },
  };
}

/**
 * High-level repository enforcing input validation, ownership checks,
 * public/private separation, and local photo coordination.
 */
export class ReportRepository {
  /**
   * @param {{
   *   mode: 'firebase'|'demo',
   *   adapter: object,
   *   photoStorage?: { savePhoto: Function, getPhoto: Function, deletePhoto: Function },
   *   getUid: () => string|null
   * }} options
   */
  constructor({ mode, adapter, photoStorage = null, getUid }) {
    this.mode = mode;
    this.adapter = adapter;
    this.photoStorage = photoStorage;
    this.getUid = getUid;
  }

  /**
   * Lists all public reports.
   * @returns {Promise<Array<object>>}
   */
  async listPublicReports() {
    return this.adapter.listPublicReports();
  }

  /**
   * Validates input, creates split public & private report documents, and saves
   * any compressed photo locally in IndexedDB.
   * @param {Record<string, unknown>} rawInput
   * @param {{ blob: Blob, mimeType: string }|null} [compressedPhoto]
   * @returns {Promise<object>}
   */
  async createReport(rawInput, compressedPhoto = null) {
    const uid = this.getUid();
    if (!uid) {
      throw new Error('You must be signed in before submitting a report.');
    }

    const validation = validateReportInput({
      ...rawInput,
      hasPhoto: Boolean(compressedPhoto?.blob),
    });
    if (!validation.valid) {
      const firstError = Object.values(validation.errors)[0] || 'Invalid report input.';
      const err = new Error(firstError);
      err.fieldErrors = validation.errors;
      throw err;
    }

    const reportId = generateReportId();
    const now = new Date().toISOString();
    const { publicReport, privateReport } = buildReportPayloads(
      validation.sanitized,
      uid,
      now
    );

    const created = await this.adapter.createReport(reportId, publicReport, privateReport);

    if (compressedPhoto?.blob && this.photoStorage) {
      try {
        await this.photoStorage.savePhoto(reportId, compressedPhoto.blob, {
          mimeType: compressedPhoto.mimeType,
        });
      } catch (photoError) {
        // Report metadata saved, but surface a clear warning if local photo save failed.
        const err = new Error(
          `Report saved, but local photo storage failed: ${photoError?.message || 'IndexedDB error'}`
        );
        err.partialReport = created;
        throw err;
      }
    }

    return created;
  }

  /**
   * Reads private details ONLY if the current user owns the report.
   * @param {object} publicReport
   * @returns {Promise<object|null>}
   */
  async getOwnPrivateReport(publicReport) {
    const uid = this.getUid();
    if (!uid || !publicReport || publicReport.creatorUid !== uid) {
      throw new Error('Private identifying details are restricted to the report owner.');
    }
    const priv = await this.adapter.getPrivateReport(publicReport.id);
    if (priv && priv.ownerUid !== uid) {
      throw new Error('Ownership mismatch on private report record.');
    }
    return priv;
  }

  /**
   * Transitions report status (`LOST`/`FOUND` <-> `RECOVERED`) for the report owner.
   * @param {object} publicReport
   * @param {string} nextStatus
   * @returns {Promise<string>}
   */
  async updateStatus(publicReport, nextStatus) {
    const uid = this.getUid();
    if (!uid || !publicReport || publicReport.creatorUid !== uid) {
      throw new Error('Only the report creator can update its status.');
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[publicReport.status] || [];
    if (!allowedNext.includes(nextStatus)) {
      throw new Error(`Invalid status transition from ${publicReport.status} to ${nextStatus}.`);
    }

    if (nextStatus !== 'RECOVERED' && nextStatus !== publicReport.reportType) {
      throw new Error(`Reopened report must return to its original type (${publicReport.reportType}).`);
    }

    const now = new Date().toISOString();
    await this.adapter.updateReportStatus(publicReport.id, nextStatus, now);
    return now;
  }

  /**
   * Deletes a report (both public and private docs + local photo) for the report owner.
   * @param {object} publicReport
   * @returns {Promise<void>}
   */
  async deleteReport(publicReport) {
    const uid = this.getUid();
    if (!uid || !publicReport || publicReport.creatorUid !== uid) {
      throw new Error('Only the report creator can delete this report.');
    }

    await this.adapter.deleteReport(publicReport.id);
    if (this.photoStorage) {
      try {
        await this.photoStorage.deletePhoto(publicReport.id);
      } catch {
        // Non-fatal if IndexedDB cleanup fails after Firestore delete.
      }
    }
  }
}
