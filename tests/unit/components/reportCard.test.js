import test from 'node:test';
import assert from 'node:assert/strict';

import {
  openDetailDialog,
  renderReportCard,
  renderReportDetail,
} from '../../../src/components/reportCard.js';

function createMockNode(tagName) {
  const children = [];
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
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
      if (child && child.nodeType === 11) {
        children.push(...child.children);
      } else {
        children.push(child);
      }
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
  };
  return node;
}

function collectText(node) {
  if (!node) return '';
  if (typeof node.textContent === 'string' && (!node.children || node.children.length === 0)) {
    return node.textContent;
  }
  const childText = (node.children || []).map(collectText).join(' ');
  return `${node.textContent || ''} ${childText}`.trim();
}

function hasImgTag(node) {
  if (!node) return false;
  if (node.tagName === 'IMG') return true;
  return (node.children || []).some(hasImgTag);
}

test('renderReportCard displays cross-device placeholder without broken img when local photo is absent', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => createMockNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), children: [] }),
    createDocumentFragment: () => ({ nodeType: 11, children: [], appendChild(c) { this.children.push(c); } }),
  };

  try {
    const card = renderReportCard(
      {
        id: 'rep_other_device',
        reportType: 'FOUND',
        status: 'FOUND',
        title: 'Blue Backpack',
        category: 'Bags & Wallets',
        color: 'Blue',
        brand: 'Herschel',
        publicDescription: 'Found near student union.',
        location: 'Student Union',
        occurredAt: '2026-12-08T10:00:00.000Z',
        creatorUid: 'other_user',
        hasPhoto: true,
      },
      {
        currentUid: 'viewer_user',
        photoStorage: {
          async getPhoto() {
            return null;
          },
        },
        objectUrlsToRevoke: [],
        matchCount: 1,
        onSelect: () => {},
      }
    );

    // Wait one microtask for async attachLocalPhoto to settle
    await new Promise((r) => setTimeout(r, 10));

    const text = collectText(card);
    assert.match(text, /Photo available only on creator's device/);
    assert.match(text, /1 Potential Match/);
    assert.equal(hasImgTag(card), false);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('renderReportDetail shows potential matches without exposing private details to non-owners', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => createMockNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), children: [] }),
    createDocumentFragment: () => ({ nodeType: 11, children: [], appendChild(c) { this.children.push(c); } }),
  };

  try {
    const container = createMockNode('div');
    const lostReport = {
      id: 'lost_1',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Black Sony Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      publicDescription: 'Left wireless headphones near library desk.',
      location: 'Main Library',
      occurredAt: '2026-12-08T09:00:00.000Z',
      createdAt: '2026-12-08T09:05:00.000Z',
      creatorUid: 'creator_a',
      hasPhoto: false,
    };

    const foundCandidate = {
      id: 'found_1',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Sony Wireless Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      publicDescription: 'Black Sony headphones found near Main Library.',
      location: 'Main Library Desk',
      occurredAt: '2026-12-08T09:30:00.000Z',
      createdAt: '2026-12-08T09:35:00.000Z',
      creatorUid: 'creator_b',
      hasPhoto: false,
      hiddenDetails: 'PRIVATE_SHOULD_NOT_SHOW',
      contactInfo: 'private@campus.edu',
    };

    await renderReportDetail(container, lostReport, {
      currentUid: 'viewer_c',
      photoStorage: null,
      objectUrlsToRevoke: [],
      allReports: [lostReport, foundCandidate],
      onLoadPrivate: async () => {
        throw new Error('Should not load private for non-owner');
      },
      onToggleRecovered: async () => {},
      onDelete: async () => {},
      onClose: () => {},
    });

    const text = collectText(container);
    assert.match(text, /Potential Matches \(Unverified Suggestions\)/);
    assert.match(text, /Sony Wireless Headphones/);
    assert.match(text, /Not confirmed by AI or verified ownership/);
    assert.doesNotMatch(text, /PRIVATE_SHOULD_NOT_SHOW/);
    assert.doesNotMatch(text, /private@campus\.edu/);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('openDetailDialog allows View Candidate navigation when detail modal is already open and resets scroll', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => createMockNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), children: [] }),
    createDocumentFragment: () => ({
      nodeType: 11,
      children: [],
      appendChild(c) {
        this.children.push(c);
      },
    }),
  };

  function findButtonsByText(node, targetText, results = []) {
    if (!node) return results;
    if (node.tagName === 'BUTTON' && node.textContent === targetText) {
      results.push(node);
    }
    for (const child of node.children || []) {
      findButtonsByText(child, targetText, results);
    }
    return results;
  }

  // Helper to attach dispatchable click listener support to mock nodes
  const origCreateElement = globalThis.document.createElement;
  const listenersMap = new WeakMap();
  globalThis.document.createElement = (tag) => {
    const node = origCreateElement(tag);
    const list = [];
    listenersMap.set(node, list);
    node.addEventListener = (type, fn) => {
      if (type === 'click') list.push(fn);
    };
    return node;
  };

  try {
    let showModalCalls = 0;
    const dialog = {
      open: false,
      scrollTop: 0,
      showModal() {
        if (this.open) {
          const err = new Error("Failed to execute 'showModal': The dialog is already open.");
          err.name = 'InvalidStateError';
          throw err;
        }
        this.open = true;
        showModalCalls += 1;
      },
    };
    const container = createMockNode('div');
    container.scrollTop = 0;

    const lostReport = {
      id: 'lost_1',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Navy Hydro Flask',
      category: 'Water Bottles & Personal',
      color: 'Navy Blue',
      brand: 'Hydro Flask',
      publicDescription: 'Insulated water bottle left at library.',
      location: 'Main Library',
      occurredAt: '2026-12-08T09:00:00.000Z',
      createdAt: '2026-12-08T09:05:00.000Z',
      creatorUid: 'user_a',
      hasPhoto: false,
    };

    const foundCandidate = {
      id: 'found_1',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Blue Hydro Flask Bottle',
      category: 'Water Bottles & Personal',
      color: 'Navy Blue',
      brand: 'Hydro Flask',
      publicDescription: 'Found insulated bottle at Main Library desk.',
      location: 'Main Library Desk',
      occurredAt: '2026-12-08T09:30:00.000Z',
      createdAt: '2026-12-08T09:35:00.000Z',
      creatorUid: 'user_b',
      hasPhoto: false,
    };

    const allReports = [lostReport, foundCandidate];
    const openReport = async (rep) =>
      openDetailDialog(dialog, container, rep, {
        currentUid: 'user_a',
        photoStorage: null,
        objectUrlsToRevoke: [],
        allReports,
        onSelectCandidate: (cand) => openReport(cand),
        onLoadPrivate: async () => null,
        onToggleRecovered: async () => {},
        onDelete: async () => {},
        onClose: () => {},
      });

    await openReport(lostReport);
    assert.equal(dialog.open, true);
    assert.equal(showModalCalls, 1);

    // Simulate user scrolling down to the Potential Matches section and clicking View Candidate
    dialog.scrollTop = 240;
    container.scrollTop = 240;
    const viewButtons = findButtonsByText(container, 'View Candidate');
    assert.equal(viewButtons.length, 1);

    const clickHandlers = listenersMap.get(viewButtons[0]);
    assert.equal(clickHandlers.length, 1);
    await clickHandlers[0]();

    // Dialog remained open without InvalidStateError, showModal was NOT called again, and scroll reset
    assert.equal(dialog.open, true);
    assert.equal(showModalCalls, 1);
    assert.equal(dialog.scrollTop, 0);
    assert.equal(container.scrollTop, 0);
    assert.match(collectText(container), /Blue Hydro Flask Bottle/);
  } finally {
    globalThis.document = prevDoc;
  }
});
