'use strict';

const research = require('../scripts/research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907');

function brokerRows({ priorMove = 60, range = 20 } = {}) {
  const rows = [];
  const start = Date.UTC(2025, 6, 1, 15, 0);
  for (let index = 0; index <= 30; index += 1) {
    const minute = index * 5;
    const isPriorHalfHour = minute >= 90 && minute <= 115;
    const progress = isPriorHalfHour ? (minute - 90) / 25 : 0;
    const open = 40000 + (isPriorHalfHour ? priorMove * progress : 0);
    const close = isPriorHalfHour && minute === 115 ? 40000 + priorMove : open;
    rows.push({
      time: new Date(start + index * 5 * 60 * 1000).toISOString(),
      open,
      high: Math.max(open, close) + range / 2,
      low: Math.min(open, close) - range / 2,
      close,
      spread: 290,
    });
  }
  return rows;
}

describe('US30 M5 adjacent-half-hour liquidity-reversal research contract', () => {
  test('freezes one candidate, one exit, and an unread reserve', () => {
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-07-10T00:00:00.000Z',
      to: '2026-09-03T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
  });

  test('reverses only a completed prior half-hour and enters at the next slot', () => {
    const events = research.generateEvents(brokerRows());
    const first = events.find((event) => event.legId === 'ET_10_00');
    expect(first).toMatchObject({
      direction: 'SHORT',
      legId: 'ET_10_00',
      etDate: '2025-07-01',
    });
    expect(first.candidateTime).toBe('2025-07-01T17:00:00.000Z');
    expect(first.exitDecisionTime).toBe('2025-07-01T17:30:00.000Z');
  });

  test('caps the initial stop before any outcome is opened', () => {
    const events = research.generateEvents(brokerRows({ range: 200 }));
    const first = events.find((event) => event.legId === 'ET_10_00');
    expect(first.riskDistance).toBe(52.5);
    expect(first.minimumLotRiskRatio).toBeCloseTo(1.05, 10);
    expect(first.riskGeometryPassed).toBe(true);
  });

  test('Phase A and Phase B fail closed', () => {
    const audit = {
      rowCount: research.PHASE_A_GATES.minimumRows,
      observedMonths: research.PHASE_A_GATES.minimumObservedMonths,
      exactTransitionRate: 0.995,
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

  test('outcome gate requires every window, clustered robustness, neighbors, and control lead', () => {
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
      windows: Object.fromEntries(research.WINDOWS.map((window) => [window.id, metrics()])),
    };
    const neighbors = research.TIMING_NEIGHBORS.map(() => ({ baseline: replay }));
    const controls = [{ baseline: { aggregate: { profitFactor: 1.2 } } }];
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(true);
    const failed = JSON.parse(JSON.stringify(replay));
    failed.windows['wf-2'].dailyClusters.topFivePercentWinningDaysRemovedNetR = -1;
    expect(research.evaluateOutcomeGate(failed, replay, neighbors, controls).pass).toBe(false);
  });
});
