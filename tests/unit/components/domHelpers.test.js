import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearElement,
  createEl,
  formatDateTime,
} from '../../../src/components/domHelpers.js';

function makeMockNode(tagName) {
  const children = [];
  const attrs = new Map();
  const listeners = new Map();
  return {
    tagName: String(tagName).toUpperCase(),
    className: '',
    textContent: '',
    children,
    get firstChild() {
      return children[0] || null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k);
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchClick() {
      for (const fn of listeners.get('click') || []) fn();
    },
  };
}

test('createEl assigns textContent safely, sets attributes, binds clicks, and appends children', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => makeMockNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
  };

  try {
    let clicked = false;
    const child = makeMockNode('span');
    const el = createEl('button', {
      className: 'btn btn--primary',
      text: '<script>alert(1)</script>',
      attrs: { type: 'button', disabled: false, hidden: true, 'data-id': 42 },
      onClick: () => {
        clicked = true;
      },
      children: [null, ' hello ', child],
    });

    assert.equal(el.className, 'btn btn--primary');
    assert.equal(el.textContent, '<script>alert(1)</script>');
    assert.equal(el.getAttribute('type'), 'button');
    assert.equal(el.getAttribute('disabled'), undefined);
    assert.equal(el.getAttribute('hidden'), '');
    assert.equal(el.getAttribute('data-id'), '42');
    assert.equal(el.children.length, 2);
    assert.equal(el.children[0].textContent, ' hello ');

    el.dispatchClick();
    assert.equal(clicked, true);

    clearElement(el);
    assert.equal(el.children.length, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('formatDateTime handles valid, empty, and invalid date strings', () => {
  assert.equal(formatDateTime(''), 'Unknown date');
  assert.equal(formatDateTime('not-a-date'), 'Unknown date');
  const formatted = formatDateTime('2026-12-08T10:30:00.000Z');
  assert.equal(typeof formatted, 'string');
  assert.notEqual(formatted, 'Unknown date');
});
