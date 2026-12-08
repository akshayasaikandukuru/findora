import test from 'node:test';
import assert from 'node:assert/strict';

import { initReportFormModal } from '../../../src/components/reportForm.js';

function createMockElement(tagName, id = '') {
  const listeners = new Map();
  const children = [];
  const attrs = new Map();
  const classSet = new Set();

  const el = {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    open: false,
    children,
    files: [],
    elements: { namedItem: () => null },
    get firstChild() {
      return children[0] || null;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classSet.add(c)),
      remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
      contains: (c) => classSet.has(c),
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    removeAttribute(k) {
      attrs.delete(k);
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
    async dispatchEvent(type, eventObj = {}) {
      for (const fn of listeners.get(type) || []) {
        await fn(eventObj);
      }
    },
    focus() {},
    reset() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return el;
}

function createModalTestHarness(options = {}) {
  const bySelector = new Map();
  const ids = [
    '#report-category',
    '#report-photo',
    '#photo-feedback',
    '#photo-preview-wrap',
    '#remove-photo-btn',
    '#form-error-alert',
    '#submit-report-btn',
    '#cancel-report-btn',
    '#close-report-dialog-btn',
    '#ai-analyze-btn',
    '#ai-intake-status',
    '#ai-intake-results',
    '#report-color',
    '#report-brand',
    '#report-public-description',
    '#report-title',
    '#report-occurred-at',
  ];

  for (const sel of ids) {
    bySelector.set(sel, createMockElement('div', sel.slice(1)));
  }

  const formValues = {
    reportType: 'LOST',
    title: 'Navy Hydro Flask',
    category: 'Water Bottles & Personal',
    color: 'Navy Blue',
    brand: 'Hydro Flask',
    publicDescription: 'Lost insulated water bottle near the science building.',
    location: 'Science Hall',
    occurredAt: '2026-12-08T10:30',
    hiddenDetails: 'Secret engraved initials XYZ on bottom',
    privateClues: 'Secret dent under sticker',
    contactInfo: 'private.user@campus.edu',
    ...(options.formValues || {}),
  };

  const prevDocument = globalThis.document;
  const prevFormData = globalThis.FormData;

  globalThis.document = {
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    querySelector: (sel) => bySelector.get(sel) || null,
  };

  globalThis.FormData = class {
    get(key) {
      return key in formValues ? formValues[key] : '';
    }
  };

  const dialog = createMockElement('dialog', 'report-dialog');
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };

  const form = createMockElement('form', 'report-form');
  form.querySelector = (sel) => bySelector.get(sel) || null;

  const controls = initReportFormModal({
    dialog,
    form,
    onSubmitReport: options.onSubmitReport || (async () => {}),
    analyzeIntake: options.analyzeIntake,
  });

  return {
    bySelector,
    dialog,
    form,
    controls,
    cleanup() {
      globalThis.document = prevDocument;
      globalThis.FormData = prevFormData;
    },
  };
}

test('initReportFormModal clears AI results and photo preview when dialog cancel (Escape) fires', async () => {
  const harness = createModalTestHarness();
  try {
    const previewWrap = harness.bySelector.get('#photo-preview-wrap');
    const removePhotoBtn = harness.bySelector.get('#remove-photo-btn');
    const photoInput = harness.bySelector.get('#report-photo');
    const aiResults = harness.bySelector.get('#ai-intake-results');
    const aiStatus = harness.bySelector.get('#ai-intake-status');

    previewWrap.appendChild(createMockElement('img'));
    previewWrap.hidden = false;
    removePhotoBtn.hidden = false;
    photoInput.value = 'photo.jpg';

    aiResults.appendChild(createMockElement('div'));
    aiResults.hidden = false;
    aiStatus.textContent = 'Gemini AI analysis ready.';
    aiStatus.classList.add('inline-error');

    await harness.dialog.dispatchEvent('cancel', {});

    assert.equal(previewWrap.hidden, true);
    assert.equal(previewWrap.firstChild, null);
    assert.equal(removePhotoBtn.hidden, true);
    assert.equal(photoInput.value, '');

    assert.equal(aiResults.hidden, true);
    assert.equal(aiResults.firstChild, null);
    assert.equal(aiStatus.textContent, '');
    assert.equal(aiStatus.classList.contains('inline-error'), false);
  } finally {
    harness.cleanup();
  }
});

test('form submit automatically runs AI analysis when latestAiAttributes is null and locks submit button', async () => {
  let analyzeCalls = 0;
  let capturedDraft = null;
  let disabledDuringAnalyze = false;
  let submittedInput = null;

  let harness;
  harness = createModalTestHarness({
    analyzeIntake: async (draft) => {
      analyzeCalls += 1;
      capturedDraft = draft;
      disabledDuringAnalyze = harness.bySelector.get('#submit-report-btn').disabled;
      return {
        suggestedCategory: 'Water Bottles & Personal',
        suggestedDescription: 'Lost navy Hydro Flask bottle.',
        extractedAttributes: {
          itemType: 'Insulated Water Bottle',
          brand: 'Hydro Flask',
          primaryColor: 'Navy Blue',
          secondaryColor: '',
          distinctiveFeatures: ['matte finish'],
        },
        aiSource: 'gemini',
        modelUsed: 'gemini-2.5-flash',
      };
    },
    onSubmitReport: async (rawInput) => {
      submittedInput = rawInput;
    },
  });

  try {
    await harness.form.dispatchEvent('submit', { preventDefault() {} });

    assert.equal(analyzeCalls, 1);
    assert.equal(disabledDuringAnalyze, true);
    assert.equal('hiddenDetails' in capturedDraft, false);
    assert.equal('privateClues' in capturedDraft, false);
    assert.equal('contactInfo' in capturedDraft, false);

    assert.equal(submittedInput.aiAttributes.analysisSource, 'gemini');
    assert.equal(submittedInput.aiAttributes.itemType, 'Insulated Water Bottle');
    assert.equal(harness.bySelector.get('#submit-report-btn').disabled, false);
  } finally {
    harness.cleanup();
  }
});

test('form submit reuses existing AI result without duplicate analysis calls', async () => {
  let analyzeCalls = 0;
  let submittedInput = null;

  const harness = createModalTestHarness({
    analyzeIntake: async () => {
      analyzeCalls += 1;
      return {
        suggestedCategory: 'Water Bottles & Personal',
        suggestedDescription: 'Lost navy Hydro Flask bottle.',
        extractedAttributes: {
          itemType: 'Insulated Water Bottle',
          brand: 'Hydro Flask',
          primaryColor: 'Navy Blue',
          secondaryColor: '',
          distinctiveFeatures: [],
        },
        aiSource: 'gemini',
        modelUsed: 'gemini-2.5-flash',
      };
    },
    onSubmitReport: async (rawInput) => {
      submittedInput = rawInput;
    },
  });

  try {
    // 1. User clicks "Analyze & Suggest Details"
    await harness.bySelector.get('#ai-analyze-btn').dispatchEvent('click', {});
    assert.equal(analyzeCalls, 1);

    // 2. User submits form — must reuse result without calling analyzeIntake again
    await harness.form.dispatchEvent('submit', { preventDefault() {} });
    assert.equal(analyzeCalls, 1);
    assert.equal(submittedInput.aiAttributes.analysisSource, 'gemini');
  } finally {
    harness.cleanup();
  }
});

test('form submit still succeeds via fallback when AI analysis throws unexpectedly', async () => {
  let submittedInput = null;

  const harness = createModalTestHarness({
    analyzeIntake: async () => {
      throw new Error('Unexpected AI outage');
    },
    onSubmitReport: async (rawInput) => {
      submittedInput = rawInput;
    },
  });

  try {
    await harness.form.dispatchEvent('submit', { preventDefault() {} });

    assert.ok(submittedInput);
    assert.equal(submittedInput.aiAttributes.analysisSource, 'fallback');
    assert.equal(submittedInput.aiAttributes.brand, 'Hydro Flask');
  } finally {
    harness.cleanup();
  }
});
