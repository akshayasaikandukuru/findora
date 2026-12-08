import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildReportPayloads,
  computeSummaryCounts,
  detectImageSignature,
  filterReports,
  validateReportInput,
  validateSelectedImage,
} from '../../../src/services/validation.js';

function makeValidInput(overrides = {}) {
  return {
    reportType: 'LOST',
    title: 'Navy Backpack',
    category: 'Bags & Wallets',
    color: 'Navy Blue',
    brand: 'Herschel',
    publicDescription: 'Left near the second-floor quiet study tables around noon.',
    location: 'Main Library 2nd Floor',
    occurredAt: '2026-12-01T12:00',
    hiddenDetails: 'Has a small brass pin inside the front pocket.',
    privateClues: 'Contains a blue notebook with initials A.K.',
    contactInfo: 'alex@campus.edu',
    hasPhoto: false,
    ...overrides,
  };
}

test('validateReportInput accepts valid input and normalizes whitespace', () => {
  const result = validateReportInput(
    makeValidInput({
      title: '  Navy   Backpack  ',
      brand: '  Herschel ',
    })
  );

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.sanitized.title, 'Navy Backpack');
  assert.equal(result.sanitized.brand, 'Herschel');
  assert.equal(result.sanitized.reportType, 'LOST');
});

test('validateReportInput rejects invalid reportType, category, short fields, and future dates', () => {
  const farFuture = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const result = validateReportInput(
    makeValidInput({
      reportType: 'STOLEN',
      title: 'Hi',
      category: 'InvalidCategory',
      color: 'X',
      publicDescription: 'Too short',
      location: 'A',
      occurredAt: farFuture,
      hiddenDetails: 'abc',
      contactInfo: '123',
    })
  );

  assert.equal(result.valid, false);
  assert.ok(result.errors.reportType);
  assert.ok(result.errors.title);
  assert.ok(result.errors.category);
  assert.ok(result.errors.color);
  assert.ok(result.errors.publicDescription);
  assert.ok(result.errors.location);
  assert.ok(result.errors.occurredAt);
  assert.ok(result.errors.hiddenDetails);
  assert.ok(result.errors.contactInfo);
});

test('buildReportPayloads strictly separates public and private fields', () => {
  const { sanitized } = validateReportInput(makeValidInput({ hasPhoto: true }));
  const { publicReport, privateReport } = buildReportPayloads(
    sanitized,
    'uid_123',
    '2026-12-01T12:05:00.000Z'
  );

  assert.equal(publicReport.creatorUid, 'uid_123');
  assert.equal(publicReport.status, 'LOST');
  assert.equal(publicReport.hasPhoto, true);
  assert.equal('contactInfo' in publicReport, false);
  assert.equal('hiddenDetails' in publicReport, false);
  assert.equal('privateClues' in publicReport, false);

  assert.equal(privateReport.ownerUid, 'uid_123');
  assert.equal(privateReport.contactInfo, 'alex@campus.edu');
  assert.equal(privateReport.hiddenDetails, 'Has a small brass pin inside the front pocket.');
});

test('detectImageSignature recognizes JPEG, PNG, and WebP and rejects invalid bytes', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const svgText = new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20, 0x78, 0x6d, 0x6c, 0x6e, 0x73, 0x3d, 0x22]);

  assert.equal(detectImageSignature(jpeg), 'image/jpeg');
  assert.equal(detectImageSignature(png), 'image/png');
  assert.equal(detectImageSignature(webp), 'image/webp');
  assert.equal(detectImageSignature(svgText), null);
});

test('validateSelectedImage rejects unsupported types and mismatched signatures', () => {
  const svgResult = validateSelectedImage({
    name: 'icon.svg',
    type: 'image/svg+xml',
    size: 1024,
  });
  assert.equal(svgResult.valid, false);

  const spoofedJpeg = validateSelectedImage({
    name: 'fake.jpg',
    type: 'image/jpeg',
    size: 2048,
    headerBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  });
  assert.equal(spoofedJpeg.valid, false);
  assert.match(spoofedJpeg.error, /does not match/);
});

test('filterReports and computeSummaryCounts accurately filter and summarize reports', () => {
  const reports = [
    {
      id: '1',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Sony Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      location: 'Science Hall',
      publicDescription: 'Over-ear wireless headphones in black case.',
    },
    {
      id: '2',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Brass Dorm Keys',
      category: 'Keys & Cards',
      color: 'Gold',
      brand: '',
      location: 'Cafeteria',
      publicDescription: 'Two keys on a blue lanyard.',
    },
    {
      id: '3',
      reportType: 'LOST',
      status: 'RECOVERED',
      title: 'Hydro Flask Bottle',
      category: 'Water Bottles & Personal',
      color: 'Teal',
      brand: 'Hydro Flask',
      location: 'Gym',
      publicDescription: 'Teal insulated bottle recovered at front desk.',
    },
  ];

  assert.deepEqual(computeSummaryCounts(reports), {
    lostCount: 1,
    foundCount: 1,
    recoveredCount: 1,
  });

  assert.equal(filterReports(reports, { query: 'wireless' }).length, 1);
  assert.equal(filterReports(reports, { type: 'RECOVERED' }).length, 1);
  assert.equal(filterReports(reports, { category: 'Keys & Cards' }).length, 1);
  assert.equal(filterReports(reports, { type: 'FOUND', category: 'Electronics' }).length, 0);
});

test('buildReportPayloads preserves sanitized aiAttributes without exposing private fields', () => {
  const result = validateReportInput(
    makeValidInput({
      aiAttributes: {
        itemType: 'Backpack',
        brand: 'Herschel',
        primaryColor: 'Navy',
        secondaryColor: 'Brown',
        distinctiveFeatures: ['brass pin', 'front pocket'],
        analysisSource: 'gemini',
        secretInjectionAttempt: 'should-be-dropped',
      },
    })
  );

  assert.equal(result.valid, true);
  const { publicReport } = buildReportPayloads(
    result.sanitized,
    'uid_123',
    '2026-12-01T12:05:00.000Z'
  );

  assert.equal(publicReport.aiAttributes.analysisSource, 'gemini');
  assert.equal(publicReport.aiAttributes.brand, 'Herschel');
  assert.equal('secretInjectionAttempt' in publicReport.aiAttributes, false);
});
