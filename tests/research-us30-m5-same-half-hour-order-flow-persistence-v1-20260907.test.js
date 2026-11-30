'use strict';

const research = require('../scripts/research-us30-m5-same-half-hour-order-flow-persistence-v1-20260907');

describe('US30 M5 same-half-hour order-flow persistence research contract', () => {
  test('freezes the forty-day same-clock rule without local outcome selection', () => {
    expect(research.SIGNAL_PARAMETERS).toMatchObject({
      lookbackTradingDays: 40,
      holdingMinutes: 30,
      stopAtr: 1,
      maximumStopDistancePoints: 52.5,
    });
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
  });

  test('leaves the final reserve unread', () => {
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-07-10T00:00:00.000Z',
      to: '2026-09-03T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
  });

  test('defines both clock and lookback stability neighbors before outcome', () => {
    expect(research.SIGNAL_NEIGHBORS.map((neighbor) => neighbor.id)).toEqual([
      'grid_minus_5m',
      'grid_plus_5m',
      'lookback_35_days',
      'lookback_45_days',
    ]);
    expect(research.PHASE_B_GATES.minimumNeighborNormalizedJaccard).toBe(0.9);
  });

  test('Phase B cannot pass on empty or sparse events', () => {
    expect(research.evaluatePhaseB([], []).status).toBe('STOP_SIGNAL_INSTABILITY_OR_RISK_GEOMETRY');
  });
});
