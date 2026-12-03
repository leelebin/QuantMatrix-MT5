'use strict';

const research = require('../scripts/research-nas100-m15-opening-gap-overreaction-reversal-v1-20260907');

describe('NAS100 M15 opening-gap overreaction reversal research contract', () => {
  test('freezes a causal delayed entry and the source-defined 0.10 percent filter', () => {
    expect(research.SIGNAL_PARAMETERS).toMatchObject({
      minimumAbsoluteOpeningGapFraction: 0.001,
      cashOpenMinuteEt: 9 * 60 + 30,
      entryMinuteEt: 9 * 60 + 45,
      exitMinuteEt: 10 * 60 + 30,
    });
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
  });

  test('freezes threshold and execution neighbors before outcome', () => {
    expect(research.SIGNAL_NEIGHBORS.map((row) => row.minimumAbsoluteOpeningGapFraction)).toEqual([0.0008, 0.0012]);
    expect(research.EXECUTION_NEIGHBORS.map((row) => row.exitMinuteEt)).toEqual([10 * 60 + 15, 10 * 60 + 45]);
    expect(research.PHASE_B_GATES.minimumNeighborNormalizedJaccard).toBe(0.9);
  });

  test('keeps the final reserve unread', () => {
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-07-21T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
  });

  test('Phase A and Phase B fail closed', () => {
    const audit = {
      rowCount: research.PHASE_A_GATES.minimumRows,
      observedMonths: research.PHASE_A_GATES.minimumObservedMonths,
      exactTransitionRate: 0.99,
      spreadUsableRate: 1,
      invalidTime: 0,
      duplicate: 0,
      outOfOrder: 0,
      offGrid: 0,
      invalidNumber: 0,
      invalidGeometry: 0,
      outsideFrozenRange: 0,
    };
    expect(research.evaluatePhaseA(audit).status).toBe('PASS_DATA_CONTRACT');
    audit.outsideFrozenRange = 1;
    expect(research.evaluatePhaseA(audit).status).toBe('STOP_DATA_CONTRACT');
    expect(research.evaluatePhaseB([], []).status).toBe('STOP_SIGNAL_INSTABILITY_OR_RISK_GEOMETRY');
  });

  test('outcome gate requires all windows, neighbors, and controls', () => {
    const metrics = (pf = 2, netR = 10) => ({
      trades: 200,
      netR,
      profitFactor: pf,
      topFivePercentWinnerRemovedNetR: 1,
      maximumPositiveMonthContributionShare: 0.2,
      dailyClusters: {
        topFivePercentWinningDaysRemovedNetR: 1,
        maximumPositiveDayContributionShare: 0.02,
      },
    });
    const replay = {
      aggregate: { ...metrics(), trades: 600 },
      windows: Object.fromEntries(['wf-1', 'wf-2', 'wf-3'].map((id) => [id, metrics()])),
    };
    const neighbors = [{ baseline: replay }];
    const controls = [{ baseline: { aggregate: { profitFactor: 1.2 } } }];
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(true);
    replay.windows['wf-1'].profitFactor = 1.49;
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(false);
  });
});
