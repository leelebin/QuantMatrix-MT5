'use strict';

const research = require('../scripts/research-us30-m5-market-intraday-momentum-v1-20260907');

function row(time, values = {}) {
  return {
    time,
    open: 40000,
    high: 40010,
    low: 39990,
    close: 40000,
    spread: 290,
    ...values,
  };
}

describe('US30 M5 market intraday momentum research contract', () => {
  test('freezes the published clock rule and leaves the reserve unread', () => {
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.SIGNAL_PARAMETERS).toMatchObject({
      priorCloseMinuteEt: 16 * 60,
      signalCutMinuteEt: 10 * 60,
      entryMinuteEt: 15 * 60 + 30,
      exitMinuteEt: 16 * 60,
      stopAtr: 1,
      maximumStopDistancePoints: 52.5,
    });
    expect(research.FROZEN_CONTRACT.input.reserved).toEqual({
      from: '2026-07-10T00:00:00.000Z',
      to: '2026-09-03T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    });
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseRules).toBe(false);
  });

  test('maps Athens broker wall-clock labels into New York across DST seasons', () => {
    expect(research.brokerLabelToEtParts('2025-07-01T16:30:00.000Z')).toMatchObject({
      date: '2025-07-01',
      minuteOfDay: 9 * 60 + 30,
    });
    expect(research.brokerLabelToEtParts('2026-01-15T16:30:00.000Z')).toMatchObject({
      date: '2026-01-15',
      minuteOfDay: 9 * 60 + 30,
    });
  });

  test('caps minimum-lot risk at the frozen 1.05 ratio', () => {
    expect(research.minimumLotRiskRatio(52.5)).toBeCloseTo(1.05, 10);
    expect(research.ACCOUNT_RISK.minimumEventsWithinRiskGeometryShare).toBe(1);
  });

  test('applies stressed costs adversely to the same signal identity', () => {
    const rows = [
      row('2025-07-01T22:30:00.000Z'),
      row('2025-07-01T22:35:00.000Z', { open: 40020, high: 40025, low: 40015, close: 40020 }),
    ];
    const event = {
      eventId: 'event',
      normalizedIdentity: '2025-07-01|LONG',
      candidateTime: rows[0].time,
      cacheLabelMonth: '2025-07',
      windowId: 'wf-2',
      legId: 'LAST_HALF_HOUR',
      direction: 'LONG',
      entryIndex: 0,
      exitIndex: 1,
      riskDistance: 50,
    };
    const baseline = research.simulateEvent(rows, event, research.COSTS.baseline);
    const stress = research.simulateEvent(rows, event, research.COSTS.stress);
    expect(baseline.eventId).toBe(stress.eventId);
    expect(baseline.netR).toBeGreaterThan(stress.netR);
  });

  test('Phase A is fail closed on structural and frozen-range errors', () => {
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
  });

  test('outcome gate requires every window, neighbors, and control lead', () => {
    const metrics = (pf = 2, netR = 10) => ({
      trades: 200,
      netR,
      profitFactor: pf,
      topFivePercentWinnerRemovedNetR: 1,
      maximumPositiveMonthContributionShare: 0.2,
    });
    const replay = {
      aggregate: { ...metrics(), trades: 600 },
      windows: Object.fromEntries(research.WINDOWS.map((window) => [window.id, metrics()])),
    };
    const neighbors = research.TIMING_NEIGHBORS.map(() => ({ baseline: replay }));
    const controls = [{ baseline: { aggregate: { profitFactor: 1.2 } } }];
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(true);
    const failed = JSON.parse(JSON.stringify(replay));
    failed.windows['wf-3'].profitFactor = 1.49;
    expect(research.evaluateOutcomeGate(failed, replay, neighbors, controls).pass).toBe(false);
  });
});
