import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createFirestoreInstance,
  initializeFirebaseServices,
  loginWithEmail,
  loginWithGoogle,
  logoutUser,
  mapFirebaseAuthError,
  registerWithEmail,
  subscribeToAuthState,
  validateAuthCredentials,
} from '../../../src/services/firebaseClient.js';

test('validateAuthCredentials enforces valid email and minimum 6-char password', () => {
  assert.throws(() => validateAuthCredentials('not-an-email', '123456'), /valid email/i);
  assert.throws(() => validateAuthCredentials('alex@campus.edu', '12345'), /at least 6 characters/i);
  assert.deepEqual(validateAuthCredentials('  alex@campus.edu  ', 'secret123'), {
    email: 'alex@campus.edu',
    password: 'secret123',
  });
});

test('registerWithEmail creates user, optionally sets displayName, and maps Firebase errors', async () => {
  let createdEmail = '';
  let updatedProfile = null;
  const mockAuth = { app: 'mock' };
  const mockAuthSdk = {
    async createUserWithEmailAndPassword(_auth, email) {
      createdEmail = email;
      return { user: { uid: 'u1', email } };
    },
    async updateProfile(_user, profile) {
      updatedProfile = profile;
    },
  };

  const user = await registerWithEmail(mockAuth, mockAuthSdk, {
    email: 'alex@campus.edu',
    password: 'password123',
    displayName: 'Alex Kim',
  });

  assert.equal(createdEmail, 'alex@campus.edu');
  assert.deepEqual(updatedProfile, { displayName: 'Alex Kim' });
  assert.equal(user.uid, 'u1');

  await assert.rejects(
    () =>
      registerWithEmail(
        mockAuth,
        {
          async createUserWithEmailAndPassword() {
            const err = new Error('Email exists');
            err.code = 'auth/email-already-in-use';
            throw err;
          },
        },
        { email: 'alex@campus.edu', password: 'password123' }
      ),
    /already exists/
  );
});

test('loginWithEmail, loginWithGoogle, and logoutUser delegate to Firebase Auth SDK', async () => {
  let signedOut = false;
  let customParams = null;

  class MockGoogleAuthProvider {
    setCustomParameters(params) {
      customParams = params;
    }
  }

  const mockAuthSdk = {
    GoogleAuthProvider: MockGoogleAuthProvider,
    async signInWithEmailAndPassword(_auth, email) {
      return { user: { uid: 'u_email', email } };
    },
    async signInWithPopup() {
      return { user: { uid: 'u_google', email: 'g@campus.edu' } };
    },
    async signOut() {
      signedOut = true;
    },
  };

  const emailUser = await loginWithEmail({}, mockAuthSdk, {
    email: 'user@campus.edu',
    password: 'password123',
  });
  assert.equal(emailUser.uid, 'u_email');

  const googleUser = await loginWithGoogle({}, mockAuthSdk);
  assert.equal(googleUser.uid, 'u_google');
  assert.deepEqual(customParams, { prompt: 'select_account' });

  await logoutUser({}, mockAuthSdk);
  assert.equal(signedOut, true);
});

test('subscribeToAuthState restores initial user and forwards subsequent auth changes', async () => {
  let listener = null;
  let unsubscribed = false;
  const seen = [];

  const mockAuthSdk = {
    onAuthStateChanged(_auth, cb) {
      listener = cb;
      queueMicrotask(() => cb({ uid: 'restored_uid', email: 'a@campus.edu' }));
      return () => {
        unsubscribed = true;
      };
    },
  };

  const { initialUser, unsubscribe } = await subscribeToAuthState({}, mockAuthSdk, (u) => {
    seen.push(u ? u.uid : null);
  });

  assert.equal(initialUser.uid, 'restored_uid');
  listener(null);
  assert.deepEqual(seen, ['restored_uid', null]);

  unsubscribe();
  assert.equal(unsubscribed, true);
});

test('mapFirebaseAuthError translates common Email and Google auth error codes', () => {
  assert.match(mapFirebaseAuthError({ code: 'auth/invalid-credential' }), /Invalid email or password/);
  assert.match(mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }), /cancelled/);
  assert.match(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }), /Authorized domains/);
});

test('createFirestoreInstance configures long-polling and handles already-initialized fallback', () => {
  let initArgs = null;
  const mockDb = { id: 'db_init' };
  const db1 = createFirestoreInstance(
    { name: 'app1' },
    {
      initializeFirestore(app, settings) {
        initArgs = { app, settings };
        return mockDb;
      },
      getFirestore() {
        throw new Error('Should not call getFirestore when initializeFirestore succeeds');
      },
    }
  );
  assert.equal(db1, mockDb);
  assert.deepEqual(initArgs.settings, { experimentalAutoDetectLongPolling: true });

  const fallbackDb = { id: 'db_existing' };
  const db2 = createFirestoreInstance(
    { name: 'app2' },
    {
      initializeFirestore() {
        throw new Error('Firestore has already been started');
      },
      getFirestore() {
        return fallbackDb;
      },
    }
  );
  assert.equal(db2, fallbackDb);
});

test('initializeFirebaseServices sets persistence and uses initializeFirestore', async () => {
  let persistenceSet = false;
  let initializedLongPolling = false;

  const services = await initializeFirebaseServices(
    {
      apiKey: 'AIzaTestKeyValue',
      authDomain: 'findora-26.firebaseapp.com',
      projectId: 'findora-26',
      appId: '1:123:web:abc',
    },
    {
      async loadSdks() {
        return [
          {
            getApps: () => [],
            initializeApp: (cfg) => ({ cfg }),
          },
          {
            getAuth: () => ({ auth: true }),
            browserLocalPersistence: 'LOCAL',
            setPersistence: async () => {
              persistenceSet = true;
            },
          },
          {
            initializeFirestore: (_app, settings) => {
              initializedLongPolling = settings.experimentalAutoDetectLongPolling;
              return { firestore: true };
            },
            getFirestore: () => ({ firestore: true }),
          },
        ];
      },
    }
  );

  assert.equal(services.configured, true);
  assert.equal(persistenceSet, true);
  assert.equal(initializedLongPolling, true);
});
