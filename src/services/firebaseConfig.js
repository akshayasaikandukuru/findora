/**
 * @fileoverview Firebase Web App configuration placeholders for Findora.
 *
 * HOW TO CONFIGURE:
 * 1. Open Firebase Console -> Project Settings -> General -> Your apps -> Web app.
 * 2. Copy the `firebaseConfig` object values into the placeholders below.
 * 3. Keep `storageBucket` as a placeholder only; Milestone 1 uses IndexedDB
 *    for device-local photos to stay strictly on the Firebase Spark (no-cost) plan.
 *
 * SECURITY NOTE:
 * Firebase Web App configuration identifies your project and is NOT a secret.
 * Never place Gemini API keys here. Data access is protected by `firestore.rules`.
 */

export const firebaseConfig = Object.freeze({
  apiKey: "AIzaSyBU-uz-3W9GUttTWhuL46xA19pROJqd5oI",
  authDomain: "findora-26.firebaseapp.com",
  projectId: "findora-26",
  storageBucket: "findora-26.firebasestorage.app", // Placeholder only; Storage not used in Milestone 1
  messagingSenderId: "720123570820",
  appId: "1:720123570820:web:2c92492196ad96d8f870d1",
});


/**
 * Checks whether a given Firebase config value appears to be a real value rather
 * than an empty string or placeholder token.
 * @param {unknown} value
 * @returns {boolean}
 */
function isRealConfigValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('YOUR_') || upper.includes('YOUR-FIREBASE')) {
    return false;
  }
  return true;
}

/**
 * Determines whether Firebase Web App credentials have been configured.
 * @param {Record<string, unknown>} [config]
 * @returns {boolean}
 */
export function isFirebaseConfigured(config = firebaseConfig) {
  if (!config || typeof config !== 'object') return false;
  return (
    isRealConfigValue(config.apiKey) &&
    isRealConfigValue(config.authDomain) &&
    isRealConfigValue(config.projectId) &&
    isRealConfigValue(config.appId)
  );
}

/**
 * Validates required Firebase Web App configuration keys and reports any missing fields.
 * @param {Record<string, unknown>} [config]
 * @returns {{ valid: boolean, projectId: string, missingKeys: string[] }}
 */
export function validateFirebaseConfig(config = firebaseConfig) {
  const requiredKeys = ['apiKey', 'authDomain', 'projectId', 'messagingSenderId', 'appId'];
  if (!config || typeof config !== 'object') {
    return { valid: false, projectId: '', missingKeys: requiredKeys };
  }

  const missingKeys = requiredKeys.filter((key) => !isRealConfigValue(config[key]));
  return {
    valid: missingKeys.length === 0,
    projectId: typeof config.projectId === 'string' ? config.projectId.trim() : '',
    missingKeys,
  };
}
