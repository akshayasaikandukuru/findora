import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { applyHeaderAuthState } from '../../../src/components/authHeader.js';

function makeEl() {
  const classes = new Set();
  return {
    hidden: false,
    textContent: '',
    set className(val) {
      classes.clear();
      String(val)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get className() {
      return [...classes].join(' ');
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      contains: (c) => classes.has(c),
    },
  };
}

test('applyHeaderAuthState hides Sign In and Demo Banner when Firebase user is authenticated', () => {
  const elements = {
    connectionPill: makeEl(),
    demoBanner: makeEl(),
    authUserLabel: makeEl(),
    openAuthBtn: makeEl(),
    signOutBtn: makeEl(),
  };

  applyHeaderAuthState(elements, {
    mode: 'firebase',
    user: { uid: 'uid_abc123', displayName: 'Akshaya', email: 'akshaya@campus.edu' },
  });

  assert.equal(elements.demoBanner.hidden, true);
  assert.equal(elements.openAuthBtn.hidden, true);
  assert.equal(elements.signOutBtn.hidden, false);
  assert.equal(elements.authUserLabel.hidden, false);
  assert.equal(elements.authUserLabel.textContent, 'Signed in: Akshaya');
  assert.equal(elements.connectionPill.textContent, 'Firebase Connected');
  assert.equal(elements.connectionPill.classList.contains('connection-pill--firebase'), true);
});

test('applyHeaderAuthState hides Sign Out and Demo Banner when Firebase user is signed out', () => {
  const elements = {
    connectionPill: makeEl(),
    demoBanner: makeEl(),
    authUserLabel: makeEl(),
    openAuthBtn: makeEl(),
    signOutBtn: makeEl(),
  };

  applyHeaderAuthState(elements, { mode: 'firebase', user: null });

  assert.equal(elements.demoBanner.hidden, true);
  assert.equal(elements.openAuthBtn.hidden, false);
  assert.equal(elements.signOutBtn.hidden, true);
  assert.equal(elements.authUserLabel.hidden, true);
  assert.equal(elements.connectionPill.textContent, 'Signed Out');
});

test('applyHeaderAuthState shows Demo Banner and hides auth buttons in Demo Mode', () => {
  const elements = {
    connectionPill: makeEl(),
    demoBanner: makeEl(),
    authUserLabel: makeEl(),
    openAuthBtn: makeEl(),
    signOutBtn: makeEl(),
  };

  applyHeaderAuthState(elements, { mode: 'demo', user: null });

  assert.equal(elements.demoBanner.hidden, false);
  assert.equal(elements.openAuthBtn.hidden, true);
  assert.equal(elements.signOutBtn.hidden, true);
  assert.equal(elements.authUserLabel.hidden, true);
  assert.equal(elements.connectionPill.textContent, 'Demo Mode (Local Only)');
});

test('global.css enforces [hidden] { display: none !important; } over flex/btn classes', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});
