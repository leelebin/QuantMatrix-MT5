'use strict';

const research = require('../scripts/research-nas100-m15-market-intraday-momentum-v1-20260907');

describe('NAS100 M15 market-intraday-momentum research contract', () => {
  test('freezes the published first-to-last-half-hour rule', () => {
    expect(research.SIGNAL_PARAMETERS).toMatchObject({
      previousCashCloseBarMinuteEt: 15 * 60 + 45,
      signalCutBarMinuteEt: 9 * 60 + 45,
      entryMinuteEt: 15 * 60 + 30,
      exitMinuteEt: 16 * 60,
    });
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.cumulativeFamilyTrialDebt).toBe(2);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
  });

  test('freezes signal and execution neighbors before outcome', () => {
    expect(research.SIGNAL_NEIGHBORS.map((row) => row.signalCutBarMinuteEt)).toEqual([9 * 60 + 30, 10 * 60]);
    expect(research.EXECUTION_NEIGHBORS.map((row) => [row.entryMinuteEt, row.exitMinuteEt])).toEqual([
      [15 * 60 + 15, 15 * 60 + 45],
      [15 * 60 + 45, 16 * 60 + 15],
    ]);
  });

  test('keeps the final reserve unread', () => {
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-07-21T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
  });

  test('outcome gate fails when one mandatory window misses PF', () => {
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
    replay.windows['wf-3'].profitFactor = 1.49;
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(false);
  });
});
