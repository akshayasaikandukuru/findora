import test from 'node:test';
import assert from 'node:assert/strict';

import {
  firebaseConfig,
  isFirebaseConfigured,
  validateFirebaseConfig,
} from '../../../src/services/firebaseConfig.js';

test('workspace firebaseConfig for findora-26 passes configuration validation', () => {
  assert.equal(isFirebaseConfigured(firebaseConfig), true);
  assert.deepEqual(validateFirebaseConfig(firebaseConfig), {
    valid: true,
    projectId: 'findora-26',
    missingKeys: [],
  });
});

test('placeholder, missing, or partial Firebase configurations are rejected', () => {
  assert.equal(isFirebaseConfigured(null), false);
  assert.equal(isFirebaseConfigured({}), false);
  assert.equal(
    isFirebaseConfigured({
      apiKey: 'YOUR_FIREBASE_API_KEY',
      authDomain: 'YOUR_FIREBASE_PROJECT_ID.firebaseapp.com',
      projectId: 'YOUR_FIREBASE_PROJECT_ID',
      appId: 'YOUR_FIREBASE_APP_ID',
    }),
    false
  );
  assert.equal(
    isFirebaseConfigured({
      apiKey: 'AIzaSyExampleKey',
      authDomain: '',
      projectId: 'my-project',
      appId: '1:123:web:abc',
    }),
    false
  );

  const partial = validateFirebaseConfig({
    apiKey: 'AIzaSyExampleKey',
    authDomain: 'findora-26.firebaseapp.com',
    projectId: 'findora-26',
    messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
    appId: '',
  });
  assert.equal(partial.valid, false);
  assert.deepEqual(partial.missingKeys, ['messagingSenderId', 'appId']);
});
