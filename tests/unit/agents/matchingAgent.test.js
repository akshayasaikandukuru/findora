import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compareReportAttributes,
  rankCandidateMatches,
} from '../../../functions/src/agents/matchingAgent.js';

test('compareReportAttributes returns explainable reasons and uncertainty note', () => {
  const lost = {
    id: 'lost-1',
    reportType: 'LOST',
    status: 'LOST',
    title: 'Navy Hydro Flask Bottle',
    category: 'Water Bottles & Personal',
    color: 'Navy',
    brand: 'Hydro Flask',
    location: 'Main Library 2nd Floor',
    aiAttributes: {
      itemType: 'Insulated Water Bottle',
      primaryColor: 'Navy',
      brand: 'Hydro Flask',
      distinctiveFeatures: ['dented base'],
    },
  };

  const found = {
    id: 'found-1',
    reportType: 'FOUND',
    status: 'FOUND',
    title: 'Blue Insulated Water Bottle',
    category: 'Water Bottles & Personal',
    color: 'Navy',
    brand: 'Hydro Flask',
    location: 'Main Library',
    aiAttributes: {
      itemType: 'Insulated Water Bottle',
      primaryColor: 'Navy',
      brand: 'Hydro Flask',
      distinctiveFeatures: ['dented base'],
    },
  };

  const comparison = compareReportAttributes(lost, found);
  assert.ok(comparison.rankingScore >= 0.8);
  assert.ok(comparison.matchedAttributes.includes('category'));
  assert.ok(comparison.matchedAttributes.includes('brand'));
  assert.ok(comparison.matchedAttributes.includes('distinctiveFeatures'));
  assert.ok(comparison.reasons.length >= 3);
  assert.match(comparison.uncertaintyNote, /Not confirmed by AI or verified ownership/i);
});

test('rankCandidateMatches excludes same-type and recovered items and handles semantic errors', async () => {
  const target = {
    id: 'lost-1',
    reportType: 'LOST',
    status: 'LOST',
    title: 'Black Sony Headphones',
    category: 'Electronics',
    color: 'Black',
    brand: 'Sony',
    location: 'Science Hall',
  };

  const candidates = [
    {
      id: 'found-match',
      reportType: 'FOUND',
      status: 'FOUND',
      title: 'Sony Wireless Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      location: 'Science Hall Lobby',
    },
    {
      id: 'found-recovered',
      reportType: 'FOUND',
      status: 'RECOVERED',
      title: 'Sony Wireless Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      location: 'Science Hall',
    },
    {
      id: 'same-type',
      reportType: 'LOST',
      status: 'LOST',
      title: 'Black Sony Headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      location: 'Science Hall',
    },
  ];

  const ranked = await rankCandidateMatches(target, candidates, {
    semanticScorer: async () => {
      throw new Error('Semantic service down');
    },
  });

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].candidateId, 'found-match');
  assert.equal(ranked[0].matchStatus, 'MATCH_PENDING');
});
