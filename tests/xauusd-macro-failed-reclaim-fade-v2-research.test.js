const fs = require('fs');
const path = require('path');

const {
  buildGrid,
  failureSide,
  passesDesignGate,
  selectDesignCandidate,
} = require('../scripts/research-xauusd-macro-failed-reclaim-fade-v2');

const ROOT = path.resolve(__dirname, '..');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-preregistration.json');

describe('XAUUSD macro failed reclaim fade V2 research contract', () => {
  test('preregistration freezes the new identity, four trials and an unexposed holdout', () => {
    const prereg = JSON.parse(fs.readFileSync(PREREG_PATH, 'utf8'));
    expect(prereg.researchId).toBe('xauusd-macro-failed-reclaim-fade-v2-20260721');
    expect(prereg.status).toBe('frozen_before_v2_candidate_outcome_access');
    expect(prereg.trialBudget.v2Candidates).toBe(4);
    expect(prereg.trialBudget.noPostOutcomeExpansion).toBe(true);
    expect(prereg.split.finalHoldout.exposed).toBe(false);
    expect(prereg.implementationBoundary.live).toBe(false);
  });

  test('candidate grid is exactly the preregistered 2 by 2 surface', () => {
    const grid = buildGrid();
    expect(grid).toHaveLength(4);
    expect(new Set(grid.map((candidate) => candidate.failureWindowMinutes))).toEqual(new Set([10, 20]));
    expect(new Set(grid.map((candidate) => candidate.targetRewardRisk))).toEqual(new Set([1.2, 1.5]));
  });

  test('failure confirmation requires direction reversal through midpoint and prior extreme', () => {
    const previous = { high: 101, low: 99 };
    expect(failureSide({ open: 101, close: 98.5 }, previous, 'BUY', 100)).toBe('SELL');
    expect(failureSide({ open: 99, close: 101.5 }, previous, 'SELL', 100)).toBe('BUY');
    expect(failureSide({ open: 101, close: 99.5 }, previous, 'BUY', 100)).toBe('NONE');
    expect(failureSide({ open: 99, close: 100.5 }, previous, 'SELL', 100)).toBe('NONE');
  });

  test('design gate requires every field and fails closed on missing robustness evidence', () => {
    const gate = {
      minimumTrades: 80,
      minimumProfitFactor: 1.3,
      minimumNetR: 0,
      maximumConsecutiveLosses: 6,
      topFivePercentRemovedMinimumNetR: 0,
    };
    expect(passesDesignGate({
      trades: 100,
      profitFactor: 1.4,
      netR: 8,
      maxConsecutiveLosses: 5,
      topFivePercentRemovedNetR: 1,
    }, gate)).toBe(true);
    expect(passesDesignGate({
      trades: 100,
      profitFactor: 1.4,
      netR: 8,
      maxConsecutiveLosses: 5,
      topFivePercentRemovedNetR: null,
    }, gate)).toBe(false);
  });

  test('selector ignores ineligible and non-finite candidates', () => {
    expect(selectDesignCandidate([
      { eligible: false, score: 200, summary: { trades: 500 } },
      { eligible: true, score: null, summary: { trades: 500 } },
    ])).toBeNull();
    expect(selectDesignCandidate([
      { eligible: true, score: 100, summary: { trades: 100 }, candidate: { id: 'a' } },
      { eligible: true, score: 101, summary: { trades: 90 }, candidate: { id: 'b' } },
    ]).candidate.id).toBe('b');
  });
});
