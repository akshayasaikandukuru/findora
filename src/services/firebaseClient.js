/**
 * @fileoverview Firebase Web SDK initialization, Email/Password & Google Auth,
 * session persistence, and Cloud Firestore access.
 *
 * Uses official Firebase modular ES CDN imports (`10.14.1`) so zero npm packages
 * or bundlers are required.
 *
 * Phase 1 Note: Firebase Storage and Cloud Functions are NOT imported or used yet.
 */

import { firebaseConfig, isFirebaseConfigured } from './firebaseConfig.js';

const FIREBASE_SDK_VERSION = '10.14.1';
const FIREBASE_APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`;
const FIREBASE_AUTH_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`;
const FIREBASE_FIRESTORE_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Initializes a Firestore instance with automatic long-polling detection when
 * supported, safely falling back to `getFirestore` if already initialized.
 * @param {object} app
 * @param {object} firestoreSdk
 * @returns {object}
 */
export function createFirestoreInstance(app, firestoreSdk) {
  if (typeof firestoreSdk.initializeFirestore === 'function') {
    try {
      return firestoreSdk.initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
      });
    } catch {
      // Already initialized with settings; fall back to existing instance
    }
  }
  return firestoreSdk.getFirestore(app);
}

/**
 * Initializes Firebase App, Auth (with local session persistence), and Cloud Firestore.
 * @param {Record<string, unknown>} [config]
 * @param {{ loadSdks?: Function }} [options]
 * @returns {Promise<{
 *   configured: boolean,
 *   app: object|null,
 *   auth: object|null,
 *   db: object|null,
 *   authSdk: object|null,
 *   firestoreSdk: object|null
 * }>}
 */
export async function initializeFirebaseServices(config = firebaseConfig, options = {}) {
  if (!isFirebaseConfigured(config)) {
    return {
      configured: false,
      app: null,
      auth: null,
      db: null,
      authSdk: null,
      firestoreSdk: null,
    };
  }

  try {
    const [appSdk, authSdk, firestoreSdk] =
      typeof options.loadSdks === 'function'
        ? await options.loadSdks()
        : await Promise.all([
            import(FIREBASE_APP_URL),
            import(FIREBASE_AUTH_URL),
            import(FIREBASE_FIRESTORE_URL),
          ]);

    const existingApps = typeof appSdk.getApps === 'function' ? appSdk.getApps() : [];
    const app = existingApps.length > 0 ? existingApps[0] : appSdk.initializeApp(config);
    const auth = authSdk.getAuth(app);
    const db = createFirestoreInstance(app, firestoreSdk);

    // Ensure auth sessions persist across reloads when supported
    if (typeof authSdk.setPersistence === 'function' && authSdk.browserLocalPersistence) {
      try {
        await authSdk.setPersistence(auth, authSdk.browserLocalPersistence);
      } catch {
        // Non-fatal in environments with restricted storage
      }
    }

    return {
      configured: true,
      app,
      auth,
      db,
      authSdk,
      firestoreSdk,
    };
  } catch (error) {
    throw new Error(
      `Unable to load or initialize Firebase SDK: ${error?.message || 'Unknown error'}`
    );
  }
}

/**
 * Subscribes to Firebase Auth state changes and resolves once initial session
 * restoration finishes.
 * @param {object} auth
 * @param {object} authSdk
 * @param {(user: object|null, error?: Error) => void} onUserChange
 * @returns {Promise<{ initialUser: object|null, unsubscribe: () => void }>}
 */
export async function subscribeToAuthState(auth, authSdk, onUserChange) {
  let unsubscribe = () => {};

  const initialUser = await new Promise((resolve, reject) => {
    let settled = false;
    unsubscribe = authSdk.onAuthStateChanged(
      auth,
      (user) => {
        if (!settled) {
          settled = true;
          resolve(user || null);
        }
        onUserChange(user || null);
      },
      (listenerError) => {
        const wrapped = new Error(mapFirebaseAuthError(listenerError));
        if (!settled) {
          settled = true;
          reject(wrapped);
        } else {
          onUserChange(null, wrapped);
        }
      }
    );
  });

  return { initialUser, unsubscribe };
}

/**
 * Validates email and password inputs before invoking Firebase Auth.
 * @param {string} email
 * @param {string} password
 * @returns {{ email: string, password: string }}
 */
export function validateAuthCredentials(email, password) {
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  const rawPassword = typeof password === 'string' ? password : '';

  if (!EMAIL_PATTERN.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (rawPassword.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  return { email: cleanEmail, password: rawPassword };
}

/**
 * Registers a new user with Email and Password.
 * @param {object} auth
 * @param {object} authSdk
 * @param {{ email: string, password: string, displayName?: string }} credentials
 * @returns {Promise<object>}
 */
export async function registerWithEmail(auth, authSdk, { email, password, displayName = '' }) {
  const valid = validateAuthCredentials(email, password);
  try {
    const cred = await authSdk.createUserWithEmailAndPassword(
      auth,
      valid.email,
      valid.password
    );
    const cleanName = typeof displayName === 'string' ? displayName.trim().slice(0, 60) : '';
    if (cleanName && typeof authSdk.updateProfile === 'function') {
      try {
        await authSdk.updateProfile(cred.user, { displayName: cleanName });
      } catch {
        // Non-fatal if displayName update fails
      }
    }
    return cred.user;
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

/**
 * Signs in an existing user with Email and Password.
 * @param {object} auth
 * @param {object} authSdk
 * @param {{ email: string, password: string }} credentials
 * @returns {Promise<object>}
 */
export async function loginWithEmail(auth, authSdk, { email, password }) {
  const valid = validateAuthCredentials(email, password);
  try {
    const cred = await authSdk.signInWithEmailAndPassword(
      auth,
      valid.email,
      valid.password
    );
    return cred.user;
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

/**
 * Signs in using Google OAuth popup.
 * @param {object} auth
 * @param {object} authSdk
 * @returns {Promise<object>}
 */
export async function loginWithGoogle(auth, authSdk) {
  try {
    const provider = new authSdk.GoogleAuthProvider();
    if (typeof provider.setCustomParameters === 'function') {
      provider.setCustomParameters({ prompt: 'select_account' });
    }
    const cred = await authSdk.signInWithPopup(auth, provider);
    return cred.user;
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

/**
 * Signs out the currently authenticated Firebase user.
 * @param {object} auth
 * @param {object} authSdk
 * @returns {Promise<void>}
 */
export async function logoutUser(auth, authSdk) {
  try {
    await authSdk.signOut(auth);
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

/**
 * Translates Firebase Auth error codes into clear, actionable user messages.
 * @param {any} error
 * @returns {string}
 */
export function mapFirebaseAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled before completing.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is disabled in your Firebase project. Enable it in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/invalid-api-key':
      return 'Firebase API key is invalid. Check src/services/firebaseConfig.js.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Firebase Authentication.';
    default:
      return error?.message || 'Firebase authentication failed.';
  }
}
