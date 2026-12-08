import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluatePotentialMatch,
  findPotentialMatches,
} from '../../../src/services/matchingEngine.js';

test('evaluatePotentialMatch scores category, colors, brand, features, description, and location', () => {
  const lost = {
    id: 'lost_1',
    reportType: 'LOST',
    status: 'LOST',
    title: 'Navy Hydro Flask Bottle',
    category: 'Water Bottles & Personal',
    color: 'Navy Blue',
    brand: 'Hydro Flask',
    publicDescription: 'Insulated metal bottle with sticker and dented bottom near study room.',
    location: 'Main Library 2nd Floor',
    aiAttributes: {
      itemType: 'Insulated Water Bottle',
      primaryColor: 'Navy Blue',
      secondaryColor: 'Silver',
      brand: 'Hydro Flask',
      distinctiveFeatures: ['dented bottom', 'mountain sticker'],
    },
  };

  const found = {
    id: 'found_1',
    reportType: 'FOUND',
    status: 'FOUND',
    title: 'Blue Insulated Water Bottle',
    category: 'Water Bottles & Personal',
    color: 'Blue',
    brand: 'Hydro Flask',
    publicDescription: 'Found a Hydro Flask bottle with mountain sticker and dented bottom.',
    location: 'Main Library Desk',
    aiAttributes: {
      itemType: 'Insulated Water Bottle',
      primaryColor: 'Blue',
      secondaryColor: 'Silver',
      brand: 'Hydro Flask',
      distinctiveFeatures: [],
    },
  };

  const result = evaluatePotentialMatch(lost, found);
  assert.ok(result.rankingScore >= 0.8);
  assert.ok(result.matchPercentage >= 80);
  assert.equal(result.confidenceLabel, 'Strong Potential Match');
  assert.ok(result.matchedAttributes.includes('category'));
  assert.ok(result.matchedAttributes.includes('primaryColor'));
  assert.ok(result.matchedAttributes.includes('secondaryColor'));
  assert.ok(result.matchedAttributes.includes('brand'));
  assert.ok(result.matchedAttributes.includes('distinctiveFeatures'));
  assert.ok(result.matchedAttributes.includes('location'));
  assert.match(result.uncertaintyNote, /Not confirmed by AI or verified ownership/i);
});

test('findPotentialMatches compares only LOST <-> FOUND, excludes RECOVERED, and blocks weak matches', () => {
  const targetLost = {
    id: 'lost_target',
    reportType: 'LOST',
    status: 'LOST',
    title: 'Black Sony Headphones',
    category: 'Electronics',
    color: 'Black',
    brand: 'Sony',
    publicDescription: 'Wireless over-ear headphones in zip case.',
    location: 'Science Hall',
  };

  const candidates = [
    // Valid match
    {
      id: 'found_good',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Sony Wireless Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      publicDescription: 'Black over-ear headphones found near Science Hall.',
      location: 'Science Hall Lobby',
      hiddenDetails: 'SECRET_SERIAL_999',
      contactInfo: 'secret@campus.edu',
    },
    // Same reportType (must be excluded)
    {
      id: 'lost_same',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Black Sony Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      publicDescription: 'Wireless over-ear headphones.',
      location: 'Science Hall',
    },
    // RECOVERED candidate (must be excluded)
    {
      id: 'found_recovered',
      reportType: 'FOUND',
      status: 'RECOVERED',
      title: 'Black Sony Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      publicDescription: 'Returned to owner.',
      location: 'Science Hall',
    },
    // Weak match: only shares broad category Electronics, nothing else
    {
      id: 'found_weak',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Silver Casio Calculator',
      category: 'Electronics',
      color: 'Silver',
      brand: 'Casio',
      publicDescription: 'Graphing calculator found in math lab.',
      location: 'Math Building',
    },
  ];

  const matches = findPotentialMatches(targetLost, candidates);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].candidateId, 'found_good');
  assert.equal(matches[0].matchStatus, 'MATCH_PENDING');
  assert.equal(findPotentialMatches({ ...targetLost, status: 'RECOVERED' }, candidates).length, 0);

  // When a recovered FOUND report is reopened back to FOUND, it re-enters active matching
  const reopenedFound = { ...candidates[2], status: 'FOUND' };
  const afterReopen = findPotentialMatches(targetLost, [reopenedFound]);
  assert.equal(afterReopen.length, 1);
  assert.equal(afterReopen[0].candidateId, 'found_recovered');
});

test('evaluatePotentialMatch and findPotentialMatches handle missing/partial attributes safely', () => {
  const minimalLost = { id: 'l1', reportType: 'LOST', status: 'LOST' };
  const minimalFound = { id: 'f1', reportType: 'FOUND', status: 'FOUND' };

  const evalResult = evaluatePotentialMatch(minimalLost, minimalFound);
  assert.equal(evalResult.rankingScore, 0);
  assert.deepEqual(findPotentialMatches(minimalLost, [minimalFound]), []);
  assert.deepEqual(findPotentialMatches(null, null), []);
});
