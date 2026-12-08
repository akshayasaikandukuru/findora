import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { initAuthModal } from '../../../src/components/authModal.js';

function createMockElement(tagName, id = '') {
  const listeners = new Map();
  const attrs = new Map();
  return {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    className: '',
    open: false,
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatchEvent(type, ev = {}) {
      for (const fn of listeners.get(type) || []) {
        await fn(ev);
      }
    },
    focus() {},
    reset() {
      this.value = '';
    },
  };
}

function createAuthHarness(handlers = {}) {
  const nodes = new Map();
  const selectors = [
    '#auth-dialog-title',
    '#auth-dialog-subtitle',
    '#close-auth-dialog-btn',
    '#cancel-auth-btn',
    '#auth-mode-login',
    '#auth-mode-register',
    '#auth-name-group',
    '#auth-display-name',
    '#auth-email',
    '#auth-password',
    '#auth-submit-btn',
    '#btn-google-signin',
    '#auth-error-alert',
  ];

  for (const sel of selectors) {
    nodes.set(sel, createMockElement('div', sel.slice(1)));
  }

  const dialog = createMockElement('dialog', 'auth-dialog');
  dialog.querySelector = (sel) => nodes.get(sel) || null;
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };

  const form = createMockElement('form', 'auth-form');
  form.querySelector = (sel) => nodes.get(sel) || null;

  const controls = initAuthModal({
    dialog,
    form,
    onEmailLogin: handlers.onEmailLogin || (async () => {}),
    onEmailRegister: handlers.onEmailRegister || (async () => {}),
    onGoogleLogin: handlers.onGoogleLogin || (async () => {}),
  });

  return { nodes, dialog, form, controls };
}

test('initAuthModal switches between Sign In and Create Account modes and validates inputs', async () => {
  let loginPayload = null;
  let registerPayload = null;

  const { nodes, dialog, form, controls } = createAuthHarness({
    onEmailLogin: async (creds) => {
      loginPayload = creds;
    },
    onEmailRegister: async (creds) => {
      registerPayload = creds;
    },
  });

  controls.open('login');
  assert.equal(dialog.open, true);
  assert.equal(nodes.get('#auth-name-group').hidden, true);

  // Invalid email shows error without calling handler
  nodes.get('#auth-email').value = 'bad-email';
  nodes.get('#auth-password').value = '123456';
  await form.dispatchEvent('submit', { preventDefault() {} });
  assert.equal(nodes.get('#auth-error-alert').hidden, false);
  assert.equal(loginPayload, null);

  // Valid login closes dialog
  nodes.get('#auth-email').value = 'alex@campus.edu';
  nodes.get('#auth-password').value = 'password123';
  await form.dispatchEvent('submit', { preventDefault() {} });
  assert.deepEqual(loginPayload, { email: 'alex@campus.edu', password: 'password123' });
  assert.equal(dialog.open, false);

  // Switch to register mode
  controls.open('login');
  await nodes.get('#auth-mode-register').dispatchEvent('click', {});
  assert.equal(nodes.get('#auth-name-group').hidden, false);
  assert.equal(nodes.get('#auth-mode-register').getAttribute('aria-pressed'), 'true');

  nodes.get('#auth-display-name').value = 'Alex Kim';
  nodes.get('#auth-email').value = 'new@campus.edu';
  nodes.get('#auth-password').value = 'secret123';
  await form.dispatchEvent('submit', { preventDefault() {} });
  assert.deepEqual(registerPayload, {
    email: 'new@campus.edu',
    password: 'secret123',
    displayName: 'Alex Kim',
  });
  assert.equal(dialog.open, false);
});

test('initAuthModal handles Google Sign-In success and surfaces auth errors', async () => {
  let shouldFail = true;
  let googleCalls = 0;

  const { nodes, dialog, controls } = createAuthHarness({
    onGoogleLogin: async () => {
      googleCalls += 1;
      if (shouldFail) {
        throw new Error('Google sign-in was cancelled before completing.');
      }
    },
  });

  controls.open('login');
  await nodes.get('#btn-google-signin').dispatchEvent('click', {});
  assert.equal(googleCalls, 1);
  assert.equal(dialog.open, true);
  assert.equal(nodes.get('#auth-error-alert').hidden, false);
  assert.match(nodes.get('#auth-error-alert').textContent, /cancelled/);

  shouldFail = false;
  await nodes.get('#btn-google-signin').dispatchEvent('click', {});
  assert.equal(googleCalls, 2);
  assert.equal(dialog.open, false);
});

test('index.html hides Google Sign-In UI and initAuthModal works without btn-google-signin in DOM', async () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const activeHtml = html.replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(activeHtml, /id="btn-google-signin"/);
  assert.doesNotMatch(activeHtml, /class="auth-divider"/);

  let registered = null;
  const { nodes, dialog, form, controls } = createAuthHarness({
    onEmailRegister: async (creds) => {
      registered = creds;
    },
  });

  // Simulate DOM without #btn-google-signin
  const origDialogQuery = dialog.querySelector;
  dialog.querySelector = (sel) => (sel === '#btn-google-signin' ? null : origDialogQuery(sel));

  const modal = initAuthModal({
    dialog,
    form,
    onEmailLogin: async () => {},
    onEmailRegister: async (creds) => {
      registered = creds;
    },
    onGoogleLogin: async () => {},
  });

  modal.open('register');
  assert.equal(dialog.open, true);
  nodes.get('#auth-email').value = 'student@campus.edu';
  nodes.get('#auth-password').value = 'password123';
  nodes.get('#auth-display-name').value = 'Student';
  await form.dispatchEvent('submit', { preventDefault() {} });

  assert.deepEqual(registered, {
    email: 'student@campus.edu',
    password: 'password123',
    displayName: 'Student',
  });
  assert.equal(dialog.open, false);
  controls.close();
});
