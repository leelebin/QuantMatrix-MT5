'use strict';

const research = require('../scripts/research-usdchf-m15-fixing-clock-w-pattern-v1-20260907');

function row(time, values = {}) {
  return {
    time,
    open: 1.1,
    high: 1.1005,
    low: 1.0995,
    close: 1.1,
    spread: 10,
    ...values,
  };
}

describe('USDCHF M15 fixing-clock W-pattern research contract', () => {
  test('freezes one externally specified portfolio and an unread reserve', () => {
    expect(research.FROZEN_CONTRACT.candidateBudget).toBe(1);
    expect(research.FROZEN_CONTRACT.exitVariantBudget).toBe(1);
    expect(research.LEGS.map((leg) => `${leg.id}:${leg.direction}`)).toEqual([
      'PRE_TOKYO:LONG',
      'POST_TOKYO:SHORT',
      'PRE_ECB:LONG',
      'POST_LONDON:SHORT',
    ]);
    expect(research.FROZEN_CONTRACT.input.reserved.status).toBe('NOT_REQUESTED_NOT_READ');
    expect(research.FROZEN_CONTRACT.sourceEvidence.localOutcomeUsedToChooseLegs).toBe(false);
  });

  test('maps a fixed UTC+2 broker label into New York DST time', () => {
    expect(research.brokerLabelToEtParts('2025-07-01T19:00:00.000Z')).toEqual({
      date: '2025-07-01',
      minuteOfDay: 13 * 60,
    });
    expect(research.brokerLabelToEtParts('2026-01-15T19:00:00.000Z')).toEqual({
      date: '2026-01-15',
      minuteOfDay: 12 * 60,
    });
  });

  test('converts minimum-lot CHF risk into USD at the entry quote', () => {
    expect(research.minimumLotRiskRatio(0.001, 0.8)).toBeCloseTo(1.25 / 1.75, 10);
  });

  test('applies adverse spread and slippage to the same fixed signal', () => {
    const rows = [
      row('2024-07-15T00:00:00.000Z', { open: 1.1, high: 1.101, low: 1.099, close: 1.1 }),
      row('2025-07-01T00:15:00.000Z', { open: 1.1005, high: 1.101, low: 1.1, close: 1.1005 }),
    ];
    const event = {
      eventId: 'event',
      normalizedIdentity: 'event',
      candidateTime: rows[0].time,
      cacheLabelMonth: '2025-07',
      windowId: 'wf-1',
      legId: 'TEST',
      direction: 'LONG',
      entryIndex: 0,
      exitIndex: 1,
      riskDistance: 0.001,
    };
    const baseline = research.simulateEvent(rows, event, research.COSTS.baseline);
    const stress = research.simulateEvent(rows, event, research.COSTS.stress);
    expect(baseline.netR).toBeGreaterThan(stress.netR);
    expect(baseline.eventId).toBe(stress.eventId);
  });

  test('Phase A is fail closed on structural errors', () => {
    const audit = {
      rowCount: 40000,
      observedMonths: 21,
      exactTransitionRate: 0.99,
      spreadUsableRate: 1,
      invalidTime: 0,
      duplicate: 1,
      outOfOrder: 0,
      offGrid: 0,
      invalidNumber: 0,
      invalidGeometry: 0,
      outsideFrozenRange: 0,
    };
    expect(research.evaluatePhaseA(audit).status).toBe('STOP_DATA_CONTRACT');
    audit.duplicate = 0;
    expect(research.evaluatePhaseA(audit).status).toBe('PASS_DATA_CONTRACT');
  });

  test('Phase A rejects any candle outside the frozen pre-holdout interval', () => {
    const audit = research.auditRows([
      row('2024-07-14T23:45:00.000Z'),
      row('2024-07-15T00:00:00.000Z'),
      row('2026-04-01T00:00:00.000Z'),
    ]);
    expect(audit.outsideFrozenRange).toBe(2);
  });

  test('outcome gate requires every window, timing neighbors, and control lead', () => {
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
    const neighbors = [{ baseline: replay }, { baseline: replay }];
    const controls = [{ baseline: { aggregate: { profitFactor: 1.2 } } }];
    expect(research.evaluateOutcomeGate(replay, replay, neighbors, controls).pass).toBe(true);
    const failed = JSON.parse(JSON.stringify(replay));
    failed.windows['wf-3'].netR = -1;
    expect(research.evaluateOutcomeGate(failed, replay, neighbors, controls).pass).toBe(false);
  });
});


